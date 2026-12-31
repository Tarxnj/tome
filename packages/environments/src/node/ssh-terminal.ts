import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { stripVTControlCharacters } from "node:util";
import { isRecord } from "@tome/kit/json";
import type { ExecutionEnv } from "../execution-env.ts";
import { stopSsh } from "./ssh-access.ts";
import { checkCursor, readReplay, type AttachedShell, type TerminalCursor } from "./terminal-connection.ts";
import { terminalName, receive } from "./terminal-ipc.ts";
import { checkTerminalSize } from "./terminal-process.ts";
import { completeBytes } from "./terminal-stream.ts";

type Request = (args: unknown[], signal?: AbortSignal) => Promise<unknown>;
type Command =
	| { action: "list" }
	| { action: "open"; name: string; cwd: string; env: NodeJS.ProcessEnv }
	| { action: "read"; name: string; instance?: string | undefined; offset?: number | undefined }
	| { action: "input"; name: string; data: string }
	| { action: "close"; name: string; instance?: string };
type Attach = () => Promise<ChildProcessWithoutNullStreams>;
const workers = new WeakMap<ExecutionEnv, { request: Request; attach: Attach }>();
const history = 128 * 1024;

export class TerminalEnded extends Error {
	constructor() {
		super("The terminal has ended.");
	}
}

export function registerRemoteTerminals(env: ExecutionEnv, attach: Attach, request: Request) {
	workers.set(env, { request, attach });
}

function workerReplay(reply: Record<string, unknown>, cursor?: TerminalCursor) {
	const replay = readReplay(reply, cursor);
	if (!/^[a-f0-9]{32}$/.test(replay.instance) || replay.end - replay.offset > history)
		throw new Error("Unexpected terminal identity or history.");
	return replay;
}

export async function remoteTerminals(env: ExecutionEnv, scope: string, cwd: string) {
	const worker = workers.get(env);
	if (!worker) return;
	const request: Request = (args, signal) => {
		if (env.cwd !== cwd) throw new Error("The remote terminal folder changed.");
		return worker.request(args, signal);
	};
	const capabilities = await run(request, ["capabilities"]);
	if (capabilities.version === 0) return;
	if (capabilities.version !== 1 || capabilities.history !== history || capabilities.idleSeconds !== 1800)
		throw new Error("Unsupported SSH terminal protocol.");
	return {
		async run(message: Command, _start = false, signal?: AbortSignal) {
			const { action } = message;
			// Keep the caller's environment and credentials on the host.
			const fields = message.action === "open" ? { name: message.name } : message;
			const reply = await run(request, [action, { scope, ...fields }], signal);
			if (action !== "read") return reply;
			const cursor =
				message.instance !== undefined && message.offset !== undefined
					? { instance: message.instance, offset: message.offset }
					: undefined;
			const replay = workerReplay(reply, cursor);
			if (!(reply.bytes instanceof Uint8Array) || replay.end - replay.offset !== reply.bytes.length)
				throw new Error("Invalid terminal output.");
			const bytes = Buffer.from(reply.bytes);
			const length = reply.closed === true ? bytes.length : completeBytes(bytes);
			const text = stripVTControlCharacters(bytes.toString("utf8", 0, length))
				.replace(/[^\P{Cc}\n\t]/gu, "")
				.trimEnd();
			return {
				...reply,
				end: replay.offset + length,
				text,
			};
		},
		async attach(name: string, cursor?: TerminalCursor): Promise<AttachedShell> {
			const target = terminalName(name);
			checkCursor(cursor);
			if (env.cwd !== cwd) throw new Error("The remote terminal folder changed.");
			const child = await worker.attach();
			const detach = () => stopSsh(child);
			child.on("error", detach);
			child.stdin.on("error", detach);
			child.stdout.on("error", detach);
			child.stderr.on("error", detach).resume();
			const timer = setTimeout(detach, 15000);
			try {
				child.stdin.write(
					`${JSON.stringify({
						scope,
						cwd,
						name: target,
						instance: cursor?.instance,
						offset: cursor?.offset,
					})}\n`,
				);
				const reply = await receive(child.stdout);
				check(reply);
				const replay = workerReplay(reply, cursor);
				if (cursor && cursor.instance !== replay.instance) throw new Error("Unexpected terminal identity.");
				return {
					...replay,
					output: frames(child, replay.end - replay.offset),
					detach,
					async write(bytes) {
						if (bytes.length > 65536) throw new RangeError("Send up to 64 KiB at once.");
						if (child.killed || !child.stdin.writable) throw new Error("Terminal is disconnected.");
						await new Promise<void>((resolve, reject) =>
							child.stdin.write(
								`${JSON.stringify({ data: Buffer.from(bytes).toString("base64") })}\n`,
								(error) => (error ? reject(error) : resolve()),
							),
						);
					},
					resize(columns, rows) {
						checkTerminalSize(columns, rows);
						if (!child.killed && child.stdin.writable)
							child.stdin.write(`${JSON.stringify({ columns, rows })}\n`);
					},
				};
			} catch (error) {
				detach();
				throw error;
			} finally {
				clearTimeout(timer);
			}
		},
	};
}

function check(reply: Record<string, unknown>) {
	if (reply.ended === true) throw new TerminalEnded();
	if (typeof reply.error === "string") throw new Error(reply.error);
}
async function run(request: Request, args: unknown[], signal?: AbortSignal) {
	const reply = await request(args, signal);
	if (isRecord(reply)) {
		if (reply.ok === true && isRecord(reply.value)) {
			check(reply.value);
			return reply.value;
		}
		if (reply.ok === false && isRecord(reply.error) && typeof reply.error.message === "string") {
			if (
				args[0] === "capabilities" &&
				reply.error.code === "invalid" &&
				reply.error.message === "Unknown environment operation"
			)
				return { version: 0 };
			throw new Error(reply.error.message);
		}
	}
	throw new Error("Invalid SSH terminal reply.");
}

// A clean exit carries an explicit zero frame. Truncated SSH streams must reconnect.
async function* frames(child: ChildProcessWithoutNullStreams, remaining: number) {
	let pending: Buffer = Buffer.alloc(0);
	try {
		for await (const chunk of child.stdout) {
			if (!Buffer.isBuffer(chunk)) throw new Error("Expected terminal bytes.");
			pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
			while (pending.length >= 4) {
				const length = pending.readUInt32BE();
				if (!length) {
					if (remaining > 0) throw new Error("Terminal is disconnected.");
					return;
				}
				if (length > history) throw new Error("Terminal frame too large.");
				if (pending.length < length + 4) break;
				remaining -= length;
				yield pending.subarray(4, 4 + length);
				pending = pending.subarray(4 + length);
			}
		}
		throw new Error("Terminal is disconnected.");
	} finally {
		stopSsh(child);
	}
}
