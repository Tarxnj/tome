import { closeOnSocketFailure } from "./socket-lifetime.ts";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createConnection, type Socket } from "node:net";
import { isAbsolute, dirname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { checkTerminalSize } from "./terminal-process.ts";
import { serviceDirectory, serviceToken, socketLocation, receive, send, terminalName } from "./terminal-ipc.ts";

export interface TerminalCursor {
	readonly instance: string;
	readonly offset: number;
}
function count(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function checkCursor(cursor?: TerminalCursor) {
	if (cursor && (typeof cursor.instance !== "string" || !cursor.instance || !count(cursor.offset)))
		throw new RangeError("Invalid terminal cursor.");
}

export function readReplay(reply: Record<string, unknown>, cursor?: TerminalCursor) {
	const { instance, offset, end, skipped, columns, rows } = reply;
	if (
		typeof instance !== "string" ||
		!instance ||
		!count(offset) ||
		!count(end) ||
		offset > end ||
		!count(skipped) ||
		offset - skipped !== (cursor?.instance === instance ? cursor.offset : 0) ||
		typeof columns !== "number" ||
		typeof rows !== "number"
	)
		throw new Error("Unexpected terminal replay information.");
	checkTerminalSize(columns, rows);
	return { instance, offset, end, skipped, columns, rows };
}

export interface AttachedShell extends TerminalCursor {
	/** The live stream starts after this position. */
	readonly end: number;
	readonly skipped: number;
	readonly columns: number;
	readonly rows: number;
	/** Bytes from offset to end, then live output, in order. */
	readonly output: AsyncIterable<Uint8Array>;
	write(input: Uint8Array): Promise<void>;
	resize(columns: number, rows: number): void;
	detach(): void;
}

export function terminalModule(name: "client" | "worker") {
	return fileURLToPath(
		new URL(`./terminal-${name}${import.meta.url.endsWith(".ts") ? ".ts" : ".js"}`, import.meta.url),
	);
}

async function dial(root: string, signal?: AbortSignal) {
	signal?.throwIfAborted();
	const token = serviceToken(root);
	if (!token) return;
	const socket = createConnection(socketLocation(token));
	closeOnSocketFailure(socket, 5000);
	try {
		const timeout = AbortSignal.timeout(5000);
		await once(socket, "connect", { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
		return { socket, token };
	} catch (error) {
		socket.destroy();
		signal?.throwIfAborted();
		if (error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ECONNREFUSED"))
			return;
		throw error;
	}
}

async function launch(root: string) {
	serviceDirectory(root, true);
	const server = spawn(process.execPath, [terminalModule("worker"), root], {
		detached: true,
		windowsHide: true,
		cwd: dirname(process.execPath),
		env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
		stdio: ["ignore", "ignore", "ignore", "ipc"],
	});
	server.unref();
	try {
		await once(server, "disconnect", { signal: AbortSignal.timeout(5000) });
	} finally {
		if (server.connected) server.disconnect();
	}
	// A concurrent opener can win the process lock just before it publishes the endpoint.
	for (let attempt = 0; attempt < 40; attempt++) {
		const connected = await dial(root);
		if (connected) return connected;
		await delay(25);
	}
	throw new Error("The terminal service could not start.");
}

async function exchange(socket: Socket, token: string, scope: string, query: object) {
	try {
		send(socket, { ...query, scope, token });
		const response = await receive(socket);
		if (typeof response.error === "string") throw new Error(response.error);
		return response;
	} catch (error) {
		socket.destroy();
		throw error;
	}
}

export class TerminalService {
	readonly root: string;
	readonly scope: string;
	constructor(root: string, scope: string) {
		this.root = root;
		this.scope = scope;
		if (!isAbsolute(root)) throw new Error("Use an absolute directory for terminal sessions.");
	}
	async run(message: object, start = false, signal?: AbortSignal) {
		const link = (await dial(this.root, signal)) ?? (start ? await launch(this.root) : undefined);
		if (!link) return;
		const cancel = () => link.socket.destroy();
		try {
			signal?.throwIfAborted();
			signal?.addEventListener("abort", cancel, { once: true });
			return await exchange(link.socket, link.token, this.scope, message);
		} catch (error) {
			signal?.throwIfAborted();
			throw error;
		} finally {
			signal?.removeEventListener("abort", cancel);
			link.socket.destroy();
		}
	}
	async attach(name: string, cursor?: TerminalCursor): Promise<AttachedShell & { endInput(): void }> {
		const target = terminalName(name);
		checkCursor(cursor);
		const link = await dial(this.root);
		if (!link) throw new Error("The terminal service is not running.");
		const { socket, token } = link;
		const response = await exchange(socket, token, this.scope, {
			action: "attach",
			name: target,
			instance: cursor?.instance,
			offset: cursor?.offset,
		});
		let replay: ReturnType<typeof readReplay>;
		try {
			replay = readReplay(response, cursor);
		} catch (error) {
			socket.destroy();
			throw error;
		}
		socket.setTimeout(0);
		const disconnected = new AbortController();
		socket.once("close", () => disconnected.abort());
		return {
			...replay,
			output: socket,
			async write(input) {
				for (let i = 0; i < input.length; i += 65536) {
					const chunk = input.subarray(i, i + 65536);
					if (socket.destroyed) throw new Error("Terminal is disconnected.");
					if (send(socket, { data: Buffer.from(chunk).toString("base64") })) continue;
					// A closed socket cannot drain. Discard any unsent input if the reader stalls.
					const signal = AbortSignal.any([disconnected.signal, AbortSignal.timeout(5000)]);
					try {
						await once(socket, "drain", { signal });
					} catch (cause) {
						socket.destroy();
						throw new Error("Terminal is disconnected.", { cause });
					}
				}
			},
			resize(columns, rows) {
				checkTerminalSize(columns, rows);
				if (!socket.destroyed) send(socket, { columns, rows });
			},
			endInput: () => socket.end(),
			detach: () => socket.destroy(),
		};
	}
}
