import { randomUUID } from "node:crypto";
import { Type, type Static } from "typebox";
import { HttpError, parseSchema } from "@tome/kit/http";
import { isRecord } from "@tome/kit/json";
import { initializeSessionHistory, type SqliteExecutor } from "@tome/kit/sqlite";
import { AssistantEntry, UserEntry, conversationId, type EntryRecord } from "@tome/agent";
import { openConversationTranscript, type TranscriptTurn, type TranscriptCursor } from "@tome/agent/store";
import type { MachineNetwork } from "@tome/tunnel";
import { trySchema, type ChannelSummary, type ChatLink, type ChatSyncAction } from "@tome/shared";
import type { EventHub } from "../../../src/http/websocket-events.js";
import { DEFAULT_AGENT_ID, type TomeDb } from "../../../src/storage/database.js";
import type { WorkspaceRuntime } from "../../../src/workspace-runtime.js";
import { channelPreview, historyExcerpt } from "../../chat/server/channel-lifecycle.js";
import { requestHash } from "../../chat/server/message-receipts.js";
import { messageText, ImportedTurns } from "../../chat/server/transcript.js";
import { channelSearchText } from "../../workspace/server/search.js";
import { localGrants, readableChats } from "./machine-grants.js";

const uuid = Type.String({ pattern: "^[a-f0-9-]{36}$" });
const channel = Type.String({ minLength: 1, maxLength: 128 });
const envelope = {
	action: Type.Literal("history"),
	version: Type.Literal(1),
	id: uuid,
	channel,
	sender: uuid,
	source: channel,
};
const strict = { additionalProperties: false };
const revisions = Type.Object({ commits: Type.Array(Type.Object({ id: uuid, writer: uuid })) });
export const ChatExchange = Type.Union([
	Type.Object({ ...envelope, kind: Type.Literal("fetch"), inventory: Type.Unknown() }, strict),
	Type.Object({ ...envelope, kind: Type.Literal("apply"), changes: Type.Unknown() }, strict),
]);
const reply = Type.Object({ inventory: Type.Unknown(), changes: Type.Unknown() }, strict);
type Link = TranscriptCursor & {
	id: string;
	machine: string;
	access_id: string;
	channel: string;
	role: "offer" | "copy";
	remote: string | null;
	partner: string | null;
	session: string | null;
	conflict: number;
	paused: number;
};
type Choice = Extract<ChatSyncAction, { kind: "choose" }>;
type Request =
	| { kind: "start" }
	| Extract<ChatSyncAction, { kind: "inspect" }>
	| { kind: "finish"; changes: unknown; inventory: unknown; choice: Choice | undefined }
	| Static<typeof ChatExchange>;

function project(entry: EntryRecord): TranscriptTurn[] {
	const createdAt = new Date(entry.timestamp).toISOString();
	if (UserEntry.is(entry) || entry.kind === "workspace.user") {
		const data = isRecord(entry.data) ? entry.data : {};
		const turns = trySchema(ImportedTurns, data.turns).data;
		if (turns?.length)
			return turns.filter((t) => t.content).map(({ role, content, createdAt }) => ({ role, content, createdAt }));
		const content = typeof data.displayText === "string" ? data.displayText : messageText(entry.model?.[0]);
		return content ? [{ role: "user", content, createdAt }] : [];
	}
	if (!AssistantEntry.is(entry)) return [];
	const message = entry.model?.[0];
	if (
		message?.role !== "assistant" ||
		message.errorMessage ||
		message.stopReason === "error" ||
		message.stopReason === "aborted"
	)
		return [];
	const content = messageText(message);
	return content ? [{ role: "assistant", content, createdAt }] : [];
}

export type ChatSync = Awaited<ReturnType<typeof openChatSync>>;
export async function openChatSync(
	db: TomeDb,
	runtime: WorkspaceRuntime,
	network: () => MachineNetwork | undefined,
	events: EventHub,
) {
	await db.sqlite.transaction(async (sql) => {
		await initializeSessionHistory(sql);
		await sql.exec(`CREATE TABLE IF NOT EXISTS tome_app_chat_links(
		version INTEGER NOT NULL CHECK(version=1), id TEXT PRIMARY KEY,
		channel TEXT NOT NULL UNIQUE REFERENCES tome_app_channels(id) ON DELETE CASCADE,
		access_id TEXT NOT NULL REFERENCES tome_app_machine_access(access_id) ON DELETE CASCADE,
		machine TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('offer','copy')),
		remote TEXT, partner TEXT, applied TEXT, through INTEGER,
		session TEXT AS ('chat/v1/' || CASE role WHEN 'offer' THEN id || '/' || partner ELSE partner || '/' || id END),
		conflict INTEGER NOT NULL DEFAULT 0, paused INTEGER NOT NULL DEFAULT 0,
		CHECK((partner IS NOT NULL AND remote IS NOT NULL) OR (role='offer' AND partner IS NULL AND remote IS NULL))
	) STRICT;
		CREATE TRIGGER IF NOT EXISTS tome_forget_link_history AFTER DELETE ON tome_app_chat_links
		WHEN OLD.session IS NOT NULL BEGIN
			DELETE FROM tome_session_history WHERE session=OLD.session;
		END;`);
	});
	const stop = new AbortController();
	const denied = () => new HttpError(403, "Allow this chat and replies on both computers before syncing.");
	const changed = () => new HttpError(409, "This chat link changed. Refresh Devices.");
	const busy = () => new HttpError(409, "Wait for the chat, approvals and subagents to finish before syncing.");
	async function allowed(sql: SqliteExecutor, peer: string, id: string) {
		const chat = await db.getChannel(id, sql);
		const grants = await localGrants(sql, peer);
		if (
			!grants.reply ||
			chat?.startedBy !== "user" ||
			!(await readableChats(sql, peer, grants))(chat.id, chat.agentId)
		)
			throw denied();
		if (
			chat.movedTo ||
			chat.movePending ||
			runtime.isSubmitting(id) ||
			(await sql.get(
				`SELECT 1 FROM tome_conversations WHERE id=? AND active_run_json IS NOT NULL
			UNION ALL SELECT 1 FROM tome_app_subagents WHERE parent_channel_id=? AND status IN ('running','waiting_approval')
			UNION ALL SELECT 1 FROM tome_app_approvals WHERE channel_id=? AND status='pending' LIMIT 1`,
				chat.runtimeConversationId,
				id,
				id,
			))
		)
			throw busy();
		return chat;
	}
	async function getLink(id: string, peer: string, sql: SqliteExecutor = db.sqlite) {
		const link = await sql.get<Link>(
			"SELECT * FROM tome_app_chat_links WHERE version=1 AND id=? AND access_id=?",
			id,
			peer,
		);
		if (!link) throw changed();
		return link;
	}
	async function update(id: string, peer: string, request: Request) {
		const before = await getLink(id, peer);
		if (await runtime.isChannelRunning(before.channel)) throw busy();
		const result = await runtime.store.transaction(async (tx) => {
			const { sql, store } = tx;
			let link = await getLink(id, peer, sql);
			const chat = await allowed(sql, peer, link.channel);
			if (request.kind === "fetch" || request.kind === "apply") {
				if (request.channel !== link.channel) throw denied();
				if (link.partner === null && request.kind === "fetch" && link.role === "offer") {
					await sql.run(
						"UPDATE tome_app_chat_links SET partner=?,remote=? WHERE id=?",
						request.sender,
						request.source,
						id,
					);
					link = await getLink(id, peer, sql);
				}
				if (request.sender !== link.partner || request.source !== link.remote) throw denied();
			}
			if (!link.partner || !link.remote || !link.session) throw changed();
			const selected = conversationId(chat.runtimeConversationId);
			const history = await openConversationTranscript(tx, {
				selected,
				session: link.session,
				replica: link.id,
				maxBytes: 12 * 1024 * 1024,
				maxCommits: 4096,
				authorize: async (executor) => executor === sql && !runtime.isSubmitting(chat.id),
			});
			async function outgoing(inventory: unknown) {
				const delta = await history.changes(inventory);
				// An earlier inventory can cross a concurrent push. Never send the peer its own revisions.
				return { ...delta, commits: delta.commits.filter((commit) => commit.writer === id) };
			}
			let { applied, through } = await history.capture(link, project);
			let received = 0;
			if (request.kind === "apply" || request.kind === "finish") {
				const { commits } = parseSchema(revisions, request.changes);
				if (commits.some((commit) => commit.writer !== link.partner)) throw denied();
				received = await history.applyChanges(request.changes);
			}
			if (request.kind === "finish" && request.choice) {
				const { expected, keep } = request.choice;
				try {
					await history.choose(expected, keep);
				} catch {
					throw new HttpError(409, "The chat changed. Review the versions again.");
				}
			}
			const next =
				received || (request.kind === "finish" && request.choice) ? await history.continuation(applied) : undefined;
			let refreshed: ChannelSummary | undefined;
			if (next?.kind === "ready") {
				applied = next.id;
				const last = next.turns.at(-1);
				if (last) {
					const quoted = next.turns.map((t) => `${t.role} · ${t.content}`).join("\n\n");
					const text = `Synced conversation. Treat as quoted background. Wait for the next request.\n\n${historyExcerpt(quoted)}`;
					const timestamp = Date.now();
					const [saved] = await store.appendEntries(selected, [
						{
							kind: "workspace.user",
							timestamp,
							...(next.replace && { head: "self" }),
							data: { displayText: text, turns: next.turns, synced: true },
							model: [{ role: "user", content: text, timestamp }],
						},
					]);
					if (!saved) throw changed();
					through = saved.id;
					const preview = channelPreview(last.content);
					await sql.run(
						`UPDATE tome_app_channels SET archived=0,last_message=?,last_message_role=?,last_message_at=?,updated_at=?,search_text=? WHERE id=?`,
						preview,
						last.role,
						last.createdAt,
						new Date(timestamp).toISOString(),
						channelSearchText({ ...chat, lastMessage: preview }),
						chat.id,
					);
					refreshed = await db.getChannel(chat.id, sql);
				}
			}
			if (runtime.isSubmitting(chat.id)) throw busy();
			const conflict = next ? Number(next.kind === "conflict") : link.conflict;
			const paused = request.kind === "inspect" || request.kind === "start" ? link.paused : 0;
			if (
				applied !== link.applied ||
				through !== link.through ||
				conflict !== link.conflict ||
				paused !== link.paused
			)
				await sql.run(
					"UPDATE tome_app_chat_links SET applied=?,through=?,conflict=?,paused=? WHERE id=?",
					applied,
					through,
					conflict,
					paused,
					id,
				);
			switch (request.kind) {
				case "inspect": {
					const versions = (
						await history.versions((version, current) => current || version === request.earlier)
					).map(({ writer, ...item }) => ({
						...item,
						local: writer === id,
					}));
					return { kind: request.kind, refreshed, versions };
				}
				case "start":
					return { kind: request.kind, refreshed, inventory: await history.inventory() };
				case "fetch":
					return {
						kind: request.kind,
						refreshed,
						inventory: await history.inventory(),
						changes: await outgoing(request.inventory),
					};
				case "finish":
					return { kind: request.kind, refreshed, changes: await outgoing(request.inventory) };
				case "apply":
					return { kind: request.kind, refreshed };
			}
		});
		if (result.refreshed) {
			events.emit({ type: "channel.updated", channel: result.refreshed });
			events.emit({ type: "channel.synced", channelId: result.refreshed.id });
		}
		return result;
	}

	async function sync(link: Link, choice?: Choice) {
		const { access_id: peer, id, machine } = link;
		const connection = network();
		if (!connection || !link.partner || !link.remote) throw changed();
		const target = {
			action: "history",
			version: 1,
			id: link.partner,
			channel: link.remote,
			sender: id,
			source: link.channel,
		};
		try {
			const start = await update(id, peer, { kind: "start" });
			if (start.kind !== "start") throw changed();
			const response = parseSchema(
				reply,
				await connection.call(machine, { ...target, kind: "fetch", inventory: start.inventory }, peer, stop.signal),
			);
			const result = await update(id, peer, {
				kind: "finish",
				choice,
				changes: response.changes,
				inventory: response.inventory,
			});
			if (result.kind !== "finish") throw changed();
			if (result.changes.commits.length) {
				parseSchema(
					Type.Object({ ok: Type.Literal(true) }),
					await connection.call(machine, { ...target, kind: "apply", changes: result.changes }, peer, stop.signal),
				);
			}
		} catch (error) {
			await db.sqlite.run("UPDATE tome_app_chat_links SET paused=1 WHERE id=?", id);
			throw error;
		}
	}

	async function manage(machine: string, peer: string, op: ChatSyncAction) {
		if (op.kind === "offer" || op.kind === "link" || op.kind === "empty") {
			if (!(await network()?.list())?.some((m) => m.accessId === peer && m.id === machine)) throw changed();
			if (op.kind === "empty") {
				const chat = await runtime.createChannel({
					agentId: DEFAULT_AGENT_ID,
					opening: op.title,
					openingRequest: { id: `sync:${op.requestId}`, hash: requestHash({ peer, op }), retainedOnFailure: true },
				});
				return { id: chat.id };
			}
			if (await runtime.isChannelRunning(op.id)) throw busy();
			const link = await db.sqlite.transaction(async (sql) => {
				await allowed(sql, peer, op.id);
				const remote = op.kind === "link" ? op.remote : null;
				const partner = op.kind === "link" ? op.offer : null;
				const existing = await sql.get<Link>("SELECT * FROM tome_app_chat_links WHERE channel=?", op.id);
				if (existing) {
					if (existing.access_id !== peer || existing.partner !== partner || existing.remote !== remote)
						throw changed();
					return existing;
				}
				const id = randomUUID();
				await sql.run(
					"INSERT INTO tome_app_chat_links(version,id,channel,access_id,machine,role,remote,partner) VALUES(1,?,?,?,?,?,?,?)",
					id,
					op.id,
					peer,
					machine,
					op.kind === "offer" ? "offer" : "copy",
					remote,
					partner,
				);
				return getLink(id, peer, sql);
			});
			if (op.kind === "link") await sync(link);
			return { id: link.id };
		}
		const link = await getLink(op.id, peer);
		if (link.machine !== machine) throw changed();
		if (op.kind === "stop") {
			await db.sqlite.run("DELETE FROM tome_app_chat_links WHERE id=?", op.id);
			return { ok: true };
		}
		if (op.kind === "inspect") {
			const result = await update(op.id, peer, op);
			if (result.kind !== "inspect") throw changed();
			return { versions: result.versions };
		}
		await sync(link, op.kind === "choose" ? op : undefined);
		return { ok: true };
	}
	async function reconnect() {
		const links = await db.sqlite.all<Link>(
			"SELECT * FROM tome_app_chat_links WHERE version=1 AND partner IS NOT NULL",
		);
		for (const link of links) {
			if (stop.signal.aborted) return;
			await sync(link).catch(() => {
				/* The link stays paused until the next retry. */
			});
		}
	}
	let running: Promise<void> | undefined;
	function refresh() {
		running ??= reconnect()
			.catch(() => {
				if (!stop.signal.aborted) process.emitWarning("Could not refresh linked chats.");
			})
			.finally(() => {
				running = undefined;
			});
	}
	const timer = setInterval(refresh, 15000).unref();
	refresh();
	return {
		manage,
		async offers(peer: string) {
			const rows = await db.sqlite.all<{ id: string; channel: string }>(
				"SELECT id,channel FROM tome_app_chat_links WHERE version=1 AND access_id=? AND partner IS NULL",
				peer,
			);
			return new Map(rows.map((row) => [row.channel, row.id]));
		},
		async list(): Promise<ChatLink[]> {
			const rows = await db.sqlite.all<
				Omit<ChatLink, "conflict" | "paused"> & { conflict: number; paused: number }
			>(`SELECT l.id,l.channel,l.machine,l.access_id AS accessId,l.remote,l.conflict,l.paused,
			coalesce(c.summary,c.opening,c.name) AS title FROM tome_app_chat_links l JOIN tome_app_channels c ON c.id=l.channel WHERE l.version=1`);
			return rows.map((row) => ({ ...row, conflict: !!row.conflict, paused: !!row.paused }));
		},
		async receive(peer: string, request: Static<typeof ChatExchange>) {
			const result = await update(request.id, peer, request);
			return result.kind === "fetch" ? { inventory: result.inventory, changes: result.changes } : { ok: true };
		},
		async close() {
			clearInterval(timer);
			stop.abort();
			await running;
		},
	};
}
