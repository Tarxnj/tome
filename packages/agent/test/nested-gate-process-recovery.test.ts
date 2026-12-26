import { expectPresent } from "../../../test/expect-present.ts";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { assertWorkerCrash } from "../../../test/fixtures/worker-crash.ts";

const worker = fileURLToPath(new URL("./fixtures/nested-gate-worker.ts", import.meta.url));

describe("Nested gate process recovery", () => {
	it("never repeats unsafe execution interrupted after a gate allowed", () => {
		const directory = mkdtempSync(join(tmpdir(), "tome-nested-gate-effect-"));
		try {
			const first = spawnSync(process.execPath, [worker, "effect-start", "safe", directory, "timer"], {
				encoding: "utf8",
				timeout: 15_000,
			});
			expect(first.error, first.stderr).toBeUndefined();
			assertWorkerCrash(first.status, first.signal, first.stderr);
			const second = spawnSync(process.execPath, [worker, "resume", "safe", directory, "timer"], {
				encoding: "utf8",
				timeout: 15_000,
			});
			expect(second.error, second.stderr).toBeUndefined();
			expect(second.status, second.stderr).toBe(0);
			expect(JSON.parse(second.stdout)).toEqual({ interrupted: true, modelCalls: 1, child: "completed" });
			const lines = readFileSync(join(directory, "effects.log"), "utf8").trim().split("\n");
			expect(lines.filter((line) => line === "inner:init:3")).toHaveLength(1);
			expect(lines.filter((line) => line.startsWith("inner:wake:"))).toEqual([]);
			expect(lines.filter((line) => line === "rewrite")).toHaveLength(2);
		} finally {
			rmSync(directory, { recursive: true, force: true });
		}
	});

	for (const replay of ["unsafe", "safe"] as const) {
		for (const wakeMode of ["timer", "signal"] as const) {
			it(`recovers a persisted ${wakeMode} gate with a ${replay} parent`, async () => {
				const directory = mkdtempSync(join(tmpdir(), "tome-nested-gate-"));
				try {
					const first = spawnSync(process.execPath, [worker, "start", replay, directory, wakeMode], {
						encoding: "utf8",
						timeout: 15_000,
					});
					expect(first.error, first.stderr).toBeUndefined();
					assertWorkerCrash(first.status, first.signal, first.stderr);
					if (wakeMode === "timer" && replay === "safe") await new Promise((resolve) => setTimeout(resolve, 800));
					const second = spawnSync(process.execPath, [worker, "resume", replay, directory, wakeMode], {
						encoding: "utf8",
						timeout: 15_000,
					});
					expect(second.error, second.stderr).toBeUndefined();
					expect(second.status, second.stderr).toBe(0);
					expect(JSON.parse(second.stdout)).toEqual({
						interrupted: replay === "unsafe",
						modelCalls: 1,
						child: replay === "unsafe" ? "cancelled" : "completed",
					});
					const lines = readFileSync(join(directory, "effects.log"), "utf8").trim().split("\n");
					expect(lines.filter((line) => line === "rewrite")).toHaveLength(replay === "safe" ? 2 : 1);
					expect(lines.filter((line) => line === "gate:2:null")).toHaveLength(1);
					expect(lines.filter((line) => line.startsWith("cancel:"))).toEqual([]);
					expect(lines.filter((line) => line === "effect")).toHaveLength(1);
					if (replay === "safe") {
						expect(lines.filter((line) => line.startsWith("gate:2:")).at(-1)).toBe(
							wakeMode === "timer"
								? 'gate:2:{"kind":"timeout"}'
								: 'gate:2:{"kind":"signal","signal":"approve","key":"child","value":{"approver":"test"}}',
						);
						expect(lines.filter((line) => line.startsWith("inner:init:"))).toEqual(["inner:init:3"]);
						const wakes = lines.filter((line) => line.startsWith("inner:wake:"));
						expect(wakes).toHaveLength(1);
						const meta = JSON.parse(readFileSync(join(directory, "metadata.json"), "utf8"));
						expect(JSON.parse(expectPresent(wakes[0]).slice("inner:wake:".length))).toEqual({
							runId: meta.childRunId,
							memo: { stable: 42 },
							checkpoint: { lock: "owned" },
							wake: { kind: "timeout" },
						});
					} else {
						expect(lines.filter((line) => line.startsWith("inner:"))).toEqual([]);
					}
				} finally {
					rmSync(directory, { recursive: true, force: true });
				}
			});
		}
	}
});
