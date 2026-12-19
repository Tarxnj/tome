import type { AssistantMessage } from "@tome/ai";
import { BACKGROUND_CONTEXT, type Context } from "@tome/core/context";
import type { JsonValue } from "@tome/core/json";
import type { NativeObservation, NativeObserver, ObservationPosition } from "@tome/core/observation";
import { notifyObserver, NativeWatch, type NativeWatchHandle } from "@tome/core/watch";
import type { Conversation, ConversationStateSnapshot } from "../runtime/agent-runtime.ts";
import { entryId as parseEntryId, type ConversationId, type EntryId } from "./record-ids.ts";
import type { AgentStreamEvent } from "../stream/agent-stream-events.ts";
import type { StreamProgressRecord } from "./conversation-records.ts";

import type { ConversationReadStore } from "../store/conversation-store.ts";

export async function readConversationSnapshot(
	store: ConversationReadStore,
	id: ConversationId,
	snapOpts: { readonly limit?: number; readonly after?: EntryId } | undefined,
	context: Context,
): Promise<ConversationStateSnapshot> {
	const limit = snapOpts?.limit ?? 50;
	if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10_000) {
		throw new RangeError(`Snapshot limit must be an integer between 1 and 10000, got ${limit}`);
	}
	if (
		snapOpts?.after !== undefined &&
		(!Number.isSafeInteger(snapOpts.after) || snapOpts.after < 1 || snapOpts.after >= Number.MAX_SAFE_INTEGER)
	) {
		throw new RangeError(`Snapshot after cursor must be a positive safe integer, got ${snapOpts.after}`);
	}
	const activeRun = await store.getActiveRun(id, context);
	const [page, usage] = await Promise.all([
		snapOpts?.after !== undefined
			? store.scanEntries(
					{ conversationId: id, minEntryId: parseEntryId(snapOpts.after + 1), order: "ascending" },
					limit,
					undefined,
					context,
				)
			: store.scanEntries({ conversationId: id, order: "descending" }, limit + 1, undefined, context),
		store.getUsage(id, context),
	]);
	if (snapOpts?.after !== undefined) {
		return {
			conversationId: id,
			entries: page.items,
			before: snapOpts.after,
			hasMore: page.next !== undefined,
			...(activeRun === undefined ? {} : { activeRun }),
			usage,
		};
	}
	const before = page.items[limit]?.id;
	const hasEarlier = before !== undefined;
	const entries = (hasEarlier ? page.items.slice(0, limit) : [...page.items]).reverse();
	return {
		conversationId: id,
		entries,
		...(before === undefined ? {} : { before }),
		hasMore: false,
		...(activeRun === undefined ? {} : { activeRun }),
		usage,
	};
}

/** The active model response and in-flight tools for a conversation. */
export type ConversationLiveState = {
	readonly runId?: string;
	readonly generation?: AssistantMessage;
	readonly tools: readonly {
		readonly callId: string;
		readonly name: string;
		readonly status: "running" | "parked" | "done";
		readonly output: string;
	}[];
};
/** Combines a saved snapshot with selected state namespaces and live progress. */
export type ConversationView = ConversationStateSnapshot & {
	readonly state: Readonly<Record<string, JsonValue>>;
	/** Live run progress combining process-local events with persisted store checkpoints. */
	readonly live: ConversationLiveState;
};

function mergeConversationLiveState(
	local: ConversationLiveState,
	persisted: readonly StreamProgressRecord[],
	activeRunId?: string,
): ConversationLiveState {
	if (persisted.length === 0) return local;
	const localMatches = activeRunId === undefined || local.runId === undefined || local.runId === activeRunId;
	let generation: AssistantMessage | undefined = localMatches ? local.generation : undefined;
	const toolsById = new Map<
		string,
		{
			readonly callId: string;
			readonly name: string;
			readonly status: "running" | "parked" | "done";
			readonly output: string;
		}
	>();
	for (const record of persisted) {
		if (activeRunId !== undefined && record.runId !== activeRunId) continue;
		if (record.payload.kind === "model") {
			if (generation === undefined) {
				generation = structuredClone(record.payload.message);
			}
		} else if (record.payload.kind === "tool") {
			toolsById.set(record.payload.callId, {
				callId: record.payload.callId,
				name: record.payload.toolName,
				status: "running",
				output: record.payload.output,
			});
		}
	}
	if (localMatches) {
		for (const tool of local.tools) {
			toolsById.set(tool.callId, tool);
		}
	}
	const runId = (localMatches ? local.runId : undefined) ?? activeRunId;
	return {
		...(runId === undefined ? {} : { runId }),
		...(generation === undefined ? {} : { generation }),
		tools: [...toolsById.values()],
	};
}
/** Select the history window, state namespaces and refresh interval for a view. */
export type ConversationViewOptions = {
	readonly limit?: number;
	readonly after?: EntryId;
	readonly namespaces?: readonly string[];
	/** Cross-process storage revision poll interval in milliseconds; set 0 to disable polling. */
	readonly pollIntervalMs?: number;
};

/** Retains the newest process-local progress so a client can attach during a tool. */
export class ConversationLiveProjection {
	readonly #values = new Map<ConversationId, ConversationLiveState>();
	current(id: ConversationId): ConversationLiveState {
		return structuredClone(this.#values.get(id) ?? { tools: [] });
	}
	accept(event: AgentStreamEvent): void {
		const current = this.#values.get(event.conversationId) ?? { tools: [] };
		if (event.type === "run_end") {
			if (current.runId === undefined || current.runId === event.runId) {
				this.#values.delete(event.conversationId);
			}
			return;
		}
		let next = current;
		if (event.type === "run_start") next = { runId: event.runId, tools: [] };
		if (event.type === "turn_start") next = { runId: event.runId, tools: current.tools };
		if (event.type === "assistant_event") {
			const frame = event.event;
			next = {
				...current,
				generation: structuredClone(
					"partial" in frame ? frame.partial : frame.type === "done" ? frame.message : frame.error,
				),
			};
		}
		if (event.type === "tool_start") {
			const existingIndex = current.tools.findIndex((tool) => tool.callId === event.callId);
			const started = { callId: event.callId, name: event.name, status: "running" as const, output: "" };
			const tools =
				existingIndex === -1
					? [...current.tools, started]
					: current.tools.map((tool, index) => (index === existingIndex ? started : tool));
			next = { ...current, tools };
		}
		if (event.type === "tool_progress" || event.type === "tool_end" || event.type === "tool_parked") {
			next = {
				...current,
				tools: current.tools.map((tool) =>
					tool.callId !== event.callId
						? tool
						: {
								...tool,
								...(event.type === "tool_progress"
									? { status: "running" as const, output: event.output }
									: { status: event.type === "tool_end" ? ("done" as const) : ("parked" as const) }),
							},
				),
			};
		}
		if (next !== current) this.#values.set(event.conversationId, next);
	}
	clear(): void {
		this.#values.clear();
	}
}

type ConversationViewReadResult = Omit<ConversationView, "live"> & {
	readonly persistedProgress?: readonly StreamProgressRecord[];
};

/** Full-value views driven by local notifications and optional cross-process storage position checks. */
export class ConversationViewSource {
	readonly #conversation: Conversation;
	readonly #live: () => ConversationLiveState;
	readonly #read: (options: ConversationViewOptions, context: Context) => Promise<ConversationViewReadResult>;
	readonly #subscribeCommits: ((listener: () => void) => () => void) | undefined;
	readonly #checkPosition: ((context: Context) => Promise<ObservationPosition>) | undefined;
	readonly #watches = new Set<NativeWatch<ConversationView>>();
	readonly #attachments = new Set<() => void>();
	readonly #onError: (error: unknown) => void;
	readonly #onEmpty: () => void;
	#closed = false;
	constructor(
		conversation: Conversation,
		live: () => ConversationLiveState,
		read: (options: ConversationViewOptions, context: Context) => Promise<ConversationViewReadResult>,
		subscribeCommits?: (listener: () => void) => () => void,
		onEmpty: () => void = () => {},
		checkPosition?: (context: Context) => Promise<ObservationPosition>,
		onError: (error: unknown) => void = () => {},
	) {
		this.#conversation = conversation;
		this.#live = live;
		this.#read = read;
		this.#subscribeCommits = subscribeCommits;
		this.#onEmpty = onEmpty;
		this.#onError = onError;
		this.#checkPosition = checkPosition;
	}
	async watch(
		options: ConversationViewOptions = {},
		context: Context = BACKGROUND_CONTEXT,
	): Promise<NativeWatchHandle<ConversationView>> {
		if (
			options.pollIntervalMs !== undefined &&
			(!Number.isFinite(options.pollIntervalMs) || options.pollIntervalMs < 0)
		) {
			throw new RangeError(
				`View pollIntervalMs must be a non-negative finite number, got ${options.pollIntervalMs}`,
			);
		}
		const snapshotOptions: ConversationViewOptions = {
			...(options.limit === undefined ? {} : { limit: options.limit }),
			...(options.after === undefined ? {} : { after: options.after }),
			...(options.namespaces === undefined ? {} : { namespaces: [...options.namespaces] }),
		};
		const pollIntervalMs = options.pollIntervalMs === undefined ? 200 : options.pollIntervalMs;
		if (context.abortSignal?.aborted) {
			if (this.#attachments.size === 0) this.#onEmpty();
			context.abortSignal.throwIfAborted();
		}
		let detached = false;
		let dirty = false;
		let reading = false;
		let polling = false;
		let delivered = "";
		let lastPositionKey: string | undefined;
		let consecutivePollFailures = 0;
		let pollTimer: ReturnType<typeof setInterval> | undefined;
		let watch: NativeWatch<ConversationView> | undefined;
		const read = async (): Promise<ConversationView> => {
			if (this.#checkPosition && pollIntervalMs > 0) {
				try {
					const pos = await this.#checkPosition(context);
					lastPositionKey = `${pos.cursor.source}:${pos.cursor.revision}`;
					consecutivePollFailures = 0;
				} catch (error) {
					// Read the snapshot anyway. The next successful poll must resync it.
					lastPositionKey = undefined;
					notifyObserver(() => this.#onError(error));
				}
			}
			const { persistedProgress, ...base } = await this.#read(snapshotOptions, context);
			return {
				...base,
				live: mergeConversationLiveState(this.#live(), persistedProgress ?? [], base.activeRun?.runId),
			};
		};
		const refresh = async () => {
			if (detached || reading || watch === undefined) return;
			reading = true;
			try {
				while (dirty && !detached && !this.#closed) {
					dirty = false;
					const value = await read();
					if (detached || this.#closed) break;
					const encoded = JSON.stringify(value);
					if (encoded !== delivered) {
						delivered = encoded;
						watch.advance(value, context);
					}
				}
			} catch (error) {
				watch.end({ kind: "failed", error });
			} finally {
				reading = false;
			}
		};
		const changed = () => {
			if (detached) return;
			dirty = true;
			void refresh();
		};
		let detachStream = () => {};
		let detachCommits: (() => void) | undefined;
		const detach = () => {
			if (detached) return;
			detached = true;
			if (pollTimer !== undefined) {
				clearInterval(pollTimer);
				pollTimer = undefined;
			}
			detachStream();
			detachCommits?.();
			this.#attachments.delete(detach);
			if (this.#attachments.size === 0) this.#onEmpty();
		};
		this.#attachments.add(detach);
		try {
			detachStream = this.#conversation.subscribe(changed);
			detachCommits = this.#subscribeCommits?.(changed);
			const value = await read();
			context.abortSignal?.throwIfAborted();
			delivered = JSON.stringify(value);
			watch = new NativeWatch(
				value,
				() => {
					detach();
					if (watch) this.#watches.delete(watch);
				},
				this.#onError,
				undefined,
				true,
			);
			this.#watches.add(watch);
			if (this.#closed) {
				watch.end({ kind: "ended" });
				return watch;
			}
			if (context.abortSignal) watch.observeAbort(context.abortSignal);
			if (this.#checkPosition && pollIntervalMs > 0) {
				const checkPosition = this.#checkPosition;
				const poll = () => {
					if (detached || this.#closed || polling || context.abortSignal?.aborted) return;
					polling = true;
					void checkPosition(context)
						.then((pos) => {
							if (detached || this.#closed) return;
							consecutivePollFailures = 0;
							const key = `${pos.cursor.source}:${pos.cursor.revision}`;
							if (key !== lastPositionKey) {
								lastPositionKey = key;
								changed();
							}
						})
						.catch((error) => {
							if (detached || this.#closed || context.abortSignal?.aborted) return;
							consecutivePollFailures++;
							if (consecutivePollFailures >= 5) {
								watch?.end({ kind: "failed", error });
							}
						})
						.finally(() => {
							polling = false;
						});
				};
				pollTimer = setInterval(poll, pollIntervalMs);
				if (typeof pollTimer === "object" && "unref" in pollTimer) pollTimer.unref();
			}
			void refresh();
			return watch;
		} catch (error) {
			detach();
			throw error;
		}
	}
	async observe(
		observer: NativeObserver<ConversationView>,
		options?: ConversationViewOptions,
		context?: Context,
	): Promise<NativeObservation<ConversationView>> {
		const watch = await this.watch(options, context);
		void watch.closed.then((end) => notifyObserver(() => observer.end(end), this.#onError));
		if (!this.#closed && !context?.abortSignal?.aborted) {
			try {
				watch.start(async (call, ctx) => observer.advance(call, ctx));
			} catch (error) {
				await watch.stop();
				throw error;
			}
		}
		return {
			value: watch.value,
			detach: () => {
				void watch.stop();
			},
		};
	}
	close(): void {
		this.#closed = true;
		for (const watch of this.#watches) watch.endAfterDelivery();
		for (const detach of this.#attachments) detach();
	}
}
