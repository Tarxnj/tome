import { spawnSync } from "node:child_process";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@tome/spine/context";
import { expect, test, vi } from "vitest";
import { getOrThrow } from "../src/execution-env.ts";
import { NodeExecutionEnv } from "../src/node/index.ts";

test("the Windows no-follow policy refuses a symlink while ordinary reads can follow it", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "tome-file-link-policy-"));
	const env = new NodeExecutionEnv({ cwd });
	try {
		await writeFile(join(cwd, "target"), "contents");
		await symlink(join(cwd, "target"), join(cwd, "link"));
		// Exercise the Windows policy with real files; this does not emulate Windows filesystem APIs.
		vi.stubGlobal("process", { ...process, platform: "win32" });
		expect(await env.openBinaryReader("link", { noFollow: true }, context)).toMatchObject({
			ok: false,
			error: { code: "invalid", message: "Refusing to follow a symbolic link" },
		});
		for (const [path, options] of [
			["link", undefined],
			["target", { noFollow: true }],
		] as const) {
			const reader = getOrThrow(await env.openBinaryReader(path, options, context));
			try {
				expect(new TextDecoder().decode(getOrThrow(await reader.read(0, 8, context)))).toBe("contents");
			} finally {
				await reader.close(context);
			}
		}
	} finally {
		vi.unstubAllGlobals();
		await env.cleanup(context);
		await rm(cwd, { recursive: true, force: true });
	}
});

test.skipIf(process.platform === "win32")("binary reads refuse a named pipe without waiting for a writer", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "tome-nonregular-file-"));
	const env = new NodeExecutionEnv({ cwd });
	try {
		const created = spawnSync("mkfifo", [join(cwd, "pipe")], { timeout: 5000 });
		expect(created.status).toBe(0);
		expect(await env.openBinaryReader("pipe", undefined, context)).toMatchObject({
			ok: false,
			error: { code: "invalid" },
		});
		await writeFile(join(cwd, "regular"), "readable");
		const reader = getOrThrow(await env.openBinaryReader("regular", undefined, context));
		try {
			expect(new TextDecoder().decode(getOrThrow(await reader.read(0, 8, context)))).toBe("readable");
		} finally {
			await reader.close(context);
		}
	} finally {
		await env.cleanup(context);
		await rm(cwd, { recursive: true, force: true });
	}
});

test.skipIf(process.platform === "win32")(
	"file reads and writes reject named pipes without a peer, including through a link",
	async () => {
		const cwd = await mkdtemp(join(tmpdir(), "tome-read-pipe-"));
		try {
			expect(spawnSync("mkfifo", [join(cwd, "pipe"), join(cwd, "sink")]).status).toBe(0);
			await symlink("pipe", join(cwd, "link"));
			await symlink("sink", join(cwd, "destination"));
			const script = `
			import { NodeExecutionEnv } from ${JSON.stringify(new URL("../src/index.ts", import.meta.url).href)};
			import { BACKGROUND_CONTEXT as context } from "@tome/spine/context";
			const env = new NodeExecutionEnv({ cwd: ${JSON.stringify(cwd)} });
			const results = await Promise.all([
				env.readTextFile("link", context),
				env.readBinaryFile("pipe", context),
				env.openTextLineReader("link", context),
				env.writeFile("destination", "content", context),
				env.appendFile("sink", "content", context),
			]);
			console.log(results.map(r => r.ok ? "unexpected success" : r.error.code).join(","));
		`;
			const probe = spawnSync(process.execPath, ["--conditions=source", "--input-type=module", "-e", script], {
				encoding: "utf8",
				timeout: 3000,
			});
			expect(probe.error).toBeUndefined();
			expect(probe.status, probe.stderr).toBe(0);
			expect(probe.stdout.trim()).toBe("invalid,invalid,invalid,invalid,invalid");
		} finally {
			await rm(cwd, { recursive: true, force: true });
		}
	},
);
