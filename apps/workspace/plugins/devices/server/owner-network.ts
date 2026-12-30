import type { LinkedDevices } from "./linked-devices.js";
import type { AuthManager } from "../../providers/server/auth-manager.js";
import { Type } from "typebox";
import type { MachineNetwork } from "@tome/tunnel";
import { projectAccess, projectPaths } from "../../projects/server/inheritance.js";
import { requestHash } from "../../chat/server/message-receipts.js";
import {
	canReadChats,
	MachineGrantsSchema,
	SendMessageSchema,
	type MachineGrants,
	type MachineStatus,
	type TranscriptPage,
} from "@tome/shared";
import type { WorkspaceRuntime } from "../../../src/workspace-runtime.js";
import { DEFAULT_AGENT_ID, type TomeDb } from "../../../src/storage/database.js";
import { HttpError, parseSchema } from "@tome/kit/http";
import { acceptMove, moveThread, reviewMove, Digest, ImportRequest, Receipt } from "./thread-transfer.js";

const id = Type.String({ minLength: 1, maxLength: 128 });
const machine = Type.String({ pattern: "^[a-z0-9][a-z0-9.-]{0,251}[a-z0-9]$" });
const content = Type.String({ minLength: 1, maxLength: 16000, pattern: "\\S" });
const Status = Type.Object({
	read: Type.Boolean(),
	reply: Type.Boolean(),
	busy: Type.Integer({ minimum: 0 }),
	available: Type.Boolean(),
	imports: Type.Boolean(),
});
const read = { action: Type.Literal("read"), id, before: Type.Optional(id) };
const browse = { action: Type.Literal("browse") };
const requestId = SendMessageSchema.properties.requestId;
const run = { action: Type.Literal("run"), content, requestId };
const reply = { action: Type.Literal("reply"), content, requestId, id };
const Incoming = Type.Union([
	Type.Object({ action: Type.Literal("sign-out"), message: Type.Unknown() }, { additionalProperties: false }),
	Type.Object({ action: Type.Literal("status") }),
	Type.Object(browse),
	Type.Object(read),
	Type.Object(run),
	Type.Object(reply),
	ImportRequest,
]);
const enrollment = Type.String({ pattern: "^[A-Za-z0-9_-]{43}$" });
const destination = { machine, accessId: Type.Optional(enrollment) };
const Outgoing = Type.Union([
	Type.Object(
		{
			action: Type.Literal("access"),
			machine,
			accessId: enrollment,
			revision: Type.Integer({ minimum: 0 }),
			grants: MachineGrantsSchema,
		},
		{ additionalProperties: false },
	),
	Type.Object({ ...destination, ...browse }),
	Type.Object({ ...destination, ...read }),
	Type.Object({ ...destination, ...run }),
	Type.Object({ ...destination, ...reply }),
	Type.Object({ machine, action: Type.Literal("review"), id }),
	Type.Object({ ...destination, action: Type.Literal("move"), id, digest: Digest }),
]);

const noAccess: MachineGrants = { chats: [], reply: false, run: false, imports: false };
async function localGrants(db: TomeDb, peer: string) {
	const stored = await db.sqlite.get<{ grants: string }>(
		"SELECT grants FROM tome_app_machine_access WHERE access_id=?",
		peer,
	);
	return stored ? parseSchema(MachineGrantsSchema, JSON.parse(stored.grants)) : noAccess;
}

async function machineMessages(runtime: WorkspaceRuntime, id: string, recent: TranscriptPage, before?: string) {
	const changed = () => new HttpError(409, "The conversation changed. Return to the latest messages.");
	let page = recent;
	if (before) {
		const through = Number(/^(?:entry|import)-([1-9]\d*)(?:-\d+)?$/.exec(before)?.[1]);
		const previous = Number.isSafeInteger(through) && (await runtime.transcriptPage(id, through));
		if (!previous) throw changed();
		page = previous;
	}
	const visible = ({ messages }: TranscriptPage) =>
		messages.filter(
			(m) =>
				!m.isCompaction && !m.errorMessage && m.stopReason !== "error" && m.stopReason !== "aborted" && m.content,
		);
	const text = visible(page);
	if (before) {
		const end = text.findIndex((m) => m.id === before);
		if (end < 0) throw changed();
		text.length = end;
	}
	while (text.length <= 100 && page.earlierThrough !== undefined) {
		const earlier = await runtime.transcriptPage(id, page.earlierThrough);
		if (!earlier) throw changed();
		text.unshift(...visible(earlier));
		page = earlier;
	}
	const messages = text.slice(-100).map((m) => ({
		id: m.id,
		role: m.role,
		content: m.content.length > 12000 ? `${m.content.slice(0, 12000)}… [Open the host to see the rest]` : m.content,
	}));
	return { messages, before: text.length > 100 ? messages[0]?.id : undefined };
}

export async function machineRequest(
	db: TomeDb,
	runtime: WorkspaceRuntime,
	auth: AuthManager,
	peer: string,
	body: unknown,
	linked?: LinkedDevices,
) {
	const request = parseSchema(Incoming, body);
	if (request.action === "sign-out") {
		if (!linked) throw new HttpError(409, "Linked sign-out is unavailable.");
		return linked.receive(peer, request.message);
	}
	const grants = await localGrants(db, peer);
	const canRead = canReadChats(grants);
	const denied = () => new HttpError(403, "This host has not allowed that machine action.");
	const checksChats = request.action === "read" || request.action === "reply" || request.action === "browse";
	const paths =
		checksChats && grants.projects && Object.keys(grants.projects).length ? await projectPaths(db.sqlite) : undefined;
	let allowed: Set<string> | undefined;
	function mayRead(id: string, agentId: string) {
		return projectAccess(grants.projects, paths?.get(agentId), !allowed || allowed.has(id));
	}
	if (checksChats) {
		if (!canRead || (request.action === "reply" && !grants.reply)) throw denied();
		if (grants.chats !== "all") {
			allowed = new Set(grants.chats);
			const created = await db.sqlite.all<{ channel: string; origin: string }>(
				"SELECT channel,origin FROM tome_app_machine_chats WHERE access_id=?",
				peer,
			);
			for (const row of created) if (row.origin === "run" ? grants.run : grants.imports) allowed.add(row.channel);
		}
		if (request.action !== "browse") {
			const chat = await db.getChannel(request.id);
			if (chat?.startedBy !== "user" || !mayRead(request.id, chat.agentId)) throw denied();
		}
	}
	async function remember(id: string, origin: "run" | "import") {
		await db.sqlite.run(
			"INSERT OR IGNORE INTO tome_app_machine_chats(channel,access_id,origin) VALUES (?,?,?)",
			id,
			peer,
			origin,
		);
		return { id };
	}
	switch (request.action) {
		case "status": {
			const visibility = {
				read: canRead,
				reply: canRead && grants.reply,
				imports: grants.imports && !db.isolateWorkspaces,
			};
			if (!grants.run) return { ...visibility, available: false, busy: 0 };
			const { busy, waiting } = await runtime.getBusySets();
			const agent = await db.getAgent(DEFAULT_AGENT_ID);

			return {
				busy: new Set([...busy, ...waiting]).size,
				available: !!agent && !agent.paused && !!(await auth.resolveModelRef(agent)),
				...visibility,
			};
		}
		case "browse":
			return {
				threads: (await runtime.listChannels())
					.filter((c) => c.startedBy === "user" && mayRead(c.id, c.agentId))
					.map((c) => ({
						id: c.id,
						title: c.summary || c.opening || "Untitled thread",
						busy: c.busy || c.waitingApproval,
						movedTo: c.movedTo,
						movePending: c.movePending,
					})),
			};
		case "read": {
			const detail = await runtime.getChannelDetail(request.id, "page");
			if (detail?.channel.startedBy !== "user") throw new HttpError(404, "Thread not found.");
			return {
				busy: detail.channel.busy,
				waiting: detail.pendingApprovals.length > 0,
				movedTo: detail.channel.movedTo,
				movePending: detail.channel.movePending,
				...(await machineMessages(runtime, request.id, detail, request.before)),
				stream: !request.before && detail.streaming?.active ? detail.streaming.text.slice(-12000) : "",
			};
		}
		case "run":
		case "reply": {
			const message = {
				content: request.content,
				...(request.requestId && { requestId: `machine:${peer}:${request.action}:${request.requestId}` }),
			};
			if (request.action === "reply") {
				await runtime.sendMessage(request.id, message, "device");
				return { id: request.id };
			}
			if (!grants.run) throw denied();
			const chat = await runtime.createChannel({
				agentId: DEFAULT_AGENT_ID,
				opening: request.content,
				approvalMode: "ask_destructive",
				...(message.requestId && {
					openingRequest: { id: message.requestId, hash: requestHash(message), retainedOnFailure: true },
				}),
			});
			await remember(chat.id, "run");
			await runtime.sendMessage(chat.id, message, "device");
			return { id: chat.id };
		}
		case "import": {
			if (!grants.imports) throw denied();
			const imported = await acceptMove(db, runtime, request, peer);
			return remember(imported.id, "import");
		}
	}
}

async function inventory(db: TomeDb, network: MachineNetwork): Promise<MachineStatus[]> {
	const members = await network.list();
	const rows = await db.sqlite.all<{ access_id: string; grants: string; revision: number }>(
		"SELECT access_id,grants,revision FROM tome_app_machine_access",
	);
	const saved = new Map(rows.map((row) => [row.access_id, row]));
	return Promise.all(
		members.map(async (member) => {
			const row = saved.get(member.accessId);
			const grants = row ? parseSchema(MachineGrantsSchema, JSON.parse(row.grants)) : noAccess;
			const revision = row?.revision ?? 0;
			if (member.online) {
				try {
					const status = parseSchema(Status, await network.call(member.id, { action: "status" }, member.accessId));
					return { ...status, ...member, grants, revision };
				} catch {
					/* A host may disconnect between discovery and the live check. */
				}
			}
			return {
				...member,
				grants,
				revision,
				read: false,
				reply: false,
				online: false,
				available: false,
				imports: false,
				busy: 0,
			};
		}),
	);
}
export async function ownerRequest(db: TomeDb, runtime: WorkspaceRuntime, network: MachineNetwork, body: unknown) {
	try {
		if (body === undefined)
			return {
				machines: await inventory(db, network),
				pending: await db.sqlite.all(
					"SELECT channel AS id,machine,digest FROM tome_app_moves WHERE receipt IS NULL",
				),
			};
		const request = parseSchema(Outgoing, body);
		let target = request.machine;
		if (request.action === "access") {
			const peer = (await network.list()).find((member) => member.id === target);
			if (!peer || peer.accessId !== request.accessId)
				throw new HttpError(409, "Machine enrollment changed. Refresh Devices.");
			const value = request.grants;
			if (value.reply && !canReadChats(value))
				throw new HttpError(400, "Select chats or allow tasks before granting replies.");
			const json = JSON.stringify(value);
			const updated =
				request.revision === 0
					? await db.sqlite.runCounted(
							"INSERT OR IGNORE INTO tome_app_machine_access(access_id,grants,revision) VALUES (?,?,1)",
							peer.accessId,
							json,
						)
					: await db.sqlite.runCounted(
							"UPDATE tome_app_machine_access SET grants=?,revision=revision+1 WHERE access_id=? AND revision=?",
							json,
							peer.accessId,
							request.revision,
						);
			if (!updated) throw new HttpError(409, "Access changed in another window. Refresh Devices.");
			return { ok: true };
		}
		if (request.action === "review") return reviewMove(db, runtime, request.id);
		const { accessId, ...payload } = request;
		let expected = accessId;
		if (request.action === "run" || request.action === "reply") {
			// A lost reply must not send the same work to a different machine or enrollment.
			const key = request.requestId && `workspace:machine:${request.requestId}`;
			const previous = key
				? await runtime.store.getMemo<{ machine: string; accessId: string; hash: string }>(key)
				: undefined;
			if (!previous && request.action === "run" && target === "auto") {
				const chosen = (await inventory(db, network))
					.filter((m) => m.online && m.available)
					.sort((a, b) => a.busy - b.busy || a.id.localeCompare(b.id))[0];
				if (!chosen) throw new HttpError(409, "No linked machine is ready to run a task.");
				target = chosen.id;
				expected = chosen.accessId;
			}
			if (key) {
				const hash = requestHash(request);
				expected ??= previous?.accessId ?? (await network.list()).find((member) => member.id === target)?.accessId;
				if (!expected) throw new HttpError(409, "Machine enrollment changed. Refresh Devices.");
				const assigned =
					previous ??
					(await runtime.store.putMemo(key, { machine: target, accessId: expected, hash }, { ifAbsent: true }));
				if (assigned.hash !== hash)
					throw new HttpError(409, "This request ID was already used for different work.");
				target = assigned.machine;
				expected = assigned.accessId;
			}
		}
		if (request.action === "move") {
			const destination = (await inventory(db, network)).find((m) => m.id === target && m.online && m.imports);
			if (!destination) throw new HttpError(409, "Choose an online machine that can import a project.");
			if (expected && destination.accessId !== expected)
				throw new HttpError(409, "Machine enrollment changed. Review the destination again.");
			return await moveThread(db, runtime, network, request.id, target, request.digest, destination.accessId);
		}
		const result = await network.call(target, payload, expected);
		if (request.action === "run" || request.action === "reply")
			return { machine: target, id: parseSchema(Receipt, result).id };
		return result;
	} catch (error) {
		if (error instanceof HttpError) throw error;
		throw new HttpError(502, "Machine did not confirm the request. Check Devices before retrying.");
	}
}
