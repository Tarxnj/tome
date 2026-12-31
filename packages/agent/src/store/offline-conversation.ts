import { Type, type Static } from "typebox";
import {
	openSessionHistory,
	type SessionHistory,
	type SessionHistoryCommit,
	type SessionHistoryCommitId,
	type SessionHistoryOptions,
	type SqliteDatabase,
} from "@tome/kit/sqlite";
import { conversationId, type ConversationId } from "../conversations/record-ids.ts";
import {
	computeArchiveChecksum,
	exportConversationStore,
	importConversationStore,
	parseStoreArchive,
	serializeStoreArchive,
	validatedImportOrder,
} from "./archive.ts";
import { requireStored } from "./require-stored.ts";
import type { ConversationStore } from "./conversation-store.ts";

const copySchema = Type.Object(
	{
		conversationId: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
		archive: Type.String({ minLength: 1 }),
	},
	{ additionalProperties: false },
);

/** Portable archive for a single selected conversation and its ancestors. */
export type ConversationCopy = Static<typeof copySchema>;
export type ConversationHistoryOptions = Omit<SessionHistoryOptions<typeof copySchema>, "value" | "validate">;
export interface ConversationHistory extends Omit<SessionHistory<ConversationCopy>, "append" | "branch"> {
	save(
		store: ConversationStore,
		selected: ConversationId,
		edit: { expected: SessionHistoryCommitId | null; id?: string },
	): Promise<SessionHistoryCommit<ConversationCopy>>;
	restore(store: ConversationStore, id: SessionHistoryCommitId): Promise<ConversationId>;
}

async function inspect(copy: ConversationCopy) {
	const archive = parseStoreArchive(copy.archive);
	const ordered = validatedImportOrder(archive.conversations);
	const included = new Map(ordered.map((item) => [item.conversation.id, item.conversation]));
	let current: ConversationId | undefined = conversationId(copy.conversationId);
	while (current !== undefined) {
		const row = included.get(current);
		if (!row) throw new Error("Incomplete conversation history");
		included.delete(current);
		current = row.parentId;
	}
	if (included.size) throw new Error("Unexpected conversation in history");
	if ((await computeArchiveChecksum(archive.conversations)) !== archive.checksum)
		throw new Error("Conversation history checksum mismatch");
	return archive;
}

/** Move idle transcript copies, preserving competing edits for review. Does not enqueue runs or replay tools. */
export async function openConversationHistory(
	db: SqliteDatabase,
	options: ConversationHistoryOptions,
): Promise<ConversationHistory> {
	const {
		append,
		branch: _branch,
		...history
	} = await openSessionHistory(db, {
		...options,
		value: copySchema,
		validate: async (copy) => {
			await inspect(copy);
		},
	});
	return {
		...history,
		async save(source, selected, edit) {
			if (!source.transaction) throw new Error("Saving a conversation history requires a transactional store");
			const id = conversationId(selected);
			const captured = { ...edit };
			const value = await source.transaction(async ({ store }) => {
				if (!(await store.getConversation(id))) throw new Error("Missing conversation");
				// The history commit owns its timestamp. A retry of identical work must reproduce the same bytes.
				const archive = await exportConversationStore(store, { conversationIds: [id], now: () => 0 });
				for (const item of archive.conversations)
					if (await store.getActiveRun(item.conversation.id))
						throw new Error("Wait for the conversation to become idle before saving a copy");
				return { conversationId: id, archive: serializeStoreArchive(archive) };
			});
			return append({ ...captured, value });
		},
		async restore(target, id) {
			if (!target.transaction) throw new Error("Restoring a conversation history requires a transactional store");
			const commit = await history.get(id);
			if (!commit) throw new Error("Missing conversation history");
			const archive = await inspect(commit.value);
			return target.transaction(async ({ store }) => {
				const result = await importConversationStore(store, archive);
				return requireStored(result.idMap[commit.value.conversationId], "restored conversation");
			});
		},
	};
}
