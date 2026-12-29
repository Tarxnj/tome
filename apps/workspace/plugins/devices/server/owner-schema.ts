import type { SqliteExecutor } from "@tome/kit/sqlite";

export async function initializeOwners(tx: SqliteExecutor) {
	await tx.exec(`CREATE TABLE IF NOT EXISTS tome_app_workspace_owners (
		id TEXT PRIMARY KEY,name TEXT NOT NULL COLLATE NOCASE UNIQUE,
		key_hash TEXT UNIQUE, route TEXT UNIQUE, last_origin TEXT, created_at TEXT NOT NULL,
		CHECK((key_hash IS NULL)=(route IS NULL))
	);
 CREATE TABLE IF NOT EXISTS tome_app_owner_epoch (id INTEGER PRIMARY KEY CHECK(id=1),route TEXT NOT NULL);`);
	await tx.run("INSERT INTO tome_app_migrations VALUES(32,'workspace-owners',?)", new Date().toISOString());
}
