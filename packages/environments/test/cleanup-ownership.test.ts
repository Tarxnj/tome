import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@tome/core/context";
import { expect, test } from "vitest";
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
