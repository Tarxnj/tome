import type { SqliteExecutor } from "@tome/spine/sqlite";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { describe, expect, it, vi } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";

describe("lease release and shutdown", () => {
	it("rejects the affected waiter on a failed registration recheck and permits a fresh wait", async () => {
		const db = await openNodeSqliteDatabase(":memory:");
		const engine = await SqliteDurableEngine.open(db, { worker: false, hostTimers: false, ownsDb: true });
		const error = new Error("Cannot read the run during registration");
		try {
			engine.register({ activities: {}, workflows: [{ name: "observe", run: async () => "done" }] });
			await engine.startRun({ runId: "watch", workflow: "observe", input: null });
			const get = db.get.bind(db);
			const reads = vi.spyOn(db, "get").mockImplementationOnce(get).mockRejectedValueOnce(error);
			const signal = AbortSignal.timeout(1000);
			await expect(engine.waitForRun("watch", signal)).rejects.toBe(error);
			reads.mockRestore();
			const retry = engine.waitForRun("watch");
			await engine.cancelRun("watch", "cancelled elsewhere");
			expect(await retry).toMatchObject({ status: "cancelled", reason: "cancelled elsewhere" });
		} finally {
			await engine.close();
		}
	});

	it("rejects pending observers as soon as shutdown starts, even behind a blocked database read", async () => {
		const db = await openNodeSqliteDatabase(":memory:");
		const engine = await SqliteDurableEngine.open(db, { worker: false, hostTimers: false, ownsDb: true });
		engine.register({ activities: {}, workflows: [{ name: "observe", run: async () => null }] });
		await engine.startRun({ runId: "queued", workflow: "observe", input: null });
		const registered = engine.waitForRun("queued").catch((error: unknown) => error);
		await new Promise<void>((resolve) => setImmediate(resolve));
		const release = Promise.withResolvers<void>();
		const entered = Promise.withResolvers<void>();
		const held = db.transaction(async () => {
			entered.resolve();
			await release.promise;
		});
		await entered.promise;
		const blocked = engine.waitForRun("queued").catch((error: unknown) => error);
		const closing = engine.close();
		try {
			await new Promise<void>((resolve) => setImmediate(resolve));
			const outcomes = await Promise.all([registered, blocked].map((wait) => Promise.race([wait, "pending"])));
			expect(outcomes).toEqual([new Error("Engine closed"), new Error("Engine closed")]);
		} finally {
			release.resolve();
			await Promise.all([held, closing, registered, blocked]);
		}
	});

	it("stops waiting if the run disappears between the initial read and registration", async () => {
		const db = await openNodeSqliteDatabase(":memory:");
		const engine = await SqliteDurableEngine.open(db, { worker: false, hostTimers: false, ownsDb: true });
		try {
			engine.register({ activities: {}, workflows: [{ name: "observe", run: async () => null }] });
			await engine.startRun({ runId: "pruned", workflow: "observe", input: null });
			const get = db.get.bind(db);
			vi.spyOn(db, "get").mockImplementationOnce(get).mockResolvedValueOnce(undefined);
			await expect(engine.waitForRun("pruned", AbortSignal.timeout(1000))).rejects.toThrow("Unknown run: pruned");
		} finally {
			await engine.close();
		}
	});

	it("releases the lease instead of completing with a fallback when a workflow catches EngineInfrastructureError", async () => {
		const rawDb = await openNodeSqliteDatabase(":memory:");
		const engine = await SqliteDurableEngine.open(rawDb, { hostTimers: false, ownsDb: true });
		try {
			let failNextJournalInsert = true;
			const origTx = rawDb.transaction.bind(rawDb);
			rawDb.transaction = (cb) =>
				origTx(async (tx) => {
					const wrappedTx: SqliteExecutor = {
						exec: (sql: string) => tx.exec(sql),
						get: tx.get.bind(tx),
						all: tx.all.bind(tx),
						runCounted: tx.runCounted.bind(tx),
						run: async (sql, ...params) => {
							if (failNextJournalInsert && sql.includes("INSERT OR IGNORE INTO") && sql.includes("journal")) {
								failNextJournalInsert = false;
								throw new Error("transient sqlite write error");
							}
							return tx.run(sql, ...params);
						},
					};
					return cb(wrappedTx);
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

it("observes an external completion between the first read and the registration recheck", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, { worker: false, hostTimers: false, ownsDb: true });
	try {
		engine.register({ workflows: [{ name: "watch", run: async () => null }], activities: {} });
		await engine.startRun({ runId: "one", workflow: "watch", input: null });
		const get = db.get.bind(db);
		vi.spyOn(db, "get").mockImplementationOnce(async (sql, ...params) => {
			const original = await get(sql, ...params);
			await db.run("UPDATE tome_engine_runs SET status='completed', output_json='42' WHERE run_id='one'");
			return original;
		});
		await expect(engine.waitForRun("one", AbortSignal.timeout(1500))).resolves.toEqual({
			status: "completed",
			value: 42,
		});
	} finally {
		await engine.close();
	}
});

it("stops watching a deleted task when the caller aborts during a sweep", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, { worker: false, hostTimers: false, ownsDb: true });
	const abort = new AbortController();
	try {
		engine.register({ workflows: [{ name: "watch", run: async () => null }], activities: {} });
		await engine.startRun({ runId: "gone", workflow: "watch", input: null });
		const waiting = engine.waitForRun("gone", abort.signal).catch((error: unknown) => error);
		await new Promise<void>((resolve) => setImmediate(resolve));
		await db.run("DELETE FROM tome_engine_runs WHERE run_id='gone'");
		const get = db.get.bind(db);
		vi.spyOn(db, "get").mockImplementationOnce((sql, ...params) => {
			abort.abort(null);
			return get(sql, ...params);
		});
		await engine.drive();
		expect(await waiting).toEqual(new Error("Aborted"));
	} finally {
		await engine.close();
	}
});
