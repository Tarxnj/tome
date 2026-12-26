import { randomInt } from "node:crypto";
import { once } from "node:events";
import { systemErrorCode } from "../../../src/system-error.js";
import { cancelStream } from "@tome/ai/utils/abort";
import { killProcessGroup } from "../../../src/process-group.js";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { HttpError } from "@tome/spine/http";
import { scrubbedChildEnv } from "../../../src/security.js";
import { isolatedCommand } from "../../../src/workers/workspace-isolation.js";

// The watcher keeps fd 3. EOF tells it the host went away without stopping the preview.
// It belongs to the same detached group as npm, so group 0 includes the script's children.
const watchHost = '(read -r _ <&3 || { trap "" TERM; kill -TERM 0; sleep 1; kill -KILL 0; }) & exec "$@" 3<&-';

// Chromium requests an automatic debugging port while npm is starting. Pick a port
// below the default ephemeral range and reserve it across concurrent preview launches.
// Bound contention to eight attempts. Never rerun a project script after it has started.
const allocated = new Set<number>();
async function findPreviewPort() {
	for (let attempt = 0; attempt < 8; attempt++) {
		const port = randomInt(12_000, 32_768);
		if (allocated.has(port)) continue;
		const socket = createServer();
		try {
			await once(socket.listen(port, "127.0.0.1"), "listening");
		} catch (error) {
			if (systemErrorCode(error) === "EADDRINUSE") continue;
			throw error;
		}
		allocated.add(port);
		await new Promise<void>((done) => socket.close(() => done()));
		return port;
	}
	throw new HttpError(422, "No preview port available. Close another preview and try again.");
}

export async function spawnDevServer(root: string, script: string, isolated: boolean, checkSession?: () => void) {
	const port = await findPreviewPort();
	try {
		checkSession?.();
		const server = start(root, script, isolated, port, checkSession);
		server.child.once("close", () => allocated.delete(port));
		return server;
	} catch (error) {
		allocated.delete(port);
		throw error;
	}
}

function start(root: string, script: string, isolated: boolean, port: number, checkSession?: () => void) {
	const origin = `http://127.0.0.1:${port}`;
	const args =
		process.platform === "win32"
			? [process.env.ComSpec || "cmd.exe", "/d", "/c", "npm.cmd", "run", "dev"]
			: ["npm", "run", "dev"];
	if (/\b(vite|nuxt|astro)\b/.test(script))
		args.push(
			"--",
			"--host",
			"127.0.0.1",
			"--port",
			String(port),
			...(/\bvite\b/.test(script) ? ["--strictPort"] : []),
		);
	else if (/\bnext\b/.test(script)) args.push("--", "--hostname", "127.0.0.1", "--port", String(port));
	const monitor = process.platform !== "win32" && !isolated;
	const command = isolated ? isolatedCommand(root, args) : args;
	if (monitor) command.unshift("/bin/sh", "-c", watchHost, "tome-preview");
	const [bin, ...params] = command;
	if (!bin) throw new Error("Missing development server command.");
	const child = spawn(bin, params, {
		cwd: root,
		env: scrubbedChildEnv({ HOST: "127.0.0.1", PORT: String(port), BROWSER: "none" }),
		detached: process.platform !== "win32",
		windowsHide: true,
		stdio: monitor ? ["ignore", "pipe", "pipe", "pipe"] : ["ignore", "pipe", "pipe"],
	});
	let output = "",
		failed = false;
	const log = (data: Buffer) => {
		output = (output + data.toString()).slice(-1800);
	};
	child.stdout?.on("data", log);
	child.stderr?.on("data", log);
	child.once("error", (err) => {
		failed = true;
		output = err.message;
	});
	const close = () => {
		if (process.platform !== "win32" || (child.exitCode === null && child.signalCode === null))
			return killProcessGroup(child.pid);
	};
	const end = Date.now() + 25_000;
	async function waitUntilReady() {
		while (Date.now() < end && !failed && child.exitCode === null && child.signalCode === null) {
			checkSession?.();
			const response = await fetch(origin, { redirect: "manual", signal: AbortSignal.timeout(900) }).catch(
				() => undefined,
			);
			if (response) {
				cancelStream(response.body);
				return;
			}
			await delay(120);
		}
		throw new HttpError(422, `Could not start the development server. ${output}`);
	}
	return { origin, child, close, waitUntilReady };
}
