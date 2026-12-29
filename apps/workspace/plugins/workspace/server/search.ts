import { BOUND_LIMIT, type SqliteExecutor } from "@tome/kit/sqlite";
import { foldSearchText, type ChannelSummary, type GlobalSearchResult } from "@tome/shared";
import { Guard } from "typebox/guard";
import { guestChannels } from "../../sharing/server/inherited-access.js";

export const maxSearchCharacters = 512;

export function channelSearchText(
	channel: Pick<ChannelSummary, "name"> & Partial<Pick<ChannelSummary, "summary" | "opening" | "lastMessage">>,
) {
	return foldSearchText([channel.name, channel.summary, channel.opening, channel.lastMessage].join("\0"));
}

type MessageHit = Omit<GlobalSearchResult["messages"][number], "snippet" | "createdAt" | "entryId"> & {
	entryId: number | null;
	body: string;
	stamp: number;
};
type Scope = { channel: string; workspace: boolean };

function matchOffset(body: string, query: string) {
	const lower = body.toLowerCase();
	const direct = lower.indexOf(query.toLowerCase());
	if (direct >= 0 && lower.length === body.length) return direct;
	const folded = foldSearchText(body);
	let offset = folded.indexOf(foldSearchText(query));
	if (body.length !== folded.length) {
		for (const part of body.matchAll(/\P{ASCII}/gu)) {
			if (part.index >= offset) break;
			offset += part[0].length - foldSearchText(part[0]).length;
		}
	}
	return offset;
}

function excerpt(body: string, query: string) {
	const clean = body.replace(/\s+/g, " ").trim();
	if (clean.length <= 180) return clean;
	const match = matchOffset(clean, query.replace(/\s+/g, " "));
	const start = Math.max(0, match - 45);
	const end = Math.min(clean.length, start + 180);
	return `${start ? "…" : ""}${clean.slice(start, end).replace(/\p{Surrogate}/gu, "")}${end < clean.length ? "…" : ""}`;
}

export function historyMatch(text: string) {
	const indexed = Guard.IsMinLength(text.replace(/\p{M}/gu, ""), 3);
	const from = indexed ? "tome_app_history_fts f JOIN tome_app_history h ON h.id=f.rowid" : "tome_app_history h";
	const where = indexed ? "tome_app_history_fts MATCH ?" : "h.body LIKE '%' || ? || '%' ESCAPE '\\'";
	const term = indexed ? `"${text.replaceAll('"', '""')}"` : text.replace(/[\\%_]/g, "\\$&");
	return { from, where, term };
}

// A transferred entry can contain many turns, so it has no single target.
export const historyEntrySource = `h.source='tome_entries'
   AND CASE WHEN e.kind='workspace.user' AND json_valid(e.data_json) THEN
     coalesce(json_array_length(e.data_json,'$.turns'),0)=0 ELSE 1 END`;

export async function searchWorkspace(
	db: SqliteExecutor,
	query: string,
	limit: number,
	scope?: Scope | { profile: string },
): Promise<GlobalSearchResult> {
	const text = query.replaceAll("\0", " ").trim();
	const result: GlobalSearchResult = { messages: [] };
	if (!text || !Guard.IsMaxLength(text, maxSearchCharacters)) return result;
	const count = Math.min(Math.max(Math.floor(limit), 1), 50);
	const { from, where, term } = historyMatch(text);
	const profile = scope && "profile" in scope ? scope.profile : undefined;
	const agent = scope && "channel" in scope ? scope : undefined;
	const privacy = agent
		? ` AND h.role IN ('user','assistant','tool') AND h.conversation IN (
 SELECT target.runtime_conversation_id FROM tome_app_channels current
 JOIN tome_app_channels target ON target.agent_id=current.agent_id AND target.profile_id=current.profile_id
 WHERE current.id=? AND current.started_by='user' AND target.started_by='user'
 AND (? OR target.id=current.id)
 AND NOT EXISTS(SELECT 1 FROM ${guestChannels} g WHERE g.channel_id IN (current.id,target.id) AND g.expires>?))`
		: profile
			? " AND c.profile_id=?"
			: "";
	// Apply access and the page limit before reading bodies and link targets.
	const hits = await db.all<MessageHit>(
		`WITH matches AS (
 SELECT h.id, CASE WHEN h.role='note' THEN coalesce(unixepoch(c.updated_at)*1000,0) ELSE h.stamp END AS stamp
 FROM ${from} JOIN tome_app_channels c ON c.runtime_conversation_id=h.conversation
 WHERE ${where} ${privacy} ORDER BY stamp DESC,h.id DESC ${BOUND_LIMIT}
)
SELECT c.id AS channelId,coalesce(nullif(c.summary,''),nullif(c.opening,''),nullif(c.name,''),'Conversation') AS channelTitle,
 a.id AS agentId,a.name AS agentName,a.avatar_seed AS agentAvatarSeed,h.role,h.body,m.stamp,e.id AS entryId
 FROM matches m JOIN tome_app_history h ON h.id=m.id
 JOIN tome_app_channels c ON c.runtime_conversation_id=h.conversation
 JOIN tome_app_agents a ON a.id=c.agent_id
 LEFT JOIN tome_entries e ON e.id=h.ref AND ${historyEntrySource}
 ORDER BY m.stamp DESC,m.id DESC`,
		term,
		...(agent ? [agent.channel, Number(agent.workspace), Date.now()] : profile ? [profile] : []),
		count,
	);
	result.messages = hits.map(({ body, stamp, entryId, ...hit }) => ({
		...hit,
		...(!agent?.workspace && entryId !== null && { entryId }),
		snippet: excerpt(body, text),
		createdAt: new Date(stamp).toISOString(),
	}));
	if (!agent) {
		const skills = await db.all<{ slug: string; title: string; summary: string }>(
			`SELECT s.slug,s.title,s.summary FROM ${from}
 JOIN tome_app_skills s ON s.slug=h.ref WHERE ${where} AND h.role='skill' ${profile ? "AND (s.agent_ids_json='[]' OR EXISTS(SELECT 1 FROM json_each(s.agent_ids_json) WHERE value=?))" : ""} ORDER BY s.title,s.slug ${BOUND_LIMIT}`,
			term,
			...(profile ? [profile] : []),
			count,
		);
		if (skills.length) result.skills = skills;
	}
	return result;
}
