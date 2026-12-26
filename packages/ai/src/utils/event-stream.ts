import type { AssistantMessage, AssistantMessageEvent } from "../types.ts";

class EventQueue<T> {
	// Two stacks avoid moving the remaining events on every read of a long stream.
	#pending: T[] = [];
	#ready: T[] = [];
	push(value: T): void {
		this.#pending.push(value);
	}
	shift(): T | undefined {
		if (!this.#ready.length && this.#pending.length)
			[this.#ready, this.#pending] = [this.#pending.reverse(), this.#ready];
		return this.#ready.pop();
	}
}
type ResultState<R> =
	| { readonly status: "pending" }
	| { readonly status: "resolved"; readonly value: R }
	| { readonly status: "rejected"; readonly error: unknown };

export class EventStream<T, R = T> implements AsyncIterable<T> {
	readonly #events = new EventQueue<IteratorYieldResult<T>>();
	readonly #readers = new EventQueue<(item: IteratorResult<T>) => void>();
	readonly #isComplete: (event: T) => boolean;
	readonly #extract: (event: T) => R;
	#resultState: ResultState<R> = { status: "pending" };
	#resultWaiter: PromiseWithResolvers<R> | undefined;
	#resultPromise: Promise<R> | undefined;
	protected done = false;
	constructor(isComplete: (event: T) => boolean, extractResult: (event: T) => R) {
		this.#isComplete = isComplete;
		this.#extract = extractResult;
	}
	#resolveResult(value: R): void {
		if (this.#resultState.status !== "pending") return;
		this.#resultState = { status: "resolved", value };
		this.#resultWaiter?.resolve(value);
	}
	#rejectResult(error: unknown): void {
		if (this.#resultState.status !== "pending") return;
		this.#resultState = { status: "rejected", error };
		this.#resultWaiter?.reject(error);
	}
	#closeReaders(): void {
		let reader = this.#readers.shift();
		while (reader) {
			reader({ value: undefined, done: true });
			reader = this.#readers.shift();
		}
	}
	push(event: T): void {
		if (this.done) return;
		const complete = this.#isComplete(event);
		if (complete) {
			this.done = true;
			try {
				this.#resolveResult(this.#extract(event));
			} catch (error) {
				this.#rejectResult(error);
				this.#closeReaders();
				throw error;
			}
		}
		const reader = this.#readers.shift();
		const item: IteratorYieldResult<T> = { value: event, done: false };
		if (reader) reader(item);
		else this.#events.push(item);
		if (complete) this.#closeReaders();
	}
	end(result?: R): void {
		this.done = true;
		if (result !== undefined) this.#resolveResult(result);
		else this.#rejectResult(new Error("EventStream ended without a result"));
		this.#closeReaders();
	}
	async *[Symbol.asyncIterator](): AsyncIterator<T> {
		for (;;) {
			const event = this.#events.shift();
			if (event) yield event.value;
			else if (this.done) return;
			else {
				const item = await new Promise<IteratorResult<T>>((resolve) => this.#readers.push(resolve));
				if (item.done) return;
				yield item.value;
			}
		}
	}
	result(): Promise<R> {
		if (this.#resultPromise !== undefined) return this.#resultPromise;
		if (this.#resultState.status === "resolved") {
			this.#resultPromise = Promise.resolve(this.#resultState.value);
		} else if (this.#resultState.status === "rejected") {
			this.#resultPromise = Promise.reject(this.#resultState.error);
		} else {
			this.#resultWaiter = Promise.withResolvers<R>();
			this.#resultPromise = this.#resultWaiter.promise;
		}
		return this.#resultPromise;
	}
}
export class AssistantMessageEventStream extends EventStream<AssistantMessageEvent, AssistantMessage> {
	readonly #started = Date.now();
	readonly #clock = performance.now();
	constructor() {
		super(
			(event) => event.type === "done" || event.type === "error",
			(event) => {
				if (event.type === "done") return event.message;
				if (event.type === "error") return event.error;
				throw new Error("Unexpected event type for final result");
			},
		);
	}
	override push(event: AssistantMessageEvent): void {
		if (event.type === "done") this.#time(event.message);
		else if (event.type === "error") this.#time(event.error);
		super.push(event);
	}
	override end(result?: AssistantMessage): void {
		if (result !== undefined) this.#time(result);
		super.end(result);
	}
	#time(message: AssistantMessage): void {
		if (this.done || message.durationMs !== undefined || message.timestamp < this.#started) return;
		message.durationMs = Math.max(0, Math.round(performance.now() - this.#clock));
	}
}
export function createAssistantMessageEventStream(): AssistantMessageEventStream {
	return new AssistantMessageEventStream();
}
