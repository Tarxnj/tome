import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect } from "vitest";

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
		timeout: 15000,
	});
	const exited = once(child, "exit");
	const lines = createInterface({ input: child.stdout });
	try {
		for await (const line of lines) {
			const url = /^tome ready at (http:\/\/127\.0\.0\.1:\d+)$/.exec(line)?.[1];
			if (!url) continue;
			const session = await fetch(`${url}/api/session`, { headers: { origin: url } });
			const data: unknown = await session.json();
			if (!data || typeof data !== "object" || !("token" in data) || typeof data.token !== "string")
				throw new Error("Phone host did not establish a local session");
			const { token } = data;
			await inspect(url, { "x-tome-token": token });
			if (process.platform === "win32") child.stdin.end();
			else child.kill("SIGTERM");
			expect(await exited).toEqual([0, null]);
			return;
		}
		throw new Error("Phone host exited before startup");
	} finally {
		lines.close();
		if (child.exitCode === null && child.signalCode === null) child.kill();
		await exited;
	}
}
