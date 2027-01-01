import { HttpError } from "@tome/kit/http";
import type { SqliteExecutor } from "@tome/kit/sqlite";

export async function pairedDevice(tx: SqliteExecutor, id: string) {
	const device = await tx.get<{ administration: number; owner_id: string | null }>(
		"SELECT administration,owner_id FROM tome_app_devices WHERE id=? AND expires>? AND pending_until IS NULL",
		id,
		Date.now(),
	);
	if (!device) throw new HttpError(403, "Pair this device again.");
	return device;
}

export async function initializeOwners(tx: SqliteExecutor) {
	await tx.exec(`CREATE TABLE IF NOT EXISTS tome_app_workspace_owners (
		id TEXT PRIMARY KEY,name TEXT NOT NULL COLLATE NOCASE UNIQUE,
		key_hash TEXT UNIQUE, route TEXT UNIQUE, last_origin TEXT, created_at TEXT NOT NULL,
		CHECK((key_hash IS NULL)=(route IS NULL))
	);
 CREATE TABLE IF NOT EXISTS tome_app_owner_epoch (id INTEGER PRIMARY KEY CHECK(id=1),route TEXT NOT NULL);`);
	await tx.run("INSERT INTO tome_app_migrations VALUES(32,'workspace-owners',?)", new Date().toISOString());
}

export async function initializeOwnerSessions(tx: SqliteExecutor) {
	if (!(await tx.get("SELECT 1 FROM pragma_table_info('tome_app_workspace_owners') WHERE name='workspace'")))
		await tx.exec(
			"ALTER TABLE tome_app_workspace_owners ADD COLUMN workspace TEXT NOT NULL DEFAULT 'separate' CHECK (workspace IN ('separate','shared'))",
		);
	if (!(await tx.get("SELECT 1 FROM pragma_table_info('tome_app_devices') WHERE name='owner_id'")))
		await tx.exec(
			"ALTER TABLE tome_app_devices ADD COLUMN owner_id TEXT REFERENCES tome_app_workspace_owners(id) ON DELETE CASCADE",
		);
	await tx.exec(
		"CREATE INDEX IF NOT EXISTS tome_devices_by_owner ON tome_app_devices(owner_id) WHERE owner_id IS NOT NULL",
	);
	await tx.run("INSERT INTO tome_app_migrations VALUES(40,'owner-sessions',?)", new Date().toISOString());
}
