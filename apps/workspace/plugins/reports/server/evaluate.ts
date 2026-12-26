import { CodemodeSandbox, MAX_STORE_VALUE_CHARS } from "@tome/codemode";
import { ReportTableSchema, trySchema, type ReportDefinition, type ReportSnapshot } from "@tome/shared";
import { HttpError } from "@tome/spine/http";
import type { AppContext } from "../../../src/extensions/app-registry.js";
import { recordedCalls, usageKinds, usageTotals } from "../../chat/server/recorded-usage.js";
import { historyMatch } from "../../workspace/server/search.js";
import { sha256Hex } from "../../../src/security.js";

type Chat = {
	title: string;
	project: string;
	projectId: string;
	model: string;
	active: string;
	pinned: number;
	unread: number;
	state: string;
	calls: number;
	tokens: number;
	cost: number;
	unpriced: number;
};

export async function reportInput({ db }: AppContext, definition: ReportDefinition) {
	const { profileId, days } = definition;
	const profile = await db.getAgent(profileId);
	if (profile?.kind !== "profile" || profile.hidden) throw new HttpError(404, "Profile unavailable.");
	const at = Date.now();
	const today = new Date(at).toISOString().slice(0, 10);
	const since = days ? Date.parse(today) - (days - 1) * 86400000 : 0;
	const phrase = definition.contains.trim();
	const { from, where, term } = historyMatch(phrase);
	const matching = phrase
		? `AND c.runtime_conversation_id IN (
		SELECT h.conversation FROM ${from} WHERE ${where}
		AND h.role IN ('user','assistant') AND h.stamp>=?
	)`
		: "";
	const matches = await db.sqlite.all<Chat>(
		`
		WITH selected AS MATERIALIZED (
			SELECT c.id,c.runtime_conversation_id AS conversation, c.pinned,
				coalesce(nullif(c.summary,''),nullif(c.opening,''),c.name) AS title,
				CASE WHEN c.agent_id=c.profile_id THEN '' ELSE a.name END AS project,
				CASE WHEN c.agent_id=c.profile_id THEN '' ELSE c.agent_id END AS projectId,
				coalesce(c.model_id,'') AS model,coalesce(c.last_message_at,c.created_at) AS active,
				CASE WHEN c.last_message_role='assistant' AND coalesce(c.last_read_at,'')<c.last_message_at THEN 1 ELSE 0 END AS unread,
				CASE WHEN EXISTS(SELECT 1 FROM tome_app_approvals WHERE channel_id=c.id AND status='pending') THEN 'waiting'
				WHEN r.active_run_json IS NOT NULL THEN 'running' ELSE 'idle' END AS state
			FROM tome_app_channels c JOIN tome_app_agents a ON a.id=c.agent_id
			JOIN tome_conversations r ON r.id=c.runtime_conversation_id
			WHERE c.profile_id=? AND c.started_by='user' AND coalesce(c.last_message_at,c.created_at)>=? ${matching}
			LIMIT 1001
		), ${recordedCalls}, by_chat AS (
			SELECT conversation_id, ${usageTotals}
			FROM (SELECT conversation_id,json_extract(data,'$.usage') AS usage FROM calls
				WHERE timestamp>=? AND conversation_id IN (SELECT conversation FROM selected))
			WHERE usage IS NOT NULL GROUP BY conversation_id
		)
		SELECT title,project,projectId,model,active,pinned,unread,state,coalesce(replies,0) AS calls,
			coalesce(tokens,0) AS tokens,coalesce(cost,0) AS cost,coalesce(unpriced,0) AS unpriced
		FROM selected LEFT JOIN by_chat ON conversation_id=conversation
		ORDER BY active DESC,id
	`,
		profileId,
		new Date(since).toISOString(),
		...(phrase ? [term, since] : []),
		...usageKinds,
		since,
	);
	const chats = matches.map((row) => ({ ...row, pinned: !!row.pinned, unread: !!row.unread }));
	const text = JSON.stringify(chats);
	if (chats.length > 1000 || text.length > MAX_STORE_VALUE_CHARS)
		throw new HttpError(400, "Narrow the report to fewer chats with the date or text filter.");
	return { at, chats, today, fingerprint: sha256Hex(today + text) };
}

export async function evaluateReport(
	code: string,
	{ at, chats, today }: Awaited<ReturnType<typeof reportInput>>,
	signal: AbortSignal,
): Promise<ReportSnapshot> {
	const sandbox = new CodemodeSandbox({ timeoutMs: 1500, memoryLimitBytes: 32 * 1024 * 1024 });
	try {
		const result = await sandbox.execute(`const chats=load("chats"), today=load("today");\n${code}`, {
			store: { chats, today },
			signal,
		});
		if (!result.ok) throw new HttpError(400, result.error.message.slice(0, 360) || "Report failed.");
		const parsed = trySchema(ReportTableSchema, result.value);
		if (!parsed.success || parsed.data.rows.some((row) => row.length !== parsed.data.columns.length))
			throw new HttpError(
				400,
				"Return columns and matching rows. Use at most 12 columns and 500 rows of short values.",
			);
		if (Buffer.byteLength(JSON.stringify(parsed.data)) > 64 * 1024)
			throw new HttpError(400, "Keep the result under 64 KiB. Group rows or narrow the filter.");
		return { at, chats: chats.length, table: parsed.data };
	} finally {
		await sandbox.close();
	}
}
