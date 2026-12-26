import type { SqliteExecutor } from "@tome/spine/sqlite";

export async function initializeDiscussionAccess(tx: SqliteExecutor) {
	await tx.exec(`
 CREATE TABLE tome_app_chat_limits (
 channel TEXT PRIMARY KEY REFERENCES tome_app_channels(id) ON DELETE CASCADE,
 posting INTEGER NOT NULL, history INTEGER NOT NULL, downloads INTEGER NOT NULL, stop INTEGER NOT NULL
 );
 CREATE TABLE tome_app_notebooks (
 id TEXT PRIMARY KEY, channel TEXT NOT NULL REFERENCES tome_app_channels(id) ON DELETE CASCADE,
 title TEXT NOT NULL, revision INTEGER NOT NULL, access TEXT NOT NULL CHECK(access IN ('private','read','edit')),
 notes TEXT NOT NULL
 );
 CREATE INDEX tome_app_notebooks_by_channel ON tome_app_notebooks(channel);
 `);
	await tx.run(
		"INSERT INTO tome_app_migrations (id,name,applied_at) VALUES (2,'discussion-access',?)",
		new Date().toISOString(),
	);
}

export async function initializeResourceAccess(tx: SqliteExecutor) {
	await tx.exec(`
	CREATE TABLE tome_app_resource_grants (
	member TEXT NOT NULL REFERENCES tome_app_members(id) ON DELETE CASCADE,
	extension TEXT NOT NULL, resource TEXT NOT NULL,
	access TEXT NOT NULL CHECK(access IN ('read','edit')),
	PRIMARY KEY(member,extension,resource)
	);
	`);
	await tx.run(
		"INSERT INTO tome_app_migrations (id,name,applied_at) VALUES (4,'resource-access',?)",
		new Date().toISOString(),
	);
}

export async function initializeResourceBlocks(tx: SqliteExecutor) {
	await tx.exec(`
 DROP VIEW IF EXISTS tome_app_shared_resources;
 ALTER TABLE tome_app_resource_grants RENAME TO prior_resource_grants;
 CREATE TABLE tome_app_resource_grants (
 member TEXT NOT NULL REFERENCES tome_app_members(id) ON DELETE CASCADE,
 channel TEXT NOT NULL REFERENCES tome_app_channels(id) ON DELETE CASCADE,
 extension TEXT NOT NULL, resource TEXT NOT NULL, access TEXT NOT NULL CHECK(access IN ('read','edit','blocked')),
 PRIMARY KEY(channel,member,extension,resource));
 INSERT INTO tome_app_resource_grants SELECT member,channel,extension,resource,access FROM prior_resource_grants;
 DROP TABLE prior_resource_grants;
 `);
	await tx.run("INSERT INTO tome_app_migrations VALUES(12,'resource-blocks',?)", new Date().toISOString());
}

export async function initializeTemporaryMembers(tx: SqliteExecutor) {
	await tx.exec(
		"CREATE TABLE IF NOT EXISTS tome_app_temporary_members(member TEXT PRIMARY KEY REFERENCES tome_app_members(id) ON DELETE CASCADE)",
	);
	await tx.run("INSERT INTO tome_app_migrations VALUES(16,'temporary-guests',?)", new Date().toISOString());
}
