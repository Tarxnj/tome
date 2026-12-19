import { BACKGROUND_CONTEXT, type Context } from "@tome/core/context";
import { notifyObserver, NativeWatch, type NativeWatchHandle } from "@tome/core/watch";
import type { AgentStreamEvent } from "./agent-stream-events.ts";
import type { ConversationId } from "../conversations/record-ids.ts";

/** Receives live progress while a run is executing. */
export interface LiveStreamSink {
	publish(event: AgentStreamEvent): void;
	subscribe(conversationId: ConversationId, listener: (event: AgentStreamEvent) => void): () => void;
	subscribeAll(listener: (event: AgentStreamEvent) => void): () => void;
	watch(conversationId: ConversationId, context?: Context): NativeWatchHandle<AgentStreamEvent | undefined>;
	close(): void;
}

/** Route live events to subscribers in this process. */
export class LiveStreamHub implements LiveStreamSink {
	readonly #byConversation = new Map<ConversationId, Set<(event: AgentStreamEvent) => void>>();
	readonly #global = new Set<(event: AgentStreamEvent) => void>();
	readonly #watches = new Set<NativeWatch<AgentStreamEvent | undefined>>();
	readonly #onError: ((error: unknown) => void) | undefined;
	#closed = false;

	constructor(options?: { readonly onError?: (error: unknown) => void }) {
		this.#onError = options?.onError;
	}

	publish(event: AgentStreamEvent): void {
		if (this.#closed) return;
		const scoped = this.#byConversation.get(event.conversationId);
		if (scoped) {
			for (const listener of [...scoped]) {
				notifyObserver(() => listener(event), this.#onError);
			}
		}
		for (const listener of [...this.#global]) {
			notifyObserver(() => listener(event), this.#onError);
		}
	}

	subscribe(conversationId: ConversationId, listener: (event: AgentStreamEvent) => void): () => void {
		if (this.#closed) return () => {};
		let set = this.#byConversation.get(conversationId);
		if (!set) {
			set = new Set();
			this.#byConversation.set(conversationId, set);
		}
		set.add(listener);
		return () => {
			set.delete(listener);
			if (set.size === 0 && this.#byConversation.get(conversationId) === set) {
				this.#byConversation.delete(conversationId);
			}
		};
	}

	subscribeAll(listener: (event: AgentStreamEvent) => void): () => void {
		if (this.#closed) return () => {};
		this.#global.add(listener);
		return () => {
			this.#global.delete(listener);
		};
	}

	watch(
		conversationId: ConversationId,
		context: Context = BACKGROUND_CONTEXT,
	): NativeWatchHandle<AgentStreamEvent | undefined> {
		let unsubscribe = () => {};
		const watch = new NativeWatch<AgentStreamEvent | undefined>(
			undefined,
			() => {
				unsubscribe();
				this.#watches.delete(watch);
			},
			(error) => this.#onError?.(error),
		);
		if (this.#closed) {
			watch.end({ kind: "ended" });
			return watch;
		}
		this.#watches.add(watch);
		unsubscribe = this.subscribe(conversationId, (event) => {
			watch.advance(event, context);
		});
		if (context.abortSignal) watch.observeAbort(context.abortSignal);
		return watch;
	}

	close(): void {
		if (this.#closed) return;
		this.#closed = true;
		for (const watch of [...this.#watches]) watch.endAfterDelivery();
		this.#watches.clear();
		this.#byConversation.clear();
		this.#global.clear();
	}
}
