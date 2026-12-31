import { closeOnSocketFailure } from "./socket-lifetime.ts";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, type Socket } from "node:net";
import { createInterface } from "node:readline";
import { isAbsolute, join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { isRecord } from "@tome/kit/json";
import { tryProcessLock } from "@tome/kit/sqlite/node";
import { terminate } from "./process-tree.ts";
import { completeBytes, TerminalBuffer } from "./terminal-stream.ts";
import { terminalCommand, terminalInput, terminalResize, terminalWriter } from "./terminal-process.ts";
import {
	clearStaleSocket,
	publish,
	receive,
	removeServiceFile,
	secureSocket,
	send,
	serviceDirectory,
	serviceToken,
	socketLocation,
	terminalName,
} from "./terminal-ipc.ts";

class Shell {
	readonly instance = randomUUID();
	readonly history = new TerminalBuffer();
	readonly viewers = new Set<Socket>();
	readonly child;
	readonly stopped: Promise<void>;
	#closing = false;
	columns = 110;
	rows = 32;
	foreground: "shell" | "program" | "unknown" = "unknown";
	readonly scope: string;
	readonly name: string;
	constructor(scope: string, name: string, cwd: string, env: NodeJS.ProcessEnv) {
		this.scope = scope;
		this.name = name;
		const [bin, ...args] = terminalCommand();
		if (!bin || !isAbsolute(cwd)) throw new Error("Invalid terminal directory.");
		const child = spawn(bin, args, {
			cwd,
			env: {
				...env,
				TERM: "xterm-256color",
				COLORTERM: "truecolor",
				TOME_PTY_COLS: String(this.columns),
				TOME_PTY_ROWS: String(this.rows),
				...(process.platform !== "win32" && { TOME_PTY_REPORT: "1" }),
			},
			windowsHide: true,
			stdio: "pipe",
		});
		this.child = child;
		this.stopped = new Promise((resolve) =>
			child.once("close", () => {
				// Flush remaining output without waiting for each viewer to close its input.
				for (const socket of this.viewers) socket.setTimeout(2000).destroySoon();
				resolve();
			}),
		);
		child.stdin.once("error", () => void this.close());
		const output = (bytes: Buffer) => {
			this.history.append(bytes);
			for (const socket of this.viewers) {
				if (socket.writableLength > 2 * 1024 * 1024) socket.destroy();
				else socket.write(bytes);
			}
		};
		child.stdout.on("data", output);
		if (process.platform === "win32") child.stderr.on("data", output);
		else {
			// The shell's stderr goes through the PTY. This pipe belongs to the bridge.
			createInterface({ input: child.stderr }).on("line", (status) => {
				if (status === "shell" || status === "program" || status === "unknown") this.foreground = status;
			});
		}
	}
	async close() {
		const child = this.child;
		if (this.#closing || child.exitCode !== null || child.signalCode !== null) return this.stopped;
		this.#closing = true;
		// The Unix PTY bridge forwards its own shutdown to the foreground process.
		if (process.platform === "win32") terminate(child);
		else child.kill();
		const force = setTimeout(() => child.kill("SIGKILL"), 2000);
		try {
			await this.stopped;
		} finally {
			clearTimeout(force);
		}
	}
	async write(frame: Record<string, unknown>, input = terminalWriter(process.platform)) {
		let bytes: string | Buffer | undefined;
		if (typeof frame.data === "string") {
			const data = Buffer.from(frame.data, "base64");
			if (data.length > 64 * 1024) throw new RangeError("Terminal input too large.");
			bytes = input(data);
		} else if (typeof frame.columns === "number" && typeof frame.rows === "number") {
			const resize = terminalResize(frame.columns, frame.rows);
			this.columns = frame.columns;
			this.rows = frame.rows;
			bytes = terminalInput(process.platform, 1, resize);
		} else throw new TypeError("Missing terminal input.");
		if (bytes !== undefined)
			await new Promise<void>((resolve, reject) =>
				this.child.stdin.write(bytes, (e) => (e ? reject(e) : resolve())),
			);
	}
	replay(frame: Record<string, unknown>) {
		const output = this.history.resume(
			frame.instance === this.instance && typeof frame.offset === "number" ? frame.offset : 0,
		);
		const info = {
			instance: this.instance,
			offset: output.offset,
			end: output.next,
			skipped: output.skipped,
			columns: this.columns,
			rows: this.rows,
		};
		return { info, bytes: output.bytes };
	}
	async attach(socket: Socket, frame: Record<string, unknown>) {
		const { info, bytes } = this.replay(frame);
		send(socket, info);
		if (bytes.length) socket.write(bytes);
		this.viewers.add(socket);
		socket.setTimeout(0);
		const input = terminalWriter(process.platform);
		try {
			while (socket.writable && !socket.destroyed) {
				const next = await receive(socket);
				if (!socket.destroyed) await this.write(next, input);
			}
		} finally {
			this.viewers.delete(socket);
		}
	}
}

function serve(root: string) {
	serviceDirectory(root);
	const guard = tryProcessLock(join(root, "terminals.lock"));
	if (!guard) return;
	const previous = serviceToken(root);
	const key = randomBytes(32);
	const token = key.toString("hex");
	const path = socketLocation(token);
	const shells = new Map<string, Shell>();
	const clients = new Set<Socket>();
	let stopped = false;
	let idleSince = Date.now();
	async function request(socket: Socket) {
		const frame = await receive(socket);
		if (
			typeof frame.token !== "string" ||
			!/^[a-f0-9]{64}$/.test(frame.token) ||
			!timingSafeEqual(Buffer.from(frame.token, "hex"), key)
		)
			return socket.destroy();
		const scope = frame.scope;
		if (typeof scope !== "string" || !/^[a-f0-9]{64}$/.test(scope)) return socket.destroy();
		if (frame.action === "list") {
			send(socket, {
				names: Array.from(shells.values())
					.filter((s) => s.scope === scope)
					.map((s) => s.name)
					.sort(),
			});
			return socket.end();
		}
		const name = terminalName(frame.name);
		const id = `${scope}:${name}`;
		const found = shells.get(id);
		if (frame.action === "open" && typeof frame.cwd === "string" && !found) {
			if (!isRecord(frame.env)) throw new Error("Missing terminal environment.");
			const env: NodeJS.ProcessEnv = Object.create(null);
			for (const [key, value] of Object.entries(frame.env)) {
				if (typeof value !== "string" || key.includes("=") || key.includes("\0") || value.includes("\0"))
					throw new Error("Invalid terminal environment.");
				env[key] = value;
			}
			const shell = new Shell(scope, name, frame.cwd, env);
			shells.set(id, shell);
			void shell.stopped.then(() => {
				shells.delete(id);
				idleSince = Date.now();
			});
			await once(shell.child, "spawn");
			send(socket, { ok: true });
		} else if (found && frame.action === "read") {
			const { info, bytes } = found.replay(frame);
			const length = completeBytes(bytes);
			const text = stripVTControlCharacters(bytes.toString("utf8", 0, length))
				.replace(/[^\P{Cc}\n\t]/gu, "")
				.trimEnd();
			send(socket, { ...info, end: info.offset + length, text, foreground: found.foreground });
		} else if (found && frame.action === "input") {
			await found.write(frame);
			send(socket, { ok: true });
		} else if (found && frame.action === "attach") {
			return found.attach(socket, frame).finally(() => socket.destroy());
		} else if (found && frame.action === "close") {
			await found.close();
			send(socket, { ok: true });
		} else send(socket, { error: found ? "Terminal is already open." : "No such terminal." });
		return socket.end();
	}
	const server = createServer((socket) => {
		clients.add(socket);
		socket.once("close", () => clients.delete(socket));
		closeOnSocketFailure(socket, 5000);
		void request(socket).catch(() => {
			if (socket.writable) {
				send(socket, { error: "Terminal action failed." });
				socket.end();
			}
		});
	});
	function current() {
		try {
			return serviceToken(root) === token;
		} catch {
			// Leave a missing or unreadable replacement alone and stop serving its previous owner.
			return false;
		}
	}
	async function shutdown() {
		if (stopped) return;
		stopped = true;
		clearInterval(cleanup);
		server.close();
		for (const socket of clients) socket.destroy();
		await Promise.all(Array.from(shells.values(), (shell) => shell.close()));
		try {
			if (current()) removeServiceFile(root);
		} finally {
			guard?.release();
		}
	}
	const cleanup = setInterval(() => {
		if (!current() || (!shells.size && !clients.size && Date.now() - idleSince >= 2500)) void shutdown();
	}, 1000);
	process.once("SIGTERM", () => void shutdown());
	process.once("SIGINT", () => void shutdown());
	if (previous) clearStaleSocket(previous);
	server.listen(path, () => {
		secureSocket(path);
		publish(root, token);
		idleSince = Date.now();
		if (process.connected) process.disconnect?.();
	});
}

const root = process.argv[2];
if (!root || !isAbsolute(root) || !process.send) throw new Error("Start the terminal service from TerminalSessions.");
serve(root);
