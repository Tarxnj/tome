import { defineExtension, defineTool } from "@tome/agent";
import { TerminalSessions } from "@tome/environments/node";
import type { ExecutionEnv } from "@tome/environments";
import { Type } from "typebox";
import type { Agent } from "@tome/shared";
import type { HostSession } from "../../../src/extensions/app-registry.js";
import { HttpError } from "@tome/kit/http";
import type { TomeDb } from "../../../src/storage/database.js";
import type { ExtensionHost } from "../../../src/extensions/host-context.js";
import { scrubbedChildEnv, sha256Hex } from "../../../src/security.js";
import { requireMachineAccess, requireWork } from "./machine-work.js";
import { remoteTerminalsEnabled } from "./remote-workspace.js";
import { forgetPosition, tail, terminalOutput } from "./terminal-output.js";
import { mkdirSync, existsSync } from "node:fs";
import { delimiter, join } from "node:path";

function available(command: string) {
	return (process.env.PATH ?? "").split(delimiter).some((path) => path && existsSync(join(path, command)));
}
export function hasNamedTerminals() {
	return process.platform === "win32" || available("python3");
}

export function chatTerminals(dataDir: string, channelId: string, cwd: string) {
	const directory = join(dataDir, "terminal-service");
	const builtin = process.platform === "win32" || existsSync(join(directory, "terminals.lock")) || !available("tmux");
	return new TerminalSessions({
		scope: JSON.stringify([dataDir, channelId, cwd]),
		cwd,
		env: scrubbedChildEnv(),
		...(builtin && { directory }),
	});
}

type SessionFolder = { id: string; folder: string; agentId: string; machine: string | null };

function remoteScope(db: TomeDb, channel: string, machine: string, cwd: string) {
	return JSON.stringify([db.dataDir, channel, machine, db.ssh.managed(machine)?.id, cwd]);
}

export async function authorizeRemoteTerminal(
	db: TomeDb,
	agent: Agent,
	remote: ExecutionEnv,
	named: boolean,
	session?: HostSession,
) {
	const machine = remote.id.slice(4);
	if (!remote.id.startsWith("ssh:") || remote.cwd !== db.ssh.root(machine))
		throw new HttpError(403, "The selected remote workspace is unavailable.");
	await requireMachineAccess(db, agent.id, machine, "terminal", session);
	if (named) {
		if (machine !== agent.projectMachine || !remoteTerminalsEnabled(agent, remote.cwd))
			throw new HttpError(403, "Remote terminals require both terminal and remote command access.");
		await requireWork(db, agent.id, machine);
	}
}

export function remoteChatTerminals(db: TomeDb, channel: string, remote: ExecutionEnv) {
	const scope = remoteScope(db, channel, remote.id.slice(4), remote.cwd);
	return new TerminalSessions({ scope, remote, cwd: remote.cwd, tmux: process.env.TOME_REMOTE_TMUX === "1" });
}

export async function namedRemoteBackend(sessions: TerminalSessions) {
	const backend = await sessions.backend();
	if (backend === "tmux" && process.env.TOME_REMOTE_TMUX !== "1") return;
	return backend;
}

async function cleanupFor(db: TomeDb, { id, folder, agentId, machine }: SessionFolder) {
	if (!machine) return () => closeChatTerminals(db.dataDir, id, folder);
	const agent = await db.getAgent(agentId, id);
	if (!agent || !remoteTerminalsEnabled(agent, folder) || folder !== db.ssh.root(machine)) return;
	await requireWork(db, agentId, machine);
	await requireMachineAccess(db, agentId, machine, "terminal");
	const target = db.ssh.targets().get(machine);
	if (!target) return;
	const scope = remoteScope(db, id, machine, folder);
	return async () => {
		const remote = target.environment(folder);
		try {
			const terminals = new TerminalSessions({
				remote,
				scope,
				cwd: folder,
				tmux: process.env.TOME_REMOTE_TMUX === "1",
			});
			if (await namedRemoteBackend(terminals)) await closeAll(terminals);
		} finally {
			await remote.cleanup();
		}
	};
}

export async function removeWithTerminals<T>(
	db: TomeDb,
	target: { channelId: string } | { agentId: string },
	remove: () => Promise<T>,
) {
	if (db.isolateWorkspaces || !hasNamedTerminals()) return remove();
	// Capture current and earlier folders before the channel deletion cascades.
	const channel = "channelId" in target;
	const sessions = await db.sqlite.all<SessionFolder>(
		`WITH chats AS (
			SELECT c.id,c.agent_id AS agentId,a.workspace_dir,a.project_machine AS machine FROM tome_app_channels c
			JOIN tome_app_agents a ON a.id=c.agent_id WHERE c.${channel ? "id" : "agent_id"}=?
		 )
		 SELECT c.id, c.agentId, c.machine, coalesce(w.folder,c.workspace_dir) AS folder FROM chats c
		 LEFT JOIN tome_app_checkouts w ON w.channel=c.id WHERE coalesce(c.machine,'')=''
		 UNION SELECT c.id,c.agentId,c.machine,f.folder FROM chats c JOIN tome_app_terminal_folders f ON f.channel=c.id`,
		channel ? target.channelId : target.agentId,
	);
	const warn = () => console.warn("A terminal could not be closed after deleting its chat.");
	const cleanup = await Promise.all(sessions.map((row) => cleanupFor(db, row).catch(() => undefined)));
	const deleted = await remove();
	if (deleted) {
		for (const close of cleanup) await close?.().catch(warn);
	}
	return deleted;
}

export async function closeChatTerminals(dataDir: string, channelId: string, cwd: string) {
	if (!hasNamedTerminals()) return;
	await closeAll(chatTerminals(dataDir, channelId, cwd));
}

async function closeAll(sessions: TerminalSessions) {
	await Promise.all((await sessions.list()).map((name) => sessions.close(name)));
}

function requireRemote(env: ExecutionEnv | undefined, machine: string, cwd: string) {
	if (!env || env.id !== `ssh:${machine}` || env.cwd !== cwd)
		throw new Error("The selected remote workspace is unavailable.");
	return env;
}

export function terminalExtension(host: ExtensionHost) {
	const terminal = defineTool({
		name: "terminal",
		replay: "unsafe",
		description:
			"Keep a named shell in this chat. Open or send with command to submit a line, or text and an optional key for interactive input. Read returns only new output. Wait for output, a literal pattern or the foreground shell with waitFor and timeoutMs. Capture the screen, check status, interrupt a job, list or close shells. Use bash for single commands with exit codes.",
		parameters: Type.Object({
			action: Type.Enum(["open", "send", "read", "wait", "capture", "status", "interrupt", "list", "close"]),
			name: Type.Optional(Type.String({ pattern: "^[a-zA-Z][a-zA-Z0-9_-]{0,47}$" })),
			text: Type.Optional(Type.String({ maxLength: 16384 })),
			command: Type.Optional(Type.String({ minLength: 1, maxLength: 16384 })),
			waitFor: Type.Optional(Type.Enum(["output", "shell"])),
			pattern: Type.Optional(Type.String({ minLength: 1, maxLength: 1024 })),
			timeoutMs: Type.Optional(Type.Integer({ minimum: 1, maximum: 30000 })),
			key: Type.Optional(
				Type.Enum([
					"Enter",
					"C-c",
					"C-d",
					"Escape",
					"Tab",
					"Up",
					"Down",
					"Left",
					"Right",
					"BSpace",
					"Home",
					"End",
					"Delete",
				]),
			),
			lines: Type.Optional(Type.Integer({ minimum: 1, maximum: 1000 })),
		}),
		async execute({ action, name = "main", text = "", key, command, waitFor, pattern, timeoutMs, lines }, api) {
			const { workspaceDir, ctx, agent } = await host.resolveToolContext(api);
			if (host.db.isolateWorkspaces || ctx.readOnly || !agent?.enabledTools.includes("terminal"))
				throw new Error("Terminal access is disabled for this chat.");
			const machine = agent.projectMachine;
			if (machine) {
				if (
					!remoteTerminalsEnabled(agent, workspaceDir) ||
					(ctx.allowedTools && !ctx.allowedTools.includes("remote_command"))
				)
					throw new Error("Remote terminals require both terminal and remote command access.");
				await authorizeRemoteTerminal(host.db, agent, requireRemote(api.env, machine, workspaceDir), true);
			} else if (api.env?.id.startsWith("ssh:")) throw new Error("No machine is selected for this chat.");
			const scope = machine ? remoteScope(host.db, ctx.channelId, machine, workspaceDir) : workspaceDir;
			const sessions = machine
				? remoteChatTerminals(host.db, ctx.channelId, requireRemote(api.env, machine, workspaceDir))
				: chatTerminals(host.db.dataDir, ctx.channelId, workspaceDir);
			const position = sha256Hex(JSON.stringify([ctx.agentId, ctx.channelId, scope, name]));
			if (command && (text || key)) throw new Error("Choose a command or interactive input.");
			if (pattern && waitFor) throw new Error("Choose a literal pattern or waitFor.");
			const condition = pattern ? { pattern } : (waitFor ?? (action === "wait" ? "output" : undefined));
			const input = command || text || key ? ([command ?? text, command ? "Enter" : key] as const) : undefined;
			if (action === "send" && !input) throw new Error("Supply a command, text or a key.");
			if (input && action !== "open" && action !== "send") throw new Error("Use open or send for terminal input.");
			if (condition && !["open", "send", "read", "wait"].includes(action))
				throw new Error("Use open, send, read or wait to wait for output.");
			if (timeoutMs && !condition) throw new Error("Specify what to wait for.");
			api.signal.throwIfAborted();
			if (machine && !(await namedRemoteBackend(sessions)))
				throw new Error(
					"This worker cannot keep a terminal. Choose a native Linux or macOS worker or enable remote tmux.",
				);
			if (action === "open") {
				if (!machine) mkdirSync(workspaceDir, { recursive: true });
				await host.db.sqlite.run(
					"INSERT OR IGNORE INTO tome_app_terminal_folders(channel, folder) VALUES (?,?)",
					ctx.channelId,
					workspaceDir,
				);
				await sessions.open(name);
				if (!(await host.db.getChannel(ctx.channelId))) {
					await sessions.close(name);
					throw new Error("The chat was deleted while opening the terminal.");
				}
				await forgetPosition(api, position);
			}
			if (action === "read" || action === "wait" || condition) {
				const output = await terminalOutput(api, sessions, position, name, { lines, condition, timeoutMs, input });
				return { output: [{ type: "text", text: output.text }], details: { name, action, ...output.details } };
			}
			let reply: string;
			switch (action) {
				case "list":
					reply = (await sessions.list()).join("\n") || "No running terminals.";
					break;
				case "open":
				case "send":
					if (input) await sessions.send(name, ...input);
					reply = action === "open" ? `Opened ${name}` : `Sent to ${name}. Read its output to check the result.`;
					break;
				case "close":
					await sessions.close(name);
					await forgetPosition(api, position);
					reply = `Closed ${name}`;
					break;
				case "interrupt":
					if (!machine && process.platform === "win32")
						throw new Error("Windows line input cannot interrupt a job. Use close to end the shell.");
					await sessions.send(name, "", "C-c");
					reply = `Sent Ctrl+C to ${name}. Check status to confirm the foreground job stopped.`;
					break;
				case "status": {
					if (!(await sessions.list()).includes(name)) {
						reply = `${name} is not running.`;
						break;
					}
					const view = await sessions.observe(name, undefined, api.signal);
					const size = view.columns && view.rows ? ` Size ${view.columns}×${view.rows}.` : "";
					reply = `${name} is running. Foreground ${view.foreground}${view.command ? ` (${view.command})` : ""}.${size}`;
					break;
				}
				case "capture": {
					const screen = await sessions.capture(name);
					reply =
						screen === undefined
							? `Recent text only. Screen rendering requires tmux.\n${tail(await sessions.read(name, lines))}`
							: tail(screen) || "(empty screen)";
					break;
				}
			}
			return { output: [{ type: "text", text: reply }], details: { name, action } };
		},
	});
	return defineExtension({ name: "tome-terminals", tools: [terminal] });
}
