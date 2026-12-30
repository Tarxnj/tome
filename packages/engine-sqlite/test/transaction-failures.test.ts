import { expectCapability } from "../../../test/expect-present.ts";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import { expect, it, vi } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";

const job = { runId: "parent", workflow: "save", input: null };
const handlers = { workflows: [{ name: "save", run: async () => "saved" }], activities: {} };

it.each(["suspended", "unclaimed"])("rolls back a skipped cancellation while the parent is %s", async (state) => {
	const db = await openNodeSqliteDatabase(":memory:");
	const worker = await SqliteDurableEngine.open(db, { hostTimers: false });
	const client = await SqliteDurableEngine.open(db, { worker: false });
	try {
		worker.register({
			workflows: [{ name: job.workflow, run: (wf) => wf.waitForSignal("hold", [{ signal: "answer", key: "k" }]) }],
			activities: {},
		});
		await worker.startRun(job);
		if (state === "suspended") await worker.drive();
		await worker.startRunForOwner(job.runId, { ...job, runId: "child" });
		await db.exec(`CREATE TRIGGER refuse BEFORE UPDATE ON tome_engine_runs
			WHEN NEW.run_id = 'parent' AND NEW.cancel_requested = 1 BEGIN SELECT RAISE(IGNORE); END`);
		await expect(client.cancelRun(job.runId)).rejects.toThrow(/cancel/i);
		expect((await client.getRunRecord("child"))?.status).toBe("queued");
		await db.exec("DROP TRIGGER refuse");
		expect(await client.cancelRun(job.runId, "stop")).toBe("cancelled");
		await worker.drive();
		expect(await client.getRun(job.runId)).toEqual({ status: "cancelled", reason: "stop" });
		expect(await client.getRun("child")).toMatchObject({ status: "cancelled" });
	} finally {
		await client.close();
		await worker.close();
		await db.close();
	}
});

it("keeps the previous journal if storage skips the retry", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const worker = await SqliteDurableEngine.open(db, { hostTimers: false, ownsDb: true });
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
		await worker.drive();
		expect(await worker.getRun(job.runId)).toMatchObject({ status: "failed" });
		await db.exec("CREATE TRIGGER refuse BEFORE UPDATE ON tome_engine_runs BEGIN SELECT RAISE(IGNORE); END");
		await expect(worker.requeueFailedRun(job.runId, { resetJournal: true })).rejects.toThrow(/requeue/i);
		expect(await worker.getRunHistory(job.runId)).toHaveLength(1);
		await db.exec("DROP TRIGGER refuse");
		expect(await worker.requeueFailedRun(job.runId, { resetJournal: true })).toBe(true);
		expect(await worker.getRunHistory(job.runId)).toHaveLength(0);
	} finally {
		await worker.close();
	}
});

it.each(["registration", "result", "wake"])("recovers an unsaved child wait %s", async (part) => {
	const db = await openNodeSqliteDatabase(":memory:");
	const errors: unknown[] = [];
	const observer = await SqliteDurableEngine.open(db, { hostTimers: false, onError: (error) => errors.push(error) });
	const client = await SqliteDurableEngine.open(db, { worker: false });
	try {
		client.register(handlers);
		await client.startRun({ ...job, runId: "child" });
		observer.register({
			workflows: [{ name: "watch", run: (wf) => wf.waitForChild("result", "child") }],
			activities: {},
		});
		await observer.startRun({ ...job, workflow: "watch" });
		if (part === "registration") {
			await db.exec("CREATE TRIGGER refuse BEFORE INSERT ON tome_engine_waiters BEGIN SELECT RAISE(IGNORE); END");
			await observer.drive();
			expect(errors).toHaveLength(1);
			await db.exec("DROP TRIGGER refuse");
			expect(await observer.recover({ reclaimOwnLeases: true })).toBe(1);
		}
		await observer.drive();
		expect((await observer.getRunRecord(job.runId))?.status).toBe("suspended");
		if (part !== "registration") {
			const write =
				part === "result" ? "INSERT ON tome_engine_journal" : "UPDATE ON tome_engine_runs WHEN NEW.run_id='parent'";
			await db.exec(`CREATE TRIGGER refuse BEFORE ${write} BEGIN SELECT RAISE(IGNORE); END`);
			await expect(client.cancelRun("child")).rejects.toThrow(/wait/i);
			expect((await client.getRunRecord("child"))?.status).toBe("queued");
			await db.exec("DROP TRIGGER refuse");
		}
		expect(await client.cancelRun("child", "recalled")).toBe("cancelled");
		expect(await client.requeueFailedRun("child")).toBe(true);
		await observer.drive();
		expect(await observer.getRun(job.runId)).toEqual({
			status: "completed",
			value: { status: "cancelled", reason: "recalled" },
		});
	} finally {
		await client.close();
		await observer.close();
		await db.close();
	}
});

it("recovers an activity after the database refused its child waiter", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const errors: unknown[] = [];
	const engine = await SqliteDurableEngine.open(db, {
		ownsDb: true,
		hostTimers: false,
		concurrency: 1,
		onError: (error) => errors.push(error),
	});
	const saved = vi.fn(async () => "saved");
	try {
		engine.register({
			workflows: [
				{ name: "watch", run: (wf) => wf.step("start", "watch", null) },
				{ name: "save", run: (wf) => wf.step("write", "save", null) },
			],
			activities: {
				save: saved,
				async watch(_, ctx) {
					const child = await expectCapability(ctx, "startChild").startChild("work", { ...job, runId: "child" });
					return child.result();
				},
			},
		});
		await db.exec(`CREATE TRIGGER refuse BEFORE INSERT ON tome_engine_waiters
			WHEN (SELECT lease_epoch FROM tome_engine_runs WHERE run_id=NEW.waiter_run_id)=1
			BEGIN SELECT RAISE(IGNORE); END`);
		await engine.startRun({ ...job, workflow: "watch" });
		await engine.drive({ signal: AbortSignal.timeout(5000) });
		expect(errors).toMatchObject([
			{ name: "EngineInfrastructureError", message: "Could not register activity child wait" },
		]);
		expect(await engine.getRun(job.runId)).toEqual({
			status: "completed",
			value: { status: "completed", value: "saved" },
		});
		expect(saved).toHaveBeenCalledOnce();
		expect(await db.all("SELECT * FROM tome_engine_waiters")).toEqual([]);
	} finally {
		await engine.close();
	}
});

it("distinguishes a refused admission from a previously accepted run", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const beforeStart = vi.fn();
	const engine = await SqliteDurableEngine.open(db, {
		hostTimers: false,
		ownsDb: true,
		terminalParticipants: [{ beforeStart, beforeTerminal: async () => {} }],
	});
	try {
		engine.register(handlers);
		await db.exec("CREATE TRIGGER block_start BEFORE INSERT ON tome_engine_runs BEGIN SELECT RAISE(IGNORE); END");
		await expect(engine.startRun(job)).rejects.toThrow(/admit.*parent/i);
		expect(await engine.getRun(job.runId)).toBeUndefined();
		expect(beforeStart).not.toHaveBeenCalled();
		await db.exec("DROP TRIGGER block_start");
		expect(await engine.startRun(job)).toMatchObject({ created: true });
		expect(await engine.startRun(job)).toMatchObject({ created: false });
		expect(beforeStart).toHaveBeenCalledTimes(1);
	} finally {
		await engine.close();
	}
});

it("does not cancel a child when the database refuses to save the parent's outcome", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const errors: unknown[] = [];
	const engine = await SqliteDurableEngine.open(db, {
		hostTimers: false,
		ownsDb: true,
		concurrency: 1,
		onError: (e) => errors.push(e),
		terminalParticipants: [{ beforeTerminal: async () => {} }],
	});
	try {
		engine.register({
			workflows: [{ name: "save", supervision: "manual", run: async () => "ready" }],
			activities: {},
		});
		await engine.startRun(job);
		await engine.startRunForOwner(job.runId, { ...job, runId: "child" });
		await db.exec(`UPDATE tome_engine_runs SET status='suspended' WHERE run_id='child';
CREATE TRIGGER block_commit BEFORE UPDATE ON tome_engine_runs WHEN NEW.run_id='parent' AND NEW.status='completing' BEGIN SELECT RAISE(IGNORE); END;`);
		await engine.drive();
		expect(await db.get("SELECT status,cancel_requested FROM tome_engine_runs WHERE run_id='child'")).toEqual({
			status: "suspended",
			cancel_requested: 0,
		});
		expect(errors).toEqual([new Error("Run changed during settlement")]);
		await db.exec("DROP TRIGGER block_commit");
		expect(await engine.recover({ reclaimOwnLeases: true })).toBe(1);
		await engine.drive();
		expect(await engine.getRun(job.runId)).toEqual({ status: "completed", value: "ready" });
		expect(await engine.getRun("child")).toMatchObject({ status: "cancelled" });
	} finally {
		await engine.close();
	}
});

it("reports a rejected lease claim without consuming the task", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const errors: unknown[] = [];
	const engine = await SqliteDurableEngine.open(db, {
		hostTimers: false,
		ownsDb: true,
		onError: (e) => errors.push(e),
	});
	try {
		engine.register(handlers);
		await engine.startRun(job);
		await db.exec(
			`CREATE TRIGGER abort_claim BEFORE UPDATE ON tome_engine_runs WHEN NEW.status='running' BEGIN SELECT RAISE(ABORT,'claim failed'); END;`,
		);
		await engine.drive();
		expect(errors).toHaveLength(1);
		expect(String(errors[0])).toContain("claim failed");
		expect(await engine.getRunRecord(job.runId)).toMatchObject({ status: "queued" });
		await db.exec("DROP TRIGGER abort_claim");
		await engine.drive();
		expect(await engine.getRun(job.runId)).toEqual({ status: "completed", value: "saved" });
	} finally {
		await engine.close();
	}
});

it("does not report a saved schedule when a database trigger removed it", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, { hostTimers: false, ownsDb: true });
	const schedule = {
		scheduleId: "once",
		workflow: job.workflow,
		input: null,
		spec: { kind: "interval" as const, everyMs: 1000 },
	};
	try {
		await db.exec("CREATE TRIGGER block BEFORE INSERT ON tome_engine_schedules BEGIN SELECT RAISE(IGNORE); END");
		await expect(engine.createSchedule(schedule)).rejects.toThrow("Missing schedule after insert: once");
		await db.exec("DROP TRIGGER block");
		await engine.createSchedule(schedule);
		await db.exec(
			"CREATE TRIGGER expire AFTER UPDATE ON tome_engine_schedules BEGIN DELETE FROM tome_engine_schedules WHERE schedule_id=NEW.schedule_id; END",
		);
		expect(await engine.updateSchedule("once", { paused: true })).toBeUndefined();
		expect(await engine.listSchedules()).toEqual([]);
	} finally {
		await engine.close();
	}
});

it.each(["child run", "child record", "uuid", "version"])(
	"recovers a rejected %s write without a phantom child or a missing result",
	async (kind) => {
		const db = await openNodeSqliteDatabase(":memory:");
		const errors: unknown[] = [];
		let repair: Promise<void> | undefined;
		const engine = await SqliteDurableEngine.open(db, {
			hostTimers: false,
			ownsDb: true,
			pollIntervalMs: 1,
			onError: (e) => {
				errors.push(e);
				repair ??= db.exec("DROP TRIGGER refuse");
			},
		});
		const child = vi.fn(async () => "saved");
		const ids: string[] = [];
		try {
			engine.register({
				workflows: [
					{
						name: "save",
						run: async (wf) => {
							const id = await wf.uuid("id");
							ids.push(id);
							await expectCapability(wf, "version").version("format", 1, 2);
							const task = await wf.startChild("save", {
								runId: "child",
								workflow: "write",
								input: null,
								...(kind === "child run" ? {} : { trace: { request: "child" } }),
							});
							return task.runId;
						},
					},
					{ name: "write", run: child },
				],
				activities: {},
			});
			await engine.startRun({ ...job, trace: { request: "parent" } });
			const reject =
				kind === "child run"
					? "runs WHEN NEW.run_id='child'"
					: `journal WHEN NEW.kind='${kind === "child record" ? "child" : kind}'`;
			await db.exec(`CREATE TRIGGER refuse BEFORE INSERT ON tome_engine_${reject} BEGIN SELECT RAISE(IGNORE); END;`);
			await engine.drive({ signal: AbortSignal.timeout(3000) });
			await repair;
			expect(errors).toHaveLength(1);
			expect(new Set(ids).size).toBe(1);
			expect(child).toHaveBeenCalledTimes(1);
			expect(await db.get("SELECT trace_json FROM tome_engine_runs WHERE run_id='child'")).toEqual({
				trace_json: JSON.stringify({ request: kind === "child run" ? "parent" : "child" }),
			});
			expect(await engine.getRun(job.runId)).toEqual({ status: "completed", value: "child" });
			expect((await engine.getRunHistory(job.runId)).map((entry) => entry.kind).sort()).toEqual([
				"child",
				"uuid",
				"version",
			]);
		} finally {
			await engine.close();
		}
	},
);

it("prevents nesting a step transaction, committing twice or committing after the activity ends", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, { hostTimers: false, ownsDb: true });
	const events: string[] = [];
	let late: (() => Promise<null>) | undefined;
	const nothing = vi.fn().mockResolvedValue(undefined);
	const again = async () => {
		events.push("extra");
		return null;
	};
	try {
		engine.register({
			workflows: [{ name: "save", run: (wf) => wf.step("s", "write", null) }],
			activities: {
				write: async (_input, ctx) => {
					const { commit } = expectCapability(ctx, "commit");
					late = () => commit(again);
					const result = await commit(async () => {
						const denied = await commit(again).catch((error: Error) => error.message);
						events.push(String(denied));
						return nothing();
					});
					const denied = await commit(again).catch((error: Error) => error.message);
					events.push(String(denied));
					return result;
				},
			},
		});
		await engine.startRun(job);
		await engine.drive();
		expect(events).toEqual(['Step "s" cannot nest commit() calls', 'Step "s" already committed']);
		if (!late) throw new Error("step did not run");
		await expect(late()).rejects.toThrow("Activity already completed");
		expect(await engine.getRun(job.runId)).toEqual({ status: "completed", value: null });
		expect(await engine.getRunHistory(job.runId)).toMatchObject([{ kind: "step", value: null }]);
	} finally {
		await engine.close();
	}
});

it("rejects self, missing and empty child waits without persisting a dependency", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, { hostTimers: false, ownsDb: true });
	try {
		engine.register({
			workflows: [
				{
					name: "save",
					run: async (wf) => {
						const { waitForAnyChild } = expectCapability(wf, "waitForAnyChild");
						const failures: string[] = [];
						for (const wait of [
							() => wf.waitForChild("self", wf.runId),
							() => wf.waitForChild("one", "missing"),
							() => waitForAnyChild("none", []),
							() => waitForAnyChild("many", ["other"]),
						]) {
							try {
								await wait();
							} catch (e) {
								failures.push(String(e));
							}
						}
						return failures;
					},
				},
			],
			activities: {},
		});
		await engine.startRun(job);
		await engine.drive();
		expect(await engine.getRun(job.runId)).toEqual({
			status: "completed",
			value: [
				expect.stringMatching(/cycle|itself/i),
				expect.stringContaining("Unknown run: missing"),
				expect.stringContaining("at least one run"),
				expect.stringContaining("Unknown run: other"),
			],
		});
		expect(await db.all("SELECT * FROM tome_engine_waiters")).toEqual([]);
	} finally {
		await engine.close();
	}
});

it("leaves a child running when the database rejects the parent cancellation request", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, { hostTimers: false, ownsDb: true, concurrency: 1 });
	try {
		engine.register({
			workflows: [
				{
					name: "save",
					run: async (wf) => {
						const child = await wf.startChild("child", { ...job, workflow: "write", runId: "child" });
						try {
							await child.cancel();
							return "cancelled";
						} catch (error) {
							return String(error);
						}
					},
				},
				{ name: "write", run: async () => "saved" },
			],
			activities: {},
		});
		await db.exec(
			`CREATE TRIGGER deny_cancel BEFORE UPDATE ON tome_engine_runs WHEN NEW.run_id='child' AND NEW.status='cancelled' BEGIN SELECT RAISE(ABORT,'cancel failed'); END`,
		);
		await engine.startRun(job);
		await engine.drive();
		expect(await engine.getRun("child")).toEqual({ status: "completed", value: "saved" });
		expect(await engine.getRun(job.runId)).toEqual({
			status: "completed",
			value: expect.stringContaining("cancel failed"),
		});
	} finally {
		await engine.close();
	}
});

it("rechecks terminal status when two workers select the same completed run", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, { hostTimers: false });
	const retire = vi.fn();
	const peer = await SqliteDurableEngine.open(db, {
		hostTimers: false,
		terminalParticipants: [{ beforeTerminal: retire }],
	});
	try {
		engine.register(handlers);
		await engine.startRun(job);
		await db.run(
			"UPDATE tome_engine_runs SET status='completing',completion_json=?",
			JSON.stringify({ status: "completed", value: 5 }),
		);
		const snapshot = db.all.bind(db);
		vi.spyOn(db, "all").mockImplementationOnce(async (sql, ...params) => {
			const rows = await snapshot(sql, ...params);
			await peer.drive();
			return rows;
		});
		await engine.drive();
		expect(await engine.getRun(job.runId)).toEqual({ status: "completed", value: 5 });
		expect(retire).toHaveBeenCalledOnce();
	} finally {
		await peer.close();
		await engine.close();
		await db.close();
	}
});

it("keeps a damaged completion pending until its saved outcome can be recovered", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const errors: unknown[] = [];
	const engine = await SqliteDurableEngine.open(db, {
		hostTimers: false,
		ownsDb: true,
		onError: (e) => errors.push(e),
	});
	try {
		engine.register(handlers);
		await engine.startRun(job);
		await db.run("UPDATE tome_engine_runs SET status='completing'");
		await engine.drive();
		expect(errors).toEqual([new Error("Completing run parent has no candidate outcome")]);
		await db.run(
			"UPDATE tome_engine_runs SET completion_json=?",
			JSON.stringify({ status: "completed", value: "restored" }),
		);
		await engine.drive();
		expect(await engine.getRun(job.runId)).toEqual({ status: "completed", value: "restored" });
	} finally {
		await engine.close();
	}
});

it("rolls back a refused recovery or final write without notifying waiters prematurely", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, { hostTimers: false, ownsDb: true, maxReclaims: 0 });
	try {
		engine.register(handlers);
		await engine.startRun(job);
		await db.exec(`UPDATE tome_engine_runs SET status='running',lease_owner='stale',lease_expires_at=0;
CREATE TRIGGER block_recovery BEFORE UPDATE OF reclaim_count ON tome_engine_runs BEGIN SELECT RAISE(IGNORE); END;`);
		let released = false;
		const observer = engine.waitForRun(job.runId, AbortSignal.timeout(2000)).then((result) => {
			released = true;
			return result;
		});
		await expect(engine.recover()).rejects.toThrow("Run changed during recovery");
		await db.exec(
			"DROP TRIGGER block_recovery; CREATE TRIGGER block_settlement BEFORE UPDATE OF settled_at ON tome_engine_runs BEGIN SELECT RAISE(IGNORE); END;",
		);
		await expect(engine.recover()).rejects.toThrow("Run changed during settlement");
		expect(await engine.getRunRecord(job.runId)).toMatchObject({ status: "running", reclaimCount: 0 });
		expect(released).toBe(false);
		await db.exec("DROP TRIGGER block_settlement");
		await engine.recover();
		expect(await observer).toMatchObject({ status: "failed", error: { code: "RESTART_LIMIT" } });
		expect(await engine.getRun(job.runId)).toMatchObject({ status: "failed", error: { code: "RESTART_LIMIT" } });
	} finally {
		await engine.close();
	}
});
