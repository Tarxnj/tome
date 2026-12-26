import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@tome/spine/context";
import { expect, test, vi } from "vitest";
import { getOrThrow, NodeExecutionEnv } from "../src/index.ts";

test("cleanup leaves a background descendant caller-owned after its exec call completes", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "tome-background-owner-"));
	const release = join(cwd, "release");
	const marker = join(cwd, "completed");
	const env = new NodeExecutionEnv({ cwd });
	const descendant = `
const fs = require("node:fs");
const timer = setInterval(() => {
  if (!fs.existsSync(${JSON.stringify(release)})) return;
  fs.writeFileSync(${JSON.stringify(marker)}, "completed");
  clearInterval(timer);
}, 10);
setTimeout(() => clearInterval(timer), 2000).unref();
`;
	const launcher = `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(descendant)}], { cwd: require("node:os").tmpdir(), detached: true, windowsHide: true, stdio: "ignore" }).unref();`;
	try {
		expect(getOrThrow(await env.exec([process.execPath, "-e", launcher], undefined, context)).exitCode).toBe(0);
		expect(getOrThrow(await env.exists(marker, context))).toBe(false);
		await env.cleanup();
		await writeFile(release, "continue");
		await expect.poll(async () => getOrThrow(await env.exists(marker, context))).toBe(true);
	} finally {
		await writeFile(release, "continue");
		await env.cleanup();
		await rm(cwd, { recursive: true, force: true });
	}
});

test.each(["before", "after"])("cleanup %s the first spill leaves no temporary log or stale path", async (when) => {
	const cwd = await mkdtemp(join(tmpdir(), "tome-queued-log-"));
	const env = new NodeExecutionEnv({ cwd });
	for (const name of ["TEMP", "TMP", "TMPDIR"]) vi.stubEnv(name, cwd);
	let cleanup: Promise<void> | undefined;
	try {
		const command = `
			const fs = require("node:fs");
			process.stdout.write("before");
			const timer = setInterval(() => {
				const spilled = fs.readdirSync(".", { withFileTypes: true }).some(dir => dir.isDirectory() &&
					fs.readdirSync(dir.name).some(name => name.startsWith("tome-output-") && fs.statSync(dir.name + "/" + name).size));
				if (spilled) {
					clearInterval(timer);
					process.stdout.write("after");
				}
			}, 10);
			setTimeout(() => {}, 10000);
		`;
		const result = await env.exec(
			[process.execPath, "-e", command],
			{
				timeout: 5,
				spill: { afterBytes: 0, afterLines: 0 },
				onOutput(text) {
					if (text === when) cleanup ??= env.cleanup();
				},
			},
			context,
		);
		await cleanup;
		expect(cleanup).toBeDefined();
		expect(await readdir(cwd)).toEqual([]);
		expect(getOrThrow(result).spillPath).toBeUndefined();
	} finally {
		vi.unstubAllEnvs();
		await env.cleanup();
		await rm(cwd, { recursive: true, force: true });
	}
});
