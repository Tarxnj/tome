import { isTimerInterval, raceWithAbort } from "@tome/kit/platform";
import type { AssistantMessage } from "@tome/ai";
import { BACKGROUND_CONTEXT, type Context } from "@tome/kit/context";
import type { JsonValue } from "@tome/kit/json";
import type { ObservationPosition } from "@tome/kit/state";
import { detachOnce, notifyObserver, type NativeObservation, type NativeObserver } from "@tome/kit/observer";
import { NativeWatch, type NativeWatchHandle } from "@tome/kit/watch";
import type { Conversation, ConversationStateSnapshot } from "../runtime/agent-runtime.ts";
import { entryId as parseEntryId, type ConversationId, type EntryId } from "./record-ids.ts";
import type { AgentStreamEvent } from "../stream/agent-stream-events.ts";
import { MAX_SNAPSHOT_ENTRIES } from "./transcript.ts";
import type {
	Cursor,
	EntryQuery,
	EntryRecord,
	StreamProgressRecord,
	ToolProgressPayload,
} from "./conversation-records.ts";

import { compactionMode, type CompactionProgress } from "../observations.ts";
import type { ConversationReadStore } from "../store/conversation-store.ts";

const DEFAULT_VIEW_LIMIT = 50;

async function readWindow(store: ConversationReadStore, query: EntryQuery, limit: number, context: Context) {
	const entries: EntryRecord[] = [];
	let cursor: Cursor | undefined;
	do {
		context.abortSignal?.throwIfAborted();
		const page = await store.scanEntries(query, limit - entries.length, cursor, context);
		if (page.next !== undefined && (page.items.length === 0 || page.next === cursor)) {
			throw new Error("Conversation entry scan did not advance");
		}
		entries.push(...page.items);
		cursor = page.next;
	} while (cursor !== undefined && entries.length < limit);
	return { entries, hasMore: cursor !== undefined };
}

export async function readConversationSnapshot(
	store: ConversationReadStore,
	id: ConversationId,
	snapOpts: { readonly limit?: number; readonly after?: EntryId } | undefined,
	context: Context,
): Promise<ConversationStateSnapshot> {
	const limit = snapOpts?.limit ?? DEFAULT_VIEW_LIMIT;
	if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_SNAPSHOT_ENTRIES) {
		throw new RangeError(`Snapshot limit must be an integer between 1 and ${MAX_SNAPSHOT_ENTRIES}, got ${limit}`);
	}
	if (
		snapOpts?.after !== undefined &&
		(!Number.isSafeInteger(snapOpts.after) || snapOpts.after < 1 || snapOpts.after >= Number.MAX_SAFE_INTEGER)
	) {
		throw new RangeError(`Snapshot after cursor must be a positive safe integer, got ${snapOpts.after}`);
	}
	const after = snapOpts?.after;
	const activeRun = await store.getActiveRun(id, context);
	const [{ entries, hasMore }, usage] = await Promise.all([
		after === undefined
			? readWindow(store, { conversationId: id, order: "descending" }, limit + 1, context)
			: readWindow(
					store,
					{ conversationId: id, minEntryId: parseEntryId(after + 1), order: "ascending" },
					limit,
					context,
				),
		store.getUsage(id, context),
	]);
	const before = after ?? (entries.length > limit ? entries.pop()?.id : undefined);
	if (after === undefined) entries.reverse();
	return {
		conversationId: id,
		entries,
		...(before === undefined ? {} : { before }),
		hasMore: after !== undefined && hasMore,
		...(activeRun === undefined ? {} : { activeRun }),
		usage,
	};
}

/** The active model response and in-flight tools for a conversation. */
export type ConversationLiveState = {
	readonly runId?: string;
	readonly generation?: AssistantMessage;
	readonly thinkingActive?: true;
	/** The attempt that failed and the planned retry time, with no provider error text. */
	readonly retry?: { readonly attempt: number; readonly retryAt: number };
	readonly compaction?: CompactionProgress;
	readonly tools: readonly {
		readonly callId: string;
		readonly parentCallId?: string;
		readonly parentRunId?: string;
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

type LiveTool = ConversationLiveState["tools"][number];
type ToolAddress = Pick<LiveTool, "callId" | "parentCallId" | "parentRunId">;

function toolAddress({ callId, parentCallId, parentRunId }: ToolAddress, runId: string): ToolAddress {
	return parentCallId === undefined ? { callId } : { callId, parentCallId, parentRunId: parentRunId ?? runId };
}

function toolKey({ callId, parentCallId, parentRunId }: ToolAddress): string {
	return JSON.stringify([parentRunId, parentCallId, callId]);
}

function toolOwner(
	tool: Pick<ToolProgressPayload, "parentCallId" | "parentRunId" | "conversationRunId">,
	runId: string,
): string {
	return tool.parentCallId === undefined ? runId : (tool.conversationRunId ?? tool.parentRunId ?? runId);
}

export function visibleProgress({ payload, runId }: StreamProgressRecord, activeRunId: string | undefined): boolean {
	if (payload.kind === "model") return runId === activeRunId;
	return payload.emitProgress !== false && toolOwner(payload, runId) === activeRunId;
}

function mergeConversationLiveState(
	local: ConversationLiveState,
	persisted: readonly StreamProgressRecord[],
	activeRunId?: string,
): ConversationLiveState {
	if (activeRunId === undefined || (persisted.length === 0 && local.runId === activeRunId)) return local;
	const localMatches = local.runId === undefined || local.runId === activeRunId;
	let generation: AssistantMessage | undefined = localMatches ? local.generation : undefined;
	const toolsById = new Map<string, LiveTool>();
	for (const record of persisted) {
		if (!visibleProgress(record, activeRunId)) continue;
		if (record.payload.kind === "model") {
			if (generation === undefined && !(localMatches && local.retry)) {
				generation = structuredClone(record.payload.message);
			}
		} else {
			const address = toolAddress(record.payload, record.runId);
			toolsById.set(toolKey(address), {
				...address,
				name: record.payload.toolName,
				status: "running",
				output: record.payload.output,
			});
		}
	}
	if (localMatches) {
		for (const tool of local.tools) {
			toolsById.set(toolKey(tool), tool);
		}
	}
	return {
		runId: activeRunId,
		...(generation === undefined ? {} : { generation }),
		...(local.compaction && { compaction: local.compaction }),
		...(localMatches && local.thinkingActive && { thinkingActive: true }),
		...(localMatches && local.retry && { retry: local.retry }),
		tools: [...toolsById.values()],
	};
}
/** Select the history window, state namespaces and refresh interval for a view. */
export type ConversationViewOptions = {
	/** Maximum number of entries in a view. Defaults to 50. */
	readonly limit?: number;
	/** Start a tail view at this size and trim back to it after overflow. Defaults to limit. */
	readonly retain?: number;
	readonly namespaces?: readonly string[];
	/** Cross-process storage revision poll interval in milliseconds; set 0 to disable polling. */
	readonly pollIntervalMs?: number;
} & (
	| {
			/** Continue after this ID. Show the first unread page before following the tail on overflow. */
			readonly after?: EntryId;
			readonly startAt?: never;
	  }
	| {
			/** Include this ID on attachment if it fits the window. Later appends always follow the visible tail. */
			readonly startAt: EntryId;
			readonly after?: never;
	  }
);

/** Retains the newest process-local progress so a client can attach during a tool. */
export class ConversationLiveProjection {
	readonly #values = new Map<ConversationId, ConversationLiveState>();
	readonly #compactions = new Map<ConversationId, CompactionProgress>();
	current(id: ConversationId): ConversationLiveState {
		const live = this.#values.get(id) ?? { tools: [] };
		const compaction = this.#compactions.get(id);
		return structuredClone(compaction ? { ...live, compaction } : live);
	}
	accept(event: AgentStreamEvent): void {
		const id = event.conversationId;
		if (event.type === "compaction_start") {
			this.#compactions.set(id, { runId: event.runId, mode: compactionMode(event.reason, event.blocking) });
			return;
		}
		if (event.type === "compaction_retry" || event.type === "compaction_end") {
			const prior = this.#compactions.get(id);
			if (prior?.runId !== event.runId) return;
			if (event.type === "compaction_retry") this.#compactions.set(id, { ...prior, retryAt: event.retryAt });
			else this.#compactions.delete(id);
			return;
		}
		if (!("runId" in event)) return;
		const current = this.#values.get(id) ?? { tools: [] };
		if (event.type === "run_start") {
			if (current.runId !== event.runId) this.#values.set(id, { runId: event.runId, tools: [] });
			return;
		}
		const owner = "callId" in event ? toolOwner(event, event.runId) : event.runId;
		if (current.runId !== undefined && owner !== current.runId) return;
		if (event.type === "run_end") {
			this.#values.delete(id);
			return;
		}
		let next = current;
		if (event.type === "turn_start") next = { runId: event.runId, tools: current.tools };
		if (event.type === "retry_scheduled") {
			next = { runId: event.runId, retry: { attempt: event.attempt, retryAt: event.retryAt }, tools: [] };
		}
		if (event.type === "assistant_event") {
			const frame = event.event;
			next = {
				runId: event.runId,
				tools: current.tools,
				...((frame.type === "thinking_start" || frame.type === "thinking_delta") && { thinkingActive: true }),
				generation: structuredClone(
					"partial" in frame ? frame.partial : frame.type === "done" ? frame.message : frame.error,
				),
			};
		}
		if ("callId" in event) {
			const address = toolAddress(event, event.runId);
			const index = current.tools.findIndex(
				(tool) =>
					tool.callId === address.callId &&
					tool.parentCallId === address.parentCallId &&
					tool.parentRunId === address.parentRunId,
			);
			const tools = [...current.tools];
			const prior = tools[index];
			if (event.type === "tool_start") {
				tools[prior ? index : tools.length] = { ...address, name: event.name, status: "running", output: "" };
			} else if (prior) {
				tools[index] =
					event.type === "tool_progress"
						? { ...prior, status: "running", output: event.output }
						: { ...prior, status: event.type === "tool_end" ? "done" : "parked" };
			}
			next = { ...current, runId: current.runId ?? owner, tools };
		}
		if (next !== current) this.#values.set(event.conversationId, next);
	}
	clear(): void {
		this.#values.clear();
		this.#compactions.clear();
	}
}

type ConversationViewReadResult = Omit<ConversationView, "live"> & {
	readonly persistedProgress?: readonly StreamProgressRecord[];
};

function retainTail(window: Omit<ConversationView, "live">, retain: number, previousBoundary: number | undefined) {
	const drop =
		previousBoundary === undefined || (window.before ?? 0) > previousBoundary
			? window.entries.length - retain
			: window.entries.findLastIndex((entry) => entry.id <= previousBoundary) + 1;
	const before = window.entries[drop - 1]?.id;
	return before === undefined ? window : { ...window, before, entries: window.entries.slice(drop) };
}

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
	#notifyIfEmpty(): void {
		if (this.#attachments.size === 0) this.#onEmpty();
	}

	async watch(
		options: ConversationViewOptions = {},
		context: Context = BACKGROUND_CONTEXT,
	): Promise<NativeWatchHandle<ConversationView>> {
		const pollIntervalMs = options.pollIntervalMs ?? 200;
		if (pollIntervalMs !== 0 && !isTimerInterval(pollIntervalMs)) {
			this.#notifyIfEmpty();
			throw new RangeError(`Invalid view pollIntervalMs: ${pollIntervalMs}`);
		}
		const { startAt, retain } = options;
		if (startAt !== undefined && (options.after !== undefined || !Number.isSafeInteger(startAt) || startAt < 1)) {
			this.#notifyIfEmpty();
			throw new RangeError("Use a positive startAt entry ID without an after cursor");
		}
		if (
			retain !== undefined &&
			(!Number.isSafeInteger(retain) || retain < 1 || retain > (options.limit ?? DEFAULT_VIEW_LIMIT))
		) {
			this.#notifyIfEmpty();
			throw new RangeError("View retain must be a positive integer no greater than limit");
		}
		const snapshotOptions: ConversationViewOptions = {
			...(options.limit === undefined ? {} : { limit: options.limit }),
			...(options.after === undefined ? {} : { after: options.after }),
			...(options.namespaces === undefined ? {} : { namespaces: [...options.namespaces] }),
		};
		const { after: reconnectAfter, ...tailOptions } = snapshotOptions;
		let followTail = reconnectAfter === undefined;
		const tailSize = retain ?? (startAt === undefined ? undefined : (options.limit ?? DEFAULT_VIEW_LIMIT));
		let tailBoundary = startAt === undefined ? undefined : startAt - 1;

		if (context.abortSignal?.aborted) {
			this.#notifyIfEmpty();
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
			const { persistedProgress, ...snapshot } = await this.#read(
				followTail ? tailOptions : snapshotOptions,
				context,
			);
			const base = followTail && tailSize !== undefined ? retainTail(snapshot, tailSize, tailBoundary) : snapshot;
			if (followTail) {
				tailBoundary = base.before ?? 0;
			} else if (base.hasMore) {
				followTail = true;
				dirty = true;
			}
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
		let detachStream: (() => void) | undefined;
		let detachCommits: (() => void) | undefined;
		const detach = () => {
			if (detached) return;
			detached = true;
			if (pollTimer !== undefined) {
				clearInterval(pollTimer);
				pollTimer = undefined;
			}
			this.#attachments.delete(detach);
			if (watch) this.#watches.delete(watch);
			try {
				try {
					detachStream?.();
				} finally {
					detachCommits?.();
				}
			} finally {
				this.#notifyIfEmpty();
			}
		};
		try {
			detachStream = this.#conversation.subscribe(changed);
			if (!this.#closed) detachCommits = this.#subscribeCommits?.(changed);
			if (this.#closed) detach();
			else this.#attachments.add(detach);
			const value = await raceWithAbort(read(), context.abortSignal);
			context.abortSignal?.throwIfAborted();
			delivered = JSON.stringify(value);
			watch = new NativeWatch(value, detach, this.#onError, undefined, true);
			if (this.#closed) {
				watch.end({ kind: "ended" });
				return watch;
			}
			this.#watches.add(watch);
			if (context.abortSignal) watch.observeAbort(context.abortSignal);
			if (this.#checkPosition && pollIntervalMs > 0) {
				const checkPosition = this.#checkPosition;
				const poll = async () => {
					if (detached || this.#closed || polling || context.abortSignal?.aborted) return;
					polling = true;
					try {
						const pos = await checkPosition(context);
						if (detached || this.#closed) return;
						consecutivePollFailures = 0;
						const key = `${pos.cursor.source}:${pos.cursor.revision}`;
						if (key !== lastPositionKey) {
							lastPositionKey = key;
							changed();
						}
					} catch (error) {
						if (detached || this.#closed || context.abortSignal?.aborted) return;
						if (++consecutivePollFailures >= 5) watch?.end({ kind: "failed", error });
					} finally {
						polling = false;
					}
				};
				pollTimer = setInterval(() => void poll(), pollIntervalMs);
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
		const detach = detachOnce(() => void watch.stop());
		void watch.closed.then((end) => {
			detach();
			notifyObserver(() => observer.end(end), this.#onError);
		});
		if (!this.#closed && !context?.abortSignal?.aborted) {
			watch.start(async (call, ctx) => observer.advance(call, ctx));
		}
		return { value: watch.value, detach };
	}
	close(): void {
		this.#closed = true;
		for (const watch of this.#watches) watch.endAfterDelivery();
		for (const detach of this.#attachments) detach();
	}
}
