import * as fs from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, afterEach, vi, expect } from "vitest";
import { nodeLicense, npmInvocation } from "../server/node-toolchain.ts";
vi.mock("node:fs", async (load) => ({ ...(await load<typeof fs>()) }));
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});
it("uses the Windows Node runtime and explicit npm script as distinct arguments even with spaces", () => {
	const script = join("test tools", "npm-cli.js");
	vi.stubEnv("npm_execpath", script);
	vi.stubGlobal("process", Object.create(process, { platform: { value: "win32" } }));
	const exists = vi.spyOn(fs, "existsSync").mockImplementation((file) => file === script);
	expect(npmInvocation(["ci", "--omit=dev"])).toEqual([process.execPath, [script, "ci", "--omit=dev"]]);
	exists.mockReturnValue(false);
	expect(() => npmInvocation(["ci"])).toThrow(/Install npm/);
});
it("carries the selected Node license into the bundled desktop and fails if no notice is present", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-notice-"));
	try {
		const file = join(dir, "runtime-license");
		await writeFile(file, "Runtime terms");
		vi.stubEnv("TOME_NODE_LICENSE_FILE", file);
		expect(nodeLicense().toString()).toBe("Runtime terms");
		vi.spyOn(fs, "existsSync").mockReturnValue(false);
		expect(() => nodeLicense()).toThrow(/TOME_NODE_LICENSE_FILE/);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
