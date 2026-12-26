import type { SqliteExecutor } from "@tome/spine/sqlite";

export async function initializeResourcePolicy(tx: SqliteExecutor) {
	await tx.exec(`
 DROP VIEW IF EXISTS tome_app_shared_files;
 DROP VIEW IF EXISTS tome_app_shared_notes;
 DROP VIEW IF EXISTS tome_app_shared_resources;
 INSERT INTO tome_app_resource_grants(member,channel,extension,resource,access)
 SELECT f.member_id,a.channel_id,'file',a.id,'read' FROM tome_app_file_grants f
 JOIN tome_app_attachments a ON a.id=f.attachment_id WHERE a.channel_id IS NOT NULL;
 INSERT INTO tome_app_resource_grants(member,channel,extension,resource,access)
 SELECT g.member_id,n.channel,':notes',n.id,g.access FROM tome_app_note_grants g
 JOIN tome_app_notebooks n ON n.id=g.group_id WHERE n.access='selected';
 DROP TABLE tome_app_file_grants;
 DROP TABLE tome_app_note_grants;

 CREATE TRIGGER tome_forget_file AFTER DELETE ON tome_app_attachments BEGIN
 DELETE FROM tome_app_resource_grants WHERE extension='file' AND channel=OLD.channel_id AND resource=OLD.id;
 DELETE FROM tome_app_audience WHERE extension='file' AND channel=OLD.channel_id AND resource=OLD.id;
 END;
 CREATE TRIGGER tome_forget_notes AFTER DELETE ON tome_app_notebooks BEGIN
 DELETE FROM tome_app_resource_grants WHERE extension=':notes' AND channel=OLD.channel AND resource=OLD.id;
 END;

 CREATE VIEW tome_app_shared_resources AS
 WITH grants(channel,member,extension,resource,access) AS (
 SELECT channel,member,extension,resource,access FROM tome_app_resource_grants
 UNION ALL SELECT channel,NULL,extension,resource,access FROM tome_app_audience
 UNION ALL SELECT channel,NULL,':notes',id,access FROM tome_app_notebooks WHERE access IN ('read','edit')
 )
 SELECT m.id AS member,g.extension,g.resource,m.session_hash,m.expires,m.channel_id,m.downloads,m.principal,
 CASE WHEN m.role='collaborator' AND min(g.access='edit') THEN 'edit' ELSE 'read' END AS access
 FROM grants g JOIN tome_app_guest_access m ON m.channel_id=g.channel AND (g.member IS NULL OR g.member=m.principal)
 WHERE CASE WHEN g.extension='file' THEN m.downloads ELSE m.notebooks END
 GROUP BY m.id,g.extension,g.resource HAVING max(g.access='blocked')=0;

 CREATE VIEW tome_app_shared_notes AS
 SELECT n.rowid AS position,n.id,n.title,n.notes,n.revision,g.member,g.session_hash,g.expires,g.access
 FROM tome_app_notebooks n JOIN tome_app_shared_resources g
 ON g.channel_id=n.channel AND g.extension=':notes' AND n.id=g.resource WHERE n.access!='private';
 `);
	await tx.run("INSERT INTO tome_app_migrations VALUES(13,'unified-resource-policy',?)", new Date().toISOString());
}

export async function initializeActionGrants(tx: SqliteExecutor) {
	await tx.exec(
		"ALTER TABLE tome_app_resource_grants ADD COLUMN actions TEXT CHECK(actions IS NULL OR (access='edit' AND json_type(actions)='array'))",
	);
	await tx.run("INSERT INTO tome_app_migrations VALUES(15,'resource-actions',?)", new Date().toISOString());
}
