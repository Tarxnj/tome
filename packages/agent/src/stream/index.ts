import { BACKGROUND_CONTEXT, type Context } from "@tome/kit/context";
import { ListenerSet, notifyObserver } from "@tome/kit/observer";
import { NativeWatch, type NativeWatchHandle } from "@tome/kit/watch";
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

/** Route a detached copy of each live event to every subscriber in this process. */
export class LiveStreamHub implements LiveStreamSink {
	readonly #byConversation = new Map<ConversationId, ListenerSet<[AgentStreamEvent]>>();
	readonly #global = new ListenerSet<[AgentStreamEvent]>();
	readonly #watches = new Set<NativeWatch<AgentStreamEvent | undefined>>();
	readonly #onError: ((error: unknown) => void) | undefined;
	#closed = false;

	constructor(options?: { readonly onError?: (error: unknown) => void }) {
		this.#onError = options?.onError;
	}

	publish(event: AgentStreamEvent): void {
		if (this.#closed) return;
		const scoped = this.#byConversation.get(event.conversationId);
		const global = this.#global.snapshot();
		if (scoped) {
			for (const listener of scoped.snapshot()) {
				notifyObserver(() => listener(structuredClone(event)), this.#onError);
			}
		}
		for (const listener of global) {
			notifyObserver(() => listener(structuredClone(event)), this.#onError);
		}
	}

	subscribe(conversationId: ConversationId, listener: (event: AgentStreamEvent) => void): () => void {
		if (this.#closed) return () => {};
		let set = this.#byConversation.get(conversationId);
		if (!set) {
			set = new ListenerSet();
			this.#byConversation.set(conversationId, set);
		}
		return set.subscribe(listener, () => this.#byConversation.delete(conversationId));
	}

	subscribeAll(listener: (event: AgentStreamEvent) => void): () => void {
		if (this.#closed) return () => {};
		return this.#global.subscribe(listener);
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
		for (const scoped of this.#byConversation.values()) scoped.clear();
		this.#global.clear();
	}
}
