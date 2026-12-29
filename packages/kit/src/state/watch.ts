import { notifyObserver } from "./observer.ts";
import { type Context, withoutAbortSignal } from "../context/index.ts";

export type WatchEnd =
	| { readonly kind: "stopped" | "aborted" | "ended" }
	| { readonly kind: "listener_error"; readonly error: Error }
	| { readonly kind: "failed"; readonly error: unknown };
const stopped: WatchEnd = { kind: "stopped" };
const aborted: WatchEnd = { kind: "aborted" };
const ended: WatchEnd = { kind: "ended" };
const MAX_PENDING = 100;
type Pending<Value> =
	{ kind: "value"; value: Value; context: Context } | { kind: "failed"; error: unknown; context: Context };
type FailureCall = { readonly kind: "failed"; readonly error: unknown };
type ValueCall<Value> = { readonly kind: "value"; readonly value: Value };
export type NativeWatchCall<Value> = ValueCall<Value> | FailureCall;
type WatchListener<Call> = (call: Call, context: Context) => Promise<void>;

export interface NativeWatchable<Value> {
	readonly value: Value;
	watch(context: Context): Promise<NativeWatchHandle<Value>>;
}
export interface NativeWatchHandle<Value> {
	readonly value: Value;
	readonly closed: Promise<WatchEnd>;
	start(listener: (call: NativeWatchCall<Value>, context: Context) => Promise<void>): void;
	stop(): Promise<WatchEnd>;
}

function listenerError(value: unknown): Error {
	try {
		return value instanceof Error ? value : new Error(String(value));
	} catch {
		try {
			return new Error(Object.prototype.toString.call(value));
		} catch {
			return new Error("Unknown error.");
		}
	}
}

export class NativeWatch<Value> implements NativeWatchHandle<Value> {
	readonly #closed = Promise.withResolvers<WatchEnd>();
	#detach: (() => void) | undefined;
	#report: ((error: unknown) => void) | undefined;
	#value: Value;
	#listener: WatchListener<NativeWatchCall<Value>> | undefined;
	#started = false;
	#scheduled = false;
	#running = false;
	#finishing = false;
	#terminal: WatchEnd | undefined;
	#abort: { signal: AbortSignal; callback: () => void } | undefined;
	readonly #queue: Array<Pending<Value> | undefined> = [];
	#head = 0;
	#replacement: (() => Value) | undefined;
	readonly #latest: boolean;

	constructor(
		value: Value,
		detach: () => void,
		report: (error: unknown) => void,
		replace?: () => Value,
		latest = false,
	) {
		this.#value = value;
		this.#latest = latest;
		this.#detach = detach;
		this.#report = report;
		this.#replacement = replace;
	}
	get value(): Value {
		return this.#value;
	}
	get closed(): Promise<WatchEnd> {
		return this.#closed.promise;
	}
	start(listener: WatchListener<NativeWatchCall<Value>>): void {
		if (this.#started) throw new Error("Watch is already started");
		if (this.#terminal?.kind === "failed") throw this.#terminal.error;
		if (this.#terminal) throw new Error("Watch is stopped");
		this.#started = true;
		this.#listener = listener;
		this.#pending();
	}
	stop(): Promise<WatchEnd> {
		this.#finish(stopped);
		return this.closed;
	}
	abort(): void {
		this.#finish(aborted);
	}
	observeAbort(signal: AbortSignal): void {
		if (this.#abort) throw new Error("Watch abort is already installed");
		if (this.#terminal) return;
		const callback = () => this.abort();
		this.#abort = { signal, callback };
		signal.addEventListener("abort", callback, { once: true });
		if (signal.aborted) callback();
	}
	end(end: WatchEnd): void {
		this.#finish(end);
	}
	/** Finish accepted updates. Set waitForStart only when the consumer will start or stop the watch. */
	endAfterDelivery({ waitForStart = false } = {}): void {
		if (this.#terminal || this.#finishing) return;
		this.#finishing = true;
		if ((!this.#started && !waitForStart) || (!this.#running && !this.#queue.length)) this.#finish(ended);
	}
	advance(value: Value, context: Context): void {
		if (this.#terminal !== undefined || this.#finishing) return;
		const count = this.#queue.length - this.#head;
		if (count > 0) {
			const first = this.#queue[this.#head];
			if (first?.kind === "failed") {
				this.#queue[this.#head] = { kind: "value", value, context };
				return;
			}
			if (first && (this.#latest || count >= MAX_PENDING)) {
				first.value = this.#replacement ? this.#replacement() : value;
				first.context = context;
				if (count > 1) this.#queue.length = this.#head + 1;
				return;
			}
		}
		this.#queue.push({ kind: "value", value, context });
		if (!count) this.#pending();
	}
	fail(error: unknown, context: Context): void {
		if (this.#terminal !== undefined || this.#finishing) return;
		this.#queue[0] = { kind: "failed", error, context };
		this.#queue.length = 1;
		this.#head = 0;
		this.#pending();
	}
	#consume(): Pending<Value> | undefined {
		const next = this.#queue[this.#head];
		if (!next) return;
		this.#queue[this.#head++] = undefined;
		if (this.#head === this.#queue.length || this.#head >= MAX_PENDING) {
			this.#queue.copyWithin(0, this.#head);
			this.#queue.length -= this.#head;
			this.#head = 0;
		}
		return next;
	}
	#pending(): void {
		const listener = this.#listener;
		if (!listener || this.#running || this.#scheduled) return;
		this.#scheduled = true;
		queueMicrotask(() => {
			this.#scheduled = false;
			void this.#drain(listener);
		});
	}
	async #drain(listener: WatchListener<NativeWatchCall<Value>>): Promise<void> {
		this.#running = true;
		try {
			while (this.#terminal === undefined) {
				const next = this.#consume();
				if (next === undefined) {
					if (this.#finishing) this.#finish(ended);
					break;
				}
				const call: NativeWatchCall<Value> =
					next.kind === "value" ? { kind: "value", value: next.value } : { kind: "failed", error: next.error };
				if (call.kind === "value") this.#value = call.value;
				try {
					await listener(call, withoutAbortSignal(next.context));
				} catch (error) {
					if (this.#terminal === undefined) {
						notifyObserver(() => this.#report?.(error));
						this.#finish({ kind: "listener_error", error: listenerError(error) });
					}
					break;
				}
			}
		} finally {
			this.#running = false;
		}
	}
	#finish(end: WatchEnd): void {
		if (this.#terminal !== undefined) return;
		this.#terminal = end;
		const detach = this.#detach;
		const report = this.#report;
		this.#detach = undefined;
		this.#report = undefined;
		this.#listener = undefined;
		this.#queue.length = 0;
		this.#head = 0;
		this.#replacement = undefined;
		if (this.#abort) this.#abort.signal.removeEventListener("abort", this.#abort.callback);
		this.#abort = undefined;
		let finalEnd = end;
		try {
			detach?.();
		} catch (error) {
			notifyObserver(() => report?.(error));
			finalEnd = { kind: "failed", error };
			this.#terminal = finalEnd;
		}
		this.#closed.resolve(finalEnd);
	}
}

export { coalesceReload } from "./reload.ts";
