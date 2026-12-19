import type { SqliteExecutor } from "@tome/core/sqlite";

export async function initializeNoteGrants(tx: SqliteExecutor) {
	await tx.exec(`
 ALTER TABLE tome_app_notebooks RENAME TO tome_app_notebooks_v2;
 CREATE TABLE tome_app_notebooks (
 id TEXT PRIMARY KEY, channel TEXT NOT NULL REFERENCES tome_app_channels(id) ON DELETE CASCADE,
 title TEXT NOT NULL, revision INTEGER NOT NULL, access TEXT NOT NULL CHECK(access IN ('private','read','edit','selected')),
 notes TEXT NOT NULL
 );
 INSERT INTO tome_app_notebooks SELECT * FROM tome_app_notebooks_v2 ORDER BY rowid;
 DROP TABLE tome_app_notebooks_v2;
 CREATE INDEX tome_app_notebooks_by_channel ON tome_app_notebooks(channel);
 CREATE TABLE tome_app_note_grants (
 group_id TEXT NOT NULL REFERENCES tome_app_notebooks(id) ON DELETE CASCADE,
 member_id TEXT NOT NULL REFERENCES tome_app_members(id) ON DELETE CASCADE,
 access TEXT NOT NULL CHECK(access IN ('read','edit')),
 PRIMARY KEY(group_id,member_id)
 );
 `);
	await tx.run(
		"INSERT INTO tome_app_migrations (id,name,applied_at) VALUES (3,'note-grants',?)",
		new Date().toISOString(),
	);
}
