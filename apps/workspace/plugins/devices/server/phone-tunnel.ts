import { spawn } from "node:child_process";
import { once } from "node:events";
import { stat } from "node:fs/promises";
import { resolve } from "node:path";

export async function startPhoneTunnel(file: string) {
	const path = resolve(file);
	let closing = false;
	let backoff = 1000;
	let retry: NodeJS.Timeout | undefined;
	let starting: Promise<void> | undefined;
	let stopChild: (() => Promise<void>) | undefined;

	async function launch() {
		const info = await stat(path);
		if (!info.isFile() || (process.platform !== "win32" && (info.mode & 0o077) !== 0))
			throw new Error("Use a private token file readable only by the service account.");
		if (closing) return;
		const child = spawn("cloudflared", ["tunnel", "run", "--token-file", path], {
			env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
			stdio: ["ignore", "ignore", "inherit"],
		});
		await once(child, "spawn");
		const started = Date.now();
		const done = new Promise<void>((resolve) => {
			child.once("close", (code, signal) => {
				resolve();
				if (closing || code === 0 || signal === "SIGTERM" || signal === "SIGINT") return;
				if (Date.now() - started >= 60000) backoff = 1000;
				process.emitWarning(`Phone tunnel disconnected. Retrying in ${backoff / 1000}s.`);
				retry = setTimeout(() => {
					starting = launch().catch((error) => process.emitWarning(`Phone tunnel stopped: ${error}`));
				}, backoff).unref();
				backoff = Math.min(backoff * 2, 60000);
			});
		});
		stopChild = async () => {
			if (child.exitCode === null && child.signalCode === null) child.kill();
			const timeout = setTimeout(() => child.kill("SIGKILL"), 5000).unref();
			await done;
			clearTimeout(timeout);
		};
	}

	await launch();
	return async () => {
		closing = true;
		clearTimeout(retry);
		await starting;
		await stopChild?.();
	};
}

export async function temporaryPhoneTunnel(port: number, email: string) {
	if (!/^[a-z0-9][a-z0-9._+-]*@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email) || email.length > 254)
		throw new Error("Choose one email address for the phone test.");
	return temporaryTunnel(port, email);
}

export async function temporaryTunnel(port: number, email?: string) {
	const child = spawn(
		"cloudflared",
		["tunnel", "--url", `http://127.0.0.1:${port}`, ...(email ? ["--allowed-mail", email] : [])],
		{
			env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
			stdio: ["ignore", "ignore", "pipe"],
		},
	);
	const exited = new Promise<void>((resolve) => child.once("close", () => resolve()));
	const active = () => child.exitCode === null && child.signalCode === null;
	async function close() {
		if (active()) child.kill();
		const timer = setTimeout(() => child.kill("SIGKILL"), 5000).unref();
		await exited;
		clearTimeout(timer);
	}
	try {
		const origin = await new Promise<string>((resolve, reject) => {
			const fail = () => {
				clearTimeout(timeout);
				reject(new Error("Could not start cloudflared. Check email access support and connectivity."));
			};
			const timeout = setTimeout(fail, 30000);
			let buffer = "";
			const read = (text: string) => {
				buffer = (buffer + text).slice(-8192);
				const match = /(?:^|\s)(https:\/\/[a-z0-9-]+\.trycloudflare\.com)(?=\s)/.exec(buffer);
				if (match?.[1]) {
					clearTimeout(timeout);
					child.stderr.off("data", read);
					child.stderr.resume();
					resolve(match[1]);
				}
			};
			child.stderr.setEncoding("utf8").on("data", read);
			child.once("error", fail);
			child.once("close", () => {
				clearTimeout(timeout);
				fail();
			});
		});
		return { origin, active, close, exited };
	} catch (error) {
		await close();
		throw error;
	}
}
