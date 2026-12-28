import * as files from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { BACKGROUND_CONTEXT as context } from "@tome/spine/context";
import { NodeExecutionEnv } from "../src/node/index.ts";

vi.mock("node:fs/promises", async (load) => ({ ...(await load<typeof files>()), open: vi.fn() }));
afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

test.each(["directory", "file", "replaced", "sync-failed", "close-failed", "regular"])(
	"the Windows directory-flush boundary checks names and handles and closes them: %s",
	async (scenario) => {
		const actual = await vi.importActual<typeof files>("node:fs/promises");
		const cwd = await files.mkdtemp(join(tmpdir(), "tome-directory-platform-"));
		const filename = join(cwd, "file");
		await files.writeFile(filename, "unchanged");
		const env = new NodeExecutionEnv({ cwd });
		const handle = await actual.open(
			scenario === "replaced" || scenario === "regular" ? filename : cwd,
			scenario === "replaced" || scenario === "regular" ? "r+" : "r",
		);
		const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
		const closed = vi.spyOn(handle, "close");
		const synced = vi.spyOn(handle, "sync").mockResolvedValue(undefined);
		try {
			const original = process;
			vi.stubGlobal(
				"process",
				new Proxy(original, {
					get(target, key) {
						return key === "platform" ? "win32" : Reflect.get(target, key);
					},
				}),
			);
			vi.mocked(files.open).mockResolvedValue(handle);
			if (scenario === "regular") {
				expect((await env.flushFile(filename, context)).ok).toBe(true);
				expect(synced).toHaveBeenCalledOnce();
				expect(closed).toHaveBeenCalledOnce();
				return;
			}
			if (scenario === "sync-failed")
				synced.mockRejectedValue(Object.assign(new Error("device refused"), { code: "EIO" }));
			if (scenario === "close-failed") {
				closed.mockImplementation(async () => {
					closed.mockRestore();
					await handle.close();
					throw new Error("already closed");
				});
			}
			const result = await env.flushDir(scenario === "file" ? filename : cwd, context);
			if (scenario === "file" || scenario === "replaced")
				expect(result).toMatchObject({ ok: false, error: { code: "not_directory" } });
			else expect(result.ok).toBe(scenario !== "sync-failed");
			if (scenario === "file") expect(files.open).not.toHaveBeenCalled();
			else {
				expect(files.open).toHaveBeenCalledWith(cwd, "r+");
				if (scenario !== "close-failed") expect(closed).toHaveBeenCalledOnce();
			}
			expect(warning).toHaveBeenCalledTimes(scenario === "close-failed" ? 1 : 0);
			expect(synced).toHaveBeenCalledTimes(scenario === "file" || scenario === "replaced" ? 0 : 1);
		} finally {
			vi.unstubAllGlobals();
			if (handle.fd !== -1) await handle.close();
			await files.rm(cwd, { recursive: true, force: true });
		}
	},
);
