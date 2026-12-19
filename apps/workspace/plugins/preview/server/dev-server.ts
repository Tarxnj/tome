import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { HttpError } from "../../../src/http/http-body.js";
import { killProcessGroup, scrubbedChildEnv } from "../../../src/security.js";
import { isolatedCommand } from "../../../src/workers/workspace-isolation.js";

async function findPreviewPort() {
	const socket = createServer();
	await new Promise<void>((ok, fail) => socket.on("error", fail).listen(0, "127.0.0.1", ok));
	const address = socket.address();
	await new Promise<void>((ok) => socket.close(() => ok()));
	if (!address || typeof address === "string") throw new Error("No preview port available.");
	return address.port;
}

export async function startDevServer(root: string, script: string, isolated: boolean) {
	const port = await findPreviewPort();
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
	const command = isolated ? isolatedCommand(root, args) : args;
	const [bin, ...params] = command;
	if (!bin) throw new Error("Missing development server command.");
	const child = spawn(bin, params, {
		cwd: root,
		env: scrubbedChildEnv({ HOST: "127.0.0.1", PORT: String(port), BROWSER: "none" }),
		detached: process.platform !== "win32",
		windowsHide: true,
		stdio: ["ignore", "pipe", "pipe"],
	});
	let output = "",
		failed = false;
	const log = (data: Buffer) => {
		output = (output + data.toString()).slice(-1800);
	};
	child.stdout.on("data", log);
	child.stderr.on("data", log);
	child.once("error", (err) => {
		failed = true;
		output = err.message;
	});
	const close = () => {
		if (child.exitCode === null && child.signalCode === null) return killProcessGroup(child.pid);
	};
	const end = Date.now() + 25_000;
	while (Date.now() < end && !failed && child.exitCode === null && child.signalCode === null) {
		const response = await fetch(origin, { redirect: "manual", signal: AbortSignal.timeout(900) }).catch(
			() => undefined,
		);
		if (response) {
			await response.body?.cancel();
			return { origin, close, child };
		}
		await delay(120);
	}
	await close();
	throw new HttpError(422, `Could not start the development server. ${output}`);
}
