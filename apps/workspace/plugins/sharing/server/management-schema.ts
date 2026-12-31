import type { SqliteExecutor } from "@tome/kit/sqlite";
import { invitationLinks } from "@tome/kit/auth/node";
import { roleAssignments } from "@tome/kit/permissions";

export const defaultSessionLifetimeMs = 7 * 86_400_000;
export const invitationStore = invitationLinks("tome_app_invitation_tokens");
export const assignmentStore = roleAssignments("tome_app_roles");

export async function initializeSharingManagement(tx: SqliteExecutor) {
	await tx.exec(`${invitationStore.schema}
	${assignmentStore.schema}
	CREATE TABLE IF NOT EXISTS tome_app_sharing_groups(
	 id TEXT PRIMARY KEY, channel TEXT NOT NULL REFERENCES tome_app_channels(id) ON DELETE CASCADE,
	 resource TEXT NOT NULL, created_by TEXT NOT NULL, name TEXT NOT NULL COLLATE NOCASE, revision INTEGER NOT NULL DEFAULT 1,
	 UNIQUE(resource,name));
	CREATE TABLE IF NOT EXISTS tome_app_sharing_group_members(
	 group_id TEXT NOT NULL REFERENCES tome_app_sharing_groups(id) ON DELETE CASCADE,
	 member TEXT NOT NULL REFERENCES tome_app_members(id) ON DELETE CASCADE, source TEXT NOT NULL,
	 PRIMARY KEY(group_id,member,source));
	CREATE INDEX IF NOT EXISTS tome_app_groups_by_member ON tome_app_sharing_group_members(member,group_id);
	CREATE TABLE IF NOT EXISTS tome_app_invitations(
	 id TEXT PRIMARY KEY REFERENCES tome_app_invitation_tokens(id) ON DELETE CASCADE,
	 channel TEXT NOT NULL REFERENCES tome_app_channels(id) ON DELETE CASCADE,
	 name TEXT NOT NULL, role TEXT NOT NULL, access_role TEXT,
	 resource TEXT NOT NULL, group_id TEXT REFERENCES tome_app_sharing_groups(id) ON DELETE SET NULL,
	 created_by TEXT NOT NULL, session_lifetime INTEGER NOT NULL, temporary INTEGER NOT NULL DEFAULT 0, withdrawn INTEGER NOT NULL DEFAULT 0);
	CREATE TABLE IF NOT EXISTS tome_app_sharing_audit(
	 id INTEGER PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL,
	 outcome TEXT NOT NULL CHECK(outcome IN ('allowed','denied')), target TEXT NOT NULL, subject TEXT, at TEXT NOT NULL);
	CREATE TABLE IF NOT EXISTS tome_app_role_permissions(role TEXT NOT NULL, permission TEXT NOT NULL, PRIMARY KEY(role,permission));
	`);
	if (!(await tx.get("SELECT 1 FROM pragma_table_info('tome_app_members') WHERE name='invitation_id'")))
		await tx.exec(`ALTER TABLE tome_app_members ADD COLUMN invitation_id TEXT REFERENCES tome_app_invitations(id) ON DELETE SET NULL;
	ALTER TABLE tome_app_members ADD COLUMN direct INTEGER NOT NULL DEFAULT 1;
	ALTER TABLE tome_app_members ADD COLUMN read_only INTEGER NOT NULL DEFAULT 0;
	ALTER TABLE tome_app_members ADD COLUMN resource_extension TEXT;
	ALTER TABLE tome_app_members ADD COLUMN resource_id TEXT;
	`);
	// Keep pre-upgrade links single-use, with their original deadlines and permissions.
	await tx.exec(`INSERT INTO tome_app_invitation_tokens(id,token_hash,expires,max_uses)
		SELECT id,invite_hash,expires,1 FROM tome_app_members WHERE invite_hash IS NOT NULL AND session_hash IS NULL;
	INSERT INTO tome_app_invitations(id,channel,name,role,resource,created_by,session_lifetime,temporary)
		SELECT id,channel_id,name,role,'conversation:'||channel_id,'owner',${defaultSessionLifetimeMs},
		EXISTS(SELECT 1 FROM tome_app_temporary_members WHERE member=m.id)
		FROM tome_app_members m WHERE invite_hash IS NOT NULL AND session_hash IS NULL;
	UPDATE tome_app_members SET invitation_id=id,invite_hash=NULL WHERE invite_hash IS NOT NULL AND session_hash IS NULL;`);
	await tx.exec(`DROP VIEW IF EXISTS tome_app_shared_notes;
	DROP VIEW IF EXISTS tome_app_shared_resources;
	DROP VIEW IF EXISTS tome_app_guest_access;
	DROP VIEW IF EXISTS tome_app_inherited;
	DROP VIEW IF EXISTS tome_app_scoped_access;
	DROP VIEW IF EXISTS tome_app_member_roles;
	CREATE TRIGGER IF NOT EXISTS tome_forget_member_roles AFTER DELETE ON tome_app_members BEGIN
	 DELETE FROM tome_app_roles WHERE subject_kind='member' AND subject=OLD.id;
	 UPDATE tome_app_invitation_tokens SET revoked=1 WHERE id=OLD.id;
	END;
	CREATE TRIGGER IF NOT EXISTS tome_forget_team BEFORE DELETE ON tome_app_sharing_groups BEGIN
	 DELETE FROM tome_app_roles WHERE subject_kind='group' AND subject=OLD.id;
	 UPDATE tome_app_invitation_tokens SET revoked=1 WHERE id IN (SELECT id FROM tome_app_invitations WHERE group_id=OLD.id);
	END;
	CREATE TRIGGER IF NOT EXISTS tome_forget_invitation AFTER DELETE ON tome_app_invitations BEGIN
	 DELETE FROM tome_app_invitation_tokens WHERE id=OLD.id;
	END;
	CREATE TRIGGER IF NOT EXISTS tome_forget_channel_roles AFTER DELETE ON tome_app_channels BEGIN
	 DELETE FROM tome_app_roles WHERE resource='conversation:'||OLD.id OR
	 CASE WHEN json_valid(resource) THEN json_extract(resource,'$[0]')=OLD.id ELSE 0 END;
	END;
	CREATE TRIGGER IF NOT EXISTS tome_forget_project_roles AFTER DELETE ON tome_app_agents BEGIN
	 DELETE FROM tome_app_roles WHERE resource='project:'||OLD.id;
	END;
	CREATE TRIGGER IF NOT EXISTS tome_forget_item_roles AFTER DELETE ON tome_app_attachments BEGIN
	 DELETE FROM tome_app_roles WHERE resource=json_array(OLD.channel_id,'file',OLD.id);
	END;

	CREATE VIEW tome_app_member_roles AS
	WITH assignments AS (
	 SELECT r.resource,CASE WHEN r.subject_kind='member' THEN r.subject ELSE gm.member END AS member,
	 r.role IS NULL AS blocked,p.permission
	 FROM tome_app_roles r LEFT JOIN tome_app_sharing_group_members gm ON r.subject_kind='group' AND gm.group_id=r.subject
	 LEFT JOIN tome_app_role_permissions p ON p.role=r.role WHERE r.workspace='workspace'
	)
	SELECT resource,member,max(blocked) AS blocked,
	max(permission='discussion.read') AS discussion,max(permission='discussion.post') AS posting,
	max(permission='resource.read') AS reading,max(permission='resource.edit') AS editing
	FROM assignments WHERE member IS NOT NULL GROUP BY resource,member;

	CREATE VIEW tome_app_scoped_access AS
	SELECT json_extract(resource,'$[0]') AS channel,json_extract(resource,'$[1]') AS extension,
	json_extract(resource,'$[2]') AS item,member,blocked,reading,posting,editing
	FROM tome_app_member_roles WHERE json_valid(resource) AND (blocked OR reading);

	CREATE VIEW tome_app_inherited AS
	WITH rules(channel,member,blocked,cap,posting,reading,editing) AS (
	 SELECT c.id,r.member,r.role='blocked',r.role='viewer',
	 r.role='editor' AND c.id<>m.channel_id,1,r.role='editor' AND c.id<>m.channel_id
	 FROM tome_app_access_rules r JOIN tome_app_members m ON m.id=r.member JOIN tome_app_channels c ON
	 (r.chat=c.id OR (r.chat IS NULL AND (r.project IS NULL OR r.project IN
	 (SELECT ancestor FROM tome_app_lineage WHERE project=c.agent_id)))) WHERE c.started_by='user'
	 UNION ALL
	 SELECT c.id,r.member,r.blocked,0,r.posting,r.reading,r.editing
	 FROM tome_app_member_roles r JOIN tome_app_channels c ON c.started_by='user' AND
	 (r.resource='workspace' OR r.resource='conversation:'||c.id OR r.resource IN
	 (SELECT 'project:'||ancestor FROM tome_app_lineage WHERE project=c.agent_id))
	 WHERE r.blocked OR r.discussion
	 ) SELECT channel,member,max(blocked) AS blocked,max(cap) AS cap,
	 max(posting) AS posting,max(reading) AS reading,max(editing) AS editing
	 FROM rules GROUP BY channel,member;
	${guestAccess}
	CREATE VIEW tome_app_shared_resources AS
	WITH grants(channel,member,extension,resource,access,scoped) AS (
	 SELECT channel,member,extension,resource,access,0 FROM tome_app_resource_grants
	 UNION ALL SELECT channel,NULL,extension,resource,access,0 FROM tome_app_audience
	 UNION ALL SELECT channel,NULL,':notes',id,access,0 FROM tome_app_notebooks WHERE access IN ('read','edit')
	 UNION ALL SELECT channel,member,extension,item,
	 CASE WHEN blocked THEN 'blocked' WHEN editing AND extension<>'file' THEN 'edit' ELSE 'read' END,1
	 FROM tome_app_scoped_access
	 )
	 SELECT m.id AS member,g.extension,g.resource,m.session_hash,m.expires,m.channel_id,m.downloads,m.principal,
	 CASE WHEN m.can_edit AND (m.editing OR max(g.scoped) OR (g.extension IN (':session',':preview') AND m.role='collaborator')) AND min(g.access='edit') THEN 'edit' ELSE 'read' END AS access
	 FROM grants g JOIN tome_app_guest_access m ON m.channel_id=g.channel AND (g.member IS NULL OR g.member=m.principal)
	 WHERE (m.resource_extension IS NULL OR (g.extension=m.resource_extension AND g.resource=m.resource_id))
	 AND CASE WHEN g.extension='file' THEN m.downloads ELSE m.items END
	 GROUP BY m.id,g.extension,g.resource HAVING max(g.access='blocked')=0;
	CREATE VIEW tome_app_shared_notes AS
	 SELECT n.rowid AS position,n.id,n.title,n.notes,n.revision,g.member,g.session_hash,g.expires,g.access
	 FROM tome_app_notebooks n JOIN tome_app_shared_resources g
	 ON g.channel_id=n.channel AND g.extension=':notes' AND n.id=g.resource WHERE n.access!='private';
	`);
	await tx.run("INSERT INTO tome_app_migrations VALUES(31,'sharing-management',?)", new Date().toISOString());
}

const guestAccess = `
	CREATE TABLE IF NOT EXISTS tome_app_chat_viewers(
	 channel TEXT NOT NULL REFERENCES tome_app_channels(id) ON DELETE CASCADE,
	 member TEXT NOT NULL REFERENCES tome_app_members(id) ON DELETE CASCADE,
	 PRIMARY KEY(channel,member));
	DROP VIEW IF EXISTS tome_app_guest_access;
	CREATE VIEW tome_app_guest_access AS
	WITH access AS (
	 SELECT m.id,m.name,m.channel_id,m.session_hash,m.expires,
	 coalesce(i.cap,0) OR m.read_only AS capped,
	 (m.direct AND m.role='collaborator') OR i.posting OR r.posting AS posting,
	 m.direct OR i.reading OR r.reading AS reading,
	 (m.direct AND m.role='collaborator') OR i.editing OR r.editing AS editing,
	 m.history,m.control,m.id AS principal,m.resource_extension,m.resource_id
	 FROM tome_app_members m LEFT JOIN tome_app_inherited i ON i.member=m.id AND i.channel=m.channel_id
	 LEFT JOIN tome_app_scoped_access r ON r.member=m.id AND r.channel=m.channel_id
	 AND r.extension=m.resource_extension AND r.item=m.resource_id
	 WHERE coalesce(i.blocked,0)=0 AND CASE WHEN m.resource_extension IS NULL
	 THEN m.direct OR i.member IS NOT NULL ELSE r.reading AND NOT r.blocked END
	 UNION ALL
	 SELECT m.id||':'||i.channel,m.name,i.channel,m.session_hash,m.expires,
	 i.cap,i.posting,i.reading,i.editing,'none','none',m.id,NULL,NULL
	 FROM tome_app_inherited i JOIN tome_app_members m ON m.id=i.member
	 WHERE i.channel!=m.channel_id AND NOT i.blocked AND m.resource_extension IS NULL
	 )
	 SELECT m.id,m.name,m.channel_id,m.session_hash,m.expires,m.principal,m.resource_extension,m.resource_id,
	 CASE WHEN p.posting AND NOT m.capped AND v.member IS NULL AND m.posting THEN 'collaborator' ELSE 'viewer' END AS role,
	 CASE WHEN p.history AND m.resource_extension IS NULL THEN m.history ELSE 'none' END AS history,
	 CASE WHEN m.resource_extension IS NOT NULL THEN 'none' WHEN (p.stop=0 OR v.member IS NOT NULL) AND m.control='stop' THEN 'status' ELSE m.control END AS control,
	 p.downloads AND m.reading AS downloads,p.history AND m.reading AND m.resource_extension IS NULL AS notebooks,
	 p.history AND m.reading AS items,p.posting AND NOT m.capped AND v.member IS NULL AS can_edit,m.editing
	 FROM access m JOIN tome_app_effective_limits p ON p.channel=m.channel_id AND p.rooted
	LEFT JOIN tome_app_chat_viewers v ON v.channel=m.channel_id AND v.member=m.principal;`;

export async function initializeChatViewers(tx: SqliteExecutor) {
	await tx.exec(guestAccess);
	await tx.run("INSERT INTO tome_app_migrations VALUES(37,'chat-viewers',?)", new Date().toISOString());
}
