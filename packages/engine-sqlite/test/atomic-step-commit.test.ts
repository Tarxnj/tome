import { useApplicationTransactionScope } from "@tome/core/engine";
import { expectCapability, expectPresent } from "../../../test/expect-present.ts";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	createDocuments,
	defineDocument,
	InProcessEngine,
	MemoryConversationStore,
	ReplayTestEngine,
} from "@tome/agent";
import type { WorkflowDefinition } from "@tome/core/engine";
import { SqliteConversationStore } from "@tome/agent/store";
import { Type } from "@tome/ai";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { describe, expect, it } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";
import { assertWorkerCrash } from "../../../test/fixtures/worker-crash.ts";

const atomicWorkerScript = fileURLToPath(new URL("./fixtures/atomic-commit-worker.ts", import.meta.url));

function runCrashWorker(dbPath: string, mode: "kill-after-commit" | "kill-before-commit") {
	return new Promise<{ exitCode: number | null; signalCode: NodeJS.Signals | null; stderr: string }>(
		(resolve, reject) => {
			const child = spawn(process.execPath, ["--conditions=source", atomicWorkerScript, dbPath, mode], {
				stdio: ["ignore", "pipe", "pipe"],
			});
			let stderr = "";
			child.stderr.setEncoding("utf8");
			child.stderr.on("data", (chunk: string) => {
				stderr += chunk;
			});
			child.once("error", reject);
			child.once("close", (exitCode, signalCode) => {
				resolve({ exitCode, signalCode, stderr });
			});
		},
	);
}

describe("Atomic application writes with workflow step commits", () => {
	for (const mode of ["kill-before-commit", "kill-after-commit"] as const) {
		it(`increments SQLite counter exactly once across real OS SIGKILL (${mode})`, async () => {
			const dir = mkdtempSync(join(tmpdir(), `tome-atomic-${mode}-`));
			const dbPath = join(dir, "app.sqlite");
			try {
				const crash = await runCrashWorker(dbPath, mode);
				assertWorkerCrash(crash.exitCode, crash.signalCode, crash.stderr);

				const db = await openNodeSqliteDatabase(dbPath);
				const engine = await SqliteDurableEngine.open(db, {
					workerId: "recovery-worker",
					leaseMs: 500,
					pollIntervalMs: 10,
					ownsDb: true,
				});
				let activityRunsAfterRecovery = 0;
				try {
					engine.register({
						workflows: [
							{
								name: "atomic-counter",
								async run(wf) {
									return wf.step("increment", "counter.inc", null);
								},
							},
						],
						activities: {
							"counter.inc": async (_input, ctx) => {
								activityRunsAfterRecovery++;
								return expectCapability(ctx, "commit").commit(async (tx) => {
									if (tx.kind !== "sqlite") throw new Error("Expected SQLite transaction");
									await tx.sql.run("UPDATE app_counters SET value = value + 1 WHERE id = 'hits'");
									const row = await tx.sql.get<{ value: number }>(
										"SELECT value FROM app_counters WHERE id = 'hits'",
									);
									return { count: expectPresent(row).value };
								});
							},
						},
					});
					await engine.recover({ forceReclaimAll: true });
					const outcome = await engine.waitForRun<{ count: number }>("atomic-1");
					expect(outcome).toEqual({ status: "completed", value: { count: 1 } });

					const row = await db.get<{ value: number }>("SELECT value FROM app_counters WHERE id = 'hits'");
					expect(row?.value).toBe(1);
					expect(activityRunsAfterRecovery).toBe(mode === "kill-after-commit" ? 0 : 1);
				} finally {
					await engine.close();
				}
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		});
	}

	it.each(["commit", "return", "failure", "retry"])(
		"checks the winning journal row when it arrives before %s",
		async (ending) => {
			const db = await openNodeSqliteDatabase(":memory:");
			const engine = await SqliteDurableEngine.open(db, { ownsDb: true, pollIntervalMs: 10 });
			let repeatedWrites = 0;
			try {
				engine.register({
					workflows: [
						{
							name: "save",
							run: (wf) =>
								wf.step("publish", "send", null, {
									retry: { maxAttempts: ending === "retry" ? 2 : 1, initialDelayMs: 1 },
								}),
						},
					],
					activities: {
						send: async (_, ctx) => {
							const conflict = ctx.runId === "conflict";
							const rejected = ctx.runId === "rejected";
							await db.run(
								"INSERT INTO tome_engine_journal (run_id, step_key, kind, activity, status, value_json, created_at) VALUES (?, 'step:publish', 'step', ?, ?, ?, 1)",
								ctx.runId,
								conflict ? "different" : "send",
								rejected ? "err" : "ok",
								JSON.stringify(rejected ? { message: "declined", code: "DELIVERY_DENIED" } : "saved"),
							);
							if (ending === "failure" || ending === "retry") throw new Error("lost acknowledgement");
							if (ending === "return") return "late";
							return expectCapability(ctx, "commit").commit(async () => {
								repeatedWrites++;
								return "duplicate";
							});
						},
					},
				});
				const run = async (runId: string) => {
					await engine.startRun({ runId, workflow: "save", input: null });
					return engine.waitForRun(runId, AbortSignal.timeout(3000));
				};
				expect(await run("accepted")).toEqual({ status: "completed", value: "saved" });
				expect(await run("conflict")).toMatchObject({
					status: "failed",
					error: { message: expect.stringContaining("Replay mismatch") },
				});
				expect(await run("rejected")).toMatchObject({
					status: "failed",
					error: { message: "declined", code: "DELIVERY_DENIED" },
				});
				expect(repeatedWrites).toBe(0);
				expect(await db.all("SELECT * FROM tome_engine_step_attempts")).toEqual([]);
			} finally {
				await engine.close();
			}
		},
	);

	it("rolls back application SQLite writes when the worker loses its lease before commit", async () => {
		let now = 1_000;
		const dir = mkdtempSync(join(tmpdir(), "tome-atomic-lease-"));
		const dbPath = join(dir, "app.sqlite");
		try {
			const db1 = await openNodeSqliteDatabase(dbPath);
			const db2 = await openNodeSqliteDatabase(dbPath);
			await db1.exec("CREATE TABLE app_counters (id TEXT PRIMARY KEY, value INTEGER NOT NULL) STRICT");
			await db1.run("INSERT INTO app_counters (id, value) VALUES ('hits', 0)");

			const w1Entered = Promise.withResolvers<void>();
			const releaseW1 = Promise.withResolvers<void>();

			const engine1 = await SqliteDurableEngine.open(db1, {
				workerId: "worker-1",
				leaseMs: 500,
				pollIntervalMs: 10,
				now: () => now,
				ownsDb: true,
			});
			const engine2 = await SqliteDurableEngine.open(db2, {
				workerId: "worker-2",
				leaseMs: 500,
				pollIntervalMs: 10,
				now: () => now,
				ownsDb: true,
			});
			try {
				const workflow: WorkflowDefinition = {
					name: "lease-fenced",
					async run(wf) {
						return wf.step("inc", "counter.inc", null);
					},
				};
				engine1.register({
					workflows: [workflow],
					activities: {
						"counter.inc": async (_input, ctx) => {
							w1Entered.resolve();
							await releaseW1.promise;
							return expectCapability(ctx, "commit").commit(async (tx) => {
								if (tx.kind !== "sqlite") throw new Error("Expected SQLite");
								await tx.sql.run("UPDATE app_counters SET value = value + 100 WHERE id = 'hits'");
								return { count: 100 };
							});
						},
					},
				});
				engine2.register({
					workflows: [workflow],
					activities: {
						"counter.inc": async (_input, ctx) =>
							expectCapability(ctx, "commit").commit(async (tx) => {
								if (tx.kind !== "sqlite") throw new Error("Expected SQLite");
								await tx.sql.run("UPDATE app_counters SET value = value + 1 WHERE id = 'hits'");
								const row = await tx.sql.get<{ value: number }>(
									"SELECT value FROM app_counters WHERE id = 'hits'",
								);
								return { count: expectPresent(row).value };
							}),
					},
				});

				await engine1.startRun({ runId: "fenced-1", workflow: "lease-fenced", input: null });
				await w1Entered.promise;

				now += 1_000;
				await engine2.recover();
				const outcome = await engine2.waitForRun<{ count: number }>("fenced-1");
				expect(outcome).toEqual({ status: "completed", value: { count: 1 } });

				releaseW1.resolve();
				await engine1.close();

				const row = await db2.get<{ value: number }>("SELECT value FROM app_counters WHERE id = 'hits'");
				expect(row?.value).toBe(1);
			} finally {
				await engine1.close();
				await engine2.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("commits SQLite store entries, documents, and child admission together via store.joinTransaction", async () => {
		const db = await openNodeSqliteDatabase(":memory:");
		const store = await SqliteConversationStore.open(db);
		const engine = await SqliteDurableEngine.open(db, { pollIntervalMs: 10, ownsDb: true });
		const Ledger = defineDocument({
			name: "ledger",
			scope: "conversation",
			schema: Type.Object({ total: Type.Number() }),
			initial: () => ({ total: 0 }),
		});
		try {
			const conv = await store.createConversation();
			const docs = createDocuments(store);
			const ledgerHandle = await docs.acquire(Ledger, { conversationId: conv.id });
			let commitEvents = 0;
			const unsub = store.subscribeCommits(() => {
				commitEvents++;
			});

			engine.register({
				workflows: [
					{
						name: "atomic-store-tx",
						async run(wf) {
							const out = await wf.step("charge", "billing.charge", { amount: 25 });
							const follow = await wf.waitForChild("audit-wait", "audit-child-1");
							return { out, follow };
						},
					},
					{
						name: "audit-child",
						async run(_wf, input: { readonly amount: number }) {
							return { audited: input.amount };
						},
					},
				],
				activities: {
					"billing.charge": async (input: { readonly amount: number }, ctx) =>
						expectCapability(ctx, "commit").commit(async (tx) => {
							const joined = await store.joinTransaction(tx);
							await joined.documents.update(ledgerHandle, (doc) => ({ total: doc.total + input.amount }));
							await joined.store.putState(conv.id, "last_charge", input.amount);
							await engine.startRunInTransaction(joined, {
								runId: "audit-child-1",
								workflow: "audit-child",
								input: { amount: input.amount },
							});
							return { charged: input.amount };
						}),
				},
			});

			await engine.startRun({ runId: "parent-1", workflow: "atomic-store-tx", input: null });
			const outcome = await engine.waitForRun("parent-1");
			unsub();

			expect(outcome).toEqual({
				status: "completed",
				value: {
					out: { charged: 25 },
					follow: { status: "completed", value: { audited: 25 } },
				},
			});
			expect(await docs.read(ledgerHandle)).toEqual({ total: 25 });
			expect(await store.getState(conv.id, "last_charge")).toBe(25);
			expect(commitEvents).toBeGreaterThanOrEqual(1);
		} finally {
			await engine.close();
		}
	});

	it("supports atomic step commit and store.joinTransaction in InProcessEngine and ReplayTestEngine", async () => {
		const store = new MemoryConversationStore();
		const engine = new InProcessEngine();
		const conv = await store.createConversation();
		try {
			engine.register({
				workflows: [
					{
						name: "mem-atomic",
						async run(wf) {
							return wf.step("s1", "mem.write", null, { retry: { maxAttempts: 2, initialDelayMs: 1 } });
						},
					},
				],
				activities: {
					"mem.write": async (_input, ctx) => {
						if (ctx.attempt === 1) {
							await expect(
								expectCapability(ctx, "commit").commit(async (tx) => {
									const joined = await store.joinTransaction(tx);
									await joined.store.putState(conv.id, "count", 999);
									throw new Error("abort-first-attempt");
								}),
							).rejects.toThrow("abort-first-attempt");
							throw new Error("retry-me");
						}
						return expectCapability(ctx, "commit").commit(async (tx) => {
							const joined = await store.joinTransaction(tx);
							const prev = (await joined.store.getState<number>(conv.id, "count")) ?? 0;
							await joined.store.putState(conv.id, "count", prev + 1);
							return { count: prev + 1 };
						});
					},
				},
			});
			await engine.startRun({ runId: "mem-1", workflow: "mem-atomic", input: null });
			expect(await engine.waitForRun("mem-1")).toEqual({ status: "completed", value: { count: 1 } });
			expect(await store.getState(conv.id, "count")).toBe(1);
		} finally {
			await engine.close();
		}

		const replayStore = new MemoryConversationStore();
		const replayEngine = new ReplayTestEngine();
		const replayConv = await replayStore.createConversation();
		let calls = 0;
		try {
			replayEngine.register({
				workflows: [
					{
						name: "replay-atomic",
						async run(wf) {
							return wf.step("s1", "replay.write", null);
						},
					},
				],
				activities: {
					"replay.write": async (_input, ctx) => {
						calls++;
						return expectCapability(ctx, "commit").commit(async (tx) => {
							const joined = await replayStore.joinTransaction(tx);
							const prev = (await joined.store.getState<number>(replayConv.id, "count")) ?? 0;
							await joined.store.putState(replayConv.id, "count", prev + 1);
							return { count: prev + 1 };
						});
					},
				},
			});
			replayEngine.injectCrashAfterActivityOnce("replay-1", "s1");
			await replayEngine.startRun({ runId: "replay-1", workflow: "replay-atomic", input: null });
			expect(await replayEngine.waitForRun("replay-1")).toEqual({ status: "completed", value: { count: 1 } });
			expect(await replayStore.getState(replayConv.id, "count")).toBe(1);
			expect(calls).toBe(1);
		} finally {
			await replayEngine.close();
		}
	});

	it("handles concurrent joinTransaction calls without deadlocking and preserves committed result if activity throws after commit", async () => {
		const sqlDb = await openNodeSqliteDatabase(":memory:");
		const sqlStore = await SqliteConversationStore.open(sqlDb);
		const sqlErrors: unknown[] = [];
		const sqlEngine = await SqliteDurableEngine.open(sqlDb, {
			pollIntervalMs: 10,
			ownsDb: true,
			onError: (err) => sqlErrors.push(err),
		});
		const memStore = new MemoryConversationStore();
		const memErrors: unknown[] = [];
		const memEngine = new InProcessEngine({ onError: (err) => memErrors.push(err) });
		const replayErrors: unknown[] = [];
		const replayEngine = new ReplayTestEngine({ onError: (err) => replayErrors.push(err) });

		try {
			const sqlConv = await sqlStore.createConversation();
			sqlEngine.register({
				workflows: [
					{
						name: "post-commit-throw",
						async run(wf) {
							return wf.step("s1", "work.do", null);
						},
					},
				],
				activities: {
					"work.do": async (_input, ctx) => {
						const committed = await expectCapability(ctx, "commit").commit(async (tx) => {
							const [a, b] = await Promise.all([sqlStore.joinTransaction(tx), sqlStore.joinTransaction(tx)]);
							expect(a.sequence).toBe(b.sequence);
							await a.store.putState(sqlConv.id, "k", "saved-sql");
							return { saved: true };
						});
						expect(committed).toEqual({ saved: true });
						throw new Error("post-commit-boom");
					},
				},
			});
			await sqlEngine.startRun({ runId: "pct-sql", workflow: "post-commit-throw", input: null });
			expect(await sqlEngine.waitForRun("pct-sql")).toEqual({ status: "completed", value: { saved: true } });
			expect(await sqlStore.getState(sqlConv.id, "k")).toBe("saved-sql");
			expect(sqlErrors.length).toBe(1);

			const memConv = await memStore.createConversation();
			memEngine.register({
				workflows: [
					{
						name: "post-commit-throw",
						async run(wf) {
							return wf.step("s1", "work.do", null);
						},
					},
				],
				activities: {
					"work.do": async (_input, ctx) => {
						await expectCapability(ctx, "commit").commit(async (tx) => {
							const [a, b] = await Promise.all([memStore.joinTransaction(tx), memStore.joinTransaction(tx)]);
							expect(a.sequence).toBe(b.sequence);
							await a.store.putState(memConv.id, "k", "saved-mem");
							return { saved: true };
						});
						throw new Error("post-commit-boom");
					},
				},
			});
			await memEngine.startRun({ runId: "pct-mem", workflow: "post-commit-throw", input: null });
			expect(await memEngine.waitForRun("pct-mem")).toEqual({ status: "completed", value: { saved: true } });
			expect(await memStore.getState(memConv.id, "k")).toBe("saved-mem");
			expect(memErrors.length).toBe(1);

			replayEngine.register({
				workflows: [
					{
						name: "post-commit-throw",
						async run(wf) {
							return wf.step("s1", "work.do", null);
						},
					},
				],
				activities: {
					"work.do": async (_input, ctx) => {
						await expectCapability(ctx, "commit").commit(async () => ({ saved: true }));
						throw new Error("post-commit-boom");
					},
				},
			});
			await replayEngine.startRun({ runId: "pct-rep", workflow: "post-commit-throw", input: null });
			expect(await replayEngine.waitForRun("pct-rep")).toEqual({ status: "completed", value: { saved: true } });
			expect(replayErrors.length).toBe(1);
		} finally {
			await sqlEngine.close();
			await memEngine.close();
			await replayEngine.close();
		}
	});

	it("aborts and rolls back an unawaited in-flight commit() without deadlocking subsequent store transactions", async () => {
		const memStore = new MemoryConversationStore();
		const memConv = await memStore.createConversation();
		const memEngine = new InProcessEngine();
		const replayStore = new MemoryConversationStore();
		const replayConv = await replayStore.createConversation();
		const replayEngine = new ReplayTestEngine();
		const db = await openNodeSqliteDatabase(":memory:");
		const sqlStore = await SqliteConversationStore.open(db);
		const sqlConv = await sqlStore.createConversation();
		const sqlEngine = await SqliteDurableEngine.open(db, { pollIntervalMs: 10, ownsDb: true });

		try {
			const registerUnawaited = (
				engine: InProcessEngine | ReplayTestEngine | SqliteDurableEngine,
				store: MemoryConversationStore | SqliteConversationStore,
				convId: typeof memConv.id,
			) => {
				engine.register({
					workflows: [
						{
							name: "unawaited-commit",
							async run(wf) {
								return wf.step("s1", "work.unawaited", null, { timeoutMs: 2_000 });
							},
						},
					],
					activities: {
						"work.unawaited": async (_input, ctx) => {
							void expectCapability(ctx, "commit")
								.commit(async (tx) => {
									const joined = await store.joinTransaction(tx);
									await joined.store.putState(convId, "leaked", "should-rollback");
									await new Promise<void>((resolve) => {
										if (ctx.signal.aborted) {
											resolve();
											return;
										}
										ctx.signal.addEventListener("abort", () => resolve(), { once: true });
									});
									return "never";
								})
								.catch(() => {});
							return "returned-early";
						},
					},
				});
			};

			registerUnawaited(memEngine, memStore, memConv.id);
			registerUnawaited(replayEngine, replayStore, replayConv.id);
			registerUnawaited(sqlEngine, sqlStore, sqlConv.id);

			await memEngine.startRun({ runId: "u-mem", workflow: "unawaited-commit", input: null });
			expect(await memEngine.waitForRun("u-mem")).toEqual({ status: "completed", value: "returned-early" });
			expect(await memStore.getState(memConv.id, "leaked")).toBeUndefined();
			await memStore.putState(memConv.id, "after", "ok");
			expect(await memStore.getState(memConv.id, "after")).toBe("ok");

			await replayEngine.startRun({ runId: "u-rep", workflow: "unawaited-commit", input: null });
			expect(await replayEngine.waitForRun("u-rep")).toEqual({ status: "completed", value: "returned-early" });
			expect(await replayStore.getState(replayConv.id, "leaked")).toBeUndefined();
			await replayStore.putState(replayConv.id, "after", "ok");
			expect(await replayStore.getState(replayConv.id, "after")).toBe("ok");

			await sqlEngine.startRun({ runId: "u-sql", workflow: "unawaited-commit", input: null });
			expect(await sqlEngine.waitForRun("u-sql")).toEqual({ status: "completed", value: "returned-early" });
			expect(await sqlStore.getState(sqlConv.id, "leaked")).toBeUndefined();
			await sqlStore.putState(sqlConv.id, "after", "ok");
			expect(await sqlStore.getState(sqlConv.id, "after")).toBe("ok");
		} finally {
			await memEngine.close();
			await replayEngine.close();
			await sqlEngine.close();
		}
	});
});

it.each(["retry", "ignored"])("makes an application write visible only with its journal entry (%s)", async (mode) => {
	const db = await openNodeSqliteDatabase(":memory:");
	const worker = await SqliteDurableEngine.open(db, { ownsDb: true });
	const effects: string[] = [];
	let invocations = 0;
	try {
		await db.exec("CREATE TABLE entries (n INTEGER PRIMARY KEY)");
		if (mode === "ignored")
			await db.exec(`CREATE TRIGGER ignore_commit BEFORE INSERT ON tome_engine_journal
			WHEN NEW.status='ok' BEGIN SELECT RAISE(IGNORE); END;`);
		worker.register({
			workflows: [{ name: "save", run: (wf) => wf.step("insert", "insert", null) }],
			activities: {
				async insert(_, ctx) {
					if (mode === "retry") {
						const transaction = db.transaction.bind(db);
						db.transaction = async (callback) => {
							db.transaction = transaction;
							const conflict = new Error("serialization conflict");
							try {
								await transaction(async (tx) => {
									await callback(tx);
									throw conflict;
								});
							} catch (error) {
								if (error !== conflict) throw error;
							}
							return transaction(callback);
						};
					}
					return expectCapability(ctx, "commit").commit(async (tx) => {
						if (tx.kind !== "sqlite") throw new Error("Expected SQLite");
						const scope = useApplicationTransactionScope(tx.scope);
						const n = ++invocations;
						scope.afterCommit(() => effects.push(`publish ${n}`));
						scope.onRollback(() => effects.push(`discard ${n}`));
						await tx.sql.run("INSERT INTO entries VALUES (?)", n);
						return n;
					});
				},
			},
		});
		await worker.startRun({ runId: "r", workflow: "save", input: null });
		const result = await worker.waitForRun("r", AbortSignal.timeout(3000));
		if (mode === "retry") {
			expect(result).toEqual({ status: "completed", value: 2 });
			expect(effects).toEqual(["discard 1", "publish 2"]);
			expect(await db.all("SELECT n FROM entries")).toEqual([{ n: 2 }]);
		} else {
			expect(result).toMatchObject({
				status: "failed",
				error: { message: expect.stringContaining("journal entry") },
			});
			expect(effects).toEqual(["discard 1"]);
			expect(await db.all("SELECT n FROM entries")).toEqual([]);
		}
	} finally {
		await worker.close();
	}
});
