import { openNodeSqliteDatabase, type NodeSqliteDatabaseOptions } from "@tome/spine/sqlite/node";
import { SqliteConversationStore, type SqliteStoreOptions } from "./conversation-store.ts";

export async function openNodeSqliteStore(
	path: string,
	options: NodeSqliteDatabaseOptions & SqliteStoreOptions = {},
): Promise<SqliteConversationStore> {
	const db = await openNodeSqliteDatabase(path, options);
	try {
		return await SqliteConversationStore.open(db, {
			...options,
			readOnly: db.readOnly,
			ownsDb: options.ownsDb ?? true,
		});
	} catch (error) {
		if (options.ownsDb === false) {
			await db.close().catch(() => process.emitWarning("Failed to close SQLite after store setup failed."));
		}
		throw error;
	}
}
