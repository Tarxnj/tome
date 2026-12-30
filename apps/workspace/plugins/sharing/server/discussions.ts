import {
	changeSessionGrant,
	sessionRoster,
	guestInputs,
	requestAgent,
	sharedPreview,
	sessionAccess,
} from "./session-access.js";
import { sharingManagement } from "./management.js";
import { canManageSharing, sharingRolePolicy, type SharingActor } from "./sharing-roles.js";
import { createSharingInvitation, joinSharingInvitation } from "./invitations.js";
import type { RolePolicy } from "@tome/kit/permissions";
import type { AppContext } from "../../../src/extensions/app-registry.js";
import { discussionPresence, discussionReaders } from "./participants.js";
import type { GuestWait } from "./guest-updates.js";
import type { GuestLinks } from "./guest-links.js";
import { changeAccess, inheritedAccess } from "./inherited-access.js";
import { available, changeGrant, choices, sharedResource, type Resources } from "./resources.js";
import { syncWidget, widgetResources } from "../../attachments/server/widget-collaboration.js";
import { notes } from "../../notes/server/routes.js";
import { fileChoices, downloadSharedFile } from "./files.js";
import type { WorkspaceRuntime } from "../../../src/workspace-runtime.js";
import type { SqliteDatabase, SqliteExecutor } from "@tome/kit/sqlite";
import {
	chatWidget,
	ChangeRoleSchema,
	ProjectSharingSchema,
	SharingLimitChangeSchema,
	JoinSchema,
	PostSchema,
	type DiscussionPost,
	type DiscussionSummary,
	type Member,
	type SharedDiscussion,
	type GuestDiscussion,
} from "@tome/shared";
import { HttpError, parseSchema, readJsonBody, sendJson, type ApiRequest } from "@tome/kit/http";
import { parseCookieHeader, credentialHash as hash } from "@tome/kit/auth/node";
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
	policy: RolePolicy = sharingRolePolicy(),
) {
	const management = /^\/api\/channels\/([^/]+)\/sharing\/management(?:\/|$)/.exec(url.pathname);
	if (management?.[1])
		return sharingManagement(
			{ req, res, url, method },
			db,
			{ kind: "owner" },
			management[1],
			resources,
			policy,
			origin ?? links?.origin,
			links,
		);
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
	if (memberId && action === `members/${memberId}/session`) {
		if (method !== "PUT") throw missing();
		await changeSessionGrant(db, channel, memberId, await readJsonBody(req, 512), previews);
		sendJson(res, 200, { ok: true });
		return channel;
	}
	if (memberId && extension && resource)
		return changeGrant({ req, res, url, method }, db, resources, channel, memberId, extension, resource);
	if (
		(action === "workspace" || action === "project" || action === "conversation") &&
		(method === "PUT" || method === "PATCH")
	) {
		const body = await readJsonBody(req, 1024);
		const policy =
			method === "PUT" ? parseSchema(ProjectSharingSchema, body) : parseSchema(SharingLimitChangeSchema, body);
		const fields = ["posting", "history", "downloads", "stop"] as const;
		const changes = fields
			.filter((field) => policy[field] !== undefined)
			.map((field) => `${field}=excluded.${field}`);
		const [table, key, id] = (
			{
				workspace: ["tome_app_workspace_limits", "id", 1],
				project: ["tome_app_sharing_limits", "project", chat.project],
				conversation: ["tome_app_chat_limits", "channel", channel],
			} as const
		)[action];
		await db.run(
			`INSERT INTO ${table}(${key},posting,history,downloads,stop) VALUES(?,?,?,?,?)
			ON CONFLICT DO UPDATE SET ${changes.join(",")}`,
			id,
			...fields.map((field) => Number(policy[field] ?? true)),
		);
		sendJson(res, 200, { ok: true });
		return channel;
	}
	if (file && memberId) return changeGrant({ req, res, url, method }, db, resources, channel, memberId, "file", file);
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
		const result = await createSharingInvitation(
			db,
			{ kind: "owner" },
			channel,
			await readJsonBody(req, 4096),
			resources,
			policy,
			endpoint,
			online,
			links,
		);
		sendJson(res, 201, result);
		return channel;
	}
	if (method === "POST" && action === "messages") {
		const raw = await readJsonBody(req, 40000);
		await db.transaction((tx) => append(tx, channel, "owner", "Owner", raw));
	} else if (memberId && (method === "PATCH" || method === "DELETE")) {
		const update = method === "PATCH" ? parseSchema(ChangeRoleSchema, await readJsonBody(req, 1024)) : undefined;
		await db.transaction(async (tx) => {
			const expected = update?.expected;
			if (expected) {
				const current = await tx.get<Pick<Member, "role" | "control" | "history">>(
					"SELECT role,control,history FROM tome_app_members WHERE id=? AND channel_id=? AND expires>?",
					memberId,
					channel,
					Date.now(),
				);
				if (!current) throw missing();
				if (
					current.role !== expected.role ||
					current.control !== expected.control ||
					current.history !== expected.history
				)
					throw new HttpError(409, "These permissions changed. Review the current settings and try again.");
			}
			const changedRole = update && update.role !== expected?.role ? update.role : null;
			const changed = update
				? await tx.get(
						"UPDATE tome_app_members SET role=?,control=?,history=?,read_only=CASE WHEN direct THEN coalesce(?='viewer',read_only) ELSE read_only END WHERE id=? AND channel_id=? AND expires>? RETURNING id",
						update.role,
						update.control ?? "none",
						update.history ?? "none",
						changedRole,
						memberId,
						channel,
						Date.now(),
					)
				: await tx.get("DELETE FROM tome_app_members WHERE id=? AND channel_id=? RETURNING id", memberId, channel);
			if (!changed) throw missing();
			if (update && (changedRole === "viewer" || !update.history || update.history === "none"))
				await tx.run(
					"DELETE FROM tome_app_resource_grants WHERE member=? AND channel=? AND extension=':session'",
					memberId,
					channel,
				);
			if (changedRole === "viewer")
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

async function guestMember(db: SqliteExecutor, id: string, session: string, require?: "stop") {
	const member = await db.get<
		Required<Pick<Member, "name" | "role" | "control" | "history">> & { channel: string; resourceOnly: number }
	>(
		"SELECT channel_id AS channel,name,role,control,history,resource_extension IS NOT NULL AS resourceOnly FROM tome_app_guest_access WHERE id=? AND session_hash=? AND expires>?",
		id,
		session,
		Date.now(),
	);
	if (!member) throw denied();
	if (require === "stop" && member.control !== "stop")
		throw new HttpError(403, "The owner has not shared stop access.");
	return member;
}

export async function guestDiscussion(
	{ req, res, url, method }: ApiRequest,
	db: SqliteDatabase,
	runtime: WorkspaceRuntime,
	attachmentsDir: string,
	notesEnabled: boolean,
	resources: Resources,
	previews: AppContext["previews"] | undefined,
	wait: GuestWait | undefined,
	objects?: Pick<NonNullable<AppContext["objects"]>, "invalidate">,
	policy: RolePolicy = sharingRolePolicy(),
	endpoint?: string,
	links?: GuestLinks,
) {
	// Imported conversations have different IDs. Access still requires this invitation's grant and session.
	const base = url.pathname.replace(/^(\/api\/share\/[a-f0-9-]{36})\/in\/[A-Za-z0-9_-]+(?=\/|$)/, "$1");
	const selected = base !== url.pathname ? url.pathname.split("/")[5] : undefined;
	const management = /^(\/api\/share\/[a-f0-9-]{36})\/management(?:\/|$)/.exec(base);
	const match =
		/^\/api\/share\/([a-f0-9-]{36})(?:\/(join|messages|presence|stop|notes|agent(?:\/withdraw)?|preview\/[a-f0-9-]{36}|(?:files\/(att-[a-f0-9-]{12})|resources\/([a-z][a-z0-9-]*)\/([a-zA-Z0-9_-]{1,96})(\/widget)?)))?$/.exec(
			base,
		);
	const principal = match?.[1] ?? management?.[1]?.split("/").at(-1);
	if (!principal) throw missing();
	const id = selected ? `${principal}:${selected}` : principal;
	const cookie = `__Host-tome_app_share_${principal}`;
	if (!selected && method === "POST" && match?.[2] === "join") {
		const { token, name } = parseSchema(JoinSchema, await readJsonBody(req, 1024));
		const joined = await joinSharingInvitation(db, id, token, name, policy, resources);
		if (!joined) throw denied();
		const member = joined.value.member;
		if (endpoint && links?.owns(base)) links.invite(endpoint, member);
		sendJson(
			res,
			200,
			{ ok: true, ...(member !== principal && { path: `/share/${member}` }) },
			{
				"set-cookie": `__Host-tome_app_share_${member}=${joined.session}; Path=/; Max-Age=${Math.floor(joined.value.lifetime / 1000)}; Secure; HttpOnly; SameSite=Strict`,
			},
		);
		return joined.value.channel;
	}
	const session = parseCookieHeader(req.headers.cookie)[cookie];
	if (!session) throw denied();
	const sessionHash = hash(session);
	const actor: SharingActor = { kind: "guest", id, sessionHash };
	if (management) {
		const member = await guestMember(db, id, sessionHash);
		return sharingManagement(
			{ req, res, url, method },
			db,
			actor,
			member.channel,
			resources,
			policy,
			endpoint,
			links,
		);
	}
	if (!selected && (match?.[2] === "agent" || match?.[2] === "agent/withdraw") && method === "POST")
		return requestAgent({ req, res, url, method }, db, runtime, id, sessionHash);
	if (!selected && match?.[2]?.startsWith("preview/")) {
		await sharedPreview({ req, res, url, method }, db, previews, id, sessionHash, match[2].slice("preview/".length));
		return;
	}
	if (match?.[2] === "presence" && method === "POST") {
		sendJson(
			res,
			200,
			await discussionPresence(db, { member: id, session: sessionHash }, await readJsonBody(req, 256)),
		);
		return;
	}
	if (match?.[4] && match[5]) {
		const extension = match[4];
		const resource = match[5];
		const widget = extension === "attachments" && resources.get(extension)?.api === widgetResources;
		const request = { req, res, url, method };
		const guest = { member: id, sessionHash };
		if (match[6]) {
			if (!widget) throw missing();
			return syncWidget(request, db, guest, resource, attachmentsDir, objects);
		}
		await sharedResource(request, db, resources, guest, extension, resource);
		if (widget && method === "PUT") objects?.invalidate(chatWidget, resource);
		return;
	}
	if (match?.[2] === "notes" && notesEnabled) {
		await notes({ req, res, method, url }, db, { member: id, sessionHash });
		return;
	}
	if (match?.[3] && method === "GET") {
		await downloadSharedFile(db, attachmentsDir, id, sessionHash, match[3], res);
		return;
	}
	if (method === "POST" && match?.[2] === "stop") {
		const { channel } = await guestMember(db, id, sessionHash, "stop");
		const runId = await runtime.currentRunId(channel);
		if (runId) {
			if (runId !== url.searchParams.get("runId"))
				throw new HttpError(409, "The active task changed. Refresh before stopping it.");
			await guestMember(db, id, sessionHash, "stop");
			await runtime.stopChannel(channel, runId);
		}
		sendJson(res, 200, { ok: true });
		return channel;
	}
	if (method === "POST" && match?.[2] === "messages") {
		const raw = await readJsonBody(req, 40000);
		const channel = await db.transaction(async (tx) => {
			const { channel, name, role, resourceOnly } = await guestMember(tx, id, sessionHash);
			if (resourceOnly) throw new HttpError(403, "This invitation shares one item.");
			if (role !== "collaborator") throw new HttpError(403, "Only collaborators may post.");
			await append(tx, channel, id, name, raw);
			return channel;
		});
		sendJson(res, 200, { ok: true });
		return channel;
	}
	if (method !== "GET" || match?.[2]) throw missing();

	const initial = await guestMember(db, id, sessionHash);
	const { channel, history } = initial;
	// An update can land while we read the transcript. Start following before taking the snapshot.
	if (req.headers["if-none-match"]) wait?.watch(channel);
	const maySteer = !selected && history !== "none" && initial.role === "collaborator";
	const showTask = initial.control !== "none" || maySteer;
	const runId = showTask ? await runtime.currentRunId(channel) : undefined;
	const messages = history !== "none" ? await runtime.sharedMessages(channel) : undefined;

	// Run and transcript lookups can outlast a grant. Read all the guest-visible metadata
	// from one snapshot after those calls, without holding a transaction during them.
	const read = async (tx: SqliteExecutor) => {
		const previewId = previews?.shareId(channel);
		const current = selected
			? { ...(await guestMember(tx, id, sessionHash)), canSteer: false, preview: null }
			: await sessionAccess(tx, id, sessionHash, previewId);
		const feed: GuestDiscussion = {
			name: current.name,
			role: current.role,
			posts: initial.resourceOnly ? [] : await posts(tx, channel),
			...(initial.resourceOnly && { resourceOnly: true }),
		};
		const shared = await available(tx, resources, { member: id, sessionHash });
		if (await canManageSharing(tx, actor, channel, policy, shared.items)) feed.canManage = true;
		const discussions = await tx.all<{ id: string; name: string }>(
			"SELECT CASE WHEN g.id=g.principal THEN '' ELSE c.id END AS id,c.name FROM tome_app_guest_access g JOIN tome_app_channels c ON c.id=g.channel_id WHERE g.principal=? AND g.session_hash=? AND g.expires>? ORDER BY c.name,c.id",
			principal,
			sessionHash,
			Date.now(),
		);
		if (discussions.length > 1 || selected) feed.discussions = discussions;
		if (resources.size) feed.resources = shared.resources;
		if (shared.files.length) feed.files = shared.files;
		if (
			notesEnabled &&
			(await tx.get(
				"SELECT 1 FROM tome_app_shared_notes WHERE member=? AND session_hash=? AND expires>? LIMIT 1",
				id,
				sessionHash,
				Date.now(),
			))
		)
			feed.hasNotes = true;
		if (current.canSteer) {
			feed.canSteer = true;
			const waiting = await guestInputs(tx, channel, id);
			if (waiting.length) feed.messageQueue = waiting;
		}
		if (previewId && current.preview) feed.preview = { id: previewId, access: current.preview };
		if (showTask && (current.control !== "none" || current.canSteer)) {
			const canStop = current.control === "stop";
			feed.work = { active: !!runId, canStop, ...(canStop && runId !== undefined && { runId }) };
		}
		if (messages && current.history === history && history !== "none") feed.history = history;
		return feed;
	};
	const feed = await (db.readTransaction ? db.readTransaction(read) : db.transaction(read));
	if (messages && feed.history) {
		feed.messages = messages
			.flatMap(({ id: entry, role, guest, content, isCompaction, toolCalls, errorMessage, stopReason }) => {
				if (!content || isCompaction || toolCalls?.length || errorMessage || stopReason === "aborted") return [];
				if (role !== "assistant" && !(role === "user" && feed.history === "conversation")) return [];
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
	}
	// Validate the guest's current view before reusing the copy in their open tab.
	const etag = `"${hash(sessionHash + JSON.stringify(feed))}"`;
	if (wait) res.setHeader("Preference-Applied", wait.preference);
	if (req.headers["if-none-match"] === etag) {
		if (wait && performance.now() < wait.until) return wait;
		res.writeHead(304, { etag, "cache-control": "no-store" }).end();
		return;
	}
	sendJson(res, 200, feed, { etag });
}
