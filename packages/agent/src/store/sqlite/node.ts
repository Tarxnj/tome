import { openNodeSqliteDatabase, type NodeSqliteDatabaseOptions } from "@tome/spine/sqlite/node";
import { SqliteConversationStore, type SqliteStoreOptions } from "./conversation-store.ts";

/** Open and own a standalone connection. Use SqliteConversationStore.open(db) to share one. */
export async function openNodeSqliteStore(
	path: string,
	options: NodeSqliteDatabaseOptions & Omit<SqliteStoreOptions, "ownsDb"> = {},
): Promise<SqliteConversationStore> {
	const settings = { ...options };
	const db = await openNodeSqliteDatabase(path, settings);
	return SqliteConversationStore.open(db, { ...settings, readOnly: db.readOnly, ownsDb: true });
}
