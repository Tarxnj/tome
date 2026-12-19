import { BACKGROUND_CONTEXT, type Context } from "@tome/core/context";
import type { DurableEngine, TaskTree } from "@tome/core/engine";
import { watchSnapshots, type ObservationFrame, type SnapshotWatchOptions } from "@tome/core/observation";
import type { NativeWatchHandle } from "@tome/core/watch";
import type { DocumentIdentity, DocumentQuery } from "./documents/document-contracts.ts";
import { documentKey, matchesDocument } from "./documents/document-records.ts";
import { withPending, includePending, type ObservedDocument } from "./documents/pending-writes.ts";
import type { ConversationStore } from "./store/conversation-store.ts";
import { conversationId as parseConversationId, type ConversationId } from "./conversations/record-ids.ts";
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

/** Observe a run and its owned descendants with their known conversations. */
export async function watchTaskTree(
	engine: DurableEngine,
	rootRunId: string,
	options?: SnapshotWatchOptions,
	context: Context = BACKGROUND_CONTEXT,
): Promise<NativeWatchHandle<ObservationFrame<TaskTreeView>>> {
	if (!engine.taskTreeSource) throw new Error("Engine does not support committed task-tree observation");
	const source = engine.taskTreeSource(rootRunId);
	return watchSnapshots(
		{
			...(source.subscribe ? { subscribe: source.subscribe.bind(source) } : {}),
			...(source.position ? { position: source.position.bind(source) } : {}),
			read: async (ctx) => {
				const snapshot = await source.read(ctx);
				const conversations: TaskTreeView["conversations"][number][] = [];
				for (const node of snapshot.value.nodes) {
					if (!isBuiltinWorkflow(node.workflow)) continue;
					const input = node.input;
					if (input === null || typeof input !== "object" || Array.isArray(input) || !("conversationId" in input))
						continue;
					const id = input.conversationId;
					if (typeof id === "number" && Number.isSafeInteger(id) && id > 0)
						conversations.push({ runId: node.runId, conversationId: parseConversationId(id) });
				}
				return { ...snapshot, value: { ...snapshot.value, conversations } };
			},
		},
		options,
		context,
	);
}

export {
	parseObservationCursor,
	type ObservationCursor,
	type ObservationFrame,
	type SnapshotWatchOptions,
} from "@tome/core/observation";
export type { TaskTree, TaskNode, TaskBlockedReason } from "@tome/core/engine";
