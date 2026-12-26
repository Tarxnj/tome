import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { assertWorkerCrash } from "../../../test/fixtures/worker-crash.ts";

const worker = fileURLToPath(new URL("./fixtures/tool-crash-worker.ts", import.meta.url));

describe.each(["direct", "nested"])("%s tool recovery after real SIGKILL", (mode) => {
	it.each([
		["unsafe", "unsafe"],
		["unsafe", "safe"],
		["safe", "unsafe"],
		["safe", "safe"],
		["unsafe", "missing"],
		["safe", "missing"],
	])("only replays when both the stored and current policies permit it (%s to %s)", (original, current) => {
		const directory = mkdtempSync(join(tmpdir(), "tome-tool-crash-"));
		const interrupted = original !== "safe" || current !== "safe";
		try {
			const first = spawnSync(process.execPath, [worker, "start", original, directory, mode], {
				encoding: "utf8",
				timeout: 15_000,
			});
			expect(first.error).toBeUndefined();
			assertWorkerCrash(first.status, first.signal, first.stderr);
			const second = spawnSync(process.execPath, [worker, "resume", current, directory, mode], {
				encoding: "utf8",
				timeout: 15_000,
			});
			expect(second.error).toBeUndefined();
			expect(second.status, second.stderr).toBe(0);
			expect(JSON.parse(second.stdout)).toEqual({
				interrupted,
				output: interrupted ? "Recorded receipt" : "completed",
				modelCalls: 1,
			});
			expect(readFileSync(join(directory, "receipts.log"), "utf8").trim().split("\n")).toHaveLength(
				interrupted ? 1 : 2,
			);
		} finally {
			rmSync(directory, { recursive: true, force: true });
		}
	});
});
