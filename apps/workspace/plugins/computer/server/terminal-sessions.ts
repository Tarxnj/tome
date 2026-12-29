import { isolatedCommand } from "../../../src/workers/workspace-isolation.js";
import { isUtf8 } from "node:buffer";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { Check } from "typebox/value";
import { TerminalInputSchema } from "@tome/shared";
import { WebSocket } from "ws";
import { scrubbedChildEnv } from "../../../src/security.js";

import { randomUUID } from "node:crypto";
import { TerminalBuffer, terminalCommand, terminalInput, terminalResize } from "@tome/environments/node";
export interface TerminalResume {
	readonly id: string | null;
	readonly offset: number;
}

const byteClients = new WeakSet<WebSocket>();

function replay(ws: WebSocket, session: AgentTerminalSession, from?: TerminalResume) {
	const cursor = from && from.id === session.id && from.offset <= session.output.position ? from.offset : 0;
	const part = session.output.read(cursor);
	// Only an overrun may drop the opening bytes of a code point. A resumed
	// decoder knows how to combine continuation bytes with its previous frame.
	let trim = 0;
	if (part.skipped > 0) while (trim < 3 && ((part.bytes[trim] ?? 0) & 0xc0) === 0x80) trim++;
	const retained = part.bytes.subarray(trim);
	if (byteClients.has(ws)) {
		ws.send(
			JSON.stringify({
				type: "scrollback",
				id: session.id,
				offset: part.offset + trim,
				end: part.next,
				skipped: part.skipped + trim,
				cols: session.cols,
				rows: session.rows,
			}),
		);
		if (retained.length) ws.send(retained, { binary: true });
	} else if (retained.length) {
		if (isUtf8(retained)) ws.send(JSON.stringify({ type: "snapshot", data: retained.toString("utf8") }));
		else {
			ws.send(JSON.stringify({ type: "reset" }));
			ws.send(retained, { binary: true });
		}
	}
	ws.send(JSON.stringify({ type: "ready" }));
}

export interface AgentTerminalSession {
	child: ChildProcess;
	readonly output: TerminalBuffer;
	readonly id: string;
	cols: number;
	rows: number;
}

export type TerminalAttach =
	| readonly string[]
	| (() => Promise<import("@tome/environments/node").SshLaunch & { signal: AbortSignal | undefined }>);
export interface TerminalState {
	starting?: Promise<AgentTerminalSession>;
	terminalClients: Set<WebSocket>;
	terminal: AgentTerminalSession | null;
}
function sendPtyFrame(child: ChildProcess, kind: 0 | 1, payload: Buffer): void {
	if (!child.stdin || child.killed || !child.stdin.writable) return;
	const input = terminalInput(process.platform, kind, payload);
	if (input !== undefined) child.stdin.write(input);
}

export function openTerminal(
	state: TerminalState,
	workspaceDir: string,
	cols: number,
	rows: number,
	attach: readonly string[],
	isolate: boolean,
	changed: () => void,
	environment?: Record<string, string>,
): AgentTerminalSession {
	if (state.terminal && !state.terminal.child.killed && state.terminal.child.exitCode === null) {
		return state.terminal;
	}
	mkdirSync(workspaceDir, { recursive: true });
	const command = terminalCommand(attach);
	const [bin, ...args] = isolate ? isolatedCommand(workspaceDir, command) : command;
	if (!bin) throw new Error("Missing terminal command.");
	const child = spawn(bin, args, {
		cwd: workspaceDir,
		detached: process.platform !== "win32",
		windowsHide: true,
		env: {
			...scrubbedChildEnv(),
			...environment,
			TERM: "xterm-256color",
			COLORTERM: "truecolor",
			TOME_PTY_COLS: String(cols),
			TOME_PTY_ROWS: String(rows),
		},
		stdio: ["pipe", "pipe", "pipe"],
	});

	const history = new TerminalBuffer();
	const session: AgentTerminalSession = {
		child,
		id: randomUUID(),
		output: history,

		cols,
		rows,
	};
	state.terminal = session;
	for (const ws of state.terminalClients)
		if (ws.readyState === WebSocket.OPEN && byteClients.has(ws)) replay(ws, session);

	child.stdin?.on("error", () => child.kill());
	const finished = (color: 31 | 90, message: string) => {
		if (state.terminal !== session) return;
		state.terminal = null;
		const notice = Buffer.from(`\r\n\x1b[${color}m[${message}]\x1b[0m\r\n`);
		for (const ws of state.terminalClients) {
			if (ws.readyState === WebSocket.OPEN) ws.send(notice, { binary: true });
		}
		changed();
	};
	child.on("error", (err) => finished(31, `terminal unavailable: ${err.message}`));
	child.on("close", () => finished(90, "shell exited — press any key to restart"));

	const emitOutput = (chunk: Buffer) => {
		if (state.terminal !== session) return;
		history.append(chunk);
		for (const ws of state.terminalClients) {
			if (ws.readyState !== WebSocket.OPEN) continue;
			if (ws.bufferedAmount >= 2 * 1024 * 1024) ws.close(1013, "Reconnect to resume output");
			else ws.send(chunk, { binary: true });
		}
	};
	child.stdout?.on("data", emitOutput);
	if (process.platform === "win32") child.stderr?.on("data", emitOutput);
	else child.stderr?.resume();

	changed();
	return session;
}

export async function attachTerminalClient(
	state: TerminalState,
	ws: WebSocket,
	ensure: () => AgentTerminalSession | Promise<AgentTerminalSession>,
	from?: TerminalResume,
) {
	const opened = ensure();
	const session = opened instanceof Promise ? await opened : opened;
	if (ws.readyState !== WebSocket.OPEN) return;
	state.terminalClients.add(ws);

	if (from) byteClients.add(ws);
	replay(ws, session, from);

	ws.on("message", async (raw) => {
		try {
			if (!state.terminalClients.has(ws)) return;
			const msg: unknown = JSON.parse(raw.toString());
			if (!Check(TerminalInputSchema, msg)) return ws.close(1007, "Invalid terminal message");
			if (msg.type === "input") {
				const active = ensure();
				const session = active instanceof Promise ? await active : active;
				if (state.terminalClients.has(ws)) sendPtyFrame(session.child, 0, Buffer.from(msg.data, "utf8"));
			} else if (state.terminal && msg.cols >= 10 && msg.rows >= 4) {
				const current = state.terminal;
				const cols = Math.min(400, msg.cols);
				const rows = Math.min(200, msg.rows);
				current.cols = cols;
				current.rows = rows;
				sendPtyFrame(current.child, 1, terminalResize(cols, rows));
			}
		} catch (error) {
			if (error instanceof SyntaxError) ws.close(1007, "Invalid terminal message");
			else ws.close(1011, "Terminal input failed");
		}
	});

	const detach = () => state.terminalClients.delete(ws);
	ws.on("close", detach);
	ws.on("error", detach);
}
