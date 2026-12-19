import type { SqliteExecutor } from "@tome/core/sqlite";
import type { GlobalSearchResult } from "@tome/shared";

type MessageHit = Omit<GlobalSearchResult["messages"][number], "snippet" | "createdAt"> & {
	body: string;
	stamp: number;
};
type Scope = { channel: string; workspace: boolean };

function excerpt(body: string, query: string) {
	const clean = body.replace(/\s+/g, " ").trim();
	const match = clean.toLowerCase().indexOf(query.toLowerCase().replace(/\s+/g, " "));
	const start = Math.max(0, match - 45);
	const end = Math.min(clean.length, start + 180);
	return `${start ? "…" : ""}${clean.slice(start, end)}${end < clean.length ? "…" : ""}`;
}

export async function searchWorkspace(
	db: SqliteExecutor,
	query: string,
	limit: number,
	scope?: Scope | { profile: string },
): Promise<GlobalSearchResult> {
	const text = query.replaceAll("\0", " ").trim();
	const result: GlobalSearchResult = { messages: [] };
	if (!text || text.length > 512) return result;
	const count = Math.min(Math.max(Math.floor(limit), 1), 50);
	const indexed = /^.{3}/su.test(text);
	const from = indexed ? "tome_app_history_fts f JOIN tome_app_history h ON h.id=f.rowid" : "tome_app_history h";
	const where = indexed ? "tome_app_history_fts MATCH ?" : "h.body LIKE ? ESCAPE '\\'";
	const term = indexed ? `"${text.replaceAll('"', '""')}"` : `%${text.replace(/[\\%_]/g, "\\$&")}%`;
	const profile = scope && "profile" in scope ? scope.profile : undefined;
	const agent = scope && "channel" in scope ? scope : undefined;
	const privacy = agent
		? ` AND h.role IN ('user','assistant','tool') AND c.started_by='user'
 AND EXISTS(SELECT 1 FROM tome_app_channels current
 WHERE current.id=? AND current.started_by='user' AND c.agent_id=current.agent_id AND c.profile_id=current.profile_id
 AND (? OR c.id=current.id)
 AND NOT EXISTS(SELECT 1 FROM tome_app_guest_access g WHERE g.channel_id IN (current.id,c.id) AND g.expires>?))`
		: profile
			? " AND c.profile_id=?"
			: "";
	const hits = await db.all<MessageHit>(
		`SELECT c.id AS channelId,coalesce(nullif(c.summary,''),nullif(c.opening,''),nullif(c.name,''),'Conversation') AS channelTitle,
 a.id AS agentId,a.name AS agentName,a.avatar_seed AS agentAvatarSeed,h.role,h.body,
 CASE WHEN h.role='note' THEN coalesce(unixepoch(c.updated_at)*1000,0) ELSE h.stamp END AS stamp
 FROM ${from} JOIN tome_app_channels c ON c.runtime_conversation_id=h.conversation
 JOIN tome_app_agents a ON a.id=c.agent_id WHERE ${where} ${privacy}
 ORDER BY stamp DESC,h.id DESC LIMIT ?`,
		term,
		...(agent ? [agent.channel, Number(agent.workspace), Date.now()] : profile ? [profile] : []),
		count,
	);
	result.messages = hits.map(({ body, stamp, ...hit }) => ({
		...hit,
		snippet: excerpt(body, text),
		createdAt: new Date(stamp).toISOString(),
	}));
	if (!agent) {
		const skills = await db.all<{ slug: string; title: string; summary: string }>(
			`SELECT s.slug,s.title,s.summary FROM ${from}
 JOIN tome_app_skills s ON s.slug=h.ref WHERE ${where} AND h.role='skill' ${profile ? "AND (s.agent_ids_json='[]' OR EXISTS(SELECT 1 FROM json_each(s.agent_ids_json) WHERE value=?))" : ""} ORDER BY s.title,s.slug LIMIT ?`,
			term,
			...(profile ? [profile] : []),
			count,
		);
		if (skills.length) result.skills = skills;
	}
	return result;
}
