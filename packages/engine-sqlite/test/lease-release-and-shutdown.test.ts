import { openNodeSqliteDatabase } from "@tome/core/sqlite/node";
import { describe, expect, it } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";

describe("lease release and shutdown", () => {
	it("releases the lease instead of completing with a fallback when a workflow catches EngineInfrastructureError", async () => {
		const rawDb = await openNodeSqliteDatabase(":memory:");
		const engine = await SqliteDurableEngine.open(rawDb, { hostTimers: false, ownsDb: true });
		try {
			let failNextJournalInsert = true;
			const origTx = rawDb.transaction.bind(rawDb);
			rawDb.transaction = (cb) =>
				origTx(async (tx) => {
					const wrappedTx = {
						exec: (sql: string) => tx.exec(sql),
						get: <T extends object>(sql: string, ...params: unknown[]) => tx.get<T>(sql, ...(params as never[])),
						all: <T extends object>(sql: string, ...params: unknown[]) => tx.all<T>(sql, ...(params as never[])),
						runCounted: (sql: string, ...params: unknown[]) => tx.runCounted(sql, ...(params as never[])),
						run: async (sql: string, ...params: unknown[]) => {
							if (failNextJournalInsert && sql.includes("INSERT OR IGNORE INTO") && sql.includes("journal")) {
								failNextJournalInsert = false;
								throw new Error("transient sqlite write error");
							}
							return tx.run(sql, ...(params as never[]));
						},
					};
					return cb(wrappedTx as never);
				});

			engine.register({
				workflows: [
					{
						name: "catch-infra",
						async run(wf) {
							try {
								return await wf.step("s1", "okAct", null);
							} catch {
								return "bad-fallback";
							}
						},
					},
				],
				activities: {
					okAct: async () => "real-result",
				},
			});
			await engine.startRun({ runId: "r-catch-infra", workflow: "catch-infra", input: null });
			await engine.drive();
			expect(await engine.getRun("r-catch-infra")).toEqual({ status: "completed", value: "real-result" });
		} finally {
			await engine.close();
		}
	});

	it("refuses to observe a stale schema without mutating it", async () => {
		const db = await openNodeSqliteDatabase(":memory:");
		try {
			const writer = await SqliteDurableEngine.open(db, { worker: false, ownsDb: false });
			await writer.close();
			await db.run("UPDATE tome_engine_schema_version SET version=version-1");
			const version = () => db.get("SELECT version FROM tome_engine_schema_version");
			const before = await version();
			await expect(SqliteDurableEngine.open(db, { readOnly: true })).rejects.toThrow("writer upgrade");
			expect(await version()).toEqual(before);
		} finally {
			await db.close();
		}
	});

	it("rejects operations after close, handles empty readOnly DBs cleanly, normalizes float timers, and cleans stale signal_waits/step_attempts", async () => {
		const emptyDb = await openNodeSqliteDatabase(":memory:");
		try {
			await expect(SqliteDurableEngine.open(emptyDb, { readOnly: true })).rejects.toThrow(
				/Observation journal is missing|Engine schema requires a writer upgrade/,
			);
		} finally {
			await emptyDb.close();
		}

		const sharedDb = await openNodeSqliteDatabase(":memory:");
		let clock = 10_000;
		const engine = await SqliteDurableEngine.open(sharedDb, { hostTimers: false, now: () => clock });
		try {
			let attempts = 0;
			engine.register({
				workflows: [
					{
						name: "float-retry",
						async run(wf) {
							return wf.step("s1", "flaky", null, {
								retry: { maxAttempts: 2, initialDelayMs: 5.5, maxDelayMs: 10.5 },
							});
						},
					},
					{
						name: "sig-deadline",
						async run(wf) {
							return wf.waitForSignal("w", [{ signal: "s", key: "k" }], { deadlineMs: clock + 50.5 });
						},
					},
					{
						name: "abandon-parent",
						async run(wf) {
							await wf.startChild("a", {
								runId: "abandoned-child",
								workflow: "sig-deadline",
								input: null,
								parentClosePolicy: "abandon",
							});
							return wf.waitForChild("waitOther", "abandoned-child");
						},
					},
				],
				activities: {
					flaky: async () => {
						attempts++;
						if (attempts === 1) throw new Error("fail once");
						return "ok-retry";
					},
				},
			});

			await engine.startRun({ runId: "r-float", workflow: "float-retry", input: null });
			await engine.drive();
			clock += 20;
			await engine.drive();
			expect(await engine.getRun("r-float")).toEqual({ status: "completed", value: "ok-retry" });

			await engine.startRun({ runId: "r-sig", workflow: "sig-deadline", input: null });
			await engine.drive();
			await engine.cancelRun("r-sig", "stop");
			await engine.drive();
			clock += 200;
			expect(await engine.requeueFailedRun("r-sig")).toBe(true);
			expect(await engine.sendSignal({ runId: "r-sig", signal: "s", key: "k", payload: 42 })).toBe("delivered");
			await engine.drive();
			expect(await engine.getRun("r-sig")).toEqual({
				status: "completed",
				value: { kind: "signal", signal: "s", key: "k", value: 42 },
			});
		} finally {
			await engine.close();
		}

		await expect(engine.cancelRun("r-sig")).rejects.toThrow("Engine is closed");
		await expect(engine.recover()).rejects.toThrow("Engine is closed");
		await expect(engine.purgeSettledRuns()).rejects.toThrow("Engine is closed");
		expect(() => engine.register({ workflows: [], activities: {} })).toThrow("Engine is closed");
		await sharedDb.close();
	});
});
