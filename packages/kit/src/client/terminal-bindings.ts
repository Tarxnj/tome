import { forwardAbort } from "../context/cancellation-source.ts";
import type { ReadableState } from "../state/derived.ts";
import { ListenerSet, notifyObserver } from "../state/observer.ts";
import { immutable } from "../json-tree.ts";
import type { TerminalApplication, TerminalScreen, TerminalSize } from "./terminal-runner.ts";

export type TerminalSource<T> = ReadableState<T> | { snapshot(): T; subscribe(listener: () => void): () => void };
export type TerminalRead = <T>(source: TerminalSource<T>) => T;

type ScreenWatch = { readers: Set<symbol | undefined>; release?: () => void };

// A command can poll its signal only after both sources stop. Node 24 can then pick
// the first signal in an AbortSignal.any list instead of the one that stopped first.
async function runBound(
	owner: AbortSignal,
	caller: AbortSignal | undefined,
	run: (request: AbortSignal) => Promise<void>,
) {
	owner.throwIfAborted();
	if (!caller) return run(owner);
	caller.throwIfAborted();
	const request = new AbortController();
	const close = () => forwardAbort(request, owner);
	const cancel = () => forwardAbort(request, caller);
	const untilCancelled = { once: true, signal: request.signal };
	owner.addEventListener("abort", close, untilCancelled);
	caller.addEventListener("abort", cancel, untilCancelled);
	try {
		await run(request.signal);
	} finally {
		owner.removeEventListener("abort", close);
		caller.removeEventListener("abort", cancel);
	}
}

/** Own subscriptions, event listeners and drafts for one terminal application. */
export class TerminalScope {
	readonly #lifetime = new AbortController();
	readonly #listeners = new ListenerSet();
	readonly #cleanup = new Set<() => void>();
	readonly #sources = new Map<TerminalSource<unknown>, ScreenWatch>();

	constructor(options: { signal?: AbortSignal } = {}) {
		if (options.signal?.aborted) this.close();
		else if (options.signal) {
			const signal = options.signal;
			const close = () => notifyObserver(() => this.close());
			signal.addEventListener("abort", close, { once: true });
			this.own(() => signal.removeEventListener("abort", close));
		}
	}

	get signal(): AbortSignal {
		return this.#lifetime.signal;
	}

	/** Register an idempotent disposer. A late registration is disposed immediately. */
	own(cleanup: () => void): () => void {
		let active = true;
		const close = () => {
			if (!active) return;
			active = false;
			this.#cleanup.delete(close);
			cleanup();
		};
		if (this.signal.aborted) close();
		else this.#cleanup.add(close);
		return close;
	}

	/** Follow an event, registry or transport using its existing subscribe/unsubscribe API. */
	listen(subscribe: (invalidate: () => void) => () => void): () => void {
		this.signal.throwIfAborted();
		return this.own(subscribe(this.#invalidate));
	}

	/** A direct read holds a subscription until the scope closes. */
	read<T>(source: TerminalSource<T>): T {
		return this.#read(source);
	}

	#read<T>(source: TerminalSource<T>, screen?: symbol): T {
		this.signal.throwIfAborted();
		const current = this.#sources.get(source);
		if (current) current.readers.add(screen);
		else {
			const watch: ScreenWatch = { readers: new Set([screen]) };
			this.#sources.set(source, watch);
			const refresh = () => {
				if (this.#sources.get(source) === watch) this.#invalidate();
			};
			try {
				watch.release = this.own(source.subscribe(refresh, refresh));
				this.signal.throwIfAborted();
				if (this.#sources.get(source) !== watch) notifyObserver(watch.release);
			} catch (error) {
				if (this.#sources.get(source) === watch) this.#sources.delete(source);
				throw error;
			}
		}
		return "getSnapshot" in source ? source.getSnapshot() : source.snapshot();
	}

	subscribe(listener: () => void): () => void {
		this.signal.throwIfAborted();
		return this.#listeners.subscribe(listener);
	}

	#invalidate = () => {
		if (!this.signal.aborted) for (const listener of this.#listeners.snapshot()) notifyObserver(listener);
	};

	draft<T>(source: ReadableState<T>, write: (value: T, signal: AbortSignal) => Promise<void>): TerminalDraft<T> {
		this.signal.throwIfAborted();
		const draft = new TerminalDraft(source, write);
		this.own(() => draft.close());
		this.signal.throwIfAborted();
		return draft;
	}

	bind(
		render: (read: TerminalRead, size: TerminalSize) => TerminalScreen,
		submit: TerminalApplication["submit"],
	): TerminalApplication & { close(): void } {
		this.signal.throwIfAborted();
		const screen = Symbol();
		// A subscription can redraw synchronously, so only the newest render owns the visible sources.
		let visible: Set<TerminalSource<unknown>>;
		return {
			signal: this.signal,
			read: async (signal, size = { columns: 80, rows: 24 }) => {
				this.signal.throwIfAborted();
				signal.throwIfAborted();
				const frame = new Set<TerminalSource<unknown>>();
				visible = frame;
				try {
					return render((source) => {
						frame.add(source);
						return this.#read(source, screen);
					}, size);
				} finally {
					for (const [source, watch] of this.#sources) {
						if (visible.has(source) || !watch.readers.delete(screen) || watch.readers.size) continue;
						this.#sources.delete(source);
						if (watch.release) notifyObserver(watch.release);
					}
				}
			},
			subscribe: (listener) => this.subscribe(listener),
			submit: (line, signal) => runBound(this.signal, signal, (request) => submit(line, request)),
			close: () => this.close(),
		};
	}

	close(): void {
		if (this.signal.aborted) return;
		this.#lifetime.abort();
		this.#listeners.clear();
		this.#sources.clear();
		const errors: unknown[] = [];
		for (const close of Array.from(this.#cleanup).reverse()) {
			try {
				close();
			} catch (error) {
				errors.push(error);
			}
		}
		if (errors.length) throw new AggregateError(errors, "Terminal cleanup failed.");
	}
}

export type TerminalDraftSnapshot<T> =
	| { readonly status: "ready" | "saving"; readonly value: T }
	| { readonly status: "failed"; readonly value: T; readonly error: unknown };

/** A second edit of the same value must wait for the first acknowledgement. */
export class TerminalEditPending extends Error {
	constructor() {
		super("A terminal edit is already pending.");
		this.name = "TerminalEditPending";
	}
}

/** Display a pending JSON value while a trusted writer updates the authoritative source. */
export class TerminalDraft<T> implements ReadableState<TerminalDraftSnapshot<T>> {
	readonly #source: ReadableState<T>;
	readonly #write: (value: T, signal: AbortSignal) => Promise<void>;
	readonly #lifetime = new AbortController();
	readonly #listeners = new ListenerSet();
	readonly #detach: () => void;
	readonly #signal: AbortSignal;
	#phase: { status: "ready" } | { status: "saving"; value: T } | { status: "failed"; error: unknown } = {
		status: "ready",
	};
	#snapshot: TerminalDraftSnapshot<T> | undefined;

	constructor(
		source: ReadableState<T>,
		write: (value: T, signal: AbortSignal) => Promise<void>,
		options: { signal?: AbortSignal } = {},
	) {
		this.#source = source;
		this.#write = write;
		this.#signal = options.signal ? AbortSignal.any([options.signal, this.#lifetime.signal]) : this.#lifetime.signal;
		this.#signal.throwIfAborted();
		const detach = source.subscribe(this.#invalidate, this.#invalidate);
		const close = () => notifyObserver(() => this.close());
		options.signal?.addEventListener("abort", close, { once: true });
		this.#detach = () => {
			options.signal?.removeEventListener("abort", close);
			detach();
		};
		if (this.#signal.aborted) this.close();
	}

	getSnapshot(): TerminalDraftSnapshot<T> {
		this.#signal.throwIfAborted();
		const phase = this.#phase;
		const value = phase.status === "saving" ? phase.value : this.#source.getSnapshot();
		if (!this.#snapshot || !Object.is(this.#snapshot.value, value)) {
			this.#snapshot =
				phase.status === "failed"
					? { status: "failed", value, error: phase.error }
					: { status: phase.status, value };
		}
		return this.#snapshot;
	}

	subscribe(listener: () => void): () => void {
		this.#signal.throwIfAborted();
		return this.#listeners.subscribe(listener);
	}

	#invalidate = () => {
		this.#snapshot = undefined;
		if (!this.#signal.aborted) for (const listener of this.#listeners.snapshot()) notifyObserver(listener);
	};

	/** Resolve the writer only after its source has the canonical server value. Never replay a write on reconnect. */
	async change(value: T, signal?: AbortSignal): Promise<void> {
		this.#signal.throwIfAborted();
		if (this.#phase.status === "saving") throw new TerminalEditPending();
		const pending = { status: "saving", value: immutable(value) } as const;
		return runBound(this.#signal, signal, async (request) => {
			this.#phase = pending;
			this.#invalidate();
			try {
				request.throwIfAborted();
				await this.#write(pending.value, request);
				request.throwIfAborted();
				this.#phase = { status: "ready" };
			} catch (error) {
				this.#phase = { status: "failed", error };
				throw error;
			} finally {
				this.#invalidate();
			}
		});
	}

	close(): void {
		if (this.#lifetime.signal.aborted) return;
		this.#lifetime.abort();
		this.#listeners.clear();
		this.#snapshot = undefined;
		this.#detach();
	}
}
