import type { SqliteExecutor } from "@tome/kit/sqlite";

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

export async function initializeDocuments(tx: SqliteExecutor) {
	await tx.exec(`CREATE TABLE IF NOT EXISTS tome_app_documents (
		id TEXT PRIMARY KEY, notebook TEXT NOT NULL REFERENCES tome_app_notebooks(id) ON DELETE CASCADE,
		title TEXT NOT NULL, agent TEXT NOT NULL CHECK(agent IN ('none','read','edit','helpers-read','helpers-edit')), text TEXT NOT NULL,
		version INTEGER NOT NULL, token TEXT NOT NULL, author TEXT NOT NULL, updated_at INTEGER NOT NULL
	);
	CREATE INDEX IF NOT EXISTS tome_documents_by_group ON tome_app_documents(notebook);
	CREATE TABLE IF NOT EXISTS tome_app_document_updates (
		document TEXT NOT NULL REFERENCES tome_app_documents(id) ON DELETE CASCADE,
		version INTEGER NOT NULL, base_token TEXT NOT NULL, client TEXT NOT NULL, batch TEXT NOT NULL, changes TEXT NOT NULL,
		PRIMARY KEY (document,version)
	) WITHOUT ROWID;`);
	await tx.run("INSERT INTO tome_app_migrations VALUES(21,'live-documents',?)", new Date().toISOString());
}

export async function initializeBoards(tx: SqliteExecutor) {
	if (!(await tx.get("SELECT 1 FROM pragma_table_info('tome_app_documents') WHERE name='kind'"))) {
		await tx.exec(
			"ALTER TABLE tome_app_documents ADD COLUMN kind TEXT NOT NULL DEFAULT 'text' CHECK(kind IN ('text','board'))",
		);
	}
	await tx.exec(`CREATE TABLE IF NOT EXISTS tome_app_board_items (
  ordinal INTEGER PRIMARY KEY, document TEXT NOT NULL REFERENCES tome_app_documents(id) ON DELETE CASCADE,
  id TEXT NOT NULL, version INTEGER NOT NULL, shape TEXT, by_agent INTEGER NOT NULL, points INTEGER NOT NULL, letters INTEGER NOT NULL,
  UNIQUE(document,id)
 );
 CREATE INDEX IF NOT EXISTS tome_board_item_versions ON tome_app_board_items(document,version);
 CREATE TABLE IF NOT EXISTS tome_app_board_receipts (
  document TEXT NOT NULL REFERENCES tome_app_documents(id) ON DELETE CASCADE,
  request TEXT NOT NULL, checksum TEXT NOT NULL, version INTEGER NOT NULL,
  PRIMARY KEY(document,request)
 ) WITHOUT ROWID;`);
	await tx.run("INSERT INTO tome_app_migrations VALUES(42,'drawing-boards',?)", new Date().toISOString());
}
