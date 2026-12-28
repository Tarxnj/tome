import { expectCapability } from "../../../test/expect-present.ts";
import { expect, it, vi } from "vitest";
import type { ActivityContext, WorkflowDefinition, PostgresValue } from "@tome/core/engine";
import { PostgresDurableEngine } from "../src/index.ts";
import { withDatabase } from "./database-fixture.ts";

const task = { runId: "task", workflow: "work", input: null };
const options = { notifyChannel: false as const, pollIntervalMs: 60000, workerId: "current" };

it("drops writes from the previous owner even when its lease counter matches", async () => {
	await withDatabase(async (db) => {
		const acknowledged = Promise.withResolvers<void>();
		const query = db.query.bind(db);
		const dbQuery = vi
			.spyOn(db, "query")
			.mockImplementation(async <T extends object>(sql: string, params?: readonly PostgresValue[]) => {
				const result = await query<T>(sql, params);
				if (sql.includes("SET heartbeat_json")) acknowledged.resolve();
				return result;
			});
		const worker = await PostgresDurableEngine.open(db, options);
		const completed = Promise.withResolvers<ActivityContext>();
		try {
			worker.register({
				workflows: [{ name: task.workflow, run: (wf) => wf.step("save", "save", null) }],
				activities: {
					async save(_, ctx) {
						await db.exec("UPDATE tome_engine_runs SET lease_owner='replacement',heartbeat_json='42'");
						expectCapability(ctx, "heartbeat").heartbeat("late");
						await acknowledged.promise;
						completed.resolve(ctx);
						return "stale";
					},
				},
			});
			await worker.startRun(task);
			const stale = await completed.promise;
			await worker.close();
			expectCapability(stale, "heartbeat").heartbeat(0);
			expect(dbQuery.mock.calls.filter(([sql]) => sql.includes("SET heartbeat_json"))).toHaveLength(1);
			expect((await db.query("SELECT status,heartbeat_json FROM tome_engine_runs")).rows).toEqual([
				{ status: "running", heartbeat_json: "42" },
			]);
		} finally {
			dbQuery.mockRestore();
			await worker.close();
		}
	});
});

it("leaves both a transferred lease and a rejected version change available to recover", async () => {
	await withDatabase(async (db) => {
		const client = await PostgresDurableEngine.open(db, { ...options, worker: false });
		const fail = vi.fn();
		const worker = await PostgresDurableEngine.open(db, {
			...options,
			concurrency: 1,
			onError: fail,
			terminalParticipants: [
				{
					async beforeStart({ runId }, scope) {
						if (scope.kind === "postgres" && runId === "moved")
							await scope.sql.query("UPDATE tome_engine_runs SET lease_owner='other' WHERE run_id=$1", [runId]);
					},
					beforeTerminal() {},
				},
			],
		});
		const upgraded: WorkflowDefinition = {
			name: task.workflow,
			version: 2,
			migrate: () => ({
				signals: [{ signal: "data", key: "x", payload: null }],
				journal: [{ stepKey: "step:send", kind: "step", activity: "send", status: "ok", value: null }],
			}),
			async run(wf) {
				const signal = await wf.waitForSignal("input", [{ signal: "data", key: "x" }]);
				return [await wf.step("send", "send", null), signal.kind === "signal" ? signal.value : "missing"];
			},
		};
		try {
			client.register({ workflows: [{ name: task.workflow, version: 1, run: async () => null }], activities: {} });
			for (const runId of ["moved", "suppressed", "valid"]) await client.startRun({ ...task, runId });
			await db.exec(`CREATE FUNCTION refuse_version() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$;
 CREATE TRIGGER block_upgrade BEFORE UPDATE OF version ON tome_engine_runs FOR EACH ROW WHEN (NEW.run_id='suppressed') EXECUTE FUNCTION refuse_version()`);
			worker.register({ workflows: [upgraded], activities: {} });
			expect(await worker.waitForRun("valid", AbortSignal.timeout(5000))).toEqual({
				status: "completed",
				value: [null, null],
			});
			expect(
				(
					await db.query(
						"SELECT run_id,lease_owner,version::int FROM tome_engine_runs WHERE status='running' ORDER BY 1",
					)
				).rows,
			).toEqual([
				{ run_id: "moved", lease_owner: "other", version: 1 },
				{ run_id: "suppressed", lease_owner: "current", version: 1 },
			]);
			expect((await db.query("SELECT DISTINCT run_id FROM tome_engine_journal")).rows).toEqual([
				{ run_id: "valid" },
			]);
			expect(fail).not.toHaveBeenCalled();
		} finally {
			await worker.close();
			await client.close();
		}
	});
});

it("keeps only one lease refresh in flight and closes with no leftover database queries", async () => {
	await withDatabase(async (db) => {
		const worker = await PostgresDurableEngine.open(db, { ...options, leaseMs: 500 });
		const refresh = Promise.withResolvers<void>();
		const pending = Promise.withResolvers<void>();
		const finish = Promise.withResolvers<void>();
		const query = db.query.bind(db);
		let renewals = 0;
		const spy = vi
			.spyOn(db, "query")
			.mockImplementation(async <T extends object>(sql: string, params?: readonly PostgresValue[]) => {
				if (sql.includes("RETURNING cancel_requested")) {
					renewals++;
					refresh.resolve();
					await pending.promise;
				}
				return query<T>(sql, params);
			});
		try {
			worker.register({
				workflows: [
					{
						name: task.workflow,
						async run() {
							await finish.promise;
							return true;
						},
					},
				],
				activities: {},
			});
			await worker.startRun(task);
			await refresh.promise;
			await new Promise((resolve) => setTimeout(resolve, 230));
			expect.soft(renewals).toBe(1);
			finish.resolve();
			expect(await worker.waitForRun(task.runId, AbortSignal.timeout(2000))).toEqual({
				status: "completed",
				value: true,
			});
			const closed = vi.fn();
			const ending = worker.close().then(closed);
			await new Promise((resolve) => setImmediate(resolve));
			expect.soft(closed).not.toHaveBeenCalled();
			pending.resolve();
			await ending;
			expect(closed).toHaveBeenCalledOnce();
		} finally {
			finish.resolve();
			pending.resolve();
			spy.mockRestore();
			await worker.close();
		}
	});
});

it("cannot requeue a withdrawn workflow after ownership changes during admission", async () => {
	await withDatabase(async (db) => {
		const client = await PostgresDurableEngine.open(db, { ...options, worker: false });
		const latest = { name: task.workflow, version: 2, run: async () => null };
		const worker = await PostgresDurableEngine.open(db, {
			...options,
			terminalParticipants: [
				{
					async beforeStart(_, scope) {
						worker.register({ workflows: [latest], activities: {} });
						if (scope.kind === "postgres")
							await scope.sql.query("UPDATE tome_engine_runs SET lease_owner='replacement'");
					},
					beforeTerminal() {},
				},
			],
		});
		try {
			client.register({ workflows: [{ ...latest, version: 1 }], activities: {} });
			await client.startRun({ ...task, version: 1 });
			worker.register({ workflows: [{ ...latest, migrate: () => ({}) }], activities: {} });
			await worker.drive();
			await worker.close();
			expect((await db.query("SELECT status,lease_owner FROM tome_engine_runs")).rows).toEqual([
				{ status: "running", lease_owner: "replacement" },
			]);
		} finally {
			await worker.close();
			await client.close();
		}
	});
});

it("does not overlap attempts locally when another worker recovers a live run", async () => {
	await withDatabase(async (db) => {
		const peer = await PostgresDurableEngine.open(db, { ...options, worker: false, workerId: "peer" });
		const worker = await PostgresDurableEngine.open(db, options);
		const entered = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		let calls = 0;
		try {
			worker.register({
				workflows: [
					{
						name: task.workflow,
						async run() {
							const attempt = ++calls;
							entered.resolve();
							await release.promise;
							return attempt;
						},
					},
				],
				activities: {},
			});
			await worker.startRun(task);
			await entered.promise;
			expect(await peer.recover({ forceReclaimAll: true })).toBe(1);
			await worker.drive();
			expect(await peer.getRunRecord(task.runId)).toMatchObject({ status: "queued" });
			release.resolve();
			expect(await worker.waitForRun(task.runId, AbortSignal.timeout(3000))).toEqual({
				status: "completed",
				value: 2,
			});
		} finally {
			release.resolve();
			await worker.close();
			await peer.close();
		}
	});
});

it("rechecks a concurrency key under its lock before giving work to an activity", async () => {
	await withDatabase(async (db) => {
		const queue = await PostgresDurableEngine.open(db, { ...options, worker: false });
		const execute = vi.fn(async () => "ok");
		const current = { name: task.workflow, run: execute };
		let taken = false;
		let scheduled = false;
		const worker = await PostgresDurableEngine.open(
			{
				...db,
				transaction: (callback) =>
					db.transaction((tx) =>
						callback({
							exec: (sql) => tx.exec(sql),
							async query<T extends object>(sql: string, params?: readonly PostgresValue[]) {
								if (scheduled && !taken && sql.includes("pg_advisory_xact_lock($1)")) {
									taken = true;
									await tx.exec(
										"UPDATE tome_engine_runs SET concurrency_acquired=1,status='suspended' WHERE run_id='other'",
									);
								}
								return tx.query<T>(sql, params);
							},
						}),
					),
			},
			options,
		);
		try {
			queue.register({ workflows: [current, { ...current, version: 2 }], activities: {} });
			const input = { ...task, concurrencyKey: "exclusive" };
			await queue.startRun({ ...input, version: 2, runId: "other" });
			await queue.startRun({ ...input, version: 1 });
			scheduled = true;
			worker.register({ workflows: [current], activities: {} });
			await worker.drive();
			expect(taken).toBe(true);
			expect(await queue.getRunRecord(task.runId)).toMatchObject({ status: "queued" });
			expect(execute).not.toHaveBeenCalled();
			await db.exec(
				"UPDATE tome_engine_runs SET status='completed',output_json='null',concurrency_acquired=0 WHERE run_id='other'",
			);
			await worker.drive();
			expect(await worker.waitForRun(task.runId, AbortSignal.timeout(3000))).toEqual({
				status: "completed",
				value: "ok",
			});
			expect(execute).toHaveBeenCalledOnce();
		} finally {
			await worker.close();
			await queue.close();
		}
	});
});

it.each(["poll", "history"])("reports a failed %s read even after shutdown starts", async (phase) => {
	await withDatabase(async (db) => {
		const pending = Promise.withResolvers<never>();
		const entered = Promise.withResolvers<void>();
		const observed = vi.fn();
		const client = await PostgresDurableEngine.open(db, { ...options, worker: false });
		const worker = await PostgresDurableEngine.open(db, { ...options, onError: observed });
		const defs = { workflows: [{ name: task.workflow, run: async () => null }], activities: {} };
		const query = db.query.bind(db);
		const failure = new Error("database disconnected");
		try {
			client.register(defs);
			await client.startRun(task);
			const pattern = phase === "poll" ? "SET status = 'queued', wake_at" : "SELECT * FROM tome_engine_journal";
			vi.spyOn(db, "query").mockImplementation(
				<T extends object>(sql: string, params?: readonly PostgresValue[]) => {
					if (sql.includes(pattern)) {
						entered.resolve();
						return pending.promise;
					}
					return query<T>(sql, params);
				},
			);
			worker.register(defs);
			await entered.promise;
			const closed = worker.close();
			pending.reject(failure);
			await closed;
			expect(observed).toHaveBeenCalledExactlyOnceWith(failure);
		} finally {
			await worker.close();
			await client.close();
		}
	});
});

it("aborts on a renewed lease without inventing a stored cancellation reason", async () => {
	await withDatabase(async (db) => {
		const active = Promise.withResolvers<void>();
		const stopping = Promise.withResolvers<unknown>();
		const firstRefresh = Promise.withResolvers<void>();
		const query = db.query.bind(db);
		const worker = await PostgresDurableEngine.open(db, { ...options, leaseMs: 900, now: () => 1 });
		vi.spyOn(db, "query").mockImplementation(
			async <T extends object>(sql: string, params?: readonly PostgresValue[]) => {
				const receipt = await query<T>(sql, params);
				if (sql.includes("RETURNING cancel_requested")) firstRefresh.resolve();
				return receipt;
			},
		);
		try {
			worker.register({
				workflows: [
					{
						name: task.workflow,
						async run(wf) {
							active.resolve();
							return new Promise<null>((_, reject) =>
								wf.signal.addEventListener(
									"abort",
									() => {
										stopping.resolve(wf.signal.reason);
										reject(wf.signal.reason);
									},
									{ once: true },
								),
							);
						},
					},
				],
				activities: {},
			});
			await worker.startRun(task);
			await active.promise;
			await firstRefresh.promise;
			await db.exec("UPDATE tome_engine_runs SET cancel_requested=1,cancel_reason=NULL");
			expect(await stopping.promise).toMatchObject({ message: "Run task cancelled" });
			expect(await worker.waitForRun(task.runId, AbortSignal.timeout(2500))).toEqual({ status: "cancelled" });
			expect((await db.query("SELECT cancel_reason FROM tome_engine_runs")).rows).toEqual([{ cancel_reason: null }]);
		} finally {
			await worker.close();
		}
	});
});

it("skips a competing settlement and reports a missing result without fabricating a success", async () => {
	await withDatabase(async (db) => {
		const queue = await PostgresDurableEngine.open(db, { ...options, worker: false });
		const report = vi.fn();
		const worker = await PostgresDurableEngine.open(db, { ...options, onError: report });
		const definitions = { workflows: [{ name: task.workflow, run: async () => null }], activities: {} };
		const query = db.query.bind(db);
		try {
			queue.register(definitions);
			await queue.startRun(task);
			await queue.startRun({ ...task, runId: "other" });
			await db.exec("UPDATE tome_engine_runs SET status='completing'");
			let won = false;
			vi.spyOn(db, "query").mockImplementation(
				async <T extends object>(sql: string, params?: readonly PostgresValue[]) => {
					const result = await query<T>(sql, params);
					if (sql.includes("SELECT r.run_id FROM tome_engine_runs r") && !won) {
						won = true;
						await db.exec("UPDATE tome_engine_runs SET status='completed',output_json='1' WHERE run_id='other'");
					}
					return result;
				},
			);
			worker.register(definitions);
			await worker.drive();
			expect(report).toHaveBeenCalledWith(
				expect.objectContaining({ message: "Completing run task has no saved outcome" }),
			);
			expect(await worker.getRun("other")).toEqual({ status: "completed", value: 1 });
			expect((await db.query("SELECT status FROM tome_engine_runs WHERE run_id='task'")).rows).toEqual([
				{ status: "completing" },
			]);
			await db.query("UPDATE tome_engine_runs SET completion_json=$1 WHERE run_id='task'", [
				JSON.stringify({ status: "completed", value: 2 }),
			]);
			await worker.drive();
			expect(await worker.getRun("task")).toEqual({ status: "completed", value: 2 });
		} finally {
			await worker.close();
			await queue.close();
		}
	});
});

it("terminates cancellation traversal on cyclic legacy ownership and skips settled schedule predecessors", async () => {
	await withDatabase(async (db) => {
		const queue = await PostgresDurableEngine.open(db, { ...options, worker: false });
		try {
			queue.register({ workflows: [{ name: task.workflow, run: async () => null }], activities: {} });
			await queue.createSchedule({
				scheduleId: "check",
				workflow: task.workflow,
				input: null,
				spec: { kind: "interval", everyMs: 10000 },
				overlap: "cancel_previous",
			});
			const first = await queue.triggerSchedule("check");
			if (!first.runId) throw new Error("no first run");
			await queue.cancelRun(first.runId, "skip");
			expect((await queue.triggerSchedule("check")).runId).toBeDefined();
			expect(await queue.getRun(first.runId)).toEqual({ status: "cancelled", reason: "skip" });
			for (const runId of ["left", "right"]) await queue.startRun({ ...task, runId });
			await db.exec(`UPDATE tome_engine_runs SET parent_run_id=CASE WHEN run_id='left' THEN 'right' ELSE 'left' END,
 parent_close_policy='cancel',status='running',lease_epoch=1 WHERE run_id IN ('left','right')`);
			expect(await queue.cancelRun("left", "cycle")).toBe("cancelled");
			for (const id of ["left", "right"])
				expect(await queue.getRunRecord(id)).toMatchObject({ cancelRequested: true, cancelReason: "cycle" });
		} finally {
			await queue.close();
		}
	});
});
