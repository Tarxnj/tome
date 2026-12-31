import { TerminalEnded, type TerminalSessions, type AttachedShell } from "@tome/environments/node";
import { TerminalInputSchema, type Agent } from "@tome/shared";
import { Check } from "typebox/value";
import type { WebSocket } from "ws";
import { HttpError } from "@tome/kit/http";
import type { AppContext, HostSession } from "../../../src/extensions/app-registry.js";
import { watchMachineAccess } from "./machine-work.js";
import { authorizeRemoteTerminal, namedRemoteBackend, remoteChatTerminals } from "./terminals.js";
import type { TerminalResume } from "../../computer/server/terminal-sessions.js";

export function finishTerminal(ws: WebSocket, type: "ended" | "revoked") {
	if (ws.readyState !== ws.OPEN) return;
	ws.send(JSON.stringify({ type }));
	ws.close(type === "ended" ? 1000 : 1008);
}

type Remote = NonNullable<Awaited<ReturnType<AppContext["runtime"]["remoteWorkspace"]>>>;

export async function prepareRemoteTerminal(
	{ db, computer, events }: Pick<AppContext, "db" | "computer" | "events">,
	remote: Remote,
	agent: Agent,
	chatId: string,
	named: string | null,
	resume: TerminalResume | undefined,
	session?: HostSession,
) {
	const { env } = remote;
	const machine = env.id.slice(4);
	const target = db.ssh.targets().get(machine);
	if (!target) throw new HttpError(403, "Machine unavailable.");
	const authorize = async (viewer?: HostSession) => {
		const current = await db.getAgent(agent.id, chatId || undefined);
		if (!current || (chatId && (await db.getChannel(chatId))?.agentId !== agent.id))
			throw new HttpError(403, "No terminal access.");
		await authorizeRemoteTerminal(db, current, env, !!named, viewer);
		target.signal?.throwIfAborted();
	};
	await authorize(session);
	const sessions = named ? remoteChatTerminals(db, chatId, env) : undefined;
	const backend = sessions && (await namedRemoteBackend(sessions));
	if (sessions && !backend) throw new HttpError(403, "Remote terminal unavailable.");
	const key = named ? JSON.stringify([remote.session, named]) : remote.session;
	const tmux = sessions && named && backend === "tmux" ? sessions.remoteAttachment(named) : undefined;
	if (tmux && sessions && named && !(await sessions.list()).includes(named))
		return (ws: WebSocket) => finishTerminal(ws, "ended");
	return (ws: WebSocket) => {
		let instance: string | undefined;
		const revoke = () => {
			if (ws.readyState !== ws.OPEN) return;
			finishTerminal(ws, "revoked");
			// Losing one device's grant must not stop another authorized viewer.
			if (!target.signal?.aborted)
				void authorize()
					.catch(async () => {
						if (backend !== "worker") await computer.closeTerminal(key);
						if (sessions && named && (instance || tmux)) await sessions.close(named, instance);
					})
					.catch(() => undefined);
		};
		const allowed = async (identity?: string) => {
			instance ??= identity;
			try {
				await authorize(session);
				return ws.readyState === ws.OPEN;
			} catch {
				revoke();
				return false;
			}
		};
		let checks = 0;
		const refresh = () => {
			if (ws.readyState !== ws.OPEN) return;
			if (!checks++) ws.pause();
			void allowed().finally(() => {
				if (!--checks) ws.resume();
			});
		};
		events.monitor(ws);
		const stop = watchMachineAccess(db, machine, refresh);
		const unobserve = events.observe((event) => {
			if (event.type === "agents.updated" || (event.type === "channel.deleted" && event.channelId === chatId))
				refresh();
		});
		target.signal?.addEventListener("abort", revoke, { once: true });
		ws.once("close", () => {
			stop();
			unobserve();
			target.signal?.removeEventListener("abort", revoke);
		});
		if (sessions && named && backend === "worker") {
			void streamRemoteTerminal(ws, sessions, named, resume, allowed);
		} else {
			const attach = tmux ? () => target.prepareTerminal(env.cwd, tmux) : remote.attach;
			void allowed()
				.then((ok) => {
					if (ok) computer.attachTerminalSocket(agent.id, agent.workspaceDir, ws, key, attach, resume);
				})
				.catch(() => ws.close(1011, "Terminal unavailable."));
		}
	};
}

async function streamRemoteTerminal(
	ws: WebSocket,
	sessions: TerminalSessions,
	name: string,
	from: TerminalResume | undefined,
	allowed: (identity: string) => Promise<boolean>,
) {
	let view: AttachedShell | undefined;
	const detach = () => {
		const prior = view;
		view = undefined;
		prior?.detach();
	};
	ws.once("close", detach);
	ws.once("error", detach);
	try {
		const shell = await sessions.connect(name, from?.id ? { instance: from.id, offset: from.offset } : undefined);
		view = shell;
		if (ws.readyState !== ws.OPEN || !(await allowed(shell.instance)) || ws.readyState !== ws.OPEN) return;
		ws.send(
			JSON.stringify({
				type: "scrollback",
				id: shell.instance,
				offset: shell.offset,
				end: shell.end,
				skipped: shell.skipped,
				cols: shell.columns,
				rows: shell.rows,
			}),
		);
		let replay = shell.end - shell.offset;
		const ready = () => ws.send(JSON.stringify({ type: "ready" }));
		if (!replay) ready();
		let pending = 0;
		ws.on("message", (raw) => {
			if (replay || ws.readyState !== ws.OPEN) return;
			try {
				const msg: unknown = JSON.parse(raw.toString());
				if (!Check(TerminalInputSchema, msg)) return ws.close(1007, "Invalid terminal message");
				if (msg.type === "input") {
					const data = Buffer.from(msg.data);
					if (data.length > 65536) return ws.close(1009, "Terminal input too large");
					pending += data.length;
					if (pending > 256 * 1024) return ws.close(1013, "Too much pending terminal input");
					void shell.write(data).then(
						() => {
							pending -= data.length;
						},
						() => ws.close(1011, "Terminal input failed"),
					);
				} else if (msg.cols >= 10 && msg.rows >= 4) {
					shell.resize(Math.min(msg.cols, 400), Math.min(msg.rows, 200));
				}
			} catch {
				ws.close(1007, "Invalid terminal message");
			}
		});
		for await (const bytes of shell.output) {
			if (ws.readyState !== ws.OPEN || (ws.isPaused && !(await allowed(shell.instance)))) return;
			if (ws.bufferedAmount >= 2 * 1024 * 1024) return ws.close(1013, "Reconnect to resume output");
			ws.send(bytes, { binary: true });
			if (replay) {
				replay = Math.max(0, replay - bytes.length);
				if (!replay) ready();
			}
		}
		finishTerminal(ws, "ended");
	} catch (error) {
		if (error instanceof TerminalEnded) finishTerminal(ws, "ended");
		else if (ws.readyState === ws.OPEN) ws.close(1011, "Reconnect to resume output");
	} finally {
		detach();
	}
}
