import { changeSessionGrant, sessionRoster, requestAgent, sharedPreview, sessionAccess } from "./session-access.js";
import type { AppContext } from "../../../src/extensions/app-registry.js";
import { discussionPresence, discussionReaders } from "./participants.js";
import type { GuestLinks } from "./guest-links.js";
import { changeAccess, inheritedAccess } from "./inherited-access.js";
import { available, changeGrant, choices, sharedResource, type Resources } from "./resources.js";
import { notes } from "../../notes/server/routes.js";
import { fileChoices, sharedFiles, downloadSharedFile } from "./files.js";
import type { WorkspaceRuntime } from "../../../src/workspace-runtime.js";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { SqliteDatabase, SqliteExecutor } from "@tome/core/sqlite";
import {
	ChangeRoleSchema,
	ProjectSharingSchema,
	InviteSchema,
	JoinSchema,
	PostSchema,
	type DiscussionPost,
	type DiscussionSummary,
	type Member,
	type SharedDiscussion,
	type GuestDiscussion,
} from "@tome/shared";
import { HttpError, parseSchema, readJsonBody, sendJson, type ApiRequest } from "../../../src/http/http-body.js";
import { parseCookieHeader } from "../../../src/security.js";

const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const secret = () => randomBytes(32).toString("base64url");
const day = 86400;
const missing = () => new HttpError(404, "Discussion not found.");
const denied = () => new HttpError(401, "Access ended. Ask the owner for a new invitation.");

export async function sharedChannels(db: SqliteDatabase) {
	const rows = await db.all<{ id: string; name: string; lastGuest: string | null }>(
		`SELECT m.channel_id AS id,m.name,CASE WHEN p.author_id!='owner' THEN p.author END AS lastGuest
 FROM tome_app_guest_access m LEFT JOIN tome_app_posts p ON p.id=(
 SELECT MAX(id) FROM tome_app_posts WHERE channel_id=m.channel_id
 ) WHERE m.expires>? ORDER BY m.name`,
		Date.now(),
	);
	const discussions: Record<string, DiscussionSummary> = {};
	for (const { id, name, lastGuest } of rows) {
		discussions[id] ??= { names: [], lastGuest };
		discussions[id].names.push(name);
	}
	return discussions;
}

async function posts(db: SqliteExecutor, channel: string): Promise<DiscussionPost[]> {
	const rows = await db.all<Omit<DiscussionPost, "owner"> & { owner: number }>(
		"SELECT id,author,author_id='owner' AS owner,body,created_at AS createdAt FROM tome_app_posts WHERE channel_id=? ORDER BY id DESC LIMIT 100",
		channel,
	);
	return rows.reverse().map((row) => ({ ...row, owner: Boolean(row.owner) }));
}

async function append(tx: SqliteExecutor, channel: string, authorId: string, name: string, raw: unknown) {
	const { nonce, body } = parseSchema(PostSchema, raw);
	const args = [channel, authorId, nonce];
	const old = await tx.get<{ body: string }>(
		"SELECT body FROM tome_app_posts WHERE channel_id=? AND author_id=? AND nonce=?",
		...args,
	);
	if (old) {
		if (old.body !== body) throw new HttpError(409, "This message ID was already used.");
		return;
	}
	if (
		authorId !== "owner" &&
		(await tx.get(
			"SELECT 1 FROM tome_app_posts WHERE channel_id=? AND author_id=? LIMIT 1 OFFSET 999",
			channel,
			authorId,
		))
	)
		throw new HttpError(429, "This invitation has reached its message limit.");
	await tx.run(
		"INSERT INTO tome_app_posts(channel_id,author_id,nonce,author,body,created_at) VALUES(?,?,?,?,?,?)",
		...args,
		name,
		body,
		new Date().toISOString(),
	);
}

async function accessLimits(
	db: SqliteDatabase,
	scope: "workspace" | "project" | "conversation" | "effective",
	id: string,
): Promise<SharedDiscussion["project"]> {
	const limits = await db.get<Record<keyof SharedDiscussion["project"], number>>(
		scope === "workspace"
			? "SELECT posting,history,downloads,stop FROM tome_app_workspace_limits WHERE id=?"
			: scope === "project"
				? "SELECT posting,history,downloads,stop FROM tome_app_sharing_limits WHERE project=?"
				: scope === "conversation"
					? "SELECT posting,history,downloads,stop FROM tome_app_chat_limits WHERE channel=?"
					: "SELECT posting,history,downloads,stop FROM tome_app_effective_limits WHERE channel=?",
		scope === "workspace" ? 1 : id,
	);
	return {
		posting: limits?.posting !== 0,
		history: limits?.history !== 0,
		downloads: limits?.downloads !== 0,
		stop: limits?.stop !== 0,
	};
}

export async function ownerDiscussion(
	{ req, res, url, method }: ApiRequest,
	db: SqliteDatabase,
	origin: string | undefined,
	runtime: WorkspaceRuntime,
	resources: Resources,
	previews?: AppContext["previews"],
	links?: GuestLinks,
) {
	const match =
		/^\/api\/channels\/([^/]+)\/sharing(?:\/(presence|access|audience|workspace|project|conversation|messages|members\/([a-f0-9-]{36})(?:\/(?:session|files\/(att-[a-f0-9-]{12})|resources\/([a-z][a-z0-9-]*)\/([a-zA-Z0-9_-]{1,96})))?))?$/.exec(
			url.pathname,
		);
	if (!match) throw missing();
	const [, channel, action, memberId, file, extension, resource] = match;
	if (!channel) throw missing();
	const chat = await db.get<{ project: string; conversation: number }>(
		"SELECT agent_id AS project,runtime_conversation_id AS conversation FROM tome_app_channels WHERE id=? AND started_by='user'",
		channel,
	);
	if (!chat) throw missing();
	if (action === "presence" && method === "GET") {
		sendJson(res, 200, await discussionReaders(db, channel));
		return;
	}
	if (action === "presence" && method === "POST") {
		sendJson(res, 200, await discussionPresence(db, { channel }, await readJsonBody(req, 256)));
		return;
	}
	if ((action === "access" || action === "audience") && method === "PUT")
		return changeAccess({ req, res, url, method }, db, chat.project, channel, resources, action === "audience");
	if (memberId && action?.endsWith("/session") && method === "PUT") {
		await changeSessionGrant(db, channel, memberId, await readJsonBody(req, 512), previews);
		sendJson(res, 200, { ok: true });
		return channel;
	}
	if (memberId && extension && resource)
		return changeGrant({ req, res, url, method }, db, resources, channel, memberId, extension, resource);
	if ((action === "workspace" || action === "project" || action === "conversation") && method === "PUT") {
		const policy = parseSchema(ProjectSharingSchema, await readJsonBody(req, 1024));
		const [table, key, id] = (
			{
				workspace: ["tome_app_workspace_limits", "id", 1],
				project: ["tome_app_sharing_limits", "project", chat.project],
				conversation: ["tome_app_chat_limits", "channel", channel],
			} as const
		)[action];
		await db.run(
			`INSERT INTO ${table}(${key},posting,history,downloads,stop) VALUES(?,?,?,?,?)
			ON CONFLICT DO UPDATE SET posting=excluded.posting,history=excluded.history,
			downloads=excluded.downloads,stop=excluded.stop`,
			id,
			Number(policy.posting),
			Number(policy.history),
			Number(policy.downloads),
			Number(policy.stop),
		);
		sendJson(res, 200, { ok: true });
		return channel;
	}
	if (file && memberId) {
		await changeGrant({ req, res, url, method }, db, resources, channel, memberId, "file", file);
		return channel;
	}
	if (method === "GET" && !action) {
		const previewId = previews?.shareId(channel);
		const lastGuestRequest = await runtime.lastGuestRequest(chat.conversation);
		sendJson(res, 200, {
			...(await inheritedAccess(db, chat.project, channel)),
			...(links?.origin && { guestLinks: origin ? "optional" : "only" }),
			inheritedMembers: (
				await db.all<Pick<Member, "id" | "name" | "role"> & { source: string; online: number; joined: number }>(
					`SELECT g.principal AS id,g.name,c.name AS source,g.role,g.session_hash IS NOT NULL AS joined,r.seen>? AS online
 FROM tome_app_guest_access g JOIN tome_app_members m ON m.id=g.principal JOIN tome_app_channels c ON c.id=m.channel_id
 LEFT JOIN tome_app_discussion_readers r ON r.channel=g.channel_id AND r.member=g.principal
 WHERE g.channel_id=? AND g.id!=g.principal AND g.expires>? ORDER BY g.name,g.principal`,
					Date.now() - 30000,
					channel,
					Date.now(),
				)
			).map((m) => ({ ...m, online: !!m.online, joined: !!m.joined })),
			workspace: await accessLimits(db, "workspace", channel),
			project: await accessLimits(db, "project", chat.project),
			conversation: await accessLimits(db, "conversation", channel),
			effective: await accessLimits(db, "effective", channel),
			files: await fileChoices(db, channel),
			...(resources.size ? { resources: await choices(db, resources, channel) } : {}),
			...(previewId !== undefined && { previewId }),
			members: await sessionRoster(db, channel, previewId),
			...(lastGuestRequest && { lastGuestRequest }),
			posts: await posts(db, channel),
		} satisfies SharedDiscussion);
		return;
	}
	if (method === "POST" && !action) {
		const online = url.searchParams.get("online") === "1";
		const endpoint = online ? links?.origin : origin;
		if (!endpoint) throw new HttpError(409, "Sharing changed. Refresh and choose a connection.");
		const { name, role } = parseSchema(InviteSchema, await readJsonBody(req, 1024));
		if (/^(owner|tome)$/i.test(name)) throw new HttpError(400, "Choose a different name.");
		const id = randomUUID();
		const token = secret();
		await db.transaction(async (tx) => {
			await tx.run("DELETE FROM tome_app_members WHERE expires<=?", Date.now());
			const added = await tx.get(
				"INSERT INTO tome_app_members(id,channel_id,name,role,invite_hash,expires) VALUES(?,?,?,?,?,?) ON CONFLICT(channel_id,name) DO NOTHING RETURNING id",
				id,
				channel,
				name,
				role,
				hash(token),
				Date.now() + day * 1000,
			);
			if (!added) throw new HttpError(409, "This name already has an invitation. Remove it or choose another name.");
			if (online) {
				await tx.run("INSERT INTO tome_app_temporary_members(member) VALUES(?)", id);
				links?.invite(endpoint, id);
			}
		});
		sendJson(res, 201, { url: `${endpoint}/share/${id}#${token}` });
		return channel;
	}
	if (method === "POST" && action === "messages") {
		const raw = await readJsonBody(req, 40000);
		await db.transaction((tx) => append(tx, channel, "owner", "Owner", raw));
	} else if (memberId && (method === "PATCH" || method === "DELETE")) {
		const update = method === "PATCH" ? parseSchema(ChangeRoleSchema, await readJsonBody(req, 1024)) : undefined;
		await db.transaction(async (tx) => {
			const changed = update
				? await tx.get(
						"UPDATE tome_app_members SET role=?,control=?,history=? WHERE id=? AND channel_id=? AND expires>? RETURNING id",
						update.role,
						update.control ?? "none",
						update.history ?? "none",
						memberId,
						channel,
						Date.now(),
					)
				: await tx.get("DELETE FROM tome_app_members WHERE id=? AND channel_id=? RETURNING id", memberId, channel);
			if (!changed) throw missing();
			if (update && (update.role === "viewer" || !update.history || update.history === "none"))
				await tx.run(
					"DELETE FROM tome_app_resource_grants WHERE member=? AND channel=? AND extension=':session'",
					memberId,
					channel,
				);
			if (update?.role === "viewer")
				await tx.run(
					"UPDATE tome_app_resource_grants SET access='read' WHERE member=? AND channel=? AND extension=':preview' AND access='edit'",
					memberId,
					channel,
				);
		});
	} else throw missing();
	sendJson(res, 200, { ok: true });
	return channel;
}

export async function guestDiscussion(
	{ req, res, url, method }: ApiRequest,
	db: SqliteDatabase,
	runtime: WorkspaceRuntime,
	attachmentsDir: string,
	notesEnabled: boolean,
	resources: Resources,
	previews?: AppContext["previews"],
) {
	const base = url.pathname.replace(/^(\/api\/share\/[a-f0-9-]{36})\/in\/(ch-[a-f0-9-]{10})(?=\/|$)/, "$1");
	const selected = base !== url.pathname ? url.pathname.split("/")[5] : undefined;
	const match =
		/^\/api\/share\/([a-f0-9-]{36})(?:\/(join|messages|presence|stop|notes|agent|preview\/[a-f0-9-]{36}|(?:files\/(att-[a-f0-9-]{12})|resources\/([a-z][a-z0-9-]*)\/([a-zA-Z0-9_-]{1,96}))))?$/.exec(
			base,
		);
	const principal = match?.[1];
	if (!principal) throw missing();
	const id = selected ? `${principal}:${selected}` : principal;
	const cookie = `__Host-tome_app_share_${principal}`;
	if (!selected && method === "POST" && match?.[2] === "join") {
		const { token } = parseSchema(JoinSchema, await readJsonBody(req, 256));
		const session = secret();
		const lifetime = 7 * day;
		const joined = await db.get<{ channel: string }>(
			"UPDATE tome_app_members SET invite_hash=NULL,session_hash=?,expires=? WHERE id=? AND invite_hash=? AND expires>? RETURNING channel_id AS channel",
			hash(session),
			Date.now() + lifetime * 1000,
			id,
			hash(token),
			Date.now(),
		);
		if (!joined) throw denied();
		sendJson(
			res,
			200,
			{ ok: true },
			{
				"set-cookie": `${cookie}=${session}; Path=/; Max-Age=${lifetime}; Secure; HttpOnly; SameSite=Strict`,
			},
		);
		return joined.channel;
	}
	const session = parseCookieHeader(req.headers.cookie)[cookie];
	if (!session) throw denied();
	if (!selected && match?.[2] === "agent" && method === "POST")
		return requestAgent({ req, res, url, method }, db, runtime, id, hash(session));
	if (!selected && match?.[2]?.startsWith("preview/")) {
		await sharedPreview(
			{ req, res, url, method },
			db,
			previews,
			id,
			hash(session),
			match[2].slice("preview/".length),
		);
		return;
	}
	if (match?.[2] === "presence" && method === "POST") {
		sendJson(
			res,
			200,
			await discussionPresence(db, { member: id, session: hash(session) }, await readJsonBody(req, 256)),
		);
		return;
	}
	if (match?.[4] && match[5])
		return sharedResource(
			{ req, res, url, method },
			db,
			resources,
			{ member: id, sessionHash: hash(session) },
			match[4],
			match[5],
		);
	if (match?.[2] === "notes" && notesEnabled) {
		await notes({ req, res, method, url }, db, { member: id, sessionHash: hash(session) });
		return;
	}
	if (match?.[3] && method === "GET") {
		await downloadSharedFile(db, attachmentsDir, id, hash(session), match[3], res);
		return;
	}
	if (method === "POST" && match?.[2] === "stop") {
		const member = await db.get<{ channel: string; control: string }>(
			"SELECT channel_id AS channel,control FROM tome_app_guest_access WHERE id=? AND session_hash=? AND expires>?",
			id,
			hash(session),
			Date.now(),
		);
		if (!member) throw denied();
		if (member.control !== "stop") throw new HttpError(403, "The owner has not shared stop access.");
		const runId = await runtime.currentRunId(member.channel);
		if (runId) {
			if (runId !== url.searchParams.get("runId"))
				throw new HttpError(409, "The active task changed. Refresh before stopping it.");
			await runtime.stopChannel(member.channel, runId);
		}
		sendJson(res, 200, { ok: true });
		return member.channel;
	}
	const write = method === "POST" && match?.[2] === "messages";
	if (!write && (method !== "GET" || match?.[2])) throw missing();
	const raw = write ? await readJsonBody(req, 40000) : undefined;
	const handle = async (tx: SqliteExecutor) => {
		const member = await tx.get<Pick<Member, "name" | "role" | "control" | "history"> & { channel: string }>(
			"SELECT channel_id AS channel,name,role,control,history FROM tome_app_guest_access WHERE id=? AND session_hash=? AND expires>?",
			id,
			hash(session),
			Date.now(),
		);
		if (!member) throw denied();
		const { channel, name, role } = member;
		if (write) {
			if (role !== "collaborator") throw new HttpError(403, "Only collaborators may post.");
			await append(tx, channel, id, name, raw);
			return channel;
		}
		return {
			channel,
			control: member.control,
			history: member.history,
			feed: { name, role, posts: await posts(tx, channel) } satisfies GuestDiscussion,
		};
	};
	const result = !write && db.readTransaction ? await db.readTransaction(handle) : await db.transaction(handle);
	if (typeof result === "string") {
		sendJson(res, 200, { ok: true });
		return result;
	}
	const previewId = previews?.shareId(result.channel);
	const access =
		!selected && (result.history !== "none" || previewId)
			? await sessionAccess(db, id, hash(session), previewId)
			: undefined;
	const showTask = result.control !== "none" || !!access?.canSteer;
	const runId = showTask ? await runtime.currentRunId(result.channel) : undefined;
	const work = showTask
		? {
				active: !!runId,
				canStop: result.control === "stop",
				...(result.control === "stop" && runId !== undefined && { runId }),
			}
		: undefined;
	const feed: GuestDiscussion = { ...result.feed, ...(work !== undefined && { work }) };
	if (access?.canSteer) feed.canSteer = true;
	if (previewId && access?.preview) feed.preview = { id: previewId, access: access.preview };
	const discussions = await db.all<{ id: string; name: string }>(
		"SELECT CASE WHEN g.id=g.principal THEN '' ELSE c.id END AS id,c.name FROM tome_app_guest_access g JOIN tome_app_channels c ON c.id=g.channel_id WHERE g.principal=? AND g.session_hash=? AND g.expires>? ORDER BY c.name",
		principal,
		hash(session),
		Date.now(),
	);
	if (discussions.length > 1 || selected) feed.discussions = discussions;
	if (resources.size) feed.resources = await available(db, resources, { member: id, sessionHash: hash(session) });
	const files = await db.all<{ id: string; filename: string }>(
		`SELECT a.id,a.filename ${sharedFiles}`,
		id,
		hash(session),
		Date.now(),
	);
	if (files.length) feed.files = files;
	if (
		notesEnabled &&
		(await db.get(
			"SELECT 1 FROM tome_app_shared_notes WHERE member=? AND session_hash=? AND expires>? LIMIT 1",
			id,
			hash(session),
			Date.now(),
		))
	)
		feed.hasNotes = true;
	if (result.history === "answers" || result.history === "conversation") {
		const messages = await runtime.sharedMessages(result.channel);
		feed.history = result.history;
		feed.messages = messages
			.flatMap(({ id: entry, role, guest, content, isCompaction, toolCalls, errorMessage, stopReason }) => {
				if (!content || isCompaction || toolCalls?.length || errorMessage || stopReason === "aborted") return [];
				if (role !== "assistant" && !(role === "user" && result.history === "conversation")) return [];
				return [
					{
						id: hash(session + entry).slice(0, 24),
						role,
						...(guest !== undefined && { guest }),
						content: content.slice(0, 16000),
					},
				];
			})
			.slice(-50);
		if (
			!(await db.get(
				"SELECT 1 FROM tome_app_guest_access WHERE id=? AND session_hash=? AND history=? AND expires>?",
				id,
				hash(session),
				result.history,
				Date.now(),
			))
		)
			throw denied();
	}
	sendJson(res, 200, feed);
}
