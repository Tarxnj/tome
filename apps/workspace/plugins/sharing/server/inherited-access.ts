import { projectLineage } from "../../projects/server/inheritance.js";
import type { SqliteExecutor, SqliteDatabase } from "@tome/kit/sqlite";
import { AccessRuleSchema, AudienceSchema, type AccessRule, type Audience, type SharedDiscussion } from "@tome/shared";
import { HttpError, parseSchema, readJsonBody, sendJson, type ApiRequest } from "@tome/kit/http";
import { canGrant, type Resources } from "./resources.js";

export async function initializeInheritedAccess(tx: SqliteExecutor) {
	await tx.exec(`
 CREATE TABLE IF NOT EXISTS tome_app_access_rules(
 member TEXT NOT NULL REFERENCES tome_app_members(id) ON DELETE CASCADE,
 team TEXT NOT NULL, project TEXT REFERENCES tome_app_agents(id) ON DELETE CASCADE,
 chat TEXT REFERENCES tome_app_channels(id) ON DELETE CASCADE,
 role TEXT NOT NULL CHECK(role IN ('viewer','editor','blocked')),
 CHECK(project IS NULL OR chat IS NULL));
 CREATE UNIQUE INDEX IF NOT EXISTS tome_rule_key ON tome_app_access_rules(member,team,coalesce(project,''),coalesce(chat,''));
 CREATE TABLE IF NOT EXISTS tome_app_audience(
 channel TEXT NOT NULL REFERENCES tome_app_channels(id) ON DELETE CASCADE,
 extension TEXT NOT NULL, resource TEXT NOT NULL, access TEXT NOT NULL CHECK(access IN ('read','edit')),
 PRIMARY KEY(channel,extension,resource));
 DROP VIEW IF EXISTS tome_app_shared_resources;
 DROP VIEW IF EXISTS tome_app_shared_files;
 `);
	await tx.run("INSERT INTO tome_app_migrations VALUES(5,'inherited-access',?)", new Date().toISOString());
}

export async function initializeAccessScopes(tx: SqliteExecutor) {
	if (!(await tx.get("SELECT 1 FROM pragma_table_info('tome_app_ssh_work') WHERE name='projects'")))
		await tx.exec("ALTER TABLE tome_app_ssh_work ADD COLUMN projects TEXT");
	await tx.exec(`
 CREATE TABLE IF NOT EXISTS tome_app_workspace_limits (
 id INTEGER PRIMARY KEY CHECK(id=1),
 posting INTEGER NOT NULL, history INTEGER NOT NULL, downloads INTEGER NOT NULL, stop INTEGER NOT NULL
 );
 DROP VIEW IF EXISTS tome_app_guest_access;
 DROP VIEW IF EXISTS tome_app_inherited;
 DROP VIEW IF EXISTS tome_app_lineage;
 CREATE VIEW tome_app_lineage AS ${projectLineage("all")};
 DROP VIEW IF EXISTS tome_app_effective_limits;
 CREATE VIEW tome_app_effective_limits AS
 WITH inherited AS (
 SELECT l.project, min(coalesce(p.posting,1)) AS posting, min(coalesce(p.history,1)) AS history,
 min(coalesce(p.downloads,1)) AS downloads, min(coalesce(p.stop,1)) AS stop,
 max(a.id IS NOT NULL AND a.defaults_json IS NULL) AS rooted
 FROM tome_app_lineage l LEFT JOIN tome_app_agents a ON a.id=l.ancestor
 LEFT JOIN tome_app_sharing_limits p ON p.project=l.ancestor GROUP BY l.project
 )
 SELECT c.id AS channel,i.rooted,
 i.rooted AND i.posting AND coalesce(o.posting,1) AND coalesce(w.posting,1) AS posting,
 i.rooted AND i.history AND coalesce(o.history,1) AND coalesce(w.history,1) AS history,
 i.rooted AND i.downloads AND coalesce(o.downloads,1) AND coalesce(w.downloads,1) AS downloads,
 i.rooted AND i.stop AND coalesce(o.stop,1) AND coalesce(w.stop,1) AS stop
 FROM tome_app_channels c JOIN inherited i ON i.project=c.agent_id
 LEFT JOIN tome_app_chat_limits o ON o.channel=c.id
 LEFT JOIN tome_app_workspace_limits w ON w.id=1;
 CREATE VIEW tome_app_inherited AS
 SELECT c.id AS channel,r.member,
 max(r.role='blocked') AS blocked,min(r.role='editor') AS editor
 FROM tome_app_access_rules r JOIN tome_app_channels c ON
 (r.chat=c.id OR (r.chat IS NULL AND (r.project IS NULL OR r.project IN
 (SELECT ancestor FROM tome_app_lineage WHERE project=c.agent_id))))
 WHERE c.started_by='user'
 GROUP BY c.id,r.member;
 CREATE VIEW tome_app_guest_access AS
 WITH access AS (
 SELECT m.id,m.name,m.channel_id,m.session_hash,m.expires,
 CASE WHEN i.editor=0 THEN 'viewer' ELSE m.role END AS role,m.history,m.control,m.id AS principal
 FROM tome_app_members m LEFT JOIN tome_app_inherited i ON i.member=m.id AND i.channel=m.channel_id WHERE coalesce(i.blocked,0)=0
 UNION ALL
 SELECT m.id||':'||i.channel,m.name,i.channel,m.session_hash,m.expires,
 CASE WHEN i.editor THEN 'collaborator' ELSE 'viewer' END,'none','none',m.id
 FROM tome_app_inherited i JOIN tome_app_members m ON m.id=i.member
 WHERE i.channel!=m.channel_id AND NOT i.blocked
 )
 SELECT m.id,m.name,m.channel_id,m.session_hash,m.expires,m.principal,
 CASE WHEN p.posting=0 THEN 'viewer' ELSE m.role END AS role,
 CASE WHEN p.history=0 THEN 'none' ELSE m.history END AS history,
 CASE WHEN p.stop=0 AND m.control='stop' THEN 'status' ELSE m.control END AS control,
 p.downloads,p.history AS notebooks
 FROM access m JOIN tome_app_effective_limits p ON p.channel=m.channel_id AND p.rooted;
 `);
	await tx.run("INSERT INTO tome_app_migrations VALUES(18,'access-scopes',?)", new Date().toISOString());
}

// Reusable links have no membership row until someone joins. They still end a chat's private status.
export const guestChannels = `(
 SELECT channel_id,expires FROM tome_app_guest_access
 UNION ALL
 SELECT c.id,t.expires FROM tome_app_invitation_tokens t
 JOIN tome_app_invitations i ON i.id=t.id
 JOIN tome_app_channels c ON c.started_by='user' AND (
 c.id=i.channel OR i.resource='workspace' OR i.resource IN
 (SELECT 'project:'||ancestor FROM tome_app_lineage WHERE project=c.agent_id))
 WHERE t.max_uses>1 AND t.uses<t.max_uses AND NOT t.revoked
)`;

export async function hasGuestAccess(db: SqliteExecutor, channel: string) {
	return !!(await db.get(
		`SELECT 1 FROM ${guestChannels} WHERE channel_id=? AND expires>? LIMIT 1`,
		channel,
		Date.now(),
	));
}

export async function inheritedAccess(db: SqliteExecutor, project: string, channel: string) {
	const people = await db.all<{ id: string; name: string; source: string }>(
		"SELECT m.id,m.name,c.name AS source FROM tome_app_members m JOIN tome_app_channels c ON c.id=m.channel_id WHERE m.expires>? ORDER BY m.name",
		Date.now(),
	);
	const rows = await db.all<{
		member: string;
		team: string;
		project: string | null;
		projectName: string | null;
		chat: string | null;
		role: AccessRule["role"];
	}>(
		`
 SELECT r.*,a.name AS projectName FROM tome_app_access_rules r JOIN tome_app_members m ON m.id=r.member
 LEFT JOIN tome_app_agents a ON a.id=r.project WHERE m.expires>?
 AND (r.chat=? OR (r.chat IS NULL AND (r.project IS NULL OR r.project IN (SELECT ancestor FROM tome_app_lineage WHERE project=?))))`,
		Date.now(),
		channel,
		project,
	);
	const rules = new Map<string, NonNullable<SharedDiscussion["rules"]>[number]>();
	for (const r of rows) {
		const key = JSON.stringify([r.project, r.chat, r.team || r.member, r.role]);
		const rule = rules.get(key) ?? {
			group: r.team,
			members: [],
			role: r.role,
			scope: r.chat ? "conversation" : r.project ? "project" : "workspace",
			inherited: !!r.project && r.project !== project,
			...(r.project && r.projectName ? { sourceProject: { id: r.project, name: r.projectName } } : {}),
		};
		rule.members.push(r.member);
		rules.set(key, rule);
	}
	const audience = await db.all<Audience>(
		"SELECT extension, resource AS id,access FROM tome_app_audience WHERE channel=?",
		channel,
	);
	return { people, rules: [...rules.values()], audience };
}

export async function changeAccess(
	{ req, res }: ApiRequest,
	db: SqliteDatabase,
	project: string,
	channel: string,
	apps: Resources,
	publish: boolean,
) {
	const body = await readJsonBody(req, 8192);
	await db.transaction(async (tx) => {
		if (publish) {
			const { extension, id, access } = parseSchema(AudienceSchema, body);
			if (access !== "private" && !(await canGrant(tx, apps, channel, extension, id, access)))
				throw new HttpError(404, "Resource unavailable.");
			await tx.run(
				"DELETE FROM tome_app_audience WHERE channel=? AND extension=? AND resource=?",
				channel,
				extension,
				id,
			);
			if (access !== "private")
				await tx.run("INSERT INTO tome_app_audience VALUES(?,?,?,?)", channel, extension, id, access);
			return;
		}
		const rule = parseSchema(AccessRuleSchema, body);
		const p = rule.scope === "project" ? project : null;
		const c = rule.scope === "conversation" ? channel : null;
		if (!rule.group && rule.members.length !== 1) throw new HttpError(400, "Give this group a name.");
		for (const member of rule.members) {
			if (!(await tx.get("SELECT 1 FROM tome_app_members WHERE id=? AND expires>?", member, Date.now())))
				throw new HttpError(404, "Invitation unavailable.");
			await tx.run(
				"DELETE FROM tome_app_access_rules WHERE project IS ? AND chat IS ? AND team=? AND member=?",
				p,
				c,
				rule.group,
				member,
			);
			if (rule.role !== "remove")
				await tx.run("INSERT INTO tome_app_access_rules VALUES(?,?,?,?,?)", member, rule.group, p, c, rule.role);
		}
	});
	sendJson(res, 200, { ok: true });
	return channel;
}
