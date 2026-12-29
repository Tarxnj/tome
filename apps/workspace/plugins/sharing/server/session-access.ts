import type { SqliteDatabase, SqliteExecutor } from "@tome/kit/sqlite";
import {
	AgentRequestSchema,
	type AgentRequest,
	WithdrawRequestSchema,
	PreviewInputSchema,
	SessionGrantSchema,
	type Member,
	type ResourceAccess,
} from "@tome/shared";
import type { WorkspaceRuntime } from "../../../src/workspace-runtime.js";
import type { AppContext } from "../../../src/extensions/app-registry.js";
import { HttpError, parseSchema, readJsonBody, sendJson, type ApiRequest } from "@tome/kit/http";
import { setResourceGrant } from "./resources.js";

type Previews = AppContext["previews"];
const denied = () => new HttpError(403, "This permission has not been shared.");
const ended = () => new HttpError(401, "Access ended. Ask the owner for a new invitation.");

export async function sessionRoster(db: SqliteExecutor, channel: string, previewId?: string) {
	const now = Date.now();
	const rows = await db.all<
		Omit<Member, "managed" | "resourceOnly" | "joined" | "online" | "steer" | "blocked" | "preview"> & {
			managed: number;
			resourceOnly: number;
			joined: number;
			online: number;
			steer: number;
			blocked: number;
			preview: ResourceAccess | null;
		}
	>(
		`SELECT m.id,m.name,m.role, m.resource_extension IS NOT NULL AS resourceOnly, NOT m.direct AS managed,coalesce(g.role,'viewer') AS effectiveRole,m.control,m.history,m.session_hash IS NOT NULL AS joined,m.expires,
		r.seen>? AS online,g.id IS NULL AS blocked,a.member IS NOT NULL AS steer,p.access AS preview
		FROM tome_app_members m
		LEFT JOIN tome_app_guest_access g ON g.id=m.id
		LEFT JOIN tome_app_discussion_readers r ON r.channel=m.channel_id AND r.member=m.id
		LEFT JOIN tome_app_resource_grants a ON a.member=m.id AND a.channel=m.channel_id AND a.extension=':session' AND a.resource='agent'
		LEFT JOIN tome_app_resource_grants p ON p.member=m.id AND p.channel=m.channel_id AND p.extension=':preview' AND p.resource=?
		WHERE m.channel_id=? AND m.expires>? ORDER BY m.name`,
		now - 30000,
		previewId ?? "",
		channel,
		now,
	);
	return rows.map(({ joined, online, steer, blocked, preview, managed, resourceOnly, ...m }) => ({
		...m,
		...(managed && { managed: true }),
		...(resourceOnly && { resourceOnly: true }),
		joined: !!joined,
		online: !!online && !blocked,
		steer: !!steer,
		blocked: !!blocked,
		...(preview !== null && { preview }),
	}));
}

export async function changeSessionGrant(
	db: SqliteDatabase,
	channel: string,
	id: string,
	body: unknown,
	previews: Previews,
) {
	const grant = parseSchema(SessionGrantSchema, body);
	await db.transaction(async (tx) => {
		const member = await tx.get<Pick<Member, "role" | "history"> & { notebooks: number }>(
			"SELECT role,history,notebooks FROM tome_app_guest_access WHERE id=? AND channel_id=? AND session_hash IS NOT NULL AND expires>?",
			id,
			channel,
			Date.now(),
		);
		if (!member) throw new HttpError(409, "Wait for the invited person to join this chat.");
		if ("steer" in grant) {
			if (grant.steer && (member.role !== "collaborator" || member.history === "none")) throw denied();
			await setResourceGrant(tx, channel, id, ":session", "agent", grant.steer ? "edit" : undefined);
		} else {
			if (previews?.shareId(channel) !== grant.previewId)
				throw new HttpError(409, "The preview changed. Refresh before sharing.");
			if (
				grant.preview !== "none" &&
				(!member.notebooks || (grant.preview === "edit" && member.role !== "collaborator"))
			)
				throw denied();
			await tx.run(
				"DELETE FROM tome_app_resource_grants WHERE channel=? AND member=? AND extension=':preview'",
				channel,
				id,
			);
			if (grant.preview !== "none")
				await setResourceGrant(tx, channel, id, ":preview", grant.previewId, grant.preview);
		}
	});
}

type Session = Pick<Member, "name" | "role" | "history" | "control"> & {
	channel: string;
	canSteer: number | null;
	preview: ResourceAccess | null;
};
export async function sessionAccess(db: SqliteExecutor, id: string, session: string, previewId?: string) {
	const member = await db.get<Session>(
		`SELECT g.channel_id AS channel,g.name,g.role,g.history,g.control,
		g.history!='none' AND a.access='edit' AS canSteer,p.access AS preview
		FROM tome_app_guest_access g
		LEFT JOIN tome_app_shared_resources a ON a.member=g.id AND a.extension=':session' AND a.resource='agent'
		LEFT JOIN tome_app_shared_resources p ON p.member=g.id AND p.extension=':preview' AND p.resource=?
		WHERE g.id=? AND g.principal=g.id AND g.session_hash=? AND g.expires>?`,
		previewId ?? "",
		id,
		session,
		Date.now(),
	);
	if (!member) throw ended();
	return member;
}

function guestRequestKey(member: string, nonce: string) {
	return `guest:${member}:${nonce}`;
}

export function guestInputs(db: SqliteExecutor, channel: string, member: string) {
	const prefix = guestRequestKey(member, "");
	return db.all<AgentRequest>(
		`SELECT substr(s.request_id, ?) AS nonce, s.delivery, json_extract(s.draft_json, '$.entry.data.displayText') AS body
		 FROM tome_app_channels c JOIN tome_submissions s ON s.conversation_id = c.runtime_conversation_id
		 WHERE c.id = ? AND s.status = 'queued' AND s.type = 'input' AND instr(s.request_id, ?) = 1
		 ORDER BY s.id`,
		prefix.length + 1,
		channel,
		prefix,
	);
}

export async function requestAgent(
	{ req, res, url }: ApiRequest,
	db: SqliteDatabase,
	runtime: WorkspaceRuntime,
	id: string,
	session: string,
) {
	const body = await readJsonBody(req, 40000);
	async function authorize(sql: SqliteExecutor = db) {
		const member = await sessionAccess(sql, id, session);
		if (!member.canSteer) throw denied();
		return member;
	}
	const { channel, name } = await authorize();
	if (url.pathname.endsWith("/withdraw")) {
		const { nonce } = parseSchema(WithdrawRequestSchema, body);
		await runtime.withdrawMessage(channel, { requestId: guestRequestKey(id, nonce), authorize });
	} else {
		const request = parseSchema(AgentRequestSchema, body);
		await runtime.submitGuest(
			channel,
			request,
			{ name, delivery: request.delivery },
			guestRequestKey(id, request.nonce),
			authorize,
		);
	}
	sendJson(res, 200, { ok: true });
	return channel;
}

export async function sharedPreview(
	{ req, res, url, method }: ApiRequest,
	db: SqliteDatabase,
	previews: Previews,
	id: string,
	session: string,
	previewId: string,
) {
	if (!previews || (method !== "GET" && method !== "POST")) throw denied();
	const input = method === "POST" ? parseSchema(PreviewInputSchema, await readJsonBody(req, 24000)) : undefined;
	const member = await sessionAccess(db, id, session, previewId);
	if (!member.preview || (input && member.preview !== "edit")) throw denied();
	const authorize = async () => {
		const current = await sessionAccess(db, id, session, previewId);
		if (!current.preview || (input && current.preview !== "edit")) throw denied();
	};
	const result = await previews.sharedView(
		member.channel,
		previewId,
		Number(url.searchParams.get("version") ?? -1),
		authorize,
		input,
		url.searchParams.get("wait") === "1" ? res : undefined,
	);
	sendJson(res, 200, result);
}
