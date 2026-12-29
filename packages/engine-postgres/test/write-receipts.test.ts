import { expectCapability } from "../../../test/expect-present.ts";
import { expect, it } from "vitest";
import {
	PostgresConversationStore,
	PostgresDurableEngine,
	type PostgresExecutor,
	type PostgresDatabase,
	type PostgresValue,
} from "../src/index.ts";
import { suppressWrite, withDatabase } from "./database-fixture.ts";

function withoutCounts(sql: PostgresExecutor): PostgresExecutor {
	return {
		exec: (text) => sql.exec(text),
		async query<T extends object>(text: string, params?: readonly PostgresValue[]) {
			const { rows } = await sql.query<T>(text, params);
			return { rows };
		},
	};
}
const versions = [1, 2].map((version) => ({ name: "work", version, run: async () => version }));
const job = { runId: "work", workflow: "work", version: 1, input: null };
const schedule = {
	scheduleId: "daily",
	workflow: job.workflow,
	input: null,
	spec: { kind: "interval" as const, everyMs: 1000 },
};

it("keeps the previous journal if storage skips the retry", async () => {
	await withDatabase(async (db) => {
		const worker = await PostgresDurableEngine.open(db);
		try {
			worker.register({
				workflows: [
					{
						name: job.workflow,
						async run(wf) {
							await wf.now("start");
							throw new Error("retry");
						},
					},
				],
				activities: {},
			});
			await worker.startRun(job);
			expect(await worker.waitForRun(job.runId, AbortSignal.timeout(3000))).toMatchObject({ status: "failed" });
			const allow = await suppressWrite(db, "tome_engine_runs", "UPDATE");
			await expect(worker.requeueFailedRun(job.runId, { resetJournal: true })).rejects.toThrow(/requeue/i);
			expect(await worker.getRunHistory(job.runId)).toHaveLength(1);
			await allow();
			expect(await worker.requeueFailedRun(job.runId, { resetJournal: true })).toBe(true);
		} finally {
			await worker.close();
		}
	});
});

it("refuses a skipped lifecycle write and keeps task document access consistent after retry", async () => {
	await withDatabase(async (db) => {
		const store = await PostgresConversationStore.open(db);
		try {
			const start = () =>
				db.transaction((sql) => store.prepareTaskDocumentStart("attempt", { kind: "postgres", owner: db, sql }));
			const retire = () =>
				db.transaction((sql) =>
					store.prepareTaskDocumentRetirement("attempt", { kind: "postgres", owner: db, sql }),
				);
			const readOwner = () =>
				store.documents.mutate({ scope: { kind: "task", runId: "attempt" }, name: "step", key: "" }, () => ({
					result: "active",
				}));
			const insert = await suppressWrite(db, "tome_store_document_tasks");
			await expect.soft(start()).rejects.toThrow(/save.*document owner/i);
			await expect(readOwner()).rejects.toThrow(/not live/);
			await insert();
			await start();
			const update = await suppressWrite(db, "tome_store_document_tasks", "UPDATE");
			await expect.soft(retire()).rejects.toThrow(/save.*document owner/i);
			expect(await readOwner()).toBe("active");
			await update();
			await retire();
			await expect(readOwner()).rejects.toThrow(/not live/);
			await expect(start()).rejects.toThrow(/already retired/);
		} finally {
			await store.close();
		}
	});
});

it("recognizes successful writes on adapters that report rows without a count", async () => {
	await withDatabase(async (db) => {
		const sparse: PostgresDatabase = {
			...db,
			...withoutCounts(db),
			transaction: (run) => db.transaction((tx) => run(withoutCounts(tx))),
		};
		const worker = await PostgresDurableEngine.open(sparse, { worker: false });
		const store = await PostgresConversationStore.open(sparse);
		try {
			worker.register({ workflows: versions, activities: {} });
			await worker.createSchedule(schedule);
			expect.soft(await worker.pauseSchedule("daily")).toBe(true);
			expect.soft(await worker.deleteSchedule("daily")).toBe(true);
			await worker.startRun(job);
			await expect.soft(worker.migrateRun(job.runId, { toVersion: 2, migrate: () => ({}) })).resolves.toBe(true);
			const { id } = await store.createConversation();
			await store.appendEntries(id, [], {
				now: 1,
				idempotencyKey: "test",
				memo: { scopeKey: "value", makeValue: () => true },
			});
			expect(await store.pruneMaintenanceData({ maxAgeMs: 0, now: 5 })).toEqual({
				memosDeleted: 1,
				idempotencyDeleted: 1,
			});
		} finally {
			await worker.close();
			await store.close();
		}
	});
});

it("distinguishes an existing run or signal from a suppressed insert", async () => {
	await withDatabase(async (db) => {
		const worker = await PostgresDurableEngine.open(db, { worker: false });
		worker.register({ workflows: versions, activities: {} });
		try {
			const restoreRuns = await suppressWrite(db, "tome_engine_runs");
			const restoreSignals = await suppressWrite(db, "tome_engine_signals");
			await expect.soft(worker.startRun(job)).rejects.toThrow("run");
			await restoreRuns();
			expect(await worker.startRun(job)).toMatchObject({ created: true });
			expect(await worker.startRun(job)).toMatchObject({ created: false });
			const signal = { runId: job.runId, signal: "ready", key: "one", payload: true };
			await expect.soft(worker.sendSignal(signal)).rejects.toThrow("signal");
			await restoreSignals();
			expect(await worker.sendSignal(signal)).toBe("delivered");
			expect(await worker.sendSignal(signal)).toBe("duplicate");
		} finally {
			await worker.close();
		}
	});
});

it("does not acknowledge a suppressed schedule change", async () => {
	await withDatabase(async (db) => {
		const worker = await PostgresDurableEngine.open(db, { worker: false });
		try {
			await worker.createSchedule({ ...schedule, paused: true });
			await suppressWrite(db, "tome_engine_schedules", "UPDATE");
			await expect.soft(worker.updateSchedule("daily", { paused: false })).rejects.toThrow("schedule");
			await expect.soft(worker.resumeSchedule("daily")).rejects.toThrow("schedule");
			expect(await worker.getSchedule("daily")).toMatchObject({ paused: true });
		} finally {
			await worker.close();
		}
	});
});

it("retains a recoverable lease when activity, signal, child or outcome writes are suppressed", async () => {
	await withDatabase(async (db) => {
		const errors: unknown[] = [];
		const worker = await PostgresDurableEngine.open(db, {
			notifyChannel: false,
			pollIntervalMs: 60000,
			onError: (e) => errors.push(e),
		});
		const requests = ["clock", "atomic", "signal", "child", "complete", "suspend"];
		try {
			await db.exec(`CREATE FUNCTION reject_commit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$;
 CREATE TRIGGER refuse BEFORE INSERT ON tome_engine_journal FOR EACH ROW EXECUTE FUNCTION reject_commit();
 CREATE TRIGGER refuse BEFORE UPDATE OF status ON tome_engine_runs FOR EACH ROW
 WHEN (NEW.status IN ('completed','suspended')) EXECUTE FUNCTION reject_commit()`);
			worker.register({
				workflows: [
					{
						name: "work",
						async run(wf) {
							switch (wf.runId) {
								case "clock":
									return wf.now("time");
								case "atomic":
									return wf.step("save", "atomic", null);
								case "signal":
									return wf.waitForSignal("take", [{ signal: "yes", key: "one" }]);
								case "child":
									await wf.startChild("launch", { ...job, runId: "nested" });
									return true;
								case "suspend":
									await wf.sleepUntil("later", Date.now() + 60000);
									return true;
								default:
									return true;
							}
						},
					},
				],
				activities: {
					atomic: async (_input, activity) => expectCapability(activity, "commit").commit(async () => true),
				},
			});
			const client = await PostgresDurableEngine.open(db, { worker: false, notifyChannel: false });
			try {
				client.register({ workflows: versions, activities: {} });
				for (const runId of requests) await client.startRun({ ...job, runId });
				await client.sendSignal({ runId: "signal", signal: "yes", key: "one", payload: true });
			} finally {
				await client.close();
			}
			await worker.drive();
			await expect.poll(() => errors.length, { timeout: 2500 }).toBe(requests.length);
			expect((await worker.listRuns()).map((row) => row.status)).toEqual(requests.map(() => "running"));
			expect(errors.map((e) => (e instanceof Error ? e.message : String(e)))).toEqual(
				expect.arrayContaining([
					expect.stringContaining("activity journal"),
					expect.stringContaining("Missing journal record"),
					expect.stringContaining("signal journal"),
					expect.stringContaining("child history"),
					expect.stringContaining("did not settle"),
					expect.stringContaining("suspension"),
				]),
			);
			expect((await db.query("SELECT consumed FROM tome_engine_signals")).rows).toEqual([{ consumed: 0 }]);
			expect((await db.query("SELECT run_id FROM tome_engine_journal")).rows).toEqual([]);
			await db.exec("DROP TRIGGER refuse ON tome_engine_journal; DROP TRIGGER refuse ON tome_engine_runs");
			expect(await worker.recover({ forceReclaimAll: true })).toBe(requests.length);
			await expect(worker.waitForRun("atomic", AbortSignal.timeout(3000))).resolves.toEqual({
				status: "completed",
				value: true,
			});
			await expect(worker.waitForRun("signal", AbortSignal.timeout(3000))).resolves.toMatchObject({
				status: "completed",
				value: { kind: "signal", value: true },
			});
			await expect(worker.waitForRun("child", AbortSignal.timeout(3000))).resolves.toEqual({
				status: "completed",
				value: true,
			});
			await expect(worker.waitForRun("clock", AbortSignal.timeout(3000))).resolves.toMatchObject({
				status: "completed",
				value: expect.any(Number),
			});
			await expect(worker.waitForRun("complete", AbortSignal.timeout(3000))).resolves.toEqual({
				status: "completed",
				value: true,
			});
			expect(await worker.getRunRecord("nested")).toMatchObject({ parentRunId: "child" });
		} finally {
			await worker.close();
		}
	});
});

it("leaves the replacement owner's lease intact across a suspension, completion or later epoch", async () => {
	await withDatabase(async (db) => {
		const worker = await PostgresDurableEngine.open(db, {
			pollIntervalMs: 60000,
			workerId: "first",
			concurrency: 3,
			notifyChannel: false,
		});
		const captured: string[] = [];
		const replacements = Promise.withResolvers<void>();
		const pending: string[] = [];
		const gate = Promise.withResolvers<void>();
		try {
			const ids = ["sleep", "done", "later"];
			worker.register({
				workflows: [
					{
						name: "work",
						async run(wf) {
							if (wf.runId.startsWith("next")) {
								pending.push(wf.runId);
								await replacements.promise;
								return null;
							}
							captured.push(wf.runId);
							await gate.promise;
							if (wf.runId === "sleep") await wf.sleepUntil("later", Date.now() + 60000);
							return "old";
						},
					},
				],
				activities: {},
			});
			for (const runId of ids) await worker.startRun({ ...job, runId });
			await expect.poll(() => captured.length).toBe(ids.length);
			await db.exec(
				`UPDATE tome_engine_runs SET lease_owner='replacement',lease_epoch=lease_epoch+CASE WHEN run_id='later' THEN 1 ELSE 0 END`,
			);
			for (const runId of ids) await worker.startRun({ ...job, runId: `next${runId}` });
			gate.resolve();
			await expect.poll(() => pending.length).toBe(ids.length);
			const rows = await db.query(
				"SELECT run_id,lease_owner,status FROM tome_engine_runs WHERE lease_owner IS NULL OR lease_owner='replacement' ORDER BY run_id",
			);
			expect(rows.rows).toEqual(
				ids.sort().map((runId) => ({ run_id: runId, status: "running", lease_owner: "replacement" })),
			);
		} finally {
			gate.resolve();
			replacements.resolve();
			await worker.close();
		}
	});
});

it("retains the run session after a skipped PostgreSQL handover", async () => {
	await withDatabase(async (db) => {
		const host = await PostgresDurableEngine.open(db, { worker: false, prefix: "first_" });
		try {
			host.register({ workflows: versions, activities: {} });
			const prior = await host.openRunSession("viewer");
			const enable = await suppressWrite(db, "first_run_sessions", "UPDATE");
			await expect(host.openRunSession("viewer")).rejects.toThrow(/session/);
			await enable();
			expect(await prior.startRun(job)).toMatchObject({ created: true });
			await prior.close();
			expect(await host.getRun(job.runId)).toMatchObject({ status: "cancelled" });
		} finally {
			await host.close();
		}
	});
});
