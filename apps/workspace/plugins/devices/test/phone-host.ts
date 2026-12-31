import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect, onTestFinished } from "vitest";

export async function withPhoneHost(
	dir: string,
	options: Record<string, string>,
	inspect: (origin: string, headers: Record<string, string>) => Promise<void>,
	dataDir = join(dir, "cli"),
) {
	const entry = fileURLToPath(new URL("../../../cli.ts", import.meta.url));
	const { NODE_OPTIONS, TOME_TEST_COVERAGE } = process.env;
	const child = spawn(process.execPath, ["--import", "tsx", entry, "--port", "0", "--data-dir", dataDir, "--dev"], {
		env: {
			NODE_OPTIONS,
			TOME_TEST_COVERAGE,
			HOME: dir,
			USERPROFILE: dir,
			PATH: dir,
			TOME_PHONE_PORT: "0",
			...(process.platform === "win32" && { TOME_HOST_LAUNCH: "desktop", TOME_DESKTOP_PIPE: "1" }),
			...options,
		},
		stdio: ["pipe", "pipe", "inherit"],
	});
	const exited = once(child, "exit");
	const lines = createInterface({ input: child.stdout });
	const stop = async () => {
		if (child.exitCode !== null || child.signalCode !== null) return;
		if (process.platform === "win32") child.stdin.end();
		else child.kill("SIGTERM");
		const force = setTimeout(() => child.kill("SIGKILL"), 5000).unref();
		await exited.finally(() => clearTimeout(force));
	};
	// A slow startup can consume most of the test budget. Bound shutdown separately.
	onTestFinished(stop);
	try {
		let url: string | undefined;
		for await (const line of lines) {
			url = /^tome ready at (http:\/\/127\.0\.0\.1:\d+)$/.exec(line)?.[1];
			if (url) break;
		}
		if (!url) throw new Error("Phone host exited before startup");
		const session = await fetch(`${url}/api/session`, { headers: { origin: url } });
		const data: unknown = await session.json();
		if (!data || typeof data !== "object" || !("token" in data) || typeof data.token !== "string")
			throw new Error("Phone host did not establish a local session");
		await inspect(url, { "x-tome-token": data.token });
	} finally {
		lines.close();
		await stop();
	}
	expect(await exited).toEqual([0, null]);
}
