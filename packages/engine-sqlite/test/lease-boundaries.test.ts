import type { ActivityContext } from "@tome/core/engine";
import { watchTaskTree } from "@tome/agent";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import { expect, it, vi } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";
import { EngineInfrastructureError } from "../src/suspension-reason.ts";

const parent = { runId: "parent", workflow: "parent", input: null };
const child = { runId: "child", workflow: "child", input: null };
const gate = { signal: "gate", key: "pause" };
const manual = { hostTimers: false };
it.each(["workflow", "explicit", "timeout", "unobserved"])(
	"keeps children owned by the new worker when the former owner tries to cancel (%s)",
	async (mode) => {
		const db = await openNodeSqliteDatabase(":memory:");
		const engine = await SqliteDurableEngine.open(db, { ...manual, concurrency: 2, leaseMs: 30000 });
		const timeoutMs = 3000;
		let transferred = false;
		let assignmentSignal: AbortSignal | undefined;
		const handover = async () => {
			await db.run("UPDATE tome_engine_runs SET lease_owner='new',lease_epoch=lease_epoch+1 WHERE run_id='parent'");
			transferred = true;
		};
		try {
			engine.register({
				workflows: [
					{
						name: parent.workflow,
						async run(wf) {
							if (mode === "workflow") {
								const handle = await wf.startChild("job", child);
								await handover();
								await handle.cancel("stale");
								return null;
							}
							return wf.step("assign", "assign", null, { timeoutMs });
						},
					},
					{
						name: child.workflow,
						async run(wf) {
							await wf.waitForSignal("wait", [gate]);
							return "ready";
						},
					},
				],
				activities: {
					async assign(_input: unknown, ctx: ActivityContext) {
						if (!ctx.startChild) throw new Error("no activity children");
						assignmentSignal = ctx.signal;
						const handle = await ctx.startChild("job", child);
						await handover();
						if (mode === "explicit") await handle.cancel("stale");
						if (mode === "timeout") {
							vi.advanceTimersByTime(timeoutMs);
							await handle.result();
						}
						return "done";
					},
				},
			});
			await engine.startRun(parent);
			// The deadline must fire after the lease changes, before the wait detects the loss.
			if (mode === "timeout") vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
			try {
				await engine.drive({ signal: AbortSignal.timeout(3000) });
			} finally {
				if (mode === "timeout") vi.useRealTimers();
			}
			expect(transferred).toBe(true);
			if (mode === "timeout")
				expect(assignmentSignal?.reason).toMatchObject({ message: `Step assign timed out after ${timeoutMs}ms` });
			expect(await db.get("SELECT status,lease_owner FROM tome_engine_runs WHERE run_id='parent'")).toEqual({
				status: "running",
				lease_owner: "new",
			});
			expect(await engine.getRunRecord(child.runId)).toMatchObject({
				status: mode === "workflow" ? "suspended" : "queued",
				cancelRequested: false,
			});
			if (mode !== "workflow") {
				engine.register({
					workflows: [],
					activities: {
						async assign(_input: unknown, ctx: ActivityContext) {
							if (!ctx.startChild) throw new Error("no child support");
							const handle = await ctx.startChild("job", child);
							return (await handle.result()).status;
						},
					},
				});
				await engine.recover({ forceReclaimAll: true });
			}
			await engine.sendSignal({ runId: child.runId, ...gate, payload: null });
			await engine.drive();
			expect(await engine.getRun(child.runId)).toEqual({ status: "completed", value: "ready" });
		} finally {
			await engine.close();
			await db.close();
		}
	},
);

it("shows which child a suspended parent is waiting on, then releases the wait on completion", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, manual);
	try {
		engine.register({
			workflows: [
				{
					name: parent.workflow,
					async run(wf) {
						const job = await wf.startChild("job", child);
						await job.result();
						return "done";
					},
				},
				{
					name: child.workflow,
					async run(wf) {
						await wf.waitForSignal("wait", [gate]);
						return "released";
					},
				},
			],
			activities: {},
		});
		await engine.startRun(parent);
		await engine.drive();
		const tree = await watchTaskTree(engine, parent.runId);
		try {
			expect(tree.value.value.nodes).toContainEqual(
				expect.objectContaining({
					runId: parent.runId,
					blocked: expect.arrayContaining([{ kind: "children", runIds: [child.runId] }]),
				}),
			);
			await engine.sendSignal({ runId: child.runId, ...gate, payload: null });
			await engine.drive();
			expect(await engine.getRun(parent.runId)).toEqual({ status: "completed", value: "done" });
		} finally {
			await tree.stop();
		}
	} finally {
		await engine.close();
		await db.close();
	}
});

it("retries a direct infrastructure interruption without persisting a workflow error", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const onError = vi.fn();
	const engine = await SqliteDurableEngine.open(db, { ...manual, onError });
	const error = new EngineInfrastructureError(new Error("read interrupted"));
	const execute = vi.fn(async () => "ok").mockRejectedValueOnce(error);
	try {
		engine.register({ workflows: [{ name: parent.workflow, run: execute }], activities: {} });
		await engine.startRun(parent);
		await engine.drive();
		expect(onError).toHaveBeenCalledWith(error);
		expect(execute).toHaveBeenCalledTimes(2);
		expect(await engine.getRun(parent.runId)).toEqual({ status: "completed", value: "ok" });
	} finally {
		await engine.close();
		await db.close();
	}
});

it("retries a cancelled activity child with a new run instead of reusing the previous handle", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	let now = 1000;
	const engine = await SqliteDurableEngine.open(db, { ...manual, now: () => now });
	try {
		engine.register({
			workflows: [
				{
					name: parent.workflow,
					run: async (wf) => wf.step("assign", "assign", null, { retry: { maxAttempts: 2, initialDelayMs: 100 } }),
				},
				{ name: child.workflow, run: async (_wf, input) => input },
			],
			activities: {
				async assign(_input: unknown, ctx: ActivityContext) {
					if (!ctx.startChild) throw new Error("no activity children");
					const handle = await ctx.startChild("job", {
						...child,
						runId: `job-${ctx.attempt}`,
						input: ctx.attempt,
					});
					if (ctx.attempt === 1) {
						await handle.cancel("replace");
						throw new Error("retry");
					}
					const result = await handle.result();
					return result.status === "completed" ? result.value : null;
				},
			},
		});
		await engine.startRun(parent);
		await engine.drive();
		now += 1000;
		await engine.drive({ signal: AbortSignal.timeout(3000) });
		expect(await engine.getRun(parent.runId)).toEqual({ status: "completed", value: 2 });
	} finally {
		await engine.close();
		await db.close();
	}
});

it("settles queued children and aborts the local worker when their parent exceeds the restart limit", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const worker = await SqliteDurableEngine.open(db, { ...manual, concurrency: 1, maxReclaims: 0, ownsDb: true });
	const entered = Promise.withResolvers<void>();
	const aborts: string[] = [];
	try {
		worker.register({
			workflows: [
				{ name: parent.workflow, run: async () => null, supervision: "drain" },
				{ name: child.workflow, run: (wf) => wf.step("run", "pause", null) },
			],
			activities: {
				async pause(_: unknown, ctx: ActivityContext) {
					entered.resolve();
					await new Promise<void>((resolve) =>
						ctx.signal.addEventListener(
							"abort",
							() => {
								aborts.push(ctx.runId);
								resolve();
							},
							{ once: true },
						),
					);
					return null;
				},
			},
		});
		await worker.startRun(parent);
		await worker.startRun(child);
		await worker.startRun({ ...child, runId: "queued" });
		await db.exec(`UPDATE tome_engine_runs SET status='running',lease_owner='peer',lease_expires_at=9007199254740991 WHERE run_id='parent';
   UPDATE tome_engine_runs SET parent_run_id='parent',parent_close_policy='cancel',created_at=CASE run_id WHEN 'child' THEN 1 ELSE 2 END WHERE run_id!='parent';`);
		const queued = worker.waitForRun("queued", AbortSignal.timeout(3500));
		const driving = worker.drive({ signal: AbortSignal.timeout(3500) });
		await entered.promise;
		await worker.recover({ forceReclaimAll: true });
		await driving;
		expect(await queued).toMatchObject({ status: "cancelled", reason: "Parent run failed" });
		expect(await worker.getRun("child")).toMatchObject({ status: "cancelled" });
		expect(aborts).toEqual(["child"]);
		expect(await worker.getRun("parent")).toMatchObject({ status: "failed", error: { code: "RESTART_LIMIT" } });
	} finally {
		await worker.close();
	}
});

it.each(["active", "closing", "closed"])(
	"reports a failed lease release while %s without hiding the original interruption",
	async (mode) => {
		const db = await openNodeSqliteDatabase(":memory:");
		const onError = vi.fn();
		const engine = await SqliteDurableEngine.open(db, { ...manual, onError });
		const failure = new Error(mode === "closed" ? "database is not open" : "release failed");
		let closing: Promise<void> | undefined;
		try {
			engine.register({
				workflows: [
					{
						name: parent.workflow,
						async run() {
							const transaction = db.transaction.bind(db);
							db.transaction = async (callback) =>
								transaction(async (sql) =>
									callback({
										get: sql.get.bind(sql),
										all: sql.all.bind(sql),
										exec: sql.exec.bind(sql),
										runCounted: sql.runCounted.bind(sql),
										run: async (statement, ...values) => {
											if (statement.includes("status = 'queued'") && statement.includes("lease_epoch = ?")) {
												db.transaction = transaction;
												throw failure;
											}
											return sql.run(statement, ...values);
										},
									}),
								);
							if (mode !== "active") closing = engine.close();
							throw new EngineInfrastructureError(new Error("interrupted"));
						},
					},
				],
				activities: {},
			});
			await engine.startRun(parent);
			await engine.drive({ signal: AbortSignal.timeout(3000) });
			await closing;
			if (mode === "closed") expect(onError).not.toHaveBeenCalledWith(failure);
			else expect(onError).toHaveBeenCalledWith(failure);
			await engine.close();
			expect(await db.get("SELECT status FROM tome_engine_runs")).toMatchObject({ status: "queued" });
		} finally {
			await engine.close();
			await db.close();
		}
	},
);

it("lets a host deadline interrupt a persistent infrastructure failure", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const worker = await SqliteDurableEngine.open(db, {
		...manual,
		ownsDb: true,
		pollIntervalMs: 20,
		onError: () => {},
	});
	const abort = new AbortController();
	let attempts = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		worker.register({
			workflows: [
				{
					name: parent.workflow,
					async run() {
						if (abort.signal.aborted) return "recovered";
						if (++attempts === 1) timer = setTimeout(() => abort.abort(new Error("stop retrying")), 0);
						if (attempts >= 12) return "starved";
						throw new EngineInfrastructureError(new Error("journal temporarily unavailable"));
					},
				},
			],
			activities: {},
		});
		await worker.startRun(parent);
		await expect(worker.drive({ signal: abort.signal })).rejects.toThrow("stop retrying");
		expect(attempts).toBeLessThan(12);
		expect(await worker.getRunRecord(parent.runId)).toMatchObject({ status: "queued" });
		await worker.drive();
		expect(await worker.getRun(parent.runId)).toEqual({ status: "completed", value: "recovered" });
	} finally {
		clearTimeout(timer);
		await worker.close();
	}
});

it("retries a storage failure during child cleanup before acknowledging a step", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const onError = vi.fn();
	let unavailable = true;
	const engine = await SqliteDurableEngine.open(db, {
		...manual,
		concurrency: 1,
		onError,
		terminalParticipants: [
			{
				beforeTerminal({ runId }) {
					if (runId === child.runId && unavailable) {
						unavailable = false;
						throw new Error("Child write unavailable");
					}
				},
			},
		],
	});
	const attempts: number[] = [];
	try {
		engine.register({
			workflows: [
				{ name: parent.workflow, run: (wf) => wf.step("assign", "assign", null) },
				{ name: child.workflow, run: (wf) => wf.waitForSignal("hold", [gate]) },
			],
			activities: {
				async assign(_input: unknown, ctx: ActivityContext) {
					if (!ctx.startChild) throw new Error("no activity children");
					attempts.push(ctx.attempt);
					if (attempts.length === 1) await ctx.startChild("job", child);
					return "saved";
				},
			},
		});
		await engine.startRun(parent);
		await engine.drive({ signal: AbortSignal.timeout(4000) });
		expect(onError).toHaveBeenCalledWith(
			expect.objectContaining({ cause: expect.objectContaining({ message: "Child write unavailable" }) }),
		);
		expect(attempts).toEqual([1, 1]);
		expect((await engine.getRun(child.runId))?.status).toBe("cancelled");
		expect(await engine.getRun(parent.runId)).toEqual({ status: "completed", value: "saved" });
	} finally {
		await engine.close();
		await db.close();
	}
});

it("does not publish a late workflow result after another worker takes over", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, { ...manual, ownsDb: true });
	try {
		engine.register({
			workflows: [
				{
					name: parent.workflow,
					run: async () => {
						await db.exec("UPDATE tome_engine_runs SET lease_owner='other',lease_epoch=2");
						return "stale";
					},
				},
			],
			activities: {},
		});
		await engine.startRun(parent);
		await engine.drive();
		expect(await db.get("SELECT status,lease_owner, output_json FROM tome_engine_runs")).toEqual({
			status: "running",
			lease_owner: "other",
			output_json: null,
		});
	} finally {
		await engine.close();
	}
});

it("stops accepting workflow operations when a write detects lease loss", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, { ...manual, ownsDb: true });
	const errors: string[] = [];
	try {
		engine.register({
			workflows: [
				{
					name: parent.workflow,
					run: async (wf) => {
						await db.exec("UPDATE tome_engine_runs SET lease_owner='other',lease_epoch=2");
						for (const key of ["first", "second"])
							try {
								await wf.uuid(key);
							} catch (error) {
								errors.push(String(error));
							}
						await engine.nextWake();
						return "stale";
					},
				},
			],
			activities: {},
		});
		await engine.startRun(parent);
		await engine.drive();
		expect(errors).toEqual([expect.stringMatching(/lease/i), expect.stringMatching(/lease/i)]);
		expect(await engine.getRunHistory(parent.runId)).toEqual([]);
		expect(await engine.getRunRecord(parent.runId)).toMatchObject({ leaseOwner: "other" });
	} finally {
		await engine.close();
	}
});

it.each(["cancel", "handoff", "disconnect"])("observes a %s on the next activity heartbeat", async (mode) => {
	const db = await openNodeSqliteDatabase(":memory:");
	const errors: unknown[] = [];
	const engine = await SqliteDurableEngine.open(db, {
		...manual,
		ownsDb: true,
		heartbeatThrottleMs: 0,
		onError: (e) => errors.push(e),
	});
	const observations: unknown[] = [];
	try {
		engine.register({
			workflows: [{ name: parent.workflow, run: (wf) => wf.step("check", "check", null) }],
			activities: {
				check: async (_input, ctx) => {
					const stop = Promise.withResolvers<void>();
					ctx.signal.addEventListener(
						"abort",
						() => {
							observations.push(String(ctx.signal.reason));
							stop.resolve();
						},
						{ once: true },
					);
					if (mode === "cancel")
						await db.exec("UPDATE tome_engine_runs SET cancel_requested=1,cancel_reason=NULL");
					else if (mode === "handoff")
						await db.exec("UPDATE tome_engine_runs SET lease_owner='other',lease_epoch=2");
					else
						vi.spyOn(db, "transaction").mockRejectedValueOnce(
							Object.assign(new Error("database closed"), { code: "ERR_INVALID_STATE" }),
						);
					ctx.heartbeat?.("last");
					if (mode !== "disconnect") await stop.promise;
					else await new Promise<void>((resolve) => setImmediate(resolve));
					return "done";
				},
			},
		});
		await engine.startRun(parent);
		await engine.drive({ signal: AbortSignal.timeout(2000) });
		expect(errors).toEqual([]);
		if (mode === "cancel") {
			expect(observations).toEqual([expect.stringContaining("cancelled")]);
			expect(await engine.getRun(parent.runId)).toEqual({ status: "cancelled" });
		} else if (mode === "handoff") {
			expect(observations).toEqual([expect.stringMatching(/lease/i)]);
			expect(await engine.getRunRecord(parent.runId)).toMatchObject({ leaseOwner: "other" });
		} else expect(await engine.getRun(parent.runId)).toEqual({ status: "completed", value: "done" });
	} finally {
		await engine.close();
	}
});

it("does not renew an outstanding lease while closing a long-running workflow", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const start = Promise.withResolvers<void>(),
		finish = Promise.withResolvers<void>();
	const worker = await SqliteDurableEngine.open(db, { ...manual, leaseMs: 150, ownsDb: true });
	vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
	try {
		worker.register({
			workflows: [
				{
					name: "parent",
					run: async () => {
						start.resolve();
						await finish.promise;
						return 1;
					},
				},
			],
			activities: {},
		});
		await worker.startRun(parent);
		const drive = worker.drive();
		await start.promise;
		const closing = worker.close();
		const writes = vi.spyOn(db, "transaction");
		await vi.advanceTimersByTimeAsync(300);
		expect(writes).not.toHaveBeenCalled();
		finish.resolve();
		await Promise.all([closing, drive]);
	} finally {
		vi.useRealTimers();
		finish.resolve();
		await worker.close();
	}
});
