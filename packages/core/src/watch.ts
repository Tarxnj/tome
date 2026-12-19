import { notifyObserver } from "./engine/run-observer.ts";
export { notifyObserver };
import { type Context, withoutAbortSignal } from "./context/index.ts";

export type WatchEnd =
	| { readonly kind: "stopped" | "aborted" | "ended" }
	| { readonly kind: "listener_error"; readonly error: Error }
	| { readonly kind: "failed"; readonly error: unknown };
const stopped: WatchEnd = { kind: "stopped" };
const aborted: WatchEnd = { kind: "aborted" };
const ended: WatchEnd = { kind: "ended" };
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
	if (value instanceof Error) return value;
	try {
		return new Error(String(value));
	} catch {
		return new Error(Object.prototype.toString.call(value));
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
	readonly #queue: Array<Value | Context | undefined> = [];
	#head = 0;
	#replacement: (() => Value) | undefined;
	#failure: FailureCall | undefined;
	#failureContext: Context | undefined;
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
	endAfterDelivery(): void {
		if (this.#terminal || this.#finishing) return;
		this.#finishing = true;
		if (!this.#running && this.#pendingContext === undefined) this.#finish(ended);
	}
	advance(value: Value, context: Context): void {
		if (this.#terminal !== undefined || this.#finishing) return;
		this.#failure = undefined;
		this.#failureContext = undefined;
		if ((this.#latest && this.#queue.length > this.#head) || this.#queue.length - this.#head >= 200) {
			this.#queue.length = 0;
			this.#head = 0;
			value = this.#replacement === undefined ? value : this.#replacement();
		}
		this.#queue.push(value, context);
		this.#pending();
	}
	fail(error: unknown, context: Context): void {
		if (this.#terminal !== undefined || this.#finishing) return;
		this.#queue.length = 0;
		this.#head = 0;
		this.#failure = { kind: "failed", error };
		this.#failureContext = context;
		this.#pending();
	}
	get #pendingContext(): Context | undefined {
		return this.#failureContext ?? (this.#queue[this.#head + 1] as Context | undefined);
	}
	#consume(): NativeWatchCall<Value> {
		if (this.#failure !== undefined) {
			const call = this.#failure;
			this.#failure = undefined;
			this.#failureContext = undefined;
			return call;
		}
		const value = this.#queue[this.#head] as Value;
		this.#queue[this.#head] = undefined;
		this.#queue[this.#head + 1] = undefined;
		this.#head += 2;
		if (this.#head === this.#queue.length || this.#head >= 200) {
			this.#queue.copyWithin(0, this.#head);
			this.#queue.length -= this.#head;
			this.#head = 0;
		}
		return { kind: "value", value };
	}
	#pending(): void {
		if (!this.#started || this.#terminal || this.#running || this.#scheduled) return;
		this.#scheduled = true;
		queueMicrotask(() => {
			this.#scheduled = false;
			void this.#drain();
		});
	}
	async #drain(): Promise<void> {
		if (this.#terminal || this.#running || !this.#started) return;
		this.#running = true;
		try {
			while (this.#terminal === undefined) {
				const listener = this.#listener;
				if (listener === undefined) break;
				const context = this.#pendingContext;
				if (context === undefined) {
					if (this.#finishing) this.#finish(ended);
					break;
				}
				const call = this.#consume();
				if (call.kind === "value") this.#value = call.value;
				try {
					await listener(call, withoutAbortSignal(context));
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
		this.#failure = undefined;
		this.#failureContext = undefined;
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
