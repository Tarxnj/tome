import { expectCapability } from "../../../test/expect-present.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineWorkflow, ReplayTestEngine, type WorkflowDefinition } from "@tome/agent";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { describe, expect, it } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";
import { openNodeSqliteEngine } from "../src/node.ts";

describe("In-flight workflow upgrades", () => {
	it("keeps an operator's requested migration and protects unrelated runs from malformed IDs", async () => {
		const queue = await openNodeSqliteEngine(":memory:", { worker: false });
		try {
			const workflow = "orders";
			const runId = "\ufffd";
			const workflows = [1, 2, 3].map((version) => ({ name: workflow, version, run: async () => null }));
			queue.register({ workflows, activities: {} });
			await queue.startRun({ runId, workflow, version: 1, input: null });
			const options = { toVersion: 2, migrate: () => ({ input: "original" }) };
			await expect(queue.getRunRecord("\ud800")).rejects.toThrow(/run ID/i);
			await expect(queue.canOwnConversation("\ud800")).rejects.toThrow(/run ID/i);
			await expect(queue.cancelRun("\ud800")).rejects.toThrow(/run ID/i);
			await expect(queue.migrateRun("\ud800", options)).rejects.toThrow(/run ID/i);
			await expect(queue.startRun({ runId: "\ud800", workflow, input: null })).rejects.toThrow(/run ID/i);
			const pending = queue.migrateRun(runId, options);
			options.toVersion = 3;
			options.migrate = () => ({ input: "changed" });
			expect(await pending).toBe(true);
			expect(await queue.getRunRecord(runId)).toMatchObject({ version: 2, input: "original", status: "queued" });
		} finally {
			await queue.close();
		}
	});

	it("drains in-flight v1 runs on v1 while starting new runs on v2 when both versions are registered", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-upgrade-drain-"));
		const dbPath = join(dir, "engine.sqlite");
		try {
			const orderV1 = defineWorkflow<
				{ readonly item: string },
				{ readonly version: number; readonly approved: string }
			>({
				name: "order-approval",
				version: 1,
				async run(wf, input) {
					const prep = await wf.step("prep", "prep.v1", input.item);
					const wake = await wf.waitForSignal<string>("approve", [{ signal: "approve", key: "k" }]);
					if (wake.kind !== "signal") throw new Error("timeout");
					return { version: 1, approved: `${prep}:${wake.value}` };
				},
			});
			const orderV2 = defineWorkflow<
				{ readonly item: string },
				{ readonly version: number; readonly approved: string; readonly enriched: boolean }
			>({
				name: "order-approval",
				version: 2,
				async run(wf, input) {
					const prep = await wf.step("prep", "prep.v2", input.item);
					const wake = await wf.waitForSignal<string>("approve", [{ signal: "approve", key: "k" }]);
					if (wake.kind !== "signal") throw new Error("timeout");
					return { version: 2, approved: `${prep}:${wake.value}`, enriched: true };
				},
			});
			const activities = {
				"prep.v1": async (item: string) => `v1(${item})`,
				"prep.v2": async (item: string) => `v2(${item})`,
			};

			const worker1 = await openNodeSqliteEngine(dbPath, { pollIntervalMs: 10 });
			try {
				worker1.register({ workflows: [orderV1], activities });
				await worker1.startRun({ runId: "in-flight-v1", workflow: "order-approval", input: { item: "book" } });
				await expect.poll(async () => (await worker1.getRunRecord("in-flight-v1"))?.status).toBe("suspended");
			} finally {
				await worker1.close();
			}

			const worker2 = await openNodeSqliteEngine(dbPath, { pollIntervalMs: 10 });
			try {
				worker2.register({ workflows: [orderV1, orderV2], activities });
				await worker2.startRun({ runId: "fresh-v2", workflow: "order-approval", input: { item: "pen" } });
				await expect.poll(async () => (await worker2.getRunRecord("fresh-v2"))?.status).toBe("suspended");

				expect((await worker2.getRunRecord("in-flight-v1"))?.version).toBe(1);
				expect((await worker2.getRunRecord("fresh-v2"))?.version).toBe(2);

				await worker2.sendSignal({ runId: "in-flight-v1", signal: "approve", key: "k", payload: "yes-1" });
				await worker2.sendSignal({ runId: "fresh-v2", signal: "approve", key: "k", payload: "yes-2" });

				expect(await worker2.waitForRun("in-flight-v1")).toEqual({
					status: "completed",
					value: { version: 1, approved: "v1(book):yes-1" },
				});
				expect(await worker2.waitForRun("fresh-v2")).toEqual({
					status: "completed",
					value: { version: 2, approved: "v2(pen):yes-2", enriched: true },
				});
			} finally {
				await worker2.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("migrates an in-flight v1 run automatically when only v2 with migrate() is registered", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-upgrade-migrate-"));
		const dbPath = join(dir, "engine.sqlite");
		try {
			const v1: WorkflowDefinition<{ readonly item: string }, string> = {
				name: "migrated-job",
				version: 1,
				async run(wf, input) {
					const draft = await wf.step("prepare", "job.prepare", input.item);
					const wake = await wf.waitForSignal<string>("approval", [{ signal: "approval", key: "k" }]);
					if (wake.kind !== "signal") throw new Error("timeout");
					return `${draft}:${wake.value}`;
				},
			};
			const v2: WorkflowDefinition<{ readonly item: string; readonly currency: string }, string> = {
				name: "migrated-job",
				version: 2,
				migrate(context) {
					if (!context.input || typeof context.input !== "object" || !("item" in context.input))
						throw new Error("Missing order");
					const journal = context.journal.map((entry) =>
						entry.stepKey === "step:prepare"
							? { ...entry, stepKey: "step:prepare-v2", activity: "job.prepareV2" }
							: entry,
					);
					queueMicrotask(() => journal.pop());
					return { input: { ...context.input, currency: "USD" }, journal };
				},
				async run(wf, input) {
					const draft = await wf.step("prepare-v2", "job.prepareV2", input.item);
					const wake = await wf.waitForSignal<string>("approval", [{ signal: "approval", key: "k" }]);
					if (wake.kind !== "signal") throw new Error("timeout");
					return `${draft}:${input.currency}:${wake.value}`;
				},
			};

			let v2PrepareCalls = 0;
			const worker1 = await openNodeSqliteEngine(dbPath, { pollIntervalMs: 10 });
			try {
				worker1.register({
					workflows: [v1],
					activities: { "job.prepare": async (item: string) => `prepared(${item})` },
				});
				await worker1.startRun({ runId: "mig-1", workflow: "migrated-job", input: { item: "chair" } });
				await expect.poll(async () => (await worker1.getRunRecord("mig-1"))?.status).toBe("suspended");
			} finally {
				await worker1.close();
			}

			const worker2 = await openNodeSqliteEngine(dbPath, { pollIntervalMs: 10 });
			try {
				worker2.register({
					workflows: [v2],
					activities: {
						"job.prepareV2": async (item: string) => {
							v2PrepareCalls++;
							return `v2(${item})`;
						},
					},
				});
				await worker2.sendSignal({ runId: "mig-1", signal: "approval", key: "k", payload: "ok" });
				const outcome = await worker2.waitForRun<string>("mig-1");
				expect(outcome).toEqual({ status: "completed", value: "prepared(chair):USD:ok" });
				expect(v2PrepareCalls).toBe(0);
				expect((await worker2.getRunRecord("mig-1"))?.version).toBe(2);
			} finally {
				await worker2.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("supports explicit operator migrateRun() on suspended runs and fails clearly when migrate() throws", async () => {
		const db = await openNodeSqliteDatabase(":memory:");
		const engine = await SqliteDurableEngine.open(db, { pollIntervalMs: 10, ownsDb: true });
		try {
			const v1: WorkflowDefinition<{ readonly n: number }, number> = {
				name: "op-migrate",
				version: 1,
				async run(wf, input) {
					await wf.waitForSignal("go", [{ signal: "go", key: "k" }]);
					return input.n;
				},
			};
			engine.register({ workflows: [v1], activities: {} });
			await engine.startRun({ runId: "op-1", workflow: "op-migrate", input: { n: 5 } });
			await expect.poll(async () => (await engine.getRunRecord("op-1"))?.status).toBe("suspended");

			await expect(
				engine.migrateRun("op-1", {
					toVersion: 99,
					migrate: (ctx) => ({ input: ctx.input }),
				}),
			).rejects.toThrow("not registered");

			engine.register({
				workflows: [
					{
						name: "op-migrate",
						version: 2,
						async run(wf, input: { readonly n: number }) {
							await wf.waitForSignal("go", [{ signal: "go", key: "k" }]);
							return input.n + 1;
						},
					},
				],
				activities: {},
			});
			const entry = { stepKey: "started", kind: "now", status: "ok", value: 1 } as const;
			const signal = { signal: "go", key: "next", payload: 1 };
			for (const [replacement, problem] of [
				[{ journal: [{ ...entry, stepKey: "" }] }, "non-empty string"],
				[{ journal: [{ ...entry, stepKey: "now:\ud800" }] }, "stepKey"],
				[{ journal: [{ ...entry, stepKey: "version:tax" }] }, "version gate"],
				[{ journal: [{ ...entry, kind: "step", activity: "\ud800" }] }, "activity"],
				[{ journal: [{ ...entry, kind: "missing" }] }, "invalid kind"],
				[{ journal: [{ ...entry, status: "unknown" }] }, "invalid status"],
				[{ journal: [entry, entry] }, "duplicate stepKey"],
				[{ signals: [{ ...signal, signal: "" }] }, "name must be a non-empty string"],
				[{ signals: [{ ...signal, key: "" }] }, "key must be a non-empty string"],
				[{ signals: [signal, signal] }, "duplicate"],
			] as const) {
				await expect(
					engine.migrateRun("op-1", {
						toVersion: 2,
						migrate: () => JSON.parse(JSON.stringify({ input: { n: 0 }, ...replacement })),
					}),
				).rejects.toThrow(problem);
				expect(await engine.getRunRecord("op-1")).toMatchObject({ version: 1, status: "suspended" });
			}
			const migrated = await engine.migrateRun("op-1", {
				toVersion: 2,
				migrate: (ctx) => ({ input: { n: (ctx.input as { n: number }).n * 10 } }),
			});
			expect(migrated).toBe(true);
			expect((await engine.getRunRecord("op-1"))?.version).toBe(2);
			await engine.sendSignal({ runId: "op-1", signal: "go", key: "k", payload: null });
			expect(await engine.waitForRun("op-1")).toEqual({ status: "completed", value: 51 });
		} finally {
			await engine.close();
		}

		const dir = mkdtempSync(join(tmpdir(), "tome-upgrade-fail-"));
		const dbPath = join(dir, "engine.sqlite");
		try {
			const e1 = await openNodeSqliteEngine(dbPath, { pollIntervalMs: 10 });
			try {
				e1.register({
					workflows: [
						{
							name: "fail-mig",
							version: 1,
							async run(wf) {
								await wf.waitForSignal("go", [{ signal: "go", key: "k" }]);
								return "ok";
							},
						},
					],
					activities: {},
				});
				await e1.startRun({ runId: "fm-1", workflow: "fail-mig", input: null });
				await expect.poll(async () => (await e1.getRunRecord("fm-1"))?.status).toBe("suspended");
			} finally {
				await e1.close();
			}
			const e2 = await openNodeSqliteEngine(dbPath, { pollIntervalMs: 10 });
			try {
				e2.register({
					workflows: [
						{
							name: "fail-mig",
							version: 2,
							migrate() {
								throw new Error("corrupt payload");
							},
							async run() {
								return "v2";
							},
						},
					],
					activities: {},
				});
				await e2.sendSignal({ runId: "fm-1", signal: "go", key: "k", payload: null });
				const out = await e2.waitForRun("fm-1");
				expect(out.status).toBe("failed");
				if (out.status === "failed") {
					expect(out.error.code).toBe("WORKFLOW_MIGRATION_FAILED");
					expect(out.error.message).toContain("corrupt payload");
				}
			} finally {
				await e2.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("patches in-flight workflows deterministically with wf.version() while brand-new runs take the latest branch", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-upgrade-patch-"));
		const dbPath = join(dir, "engine.sqlite");
		try {
			const activities = {
				"work.a": async () => "A",
				"work.b": async () => "B",
				"work.b2": async () => "B2",
			};

			const e1 = await openNodeSqliteEngine(dbPath, { pollIntervalMs: 10 });
			try {
				e1.register({
					workflows: [
						{
							name: "patched",
							async run(wf) {
								const a = await wf.step("a", "work.a", null);
								const b = await wf.step("b", "work.b", null);
								await wf.waitForSignal("done", [{ signal: "done", key: "k" }]);
								return `${a}-${b}`;
							},
						},
					],
					activities,
				});
				await e1.startRun({ runId: "legacy-run", workflow: "patched", input: null });
				await expect.poll(async () => (await e1.getRunRecord("legacy-run"))?.status).toBe("suspended");
			} finally {
				await e1.close();
			}

			const e2 = await openNodeSqliteEngine(dbPath, { pollIntervalMs: 10 });
			try {
				e2.register({
					workflows: [
						{
							name: "patched",
							async run(wf) {
								const a = await wf.step("a", "work.a", null);
								const v = await expectCapability(wf, "version").version("replace-b", 1, 2);
								const b = v === 1 ? await wf.step("b", "work.b", null) : await wf.step("b2", "work.b2", null);
								await wf.waitForSignal("done", [{ signal: "done", key: "k" }]);
								return `${a}-${b}`;
							},
						},
					],
					activities,
				});

				await e2.startRun({ runId: "new-run", workflow: "patched", input: null });
				await expect.poll(async () => (await e2.getRunRecord("new-run"))?.status).toBe("suspended");

				await e2.sendSignal({ runId: "legacy-run", signal: "done", key: "k", payload: null });
				await e2.sendSignal({ runId: "new-run", signal: "done", key: "k", payload: null });

				expect(await e2.waitForRun("legacy-run")).toEqual({ status: "completed", value: "A-B" });
				expect(await e2.waitForRun("new-run")).toEqual({ status: "completed", value: "A-B2" });
			} finally {
				await e2.close();
			}

			const replay = new ReplayTestEngine();
			try {
				replay.register({
					workflows: [
						{
							name: "retire-gate",
							async run(wf) {
								const v = await expectCapability(wf, "version").version("gate", 1, 2);
								return v;
							},
						},
					],
					activities: {},
				});
				await replay.startRun({ runId: "rg-1", workflow: "retire-gate", input: null });
				expect(await replay.waitForRun("rg-1")).toEqual({ status: "completed", value: 2 });
			} finally {
				await replay.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("does not let an older rolling-deploy worker fail a run started on a newer version", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-rolling-deploy-"));
		const dbPath = join(dir, "engine.sqlite");
		try {
			const olderWorker = await openNodeSqliteEngine(dbPath, { workerId: "w-v2", hostTimers: false });
			const newerWorker = await openNodeSqliteEngine(dbPath, { workerId: "w-v3", hostTimers: false });
			try {
				olderWorker.register({
					workflows: [
						{
							name: "rolling",
							version: 2,
							async run() {
								return "v2";
							},
						},
					],
					activities: {},
				});
				newerWorker.register({
					workflows: [
						{
							name: "rolling",
							version: 3,
							async run() {
								return "v3";
							},
						},
					],
					activities: {},
				});
				await newerWorker.startRun({ runId: "roll-v3", workflow: "rolling", input: null });
				await olderWorker.startRun({ runId: "roll-v2", workflow: "rolling", input: null });
				const wake = await olderWorker.drive({ signal: AbortSignal.timeout(5_000) });
				expect(await olderWorker.getRun("roll-v2")).toEqual({ status: "completed", value: "v2" });
				expect(await olderWorker.getRunRecord("roll-v3")).toMatchObject({ version: 3, status: "queued" });
				expect(wake).toEqual({ active: true });

				await newerWorker.drive({ signal: AbortSignal.timeout(5_000) });
				expect(await newerWorker.getRun("roll-v3")).toEqual({ status: "completed", value: "v3" });
				expect(await olderWorker.nextWake()).toEqual({ active: false });
			} finally {
				await olderWorker.close();
				await newerWorker.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("does not misclassify a brand-new run as legacy v1 when wf.version() follows a step that spawned an activity child", async () => {
		const childWorkflow = defineWorkflow({
			name: "act-sub",
			async run() {
				return "sub-done";
			},
		});
		const parentWorkflow = defineWorkflow({
			name: "act-parent-version",
			async run(wf) {
				const first = await wf.step<string>("spawn-step", "act.spawn", null);
				await wf.waitForSignal("resume", [{ signal: "resume", key: "k" }]);
				const v = await expectCapability(wf, "version").version("after-spawn", 2, 2);
				return `${first}:v${v}`;
			},
		});
		const activities = {
			"act.spawn": async (
				_input: null,
				act: Parameters<NonNullable<Parameters<SqliteDurableEngine["register"]>[0]["activities"][string]>>[1],
			) => {
				const child = await expectCapability(act, "startChild").startChild("sub", {
					runId: `${act.runId}:sub`,
					workflow: "act-sub",
					input: null,
				});
				const outcome = await child.result();
				if (outcome.status !== "completed") throw new Error("child failed");
				return outcome.value;
			},
		};

		const db = await openNodeSqliteDatabase(":memory:");
		const sqliteEngine = await SqliteDurableEngine.open(db, { pollIntervalMs: 10, ownsDb: true });
		const replayEngine = new ReplayTestEngine();
		try {
			sqliteEngine.register({ workflows: [childWorkflow, parentWorkflow], activities });
			await sqliteEngine.startRun({ runId: "sql-pv-1", workflow: "act-parent-version", input: null });
			await expect.poll(async () => (await sqliteEngine.getRunRecord("sql-pv-1"))?.status).toBe("suspended");
			await sqliteEngine.sendSignal({ runId: "sql-pv-1", signal: "resume", key: "k", payload: null });
			expect(await sqliteEngine.waitForRun("sql-pv-1")).toEqual({ status: "completed", value: "sub-done:v2" });

			replayEngine.register({ workflows: [childWorkflow, parentWorkflow], activities });
			await replayEngine.startRun({ runId: "rep-pv-1", workflow: "act-parent-version", input: null });
			await replayEngine.sendSignal({ runId: "rep-pv-1", signal: "resume", key: "k", payload: null });
			expect(await replayEngine.waitForRun("rep-pv-1")).toEqual({ status: "completed", value: "sub-done:v2" });
		} finally {
			await sqliteEngine.close();
			await replayEngine.close();
		}
	});

	it("does not misclassify a brand-new concurrent Promise.all run as legacy v1 in wf.version()", async () => {
		const concurrentWorkflow = defineWorkflow({
			name: "concurrent-version",
			async run(wf) {
				const [v, second] = await Promise.all([
					(async () => {
						await wf.step("slow", "work.slow", null);
						return expectCapability(wf, "version").version("concurrent-feat", 2, 2);
					})(),
					(async () => {
						await wf.step("fast1", "work.fast", 1);
						return wf.step("fast2", "work.fast", 2);
					})(),
				]);
				return { v, second };
			},
		});
		const activities = {
			"work.slow": async () => {
				await new Promise((resolve) => setTimeout(resolve, 25));
				return "slow-done";
			},
			"work.fast": async (n: number) => n * 10,
		};

		const replayEngine = new ReplayTestEngine({ replayOnEveryStep: true });
		const db = await openNodeSqliteDatabase(":memory:");
		const sqliteEngine = await SqliteDurableEngine.open(db, { pollIntervalMs: 10, ownsDb: true });
		try {
			replayEngine.register({ workflows: [concurrentWorkflow], activities });
			await replayEngine.startRun({ runId: "cv-rep", workflow: "concurrent-version", input: null });
			expect(await replayEngine.waitForRun("cv-rep")).toEqual({
				status: "completed",
				value: { v: 2, second: 20 },
			});

			sqliteEngine.register({ workflows: [concurrentWorkflow], activities });
			await sqliteEngine.startRun({ runId: "cv-sql", workflow: "concurrent-version", input: null });
			expect(await sqliteEngine.waitForRun("cv-sql")).toEqual({
				status: "completed",
				value: { v: 2, second: 20 },
			});
		} finally {
			await replayEngine.close();
			await sqliteEngine.close();
		}
	});

	it("re-arms signal waits when migrateRun() migrates a parked workflow to a version waiting on a new key", async () => {
		const db = await openNodeSqliteDatabase(":memory:");
		const engine = await SqliteDurableEngine.open(db, { pollIntervalMs: 10, ownsDb: true });
		try {
			const v1: WorkflowDefinition<null, string> = {
				name: "rearm-migrate",
				version: 1,
				async run(wf) {
					const wake = await wf.waitForSignal<string>("approval", [{ signal: "approval", key: "old-key" }]);
					if (wake.kind !== "signal") throw new Error("timeout");
					return `v1:${wake.value}`;
				},
			};
			const v2: WorkflowDefinition<null, string> = {
				name: "rearm-migrate",
				version: 2,
				async run(wf) {
					const wake = await wf.waitForSignal<string>("approval", [{ signal: "approval", key: "new-key" }]);
					if (wake.kind !== "signal") throw new Error("timeout");
					return `v2:${wake.value}`;
				},
			};
			engine.register({ workflows: [v1, v2], activities: {} });
			await engine.startRun({ runId: "rearm-1", workflow: "rearm-migrate", version: 1, input: null });
			await expect
				.poll(async () => (await engine.getRunRecord("rearm-1"))?.waitingSignals)
				.toEqual([{ signal: "approval", key: "old-key" }]);

			expect(
				await engine.migrateRun("rearm-1", {
					toVersion: 2,
					migrate: (ctx) => ({ input: ctx.input }),
				}),
			).toBe(true);

			await expect
				.poll(async () => (await engine.getRunRecord("rearm-1"))?.waitingSignals)
				.toEqual([{ signal: "approval", key: "new-key" }]);

			expect(await engine.sendSignal({ runId: "rearm-1", signal: "approval", key: "new-key", payload: "ok" })).toBe(
				"delivered",
			);
			expect(await engine.waitForRun<string>("rearm-1")).toEqual({ status: "completed", value: "v2:ok" });
		} finally {
			await engine.close();
		}
	});

	it.each([false, true])(
		"re-arms a missing workflow version after restart (keep another version registered: %s)",
		async (keepOlder) => {
			const dir = mkdtempSync(join(tmpdir(), "tome-upgrade-rearm-auto-"));
			const dbPath = join(dir, "engine.sqlite");
			try {
				const v1: WorkflowDefinition<null, string> = {
					name: "auto-rearm",
					version: 1,
					async run(wf) {
						const wake = await wf.waitForSignal<string>("approval", [{ signal: "approval", key: "old-key" }]);
						if (wake.kind !== "signal") throw new Error("timeout");
						return `v1:${wake.value}`;
					},
				};
				const latest: WorkflowDefinition<null, string> = {
					name: "auto-rearm",
					version: keepOlder ? 3 : 2,
					migrate: (ctx) => ({ input: ctx.input }),
					async run(wf) {
						const wake = await wf.waitForSignal<string>("approval", [{ signal: "approval", key: "new-key" }]);
						if (wake.kind !== "signal") throw new Error("timeout");
						return `updated:${wake.value}`;
					},
				};

				const worker1 = await openNodeSqliteEngine(dbPath, { pollIntervalMs: 10 });
				try {
					worker1.register({ workflows: [v1], activities: {} });
					await worker1.startRun({ runId: "auto-rearm-1", workflow: "auto-rearm", input: null });
					await expect
						.poll(async () => (await worker1.getRunRecord("auto-rearm-1"))?.waitingSignals)
						.toEqual([{ signal: "approval", key: "old-key" }]);
				} finally {
					await worker1.close();
				}

				const worker2 = await openNodeSqliteEngine(dbPath, { pollIntervalMs: 10 });
				try {
					worker2.register({ workflows: keepOlder ? [{ ...v1, version: 2 }, latest] : [latest], activities: {} });
					await expect
						.poll(async () => (await worker2.getRunRecord("auto-rearm-1"))?.waitingSignals)
						.toEqual([{ signal: "approval", key: "new-key" }]);

					expect(
						await worker2.sendSignal({
							runId: "auto-rearm-1",
							signal: "approval",
							key: "new-key",
							payload: "ok",
						}),
					).toBe("delivered");
					expect(await worker2.waitForRun<string>("auto-rearm-1")).toEqual({
						status: "completed",
						value: "updated:ok",
					});
				} finally {
					await worker2.close();
				}
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		},
	);

	it("re-validates buffered unconsumed signals against the target version schema after migration", async () => {
		const db = await openNodeSqliteDatabase(":memory:");
		const engine = await SqliteDurableEngine.open(db, { pollIntervalMs: 10, ownsDb: true });
		const v1Signal = {
			name: "approve",
			version: 1,
			parse(value: unknown): { readonly approved: boolean } {
				const rec = value as { approved?: unknown };
				if (typeof rec?.approved !== "boolean") throw new Error("expected boolean approved");
				return { approved: rec.approved };
			},
		};
		const v2Signal = {
			name: "approve",
			version: 2,
			parse(value: unknown): { readonly approved: boolean; readonly reviewer: string } {
				const rec = value as { approved?: unknown; reviewer?: unknown };
				if (typeof rec?.approved !== "boolean" || typeof rec?.reviewer !== "string") {
					throw new Error("expected approved boolean and reviewer string");
				}
				return { approved: rec.approved, reviewer: rec.reviewer };
			},
		};
		try {
			const v1: WorkflowDefinition<null, { readonly approved: boolean } | null> = {
				name: "mig-sig-schema",
				version: 1,
				supervision: "drain",
				signals: [v1Signal],
				async run(wf) {
					await wf.waitForSignal("gate", [{ signal: "gate", key: "g" }]);
					const wake = await wf.waitForSignal<{ readonly approved: boolean }>("approve", [
						{ signal: "approve", key: "k" },
					]);
					return wake.kind === "signal" ? wake.value : null;
				},
			};
			const v2: WorkflowDefinition<null, { readonly approved: boolean; readonly reviewer: string } | null> = {
				name: "mig-sig-schema",
				version: 2,
				signals: [v2Signal],
				async run(wf) {
					await wf.waitForSignal("gate", [{ signal: "gate", key: "g" }]);
					const wake = await wf.waitForSignal<{ readonly approved: boolean; readonly reviewer: string }>(
						"approve",
						[{ signal: "approve", key: "k" }],
					);
					return wake.kind === "signal" ? wake.value : null;
				},
			};
			engine.register({ workflows: [v1, v2], activities: {} });
			await engine.startRun({ runId: "mig-sig-1", workflow: "mig-sig-schema", version: 1, input: null });
			await expect.poll(async () => (await engine.getRunRecord("mig-sig-1"))?.status).toBe("suspended");

			expect(
				await engine.sendSignal({ runId: "mig-sig-1", signal: "approve", key: "k", payload: { approved: true } }),
			).toBe("delivered");

			expect(
				await engine.migrateRun("mig-sig-1", {
					toVersion: 2,
					migrate: (ctx) => ({ input: ctx.input }),
				}),
			).toBe(true);
			expect((await engine.getRunRecord("mig-sig-1"))?.supervision).toBe("drain");

			await engine.sendSignal({ runId: "mig-sig-1", signal: "gate", key: "g", payload: null });
			const outcome = await engine.waitForRun("mig-sig-1");
			expect(outcome.status).toBe("failed");
			if (outcome.status === "failed") {
				expect(outcome.error.message).toContain("reviewer string");
			}
		} finally {
			await engine.close();
		}
	});

	it("does not hang when an older worker cancels a parked newer-version workflow", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-old-worker-cancel-"));
		const dbPath = join(dir, "engine.sqlite");
		try {
			const v1Def: WorkflowDefinition<null, string> = {
				name: "mixed-cancel",
				version: 1,
				async run() {
					return "v1";
				},
			};
			const v2Def: WorkflowDefinition<null, string> = {
				name: "mixed-cancel",
				version: 2,
				async run(wf) {
					await wf.waitForSignal("go", [{ signal: "go", key: "k" }]);
					return "v2";
				},
			};
			const v2Worker = await openNodeSqliteEngine(dbPath, { workerId: "w-v2", pollIntervalMs: 10 });
			v2Worker.register({ workflows: [v2Def], activities: {} });
			await v2Worker.startRun({ runId: "run-v2", workflow: "mixed-cancel", version: 2, input: null });
			await expect.poll(async () => (await v2Worker.getRunRecord("run-v2"))?.status).toBe("suspended");
			await v2Worker.close();

			const v1Worker = await openNodeSqliteEngine(dbPath, { workerId: "w-v1", pollIntervalMs: 10 });
			try {
				v1Worker.register({ workflows: [v1Def], activities: {} });
				const outcome = await Promise.race([
					v1Worker.cancelRun("run-v2", "cancelled by v1"),
					new Promise<string>((resolve) => setTimeout(() => resolve("timed_out"), 1500)),
				]);
				expect(outcome).toBe("cancelled");
			} finally {
				await v1Worker.close();
			}

			const v2Resumed = await openNodeSqliteEngine(dbPath, { workerId: "w-v2-reopen", pollIntervalMs: 10 });
			try {
				v2Resumed.register({ workflows: [v2Def], activities: {} });
				expect(await v2Resumed.waitForRun("run-v2")).toEqual({ status: "cancelled", reason: "cancelled by v1" });
			} finally {
				await v2Resumed.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("rejects an external waitForRun observer when the settled run is purged before it polls", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-purged-waiter-"));
		const dbPath = join(dir, "engine.sqlite");
		try {
			const wf: WorkflowDefinition<null, string> = {
				name: "purge-target",
				async run(ctx) {
					await ctx.waitForSignal("done", [{ signal: "done", key: "k" }]);
					return "finished";
				},
			};
			const worker = await openNodeSqliteEngine(dbPath, { workerId: "worker", pollIntervalMs: 10 });
			const observer = await openNodeSqliteEngine(dbPath, { worker: false, pollIntervalMs: 60_000 });
			try {
				worker.register({ workflows: [wf], activities: {} });
				await worker.startRun({ runId: "purge-me", workflow: "purge-target", input: null });
				await expect.poll(async () => (await worker.getRunRecord("purge-me"))?.status).toBe("suspended");

				const waiting = observer.waitForRun("purge-me");
				await observer.getRun("purge-me");
				await Promise.resolve();
				await worker.sendSignal({ runId: "purge-me", signal: "done", key: "k", payload: null });
				expect(await worker.waitForRun("purge-me")).toEqual({ status: "completed", value: "finished" });
				expect(await worker.purgeSettledRuns()).toBe(1);

				await observer.drive();
				await expect(waiting).rejects.toThrow("Unknown run: purge-me");
			} finally {
				await observer.close();
				await worker.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
