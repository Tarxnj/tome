import { BACKGROUND_CONTEXT, type Context } from "@tome/spine/context";
import type { DurableEngine, TaskTree, TaskGraph, TaskNode } from "@tome/core/engine";
import {
	watchSnapshots,
	type ObservationFrame,
	type SnapshotWatchOptions,
	type SnapshotSource,
} from "@tome/spine/state";
import type { NativeWatchHandle } from "@tome/spine/watch";
import type { DocumentIdentity, DocumentQuery } from "./documents/document-contracts.ts";
import { documentKey, matchesDocument } from "./documents/document-records.ts";
import { withPending, includePending, type ObservedDocument } from "./documents/pending-writes.ts";
import type { ConversationStore } from "./store/conversation-store.ts";
import { conversationId as parseConversationId, type ConversationId } from "./conversations/record-ids.ts";
import { CONTEXT_COMPACTION_ID } from "./execution/workflow-steps.ts";
import type { CompactionReason } from "./agents/agent-options.ts";
import { isBuiltinWorkflow } from "./runtime/workflow-registration.ts";

/** The owned run tree and its conversation associations. */
export type TaskTreeView = TaskTree & {
	/** Associations from the known tome workflow protocol; custom inputs are not interpreted. */
	readonly conversations: readonly { readonly runId: string; readonly conversationId: ConversationId }[];
};

export type { ObservedDocument };
/** Choose how to resume observation and whether to include uncommitted local edits. */
export type DocumentWatchOptions = SnapshotWatchOptions & { readonly includePending?: boolean };

/** Subscribe to snapshots of one identity, including absence. */
export async function watchDocument(
	store: ConversationStore,
	identity: DocumentIdentity,
	options?: DocumentWatchOptions,
	context: Context = BACKGROUND_CONTEXT,
): Promise<NativeWatchHandle<ObservationFrame<ObservedDocument | undefined>>> {
	if (!store.observationSource) throw new Error("Store does not support committed document observation");
	identity = structuredClone(identity);
	const source = store.observationSource(async (read) => {
		if (!read.documents) throw new Error("Store does not support documents");
		return read.documents.snapshot(identity);
	});
	const storage = store.documents;
	if (!options?.includePending || !storage) return watchSnapshots(source, options, context);
	const key = documentKey(identity);
	return watchSnapshots(
		includePending(
			storage,
			source,
			(record) => documentKey(record.identity) === key,
			(record) => record && withPending(storage, record),
		),
		options,
		context,
	);
}

/** Receive updated snapshots for a document query. */
export async function watchDocuments(
	store: ConversationStore,
	query: DocumentQuery = {},
	options?: DocumentWatchOptions,
	context: Context = BACKGROUND_CONTEXT,
): Promise<NativeWatchHandle<ObservationFrame<readonly ObservedDocument[]>>> {
	if (!store.observationSource) throw new Error("Store does not support committed document observation");
	query = structuredClone(query);
	const source = store.observationSource(async (read) => {
		if (!read.documents) throw new Error("Store does not support documents");
		return read.documents.scan(query);
	});
	const storage = store.documents;
	if (!options?.includePending || !storage) return watchSnapshots(source, options, context);
	return watchSnapshots(
		includePending(
			storage,
			source,
			(record) => matchesDocument(record, query),
			(records) => records.map((record) => withPending(storage, record)),
		),
		options,
		context,
	);
}

function associations(nodes: TaskGraph["nodes"] | readonly TaskNode[]) {
	const conversations: TaskTreeView["conversations"][number][] = [];
	for (const node of nodes) {
		if (!isBuiltinWorkflow(node.workflow)) continue;
		const input = "input" in node ? node.input : node;
		if (input === null || typeof input !== "object" || Array.isArray(input) || !("conversationId" in input)) continue;
		const id = input.conversationId;
		if (typeof id === "number" && Number.isSafeInteger(id) && id > 0)
			conversations.push({ runId: node.runId, conversationId: parseConversationId(id) });
	}
	return conversations;
}

function project<T, R>(source: SnapshotSource<T>, view: (value: T) => R): SnapshotSource<R> {
	return {
		...(source.subscribe ? { subscribe: source.subscribe.bind(source) } : {}),
		...(source.position ? { position: source.position.bind(source) } : {}),
		async read(ctx) {
			const snapshot = await source.read(ctx);
			return { ...snapshot, value: view(snapshot.value) };
		},
	};
}

/** Observe a run and its owned descendants with their known conversations. */
export async function watchTaskTree(
	engine: DurableEngine,
	rootRunId: string,
	options?: SnapshotWatchOptions,
	context: Context = BACKGROUND_CONTEXT,
): Promise<NativeWatchHandle<ObservationFrame<TaskTreeView>>> {
	if (!engine.taskTreeSource) throw new Error("Engine does not support committed task-tree observation");
	return watchSnapshots(
		project(engine.taskTreeSource(rootRunId), (tree) => ({ ...tree, conversations: associations(tree.nodes) })),
		options,
		context,
	);
}

/** Active work across this engine. Task inputs and outputs stay on the engine side. */
export type TaskGraphView = {
	readonly rootRunIds: TaskGraph["rootRunIds"];
	readonly nodes: readonly Pick<
		TaskNode,
		"runId" | "workflow" | "status" | "blocked" | "parentRunId" | "parentClosePolicy"
	>[];
	readonly conversations: TaskTreeView["conversations"];
};

function activeTasks(engine: DurableEngine): SnapshotSource<TaskGraphView> {
	if (!engine.taskGraphSource) throw new Error("Engine does not support active task observation");
	return project(engine.taskGraphSource(), ({ rootRunIds, nodes }) => ({
		rootRunIds,
		nodes: nodes.map(({ runId, workflow, status, blocked, parentRunId, parentClosePolicy }) => ({
			runId,
			workflow,
			status,
			blocked,
			...(parentRunId !== undefined ? { parentRunId } : {}),
			...(parentClosePolicy ? { parentClosePolicy } : {}),
		})),
		conversations: associations(nodes),
	}));
}
/** Read all live runs without allocating a subscription. */
export async function readTaskGraph(
	engine: DurableEngine,
	context: Context = BACKGROUND_CONTEXT,
): Promise<TaskGraphView> {
	return (await activeTasks(engine).read(context)).value;
}
/** Independent of the model turn. Background summaries can outlive the initiating reply. */
export type CompactionProgress = {
	readonly runId: string;
	readonly mode: "manual" | "blocking" | "background";
	/** Time of a scheduled summary retry in Unix milliseconds. */
	readonly retryAt?: number;
};

/** Derive the interaction mode from the request, including during recovery. */
export function compactionMode(reason: CompactionReason, blocking: boolean): CompactionProgress["mode"] {
	return reason === "manual" ? "manual" : blocking ? "blocking" : "background";
}

/** Restore summaries that may have already sent their start event, without disclosing task inputs. */
export async function readActiveCompactions(
	engine: DurableEngine,
	context: Context = BACKGROUND_CONTEXT,
): Promise<readonly (CompactionProgress & { readonly conversationId: ConversationId })[]> {
	if (!engine.taskTreeSource) throw new Error("Engine does not support committed task-tree observation");
	const graph = await readTaskGraph(engine, context);
	const found: (CompactionProgress & { conversationId: ConversationId })[] = [];
	// An admitted summary owns the conversation ahead of others waiting for its slot.
	const candidates = graph.nodes.filter((node) => node.workflow === CONTEXT_COMPACTION_ID);
	candidates.sort((a, b) => Number(a.status === "queued") - Number(b.status === "queued"));
	for (const { runId } of candidates) {
		const tree = (await engine.taskTreeSource(runId).read(context)).value;
		const node = tree.nodes.find((task) => task.runId === runId);
		if (!node || node.outcome || node.workflow !== CONTEXT_COMPACTION_ID) continue;
		const input = node.input;
		if (!input || typeof input !== "object" || Array.isArray(input) || !("reason" in input) || !("blocking" in input))
			continue;
		const { reason, blocking } = input;
		if ((reason !== "manual" && reason !== "threshold" && reason !== "overflow") || typeof blocking !== "boolean")
			continue;
		const association = associations([node])[0];
		if (!association) continue;
		const retry = node.blocked.find((wait) => wait.kind === "sleep");
		found.push({ ...association, mode: compactionMode(reason, blocking), ...(retry && { retryAt: retry.until }) });
	}
	return found;
}

/** Follow active roots and their wait conditions across conversations. */
export function watchTaskGraph(
	engine: DurableEngine,
	options?: SnapshotWatchOptions,
	context: Context = BACKGROUND_CONTEXT,
): Promise<NativeWatchHandle<ObservationFrame<TaskGraphView>>> {
	return watchSnapshots(activeTasks(engine), options, context);
}

export {
	parseObservationCursor,
	type ObservationCursor,
	type ObservationFrame,
	type SnapshotWatchOptions,
} from "@tome/spine/state";
export type { TaskTree, TaskNode, TaskBlockedReason } from "@tome/core/engine";
