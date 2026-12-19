import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createServer, type Socket } from "node:net";
import { once } from "node:events";
import { promisify } from "node:util";

import { readFileSync } from "node:fs";
import { connectEnvironment } from "./ssh-environment.ts";

const run = promisify(execFile);

function checkFolder(cwd: string) {
	if (!cwd.startsWith("/") || cwd.includes("\0")) throw new Error("Expected an absolute remote folder.");
}

// Send the bundle before the first request. A command line cannot hold the worker on Windows.
export function startWorker(body: Uint8Array, launch: (loader: string) => ChildProcessWithoutNullStreams) {
	const child = launch(`process.stdin.on("readable", function load() {
		const body = process.stdin.read(${body.byteLength});
		if (!body) return;
		process.stdin.off("readable", load);
		require("node:vm").runInThisContext(body.toString());
	})`);
	child.stdin.write(body);
	return child;
}

/** Use an owner's OpenSSH alias and known hosts. Never prompt the host process for credentials. */
export class SshMachine {
	readonly #target: string[];
	readonly #host: string;
	constructor({ host, config }: { host: string; config?: string }) {
		if (!/^[a-z0-9][a-z0-9_.-]{0,127}$/i.test(host)) throw new Error("Expected an SSH host alias.");
		this.#host = host;
		this.#target = [
			...(config ? ["-F", config] : []),
			"-o",
			"BatchMode=yes",
			"-o",
			"StrictHostKeyChecking=yes",
			"-o",
			"ClearAllForwardings=yes",
			"-o",
			"ConnectTimeout=10",
			"--",
			host,
		];
	}
	/** Open a file and shell environment on a trusted POSIX host with Node.js 22. */
	environment(cwd: string) {
		checkFolder(cwd);
		return connectEnvironment({
			id: `ssh:${this.#host}`,
			cwd,
			start: () => {
				const body = readFileSync(new URL("../../dist/node/ssh-worker.cjs", import.meta.url));
				return startWorker(body, (loader) => spawn("ssh", ["-T", ...this.#target, `node -e '${loader}'`]));
			},
		});
	}
	/** Argument vector for an owner-controlled interactive terminal on this machine. */
	terminal(cwd: string, options?: { tmuxSession: string }) {
		checkFolder(cwd);
		const name = options?.tmuxSession;
		if (options && (!name || !/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,63}$/.test(name)))
			throw new Error("Invalid terminal session.");
		const shell = name ? `tmux -L tome-${name} new-session -A -c "$PWD" -s ${name}` : '"$SHELL" -i';
		const path = `'${cwd.replaceAll("'", "'\\''")}'`;
		return ["ssh", "-tt", "-e", "none", "-a", "-x", ...this.#target, `cd ${path} && exec ${shell}`];
	}
	/** Runs an explicitly authorized command in the remote account's shell. */
	async exec(command: string, signal?: AbortSignal) {
		const { stdout, stderr } = await run("ssh", ["-T", ...this.#target, command], {
			signal,
			timeout: 120000,
			maxBuffer: 2 * 1024 * 1024,
		});
		return { stdout, stderr };
	}
	/** Allocate a loopback port for a service on the target's loopback interface. */
	async forward(port: number) {
		if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid destination port.");
		const sockets = new Set<Socket>();
		const listener = createServer((socket) => {
			sockets.add(socket);
			const tunnel = spawn("ssh", ["-W", `127.0.0.1:${port}`, ...this.#target], {
				stdio: ["pipe", "pipe", "ignore"],
			});
			socket.on("error", () => socket.destroy());
			tunnel.once("error", () => socket.destroy());
			tunnel.stdin.on("error", () => socket.destroy());
			tunnel.stdout.on("error", () => socket.destroy());
			socket.once("close", () => {
				sockets.delete(socket);
				tunnel.kill();
			});
			socket.pipe(tunnel.stdin);
			tunnel.stdout.pipe(socket);
		});
		listener.listen(0, "127.0.0.1");
		await once(listener, "listening");
		const address = listener.address();
		if (!address || typeof address === "string") {
			listener.close();
			throw new Error("No local TCP address.");
		}
		return {
			port: address.port,
			close: () => {
				for (const socket of sockets) socket.destroy();
				listener.close();
			},
		};
	}
}
