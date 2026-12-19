import { expectPresent } from "../../../test/expect-present.ts";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { assertWorkerCrash } from "../../../test/fixtures/worker-crash.ts";

const worker = fileURLToPath(new URL("./fixtures/nested-park-worker.ts", import.meta.url));

describe("Nested park process recovery", () => {
	for (const replay of ["unsafe", "safe"] as const) {
		it(`keeps ${replay} parent replay policy after killing a persisted nested timer`, async () => {
			const directory = mkdtempSync(join(tmpdir(), "tome-nested-park-crash-"));
			try {
				const first = spawnSync(process.execPath, [worker, "start", replay, directory], {
					encoding: "utf8",
					timeout: 15_000,
				});
				expect(first.error, first.stderr).toBeUndefined();
				assertWorkerCrash(first.status, first.signal, first.stderr);
				await new Promise((resolve) => setTimeout(resolve, 800));
				const second = spawnSync(process.execPath, [worker, "resume", replay, directory], {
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
				expect(lines.filter((line) => line === "outer")).toHaveLength(replay === "unsafe" ? 1 : 2);
				expect(lines.filter((line) => line === "effect")).toHaveLength(1);
				expect(lines.filter((line) => line === "inner:init")).toHaveLength(1);
				if (replay === "unsafe") {
					expect(lines.filter((line) => line.startsWith("inner:wake:"))).toEqual([]);
					expect(lines.filter((line) => line.startsWith("cancel:"))).toEqual(['cancel:{"lock":"owned"}']);
				} else {
					const wakes = lines.filter((line) => line.startsWith("inner:wake:"));
					expect(wakes).toHaveLength(1);
					const meta = JSON.parse(readFileSync(join(directory, "metadata.json"), "utf8"));
					expect(JSON.parse(expectPresent(wakes[0]).slice("inner:wake:".length))).toEqual({
						runId: meta.childRunId,
						memo: { stable: 42 },
						checkpoint: { lock: "owned" },
						wake: { kind: "timeout" },
					});
					expect(lines.filter((line) => line.startsWith("cancel:"))).toEqual([]);
				}
			} finally {
				rmSync(directory, { recursive: true, force: true });
			}
		});
	}
});
