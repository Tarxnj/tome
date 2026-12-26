import { defineEngineFactory } from "@tome/core/engine";
import type { SqliteDatabase } from "@tome/spine/sqlite";
import { type NodeSqliteDatabaseOptions, openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { SqliteDurableEngine } from "./sqlite-engine.ts";
import type { SqliteEngineOptions } from "./engine-api.ts";

export type NodeSqliteEngineOptions = NodeSqliteDatabaseOptions & Omit<SqliteEngineOptions, "ownsDb">;

export async function openNodeSqliteEngine(
	path: string,
	options: NodeSqliteEngineOptions = {},
): Promise<SqliteDurableEngine> {
	const db = await openNodeSqliteDatabase(path, options);
	try {
		return await SqliteDurableEngine.open(db, {
			...options,
			readOnly: db.readOnly,
			ownsDb: true,
		});
	} catch (error) {
		try {
			await db.close();
		} catch {
			process.emitWarning("Failed to close SQLite after setup failed.");
		}
		throw error;
	}
}

export type SqliteEngineFactoryOptions =
	| ({ readonly path: string; readonly db?: never } & NodeSqliteEngineOptions)
	| ({ readonly db: SqliteDatabase; readonly path?: never } & Omit<SqliteEngineOptions, "ownsDb">);

export const sqliteEngineFactory = defineEngineFactory<SqliteEngineFactoryOptions, SqliteDurableEngine>({
	name: "@tome/engine-sqlite",
	create({ db, path, ...settings }) {
		if (db !== undefined) {
			if (path !== undefined) throw new Error("Choose either a SQLite database or a path.");
			return SqliteDurableEngine.open(db, { ...settings, ownsDb: false });
		}
		return openNodeSqliteEngine(path, settings);
	},
});
