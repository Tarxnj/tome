import { expectCapability } from "../../../test/expect-present.ts";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { describe, expect, it } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";
import { openNodeSqliteEngine } from "../src/node.ts";

describe("wait deadlines and step retries", () => {
	it("rejects non-finite sleepUntil deadlines instead of parking the run permanently", async () => {
		const engine = await openNodeSqliteEngine(":memory:");
		try {
			engine.register({
				workflows: [
					{
						name: "bad-sleep",
						async run(wf) {
							await wf.sleepUntil("s1", Number.NaN);
							return "done";
						},
					},
				],
				activities: {},
			});
			await engine.startRun({ runId: "r-nan", workflow: "bad-sleep", input: null });
			const outcome = await Promise.race([
				engine.waitForRun("r-nan"),
				new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Run wedged in suspended")), 500)),
			]);
			expect(outcome.status).toBe("failed");
		} finally {
			await engine.close();
		}
	});

	it("rejects non-finite waitForSignal deadlineMs instead of parking without a valid wake time", async () => {
		const engine = await openNodeSqliteEngine(":memory:");
		try {
			engine.register({
				workflows: [
					{
						name: "bad-wait",
						async run(wf) {
							await wf.waitForSignal("w1", [{ signal: "go", key: "k1" }], { deadlineMs: Number.NaN });
							return "done";
						},
					},
				],
				activities: {},
			});
			await engine.startRun({ runId: "r-wait-nan", workflow: "bad-wait", input: null });
			const outcome = await Promise.race([
				engine.waitForRun("r-wait-nan"),
				new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Signal wait wedged")), 500)),
			]);
			expect(outcome.status).toBe("failed");
		} finally {
			await engine.close();
		}
	});

	it("rejects non-finite step retry options instead of wedging on retry backoff", async () => {
		const engine = await openNodeSqliteEngine(":memory:");
		try {
			engine.register({
				workflows: [
					{
						name: "bad-retry",
						async run(wf) {
							return wf.step("s1", "failOnce", null, {
								retry: { maxAttempts: 2, initialDelayMs: Number.NaN },
							});
						},
					},
				],
				activities: {
					failOnce: async () => {
						throw new Error("boom");
					},
				},
			});
			await engine.startRun({ runId: "r-retry-nan", workflow: "bad-retry", input: null });
			const outcome = await Promise.race([
				engine.waitForRun("r-retry-nan"),
				new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Retry wedged")), 500)),
			]);
			expect(outcome.status).toBe("failed");
		} finally {
			await engine.close();
		}
	});

	it("suspends cleanly instead of livelocking when a cancelled run sleeps inside withCleanup", async () => {
		let clock = 10_000;
		const db = await openNodeSqliteDatabase(":memory:");
		const engine = await SqliteDurableEngine.open(db, { hostTimers: false, now: () => clock, ownsDb: true });
		try {
			let cleanupEnters = 0;
			engine.register({
				workflows: [
					{
						name: "cleanup-sleep",
						async run(wf) {
							try {
								await wf.waitForSignal("wait", [{ signal: "go", key: "k" }]);
							} finally {
								await expectCapability(wf, "withCleanup").withCleanup(async (c) => {
									cleanupEnters++;
									await c.sleepUntil("grace", 20_000);
								});
							}
							return "done";
						},
					},
				],
				activities: {},
			});
			await engine.startRun({ runId: "r-clean", workflow: "cleanup-sleep", input: null });
			await engine.drive();
			expect((await engine.getRunRecord("r-clean"))?.status).toBe("suspended");

			await engine.cancelRun("r-clean", "stop");
			const wake = await Promise.race([
				engine.drive(),
				new Promise<never>((_, reject) => setTimeout(() => reject(new Error("drive() livelocked")), 500)),
			]);
			expect(wake).toEqual({ active: false, at: 20_000 });
			expect((await engine.getRunRecord("r-clean"))?.status).toBe("suspended");
			expect(cleanupEnters).toBeLessThanOrEqual(2);

			clock = 20_000;
			await engine.drive();
			expect(await engine.getRun("r-clean")).toMatchObject({ status: "cancelled" });
		} finally {
			await engine.close();
		}
	});
});
