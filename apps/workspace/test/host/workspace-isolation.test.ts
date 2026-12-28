import { existsSync } from "node:fs";
import { mkdtemp, rm, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, expect, vi } from "vitest";
import { BACKGROUND_CONTEXT } from "@tome/spine/context";
import { IsolatedEnvironment, privateWorker, requireIsolation } from "../../src/workers/workspace-isolation.js";

const unavailable = vi.hoisted(() => ({ mount: false, program: false }));
vi.mock("node:fs", async (importOriginal) => {
	const fs = await importOriginal<typeof import("node:fs")>();
	return {
		...fs,
		existsSync: (path: Parameters<typeof fs.existsSync>[0]) =>
			unavailable.program && path === "/usr/bin/bwrap" ? false : fs.existsSync(path),
	};
});
vi.mock("node:child_process", async (importOriginal) => {
	const api = await importOriginal<typeof import("node:child_process")>();
	return {
		...api,
		spawnSync: (...args: Parameters<typeof api.spawnSync>) =>
			unavailable.mount ? { status: 1, stderr: "unavailable user namespace" } : api.spawnSync(...args),
	};
});

it("reports missing isolation separately from a failed private mount", async () => {
	const dir = await realpath(await mkdtemp(join(tmpdir(), "tome-no-mount-")));
	try {
		unavailable.program = true;
		expect(() => requireIsolation(dir)).toThrow("Bubblewrap");
		unavailable.program = false;
		if (process.platform === "linux" && existsSync("/usr/bin/bwrap")) {
			unavailable.mount = true;
			expect(() => requireIsolation(dir)).toThrow(/unavailable user namespace/);
		}
	} finally {
		unavailable.program = false;
		unavailable.mount = false;
		await rm(dir, { recursive: true, force: true });
	}
});

it.runIf(process.platform === "linux" && existsSync("/usr/bin/bwrap"))(
	"executes scripts and literal argument lists inside the selected private folder",
	async () => {
		const cwd = await realpath(await mkdtemp(join(tmpdir(), "tome-private-command-")));
		const env = new IsolatedEnvironment({ cwd });
		try {
			for (const command of ["printf '%s' 'two words'", ["/usr/bin/printf", "%s", "two words"]]) {
				let output = "";
				const result = await env.exec(
					command,
					{
						timeout: 5,
						onOutput(text) {
							output += text;
						},
					},
					BACKGROUND_CONTEXT,
				);
				expect(result).toMatchObject({ ok: true, value: { exitCode: 0 } });
				expect(output).toBe("two words");
			}
		} finally {
			await rm(cwd, { recursive: true, force: true });
		}
	},
);

it("mounts candidate files without a conversation or the database while checking an idle update", async () => {
	const dataDir = await realpath(await mkdtemp(join(tmpdir(), "tome-module-check-")));
	try {
		const file = join(dataDir, "modules", "candidate.mjs");
		const { execArgv } = privateWorker(dataDir, undefined, [file], false);
		expect(execArgv).toContain(file);
		expect(execArgv).not.toContain("--bind");
		expect(execArgv).not.toContain(join(dataDir, "tome.sqlite"));
		expect(existsSync(join(dataDir, "workspaces"))).toBe(false);
		expect(existsSync(join(dataDir, "attachments"))).toBe(false);
	} finally {
		await rm(dataDir, { recursive: true, force: true });
	}
});
