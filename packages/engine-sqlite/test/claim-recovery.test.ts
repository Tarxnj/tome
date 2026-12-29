import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkCancelledLease, sqlWorkerRecoveryCases } from "../../../test/sql-worker-recovery.ts";
import { checkSignalConsumption } from "../../../test/sql-signal-consumption.ts";
import { EngineShutdownError } from "@tome/core/engine";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import { expect, it, vi } from "vitest";
import { sqliteEngineFactory } from "../src/node.ts";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";

const options = { hostTimers: false };
const run = { runId: "review", workflow: "review", input: null };
const latest = { name: run.workflow, version: 2, run: async () => "latest" };

it("leaves the queue and waiters intact if SQLite ignores a lease change", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, options);
	const execute = vi.fn(async () => "claimed");
	try {
		engine.register({ workflows: [{ name: run.workflow, run: execute }, latest], activities: {} });
		await engine.startRun({ ...run, version: 1 });
		await db.exec(`INSERT INTO tome_engine_waiters VALUES ('target','review','await');
		CREATE TABLE skips (id INTEGER PRIMARY KEY);
		CREATE TRIGGER skip_claim BEFORE UPDATE ON tome_engine_runs
		WHEN (NEW.status='running' OR NEW.version=2) AND NOT EXISTS (SELECT 1 FROM skips WHERE id=NEW.version)
		BEGIN INSERT INTO skips VALUES (NEW.version); SELECT RAISE(IGNORE); END;`);
		await expect(engine.migrateRun(run.runId, { toVersion: 2, migrate: () => ({ journal: [] }) })).rejects.toThrow(
			"changed state",
		);
		await engine.drive();
		expect(execute).not.toHaveBeenCalled();
		expect(await db.get("SELECT waiter_run_id FROM tome_engine_waiters")).toEqual({ waiter_run_id: run.runId });
		expect(await db.get("SELECT status,version FROM tome_engine_runs")).toEqual({ status: "queued", version: 1 });
		await engine.drive();
		expect(await engine.getRun(run.runId)).toEqual({ status: "completed", value: "claimed" });
		expect(execute).toHaveBeenCalledTimes(1);
		expect(await db.get("SELECT waiter_run_id FROM tome_engine_waiters")).toBeUndefined();
	} finally {
		await engine.close();
		await db.close();
	}
});

it("rolls back a failed claim transaction and retries the original job on the next drive", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const errors: unknown[] = [];
	const engine = await SqliteDurableEngine.open(db, { ...options, onError: (error) => errors.push(error) });
	const execute = vi.fn(async () => "once");
	try {
		engine.register({ workflows: [{ name: run.workflow, run: execute }], activities: {} });
		await engine.startRun(run);
		await db.exec(`PRAGMA foreign_keys = ON;
		CREATE TABLE owners (id TEXT PRIMARY KEY);
		CREATE TABLE access (id TEXT REFERENCES owners DEFERRABLE INITIALLY DEFERRED);
		CREATE TRIGGER check_claim AFTER UPDATE ON tome_engine_runs
		WHEN NEW.status='running'
		BEGIN INSERT INTO access VALUES (NEW.lease_owner); END;`);
		await engine.drive();
		expect(errors).toHaveLength(1);
		expect(execute).not.toHaveBeenCalled();
		await db.exec("DROP TRIGGER check_claim");
		await engine.drive();
		expect(await engine.getRun(run.runId)).toEqual({ status: "completed", value: "once" });
		expect(execute).toHaveBeenCalledTimes(1);
	} finally {
		await engine.close();
		await db.close();
	}
});

it("releases a stale lease without starting the claimed migration", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const queue = await SqliteDurableEngine.open(db, { ...options, worker: false });
	const worker = await SqliteDurableEngine.open(db, options);
	const update = vi.fn(() => ({ journal: [], input: "unexpected" }));
	try {
		queue.register({ workflows: [{ name: run.workflow, run: async () => null }], activities: {} });
		await queue.startRun(run);
		await db.exec(`CREATE TRIGGER lose_claim AFTER UPDATE ON tome_engine_runs
		WHEN NEW.status='running' AND OLD.status='queued'
		BEGIN UPDATE tome_engine_runs SET lease_owner='peer',lease_epoch=NEW.lease_epoch+1; END;`);
		worker.register({
			workflows: [{ ...latest, migrate: update, run: async (_wf, input) => input }],
			activities: {},
		});
		await worker.drive();
		expect(await db.get("SELECT lease_owner FROM tome_engine_runs")).toEqual({ lease_owner: "peer" });
		await db.exec(`DROP TRIGGER lose_claim;
		CREATE TRIGGER already_migrated AFTER UPDATE ON tome_engine_runs
		WHEN NEW.status='running' AND OLD.status='queued'
		BEGIN UPDATE tome_engine_runs SET version=2,input_json='"changed"'; END;`);
		await worker.recover({ forceReclaimAll: true });
		await worker.drive();
		expect(await worker.getRun(run.runId)).toEqual({ status: "completed", value: "changed" });
		expect(update).not.toHaveBeenCalled();
	} finally {
		await worker.close();
		await queue.close();
		await db.close();
	}
});

it("retries an automatic migration after SQLite rolls back the version change", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const queue = await SqliteDurableEngine.open(db, { ...options, worker: false });
	const errors: unknown[] = [];
	let now = 1000;
	const worker = await SqliteDurableEngine.open(db, {
		...options,
		now: () => now,
		leaseMs: 500,
		onError: (error) => errors.push(error),
	});
	try {
		queue.register({ workflows: [{ name: run.workflow, run: async () => null }], activities: {} });
		await queue.startRun(run);
		await db.exec(`CREATE TRIGGER reject_upgrade AFTER UPDATE OF version ON tome_engine_runs
			BEGIN SELECT RAISE(ABORT, 'storage unavailable'); END;`);
		worker.register({
			workflows: [{ ...latest, migrate: () => ({ input: "upgraded" }), run: async (_wf, input) => input }],
			activities: {},
		});
		await worker.drive({ signal: AbortSignal.timeout(2000) });
		expect(await worker.getRun(run.runId)).toEqual({ status: "running" });
		expect(await worker.getRunRecord(run.runId)).toMatchObject({ version: 1, input: null });
		expect(errors).toMatchObject([{ message: expect.stringContaining("storage unavailable") }]);
		await db.exec("DROP TRIGGER reject_upgrade");
		now += 500;
		await worker.drive();
		expect(await worker.getRun(run.runId)).toEqual({ status: "completed", value: "upgraded" });
	} finally {
		await worker.close();
		await queue.close();
		await db.close();
	}
});

it("frees consumed signals and drops the retry clock of a removed step during migration", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, options);
	const gate = { signal: "approval", key: "decision" };
	try {
		engine.register({
			workflows: [
				{
					name: run.workflow,
					async run(wf) {
						await wf.waitForSignal("old", [gate]);
						return wf.step("stale", "stale", null, { retry: { maxAttempts: 2, initialDelayMs: 60000 } });
					},
				},
				{
					...latest,
					async run(wf) {
						const decision = await wf.waitForSignal("current", [gate]);
						return decision.kind === "signal" ? decision.value : null;
					},
				},
			],
			activities: {
				stale: async () => {
					throw new Error("retry later");
				},
			},
		});
		await engine.startRun({ ...run, version: 1 });
		await engine.sendSignal({ runId: run.runId, ...gate, payload: "confirmed" });
		await engine.drive();
		expect(await db.get("SELECT step_key FROM tome_engine_step_attempts")).toEqual({ step_key: "stale" });
		await engine.migrateRun(run.runId, { toVersion: 2, migrate: () => ({ journal: [] }) });
		expect(await db.get("SELECT step_key FROM tome_engine_step_attempts")).toBeUndefined();
		await engine.drive();
		expect(await engine.getRun(run.runId)).toEqual({ status: "completed", value: "confirmed" });
	} finally {
		await engine.close();
		await db.close();
	}
});

it("pauses a spent schedule on restoration and reports the next eligible job", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const now = Date.now();
	const engine = await SqliteDurableEngine.open(db, { ...options, now: () => now });
	const execute = vi.fn(async () => 1);
	try {
		engine.register({ workflows: [{ name: run.workflow, run: execute }], activities: {} });
		const base = { workflow: run.workflow, input: null, spec: { kind: "interval", everyMs: 5000 } } as const;
		await engine.createSchedule({ ...base, scheduleId: "ended", maxRuns: 1 });
		await engine.createSchedule({ ...base, scheduleId: "next" });
		await db.run("UPDATE tome_engine_schedules SET next_run_at=?,run_count=1 WHERE schedule_id='ended'", now);
		const next = await engine.drive();
		expect(next).toMatchObject({ active: false, at: now + 5000 });
		expect(await engine.getSchedule("ended")).toMatchObject({ paused: true, runCount: 1 });
		expect(execute).not.toHaveBeenCalled();
	} finally {
		await engine.close();
		await db.close();
	}
});

it("reattaches a consumed signal to its original wait if the per-step record needs to be restored", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, options);
	const gate = { signal: "decision", key: "k" };
	try {
		engine.register({
			workflows: [
				{
					name: run.workflow,
					async run(wf) {
						const wake = await wf.waitForSignal("first", [gate]);
						return wake.kind === "signal" ? wake.value : null;
					},
				},
			],
			activities: {},
		});
		await engine.startRun(run);
		await engine.sendSignal({ ...gate, runId: run.runId, payload: "keep" });
		await db.run("UPDATE tome_engine_signals SET consumed=1,consumed_by='signal:first' WHERE run_id=?", run.runId);
		await engine.drive();
		expect(await engine.getRun(run.runId)).toEqual({ status: "completed", value: "keep" });
		expect(await engine.getRunHistory(run.runId)).toMatchObject([{ stepKey: "signal:first", kind: "signal" }]);
	} finally {
		await engine.close();
		await db.close();
	}
});

it("keeps one version choice and one marker across two concurrent reads", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, options);
	try {
		engine.register({
			workflows: [
				{
					name: run.workflow,
					async run(wf) {
						if (!wf.version) throw new Error("version unavailable");
						return Promise.all([wf.version("upgrade", 1, 2), wf.version("upgrade", 1, 2)]);
					},
				},
			],
			activities: {},
		});
		await engine.startRun(run);
		await engine.drive();
		expect(await engine.getRun(run.runId)).toEqual({ status: "completed", value: [2, 2] });
		expect(await engine.getRunHistory(run.runId)).toMatchObject([{ kind: "version", value: 2 }]);
	} finally {
		await engine.close();
		await db.close();
	}
});

it("can pick up a failed version write without treating a storage error as a permanent decision", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const issues: unknown[] = [];
	const engine = await SqliteDurableEngine.open(db, { ...options, onError: (error) => issues.push(error) });
	let calls = 0;
	try {
		engine.register({
			workflows: [
				{
					name: run.workflow,
					async run(wf) {
						if (!wf.version) throw new Error("version unavailable");
						if (++calls === 2) await db.exec("DROP TRIGGER readonly_versions");
						if (calls > 2) throw new Error("retry loop");
						return wf.version("release", 1, 3);
					},
				},
			],
			activities: {},
		});
		await db.exec(`CREATE TRIGGER readonly_versions BEFORE INSERT ON tome_engine_journal WHEN NEW.kind='version'
			 BEGIN SELECT RAISE(ABORT,'journal full'); END;`);
		await engine.startRun(run);
		await engine.drive();
		expect(await engine.getRun(run.runId)).toEqual({ status: "completed", value: 3 });
		expect(calls).toBe(2);
		expect(issues).toMatchObject([{ message: expect.stringContaining("journal full") }]);
	} finally {
		await engine.close();
		await db.close();
	}
});

it("does not overwrite a different worker's live run when a wait is recorded late", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, options);
	try {
		engine.register({
			workflows: [
				{
					name: run.workflow,
					async run(wf) {
						await db.run("UPDATE tome_engine_runs SET lease_owner='peer',lease_epoch=lease_epoch+1");
						await wf.sleepUntil("pause", Date.now() + 20000);
						return null;
					},
				},
			],
			activities: {},
		});
		await engine.startRun(run);
		await engine.drive();
		expect(await db.get("SELECT status,lease_owner,wake_at FROM tome_engine_runs")).toEqual({
			status: "running",
			lease_owner: "peer",
			wake_at: null,
		});
	} finally {
		await engine.close();
		await db.close();
	}
});

it.each(["withdrawn", "shutdown"])("keeps the prior version runnable after a %s migration", async (mode) => {
	const db = await openNodeSqliteDatabase(":memory:");
	const queue = await SqliteDurableEngine.open(db, { ...options, worker: false });
	const worker = await SqliteDurableEngine.open(db, options);
	const migrate = vi.fn(() => {
		if (mode === "shutdown" && migrate.mock.calls.length === 1) throw new EngineShutdownError();
		return { journal: [], input: "migrated" };
	});
	try {
		queue.register({ workflows: [{ name: run.workflow, run: async () => null }], activities: {} });
		await queue.startRun(run);
		worker.register({ workflows: [{ ...latest, migrate }], activities: {} });
		if (mode === "withdrawn") {
			const transact = db.transaction.bind(db);
			db.transaction = async (callback) =>
				transact(async (sql) => {
					const value = await callback(sql);
					const claim = await sql.get("SELECT 1 FROM tome_engine_runs WHERE status='running'");
					if (claim) {
						db.transaction = transact;
						worker.register({ workflows: [latest], activities: {} });
					}
					return value;
				});
			await worker.drive({ signal: AbortSignal.timeout(2000) });
			expect(await worker.getRunRecord(run.runId)).toMatchObject({ version: 1, status: "queued" });
			expect(migrate).not.toHaveBeenCalled();
			worker.register({ workflows: [{ ...latest, migrate }], activities: {} });
		}
		await worker.drive({ signal: AbortSignal.timeout(2000) });
		expect(await worker.getRun(run.runId)).toEqual({ status: "completed", value: "latest" });
		expect(migrate).toHaveBeenCalledTimes(mode === "shutdown" ? 2 : 1);
	} finally {
		await worker.close();
		await queue.close();
		await db.close();
	}
});

it("settles exhausted signal waits and preserves replay, racing waits, deadlines and cancellation", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db);
	try {
		await checkSignalConsumption(engine, async () =>
			Boolean(await db.get("SELECT 1 FROM tome_engine_signal_waits WHERE run_id='interleaved'")),
		);
	} finally {
		await engine.close();
		await db.close();
	}
});

sqlWorkerRecoveryCases(async (check) => {
	const directory = mkdtempSync(join(tmpdir(), "tome-recovery-"));
	try {
		const path = join(directory, "jobs.sqlite");
		await check(async (options) => sqliteEngineFactory.create({ path, ...options }));
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

it("preserves attempts only for retained migrated steps and timestamps new signal data", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, { ...options, worker: false, ownsDb: true, now: () => 9000 });
	try {
		engine.register({ workflows: [{ name: run.workflow, run: async () => null }, latest], activities: {} });
		await engine.startRun({ ...run, version: 1 });
		await db.exec(
			`INSERT INTO tome_engine_step_attempts(run_id,step_key,attempts) VALUES ('review','kept',1),('review','gone',2);`,
		);
		expect(
			await engine.migrateRun("review", {
				toVersion: 2,
				migrate: () => ({
					signals: [{ signal: "choice", key: "cancel", payload: null }],
					journal: [
						{ stepKey: "step:kept", kind: "step", activity: "act", status: "ok", value: null },
						{ stepKey: "now:read", kind: "now", status: "ok", value: 2000 },
					],
				}),
			}),
		).toBe(true);
		expect(await db.all("SELECT step_key,attempts FROM tome_engine_step_attempts")).toEqual([
			{ step_key: "kept", attempts: 1 },
		]);
		expect(await db.get("SELECT payload_json,created_at FROM tome_engine_signals")).toEqual({
			payload_json: "null",
			created_at: 9000,
		});
		expect(await engine.getRunHistory(run.runId)).toMatchObject([
			{ kind: "now", value: 2000 },
			{ kind: "step", value: null },
		]);
	} finally {
		await engine.close();
	}
});

it("fences a migration when its claimed version cannot advance", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const queue = await SqliteDurableEngine.open(db, { ...options, worker: false });
	const worker = await SqliteDurableEngine.open(db, options);
	const execute = vi.fn(async () => "ran");
	try {
		queue.register({ workflows: [{ name: run.workflow, run: async () => null }], activities: {} });
		await queue.startRun(run);
		worker.register({
			workflows: [{ ...latest, migrate: () => ({ input: "migration" }), run: execute }],
			activities: {},
		});
		await db.exec(
			"CREATE TRIGGER freeze BEFORE UPDATE OF version ON tome_engine_runs BEGIN SELECT RAISE(IGNORE); END",
		);
		await worker.drive();
		expect(execute).not.toHaveBeenCalled();
		expect(await db.get("SELECT version,input_json FROM tome_engine_runs")).toEqual({
			version: 1,
			input_json: "null",
		});
		await db.exec("DROP TRIGGER freeze");
		await worker.recover({ reclaimOwnLeases: true });
		await worker.drive();
		expect(execute).toHaveBeenCalledOnce();
		expect(await worker.getRun(run.runId)).toEqual({ status: "completed", value: "ran" });
	} finally {
		await worker.close();
		await queue.close();
		await db.close();
	}
});

it("preserves cancellation when the current lease exhausts the restart budget", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, { maxReclaims: 0, worker: false, ownsDb: true });
	try {
		await checkCancelledLease(engine, (sql) => db.exec(sql));
	} finally {
		await engine.close();
	}
});

it("leaves the prior run session in charge when SQLite skips a handover", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, { ...options, prefix: "first_" });
	try {
		engine.register({ workflows: [latest], activities: {} });
		const prior = await engine.openRunSession("viewer");
		await db.exec("CREATE TRIGGER ignore_claim BEFORE UPDATE ON first_run_sessions BEGIN SELECT RAISE(IGNORE); END;");
		await expect(engine.openRunSession("viewer")).rejects.toThrow(/session/);
		expect(await prior.startRun(run)).toMatchObject({ created: true });
		await prior.close();
		expect(await engine.getRun(run.runId)).toMatchObject({ status: "cancelled" });
	} finally {
		await engine.close();
		await db.close();
	}
});
