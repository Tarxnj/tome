import { checkInvalidOutput, outcomes } from "../../../test/workflow-results.ts";
import { checkCheckpointFailure } from "../../../test/checkpoint-failure.ts";
import { checkRegistration, checkRunSnapshot, starts } from "../../../test/run-snapshots.ts";
import { activityChildCases, checkInterruptedActivity } from "../../../test/activity-child-cases.ts";
import { type ActivityContext, WaitCycleError, type WorkflowDefinition } from "@tome/core/engine";
import { describe, expect, it, vi } from "vitest";
import { PostgresDurableEngine } from "../src/index.ts";
import { suppressWrite, withDatabase } from "./database-fixture.ts";

const parent = { runId: "p", workflow: "main", input: null };
const child = { runId: "c", workflow: "child", input: null };
const finished = { name: child.workflow, run: async () => "finished" };

it.each(["WORKFLOW_MIGRATION_FAILED", "WORKFLOW_VERSION_MISMATCH"])(
	"drains owned children before publishing %s",
	async (code) => {
		await withDatabase(async (db) => {
			const parked: WorkflowDefinition = {
				name: child.workflow,
				run: (wf) => wf.waitForSignal("hold", [{ signal: "resume", key: "k" }]),
			};
			const original = await PostgresDurableEngine.open(db, { concurrency: 1, pollIntervalMs: 10 });
			try {
				original.register({
					workflows: [
						parked,
						{
							name: parent.workflow,
							version: 1,
							async run(wf) {
								await wf.startChild("job", child);
								return wf.waitForSignal("hold", [{ signal: "resume", key: "k" }]);
							},
						},
					],
					activities: {},
				});
				await original.startRun(parent);
				await expect.poll(() => original.getRunRecord(child.runId)).toMatchObject({ status: "suspended" });
			} finally {
				await original.close();
			}
			const next = await PostgresDurableEngine.open(db, { missingCodePolicy: "fail", pollIntervalMs: 10 });
			try {
				const latest = { name: parent.workflow, version: 2, run: async () => "unexpected" };
				function migrate(): never {
					throw new Error("unsupported input");
				}
				next.register({
					workflows: [code === "WORKFLOW_MIGRATION_FAILED" ? { ...latest, migrate } : latest],
					activities: {},
				});
				await next.sendSignal({ runId: parent.runId, signal: "resume", key: "k", payload: null });
				const failure = { status: "failed", error: { code } };
				await expect
					.poll(() => next.getRunRecord(parent.runId))
					.toMatchObject({
						status: "completing",
						candidateOutcome: failure,
					});
				expect(await next.getRunRecord(child.runId)).toMatchObject({ cancelRequested: true });
				next.register({ workflows: [parked], activities: {} });
				expect(await next.waitForRun(parent.runId, AbortSignal.timeout(5000))).toMatchObject(failure);
				expect(await next.getRun(child.runId)).toMatchObject({ status: "cancelled" });
			} finally {
				await next.close();
			}
		});
	},
);

it("rejects concurrent reuse of a step key before dispatching a second activity", async () => {
	await withDatabase(async (db) => {
		const worker = await PostgresDurableEngine.open(db);
		const effect = vi.fn(async () => 1);
		try {
			worker.register({
				workflows: [
					{
						name: parent.workflow,
						async run(wf) {
							const results = await Promise.allSettled([
								wf.step("send", "effect", null),
								wf.step("send", "effect", null),
							]);
							const duplicate = results.find((r) => r.status === "rejected");
							return duplicate?.reason instanceof Error ? duplicate.reason.message : null;
						},
					},
				],
				activities: { effect },
			});
			await worker.startRun(parent);
			expect(await worker.waitForRun(parent.runId, AbortSignal.timeout(5000))).toEqual({
				status: "completed",
				value: expect.stringContaining("Duplicate stepKey"),
			});
			expect(effect).toHaveBeenCalledTimes(1);
		} finally {
			await worker.close();
		}
	});
});

it("rolls back child admission if its journal cannot commit, then recovers once", async () => {
	await withDatabase(async (db) => {
		const failed = Promise.withResolvers<unknown>();
		const worker = await PostgresDurableEngine.open(db, { onError: failed.resolve, concurrency: 1 });
		const called = vi.fn(finished.run);
		const register = (e: PostgresDurableEngine) =>
			e.register({
				workflows: [
					{ ...finished, run: called },
					{
						name: parent.workflow,
						async run(wf) {
							const work = await wf.startChild("send", child);
							return (await work.result()).status;
						},
					},
				],
				activities: {},
			});
		try {
			register(worker);
			await db.exec("ALTER TABLE tome_engine_journal ADD CONSTRAINT prevent_child CHECK (kind <> 'child')");
			await worker.startRun(parent);
			expect(await failed.promise).toMatchObject({ message: expect.stringContaining("prevent_child") });
		} finally {
			await worker.close();
		}
		expect((await db.query("SELECT run_id FROM tome_engine_runs")).rows).toEqual([{ run_id: parent.runId }]);
		expect(called).not.toHaveBeenCalled();
		await db.exec("ALTER TABLE tome_engine_journal DROP CONSTRAINT prevent_child");
		const recovered = await PostgresDurableEngine.open(db);
		try {
			register(recovered);
			await recovered.recover({ forceReclaimAll: true });
			expect(await recovered.waitForRun(parent.runId, AbortSignal.timeout(5000))).toEqual({
				status: "completed",
				value: "completed",
			});
			expect(called).toHaveBeenCalledTimes(1);
		} finally {
			await recovered.close();
		}
	});
});

it.each(["waitForChild", "waitForAnyChild"])("recovers a failed %s registration on another worker", async (method) => {
	await withDatabase(async (db) => {
		const failed = Promise.withResolvers<unknown>();
		const worker = await PostgresDurableEngine.open(db, { onError: failed.resolve, concurrency: 1 });
		const called = vi.fn(finished.run);
		const observer: WorkflowDefinition = {
			name: parent.workflow,
			async run(wf) {
				const { runId } = await wf.startChild("send", child);
				if (!wf.waitForAnyChild) throw new Error("Child selection unavailable");
				try {
					if (method === "waitForChild") return await wf.waitForChild("join", runId);
					return (await wf.waitForAnyChild("join", [runId])).outcome;
				} catch {
					return "fallback";
				}
			},
		};
		const definitions = { workflows: [observer, { ...finished, run: called }], activities: {} };
		try {
			worker.register(definitions);
			await db.exec(
				"CREATE SEQUENCE writes; ALTER TABLE tome_engine_waiters ADD CONSTRAINT first_wait CHECK(nextval('writes') > 1)",
			);
			await worker.startRun(parent);
			const first = await Promise.race([failed.promise, worker.waitForRun(parent.runId, AbortSignal.timeout(5000))]);
			expect(first).toMatchObject({ message: expect.stringContaining("first_wait") });
		} finally {
			await worker.close();
		}
		const recovered = await PostgresDurableEngine.open(db);
		try {
			recovered.register(definitions);
			await recovered.recover({ forceReclaimAll: true });
			expect(await recovered.waitForRun(parent.runId, AbortSignal.timeout(5000))).toEqual({
				status: "completed",
				value: { status: "completed", value: "finished" },
			});
			expect(called).toHaveBeenCalledTimes(1);
		} finally {
			await recovered.close();
		}
	});
});

it.each(["registration", "result", "wake", "replay"])("preserves child waits across %s retries", async (part) => {
	await withDatabase(async (db) => {
		const watch: WorkflowDefinition = { name: parent.workflow, run: (wf) => wf.waitForChild("join", child.runId) };
		const client = await PostgresDurableEngine.open(db, { worker: false });
		const errors: unknown[] = [];
		const observer = await PostgresDurableEngine.open(db, { onError: (error) => errors.push(error) });
		try {
			client.register({ workflows: [finished], activities: {} });
			await client.startRun(child);
			observer.register({ workflows: [watch], activities: {} });
			const allow = part === "registration" && (await suppressWrite(db, "tome_engine_waiters"));
			await observer.startRun(parent);
			if (allow) {
				await expect.poll(() => errors).toHaveLength(1);
				await allow();
				expect(await observer.recover({ forceReclaimAll: true })).toBe(1);
			}
			await expect.poll(() => observer.getRunRecord(parent.runId)).toMatchObject({ status: "suspended" });
			await observer.close();
			if (part === "result" || part === "wake") {
				const table = part === "result" ? "tome_engine_journal" : "tome_engine_runs";
				const trigger = part === "result" ? "INSERT" : "UPDATE";
				await db.exec(`CREATE FUNCTION refuse_wait() RETURNS trigger LANGUAGE plpgsql AS $$
					BEGIN IF NEW.run_id = 'p' THEN RETURN NULL; END IF; RETURN NEW; END $$;
					CREATE TRIGGER refuse BEFORE ${trigger} ON ${table} FOR EACH ROW EXECUTE FUNCTION refuse_wait()`);
				await expect(client.cancelRun(child.runId)).rejects.toThrow(/wait/i);
				expect((await client.getRunRecord(child.runId))?.status).toBe("queued");
				await db.exec(`DROP TRIGGER refuse ON ${table}`);
			}
			expect(await client.cancelRun(child.runId, "recalled")).toBe("cancelled");
			expect(await client.requeueFailedRun(child.runId)).toBe(true);
		} finally {
			await observer.close();
			await client.close();
		}
		const next = await PostgresDurableEngine.open(db);
		try {
			next.register({ workflows: [finished], activities: {} });
			expect(await next.waitForRun(child.runId, AbortSignal.timeout(3000))).toEqual({
				status: "completed",
				value: "finished",
			});
			next.register({ workflows: [watch], activities: {} });
			expect(await next.waitForRun(parent.runId, AbortSignal.timeout(3000))).toEqual({
				status: "completed",
				value: { status: "cancelled", reason: "recalled" },
			});
		} finally {
			await next.close();
		}
	});
});

it.each(["one", "any"])("checks the result for %s child again before suspending", async (method) => {
	await withDatabase(async (db) => {
		const client = await PostgresDurableEngine.open(db, { worker: false });
		const observer = await PostgresDurableEngine.open(db);
		const release = Promise.withResolvers<null>();
		try {
			client.register({ workflows: [finished], activities: {} });
			await client.startRun(child);
			observer.register({
				workflows: [
					{
						name: parent.workflow,
						async run(wf) {
							if (!wf.waitForAnyChild) throw new Error("Child selection unavailable");
							const join =
								method === "one"
									? wf.waitForChild("join", child.runId)
									: wf.waitForAnyChild("join", [child.runId]).then((choice) => choice.outcome);
							const [outcome] = await Promise.all([join, wf.step("hold", "hold", null)]);
							return outcome;
						},
					},
				],
				activities: { hold: () => release.promise },
			});
			await observer.startRun(parent);
			await expect.poll(async () => (await db.query("SELECT 1 FROM tome_engine_waiters")).rows.length).toBe(1);
			expect(await client.cancelRun(child.runId, "stop")).toBe("cancelled");
			expect(await client.requeueFailedRun(child.runId)).toBe(true);
			release.resolve(null);
			await expect
				.poll(() => observer.getRun(parent.runId))
				.toEqual({
					status: "completed",
					value: { status: "cancelled", reason: "stop" },
				});
		} finally {
			release.resolve(null);
			await observer.close();
			await client.close();
		}
	});
});

it("lets workflows handle missing children and wait cycles", async () => {
	await withDatabase(async (db) => {
		const worker = await PostgresDurableEngine.open(db);
		const describeError = (error: unknown) => {
			if (error instanceof WaitCycleError) return error.code;
			return error instanceof Error ? error.message : null;
		};
		try {
			worker.register({
				workflows: [
					{
						name: parent.workflow,
						async run(wf) {
							if (!wf.waitForAnyChild) throw new Error("Child selection unavailable");
							return [
								await wf.waitForChild("missing", "absent").catch(describeError),
								await wf.waitForAnyChild("missing", ["absent"]).catch(describeError),
								await wf.waitForChild("self", wf.runId).catch(describeError),
								await wf.waitForAnyChild("self", [wf.runId]).catch(describeError),
							];
						},
					},
				],
				activities: {},
			});
			await worker.startRun(parent);
			expect(await worker.waitForRun(parent.runId, AbortSignal.timeout(5000))).toEqual({
				status: "completed",
				value: ["Unknown child run: absent", "Unknown child run: absent", "WAIT_CYCLE", "WAIT_CYCLE"],
			});
		} finally {
			await worker.close();
		}
	});
});

it("does not let cleanup launch new children after the worker shuts down", async () => {
	await withDatabase(async (db) => {
		const worker = await PostgresDurableEngine.open(db);
		const started = Promise.withResolvers<void>();
		let admitted = false;
		try {
			worker.register({
				workflows: [
					finished,
					{
						name: parent.workflow,
						run: (wf) => {
							if (!wf.withCleanup) throw new Error("Missing cleanup scope");
							return wf.withCleanup(async (cleanup) => {
								started.resolve();
								await new Promise((resolve) =>
									cleanup.signal.addEventListener("abort", resolve, { once: true }),
								);
								await cleanup.startChild("late", child);
								admitted = true;
								return null;
							});
						},
					},
				],
				activities: {},
			});
			await worker.startRun(parent);
			await started.promise;
		} finally {
			await worker.close();
		}
		expect(admitted).toBe(false);
		expect((await db.query("SELECT run_id,status FROM tome_engine_runs")).rows).toEqual([
			{ run_id: parent.runId, status: "queued" },
		]);
	});
});

it("does not let a detached activity admit after its step has finished", async () => {
	await withDatabase(async (db) => {
		const worker = await PostgresDurableEngine.open(db);
		const captured = Promise.withResolvers<ActivityContext>();
		try {
			worker.register({
				workflows: [
					finished,
					{
						name: parent.workflow,
						async run(wf) {
							await wf.step("send", "send", null);
							const stale = await captured.promise;
							if (!stale.startChild) throw new Error("missing child capability");
							try {
								await stale.startChild("late", child);
								return false;
							} catch (error) {
								return error instanceof Error ? error.message : "failed";
							}
						},
					},
				],
				activities: {
					send: async (_: null, context: ActivityContext) => {
						captured.resolve(context);
						return null;
					},
				},
			});
			await worker.startRun(parent);
			expect(await worker.waitForRun(parent.runId, AbortSignal.timeout(5000))).toMatchObject({
				status: "completed",
				value: expect.stringMatching(/already completed/i),
			});
			expect(await worker.getRun(child.runId)).toBeUndefined();
		} finally {
			await worker.close();
		}
	});
});

describe("PostgreSQL activity children with concurrency=1", () => {
	activityChildCases(
		async (work) =>
			withDatabase(async (db) => {
				const engine = await PostgresDurableEngine.open(db, { concurrency: 1, pollIntervalMs: 10 });
				try {
					await work(engine);
				} finally {
					await engine.close();
				}
			}),
		true,
	);
});

it("avoids self-dependency and isolates previously owned children", async () => {
	await withDatabase(async (db) => {
		const worker = await PostgresDurableEngine.open(db);
		const reasons: string[] = [];
		async function refused(fn: () => Promise<unknown>) {
			try {
				await fn();
			} catch (error) {
				reasons.push(error instanceof Error ? error.message : String(error));
			}
		}
		try {
			worker.register({
				workflows: [
					finished,
					{
						name: parent.workflow,
						async run(wf) {
							await refused(() => wf.startChild("self", parent));
							await refused(() => wf.startChild("missing", { ...child, workflow: "absent" }));
							return wf.step("step", "create", null);
						},
					},
				],
				activities: {
					async create(_: null, ctx: ActivityContext) {
						if (!ctx.startChild) throw new Error("no child support");
						const start = ctx.startChild.bind(ctx);
						await refused(() => start("owned", child));
						await refused(() => start("abandon", { ...child, runId: "no-owner", parentClosePolicy: "abandon" }));
						const selected = await start("ok", { ...child, runId: "new-child" });
						const [left, right] = await Promise.all([selected.result(), selected.result()]);
						return [left.status, right.status];
					},
				},
			});
			await worker.startRun(child);
			await worker.waitForRun(child.runId);
			await worker.startRun(parent);
			expect(await worker.waitForRun(parent.runId, AbortSignal.timeout(5000))).toEqual({
				status: "completed",
				value: ["completed", "completed"],
			});
			expect(reasons).toEqual([
				expect.stringContaining("itself"),
				"Unknown workflow: absent",
				expect.stringContaining("different ownership"),
				"Activity children must be owned",
			]);
			expect(await worker.getRun("no-owner")).toBeUndefined();
		} finally {
			await worker.close();
		}
	});
});

it.each(starts)("snapshots %s requests on PostgreSQL", async (start) => {
	await withDatabase(async (db) => checkRunSnapshot(await PostgresDurableEngine.open(db), start));
});

it("retains checkpoint failure details in PostgreSQL", async () => {
	await withDatabase(async (db) => checkCheckpointFailure(await PostgresDurableEngine.open(db)));
});

it("keeps the previous PostgreSQL registration after an invalid update", async () => {
	await withDatabase(async (db) => checkRegistration(await PostgresDurableEngine.open(db)));
});

it("discards a skipped activity child after a normal worker restart", async () => {
	await withDatabase((db) => checkInterruptedActivity(() => PostgresDurableEngine.open(db, { pollIntervalMs: 10 })));
});

it.each(outcomes)("handles invalid %s output on PostgreSQL", async (test) => {
	await withDatabase(async (db) => checkInvalidOutput(test, () => PostgresDurableEngine.open(db)));
});

it("inherits trace context and enforces the strictest requested child ownership on reuse", async () => {
	await withDatabase(async (db) => {
		const worker = await PostgresDurableEngine.open(db, { concurrency: 1, notifyChannel: false });
		const trace = { traceparent: "parent-context" };
		const manual = { ...finished, supervision: "manual" as const };
		const strict = { ...finished, name: "owned", supervision: "drain" as const };
		const message = (error: unknown) => (error instanceof Error ? error.message : "unexpected");
		try {
			worker.register({
				workflows: [
					manual,
					strict,
					{
						name: "manual",
						supervision: "manual",
						async run(wf) {
							const first = await wf.startChild("a", child);
							const shared = await wf.startChild("b", child);
							const required = await wf.startChild("strict", {
								...child,
								workflow: strict.name,
								runId: "owned",
							});
							return [
								first.runId,
								shared.runId,
								required.runId,
								await wf
									.startChild("wrong", {
										...child,
										workflow: strict.name,
										runId: "owned",
										parentClosePolicy: "abandon",
									})
									.then(() => null, message),
								await wf.startChild("unknown", { ...child, version: 4 }).then(() => null, message),
							];
						},
					},
					{
						name: parent.workflow,
						async run(wf) {
							const adopted = { ...child, runId: "adopted" };
							await wf.startChild("admit", adopted);
							return [
								(await wf.startChild("again", adopted)).runId,
								await wf.startChild("other", child).then(() => null, message),
								await wf
									.startChild("change", { ...adopted, parentClosePolicy: "abandon" })
									.then(() => null, message),
							];
						},
					},
				],
				activities: {},
			});
			await worker.startRun({ ...parent, workflow: "manual", runId: "origin", trace });
			expect(await worker.waitForRun("origin", AbortSignal.timeout(5000))).toEqual({
				status: "completed",
				value: ["c", "c", "owned", expect.stringContaining("different ownership"), "Unknown workflow: child v4"],
			});
			expect((await db.query("SELECT trace_json FROM tome_engine_runs WHERE run_id='c'")).rows).toEqual([
				{ trace_json: JSON.stringify(trace) },
			]);
			await worker.startRun(parent);
			expect(await worker.waitForRun(parent.runId, AbortSignal.timeout(5000))).toEqual({
				status: "completed",
				value: [
					"adopted",
					expect.stringContaining("different ownership"),
					expect.stringContaining("different ownership"),
				],
			});
		} finally {
			await worker.close();
		}
	});
});

it("uses a winner recorded by a child after the parent loaded its journal", async () => {
	await withDatabase(async (db) => {
		const worker = await PostgresDurableEngine.open(db, { notifyChannel: false });
		const recorded = { runId: "second", outcome: { status: "completed", value: "second" } };
		const entered = Promise.withResolvers<void>();
		const ready = Promise.withResolvers<void>();
		try {
			worker.register({
				workflows: [
					{ ...finished, run: async (wf) => wf.runId },
					{
						name: parent.workflow,
						async run(wf) {
							if (!wf.waitForAnyChild) throw new Error("missing child selection");
							entered.resolve();
							await ready.promise;
							return wf.waitForAnyChild("pick", ["first", "second"]);
						},
					},
				],
				activities: {},
			});
			for (const runId of ["first", "second"]) {
				await worker.startRun({ ...child, runId });
				await worker.waitForRun(runId, AbortSignal.timeout(5000));
			}
			await worker.startRun(parent);
			await entered.promise;
			await db.query(
				"INSERT INTO tome_engine_journal (run_id,step_key,kind,status,value_json,created_at) VALUES ($1,'wait_any_child:pick','wait_any_child','ok',$2,1)",
				[parent.runId, JSON.stringify(recorded)],
			);
			ready.resolve();
			expect(await worker.waitForRun(parent.runId, AbortSignal.timeout(5000))).toEqual({
				status: "completed",
				value: recorded,
			});
		} finally {
			ready.resolve();
			await worker.close();
		}
	});
});
