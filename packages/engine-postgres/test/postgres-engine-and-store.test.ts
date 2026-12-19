import { expectPresent } from "../../../test/expect-present.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { PGlite } from "@electric-sql/pglite";
import { createRuntime, defineAgent, defineExtension, defineTool } from "@tome/agent";
import { registerEngineConformance, registerStoreConformance } from "@tome/agent/conformance";
import { createModels, fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall, Type } from "@tome/ai";
import { useApplicationTransactionScope, type PostgresValue, type SignalValidator } from "@tome/core/engine";
import { describe, expect, it, vi } from "vitest";
import {
	fromPgPool,
	type PgLikePool,
	fromPglite,
	PostgresConversationStore,
	PostgresDurableEngine,
	postgresEngineFactory,
} from "../src/index.ts";

async function withDatabase<T>(fn: (db: ReturnType<typeof fromPglite>) => Promise<T>): Promise<T> {
	if (process.env.TOME_TEST_POSTGRES === "1") {
		if (!process.env.PGDATABASE) throw new Error("Specify a test database in PGDATABASE.");
		const { Pool }: { Pool: new (options: { options: string }) => PgLikePool } = createRequire(import.meta.url)("pg");
		const schema = `test_${randomUUID().replaceAll("-", "")}`;
		const pool = new Pool({ options: `-c search_path=${schema}` });
		const db = fromPgPool(pool, { ownsPool: true });
		try {
			await db.exec(`CREATE SCHEMA ${schema}`);
			try {
				return await fn(db);
			} finally {
				await db.exec(`DROP SCHEMA ${schema} CASCADE`);
			}
		} finally {
			await db.close();
		}
	}
	const pg = new PGlite();
	const db = fromPglite(pg, { persistent: true, ownsClient: true });
	try {
		return await fn(db);
	} finally {
		await db.close();
	}
}

it("refuses a mismatched or damaged document before returning stored content", async () => {
	await withDatabase(async (db) => {
		const store = await PostgresConversationStore.open(db);
		try {
			const identity = { scope: { kind: "session", sessionId: "room" }, name: "note", key: "" } as const;
			const record = {
				identity,
				sequence: 1,
				incarnation: 1,
				version: 1,
				history: "latest",
				forkPolicy: "current",
				retired: false,
				value: "hello",
			};
			const key = JSON.stringify(["session", "room", "note", ""]);
			await db.query(
				"INSERT INTO tome_store_documents(document_key,seq,scope_kind,scope_id,record_json) VALUES($1,1,'session','room',$2)",
				[key, JSON.stringify(record)],
			);
			await expect(store.documents.snapshot(identity)).resolves.toEqual(record);
			for (const change of [
				{ identity: { ...identity, name: "unrelated" } },
				{ version: 0 },
				{ sequence: -1 },
				{ retired: "false" },
				{ identity: { ...identity, scope: { kind: "other" } } },
			]) {
				await db.query("UPDATE tome_store_documents SET record_json=$1", [
					JSON.stringify({ ...record, ...change }),
				]);
				await expect(store.documents.snapshot(identity)).rejects.toThrow(/document/i);
				await expect(store.documents.scan()).rejects.toThrow(/document/i);
			}
		} finally {
			await store.close();
		}
	});
});

it("reads only the requested history and the page boundary", async () => {
	await withDatabase(async (db) => {
		const store = await PostgresConversationStore.open(db);
		try {
			const { id } = await store.createConversation();
			const entries = await store.appendEntries(id, [
				{ kind: "one" },
				{ kind: "two" },
				{ kind: "three" },
				{ kind: "four" },
			]);
			// An unreadable entry outside a requested range must not break a point read or cursor.
			await db.query("UPDATE tome_store_entries SET data_json = '{' WHERE id = $1", [expectPresent(entries[2]).id]);
			expect(await store.getEntry(id, expectPresent(entries[0]).id)).toEqual(entries[0]);
			expect(await store.latestEntryId(id)).toBe(expectPresent(entries[3]).id);
			expect((await store.scanEntries({ conversationId: id }, 2)).items).toEqual(entries.slice(0, 2));
			expect((await store.scanEntries({ conversationId: id, order: "descending" }, 1)).items).toEqual(
				entries.slice(3),
			);
			expect(await store.findLatestHeadMarker(id)).toBeUndefined();
			await expect(store.getEntry(id, expectPresent(entries[2]).id)).rejects.toThrow();
			const target = expectPresent(entries[2]).id;
			await db.query("UPDATE tome_store_entries SET data_json=NULL, model_json=$1 WHERE id=$2", [
				JSON.stringify([{ role: "assistant", content: 17 }]),
				target,
			]);
			await expect(store.getEntry(id, target)).rejects.toThrow(/messages/);
			await db.query("UPDATE tome_store_entries SET model_json='[]', edits_json=$1 WHERE id=$2", [
				JSON.stringify([{ action: "replace", target, messages: false }]),
				target,
			]);
			await expect(store.getEntry(id, target)).rejects.toThrow(/edits/);
			expect((await store.listConversations(0.8)).items).toEqual([]);
			expect((await store.scanEntries({ conversationId: id }, 1.5)).items).toEqual(entries.slice(0, 1));
		} finally {
			await store.close();
		}
	});
});

registerEngineConformance({ describe, it }, "PostgresDurableEngine conformance", async (use) => {
	await withDatabase(async (db) => {
		const engine = await PostgresDurableEngine.open(db, { pollIntervalMs: 15, leaseMs: 1_000 });
		try {
			await use(engine);
		} finally {
			await engine.close();
		}
	});
});

registerStoreConformance({ describe, it }, "PostgresConversationStore conformance", async (use) => {
	await withDatabase(async (db) => {
		const store = await PostgresConversationStore.open(db);
		try {
			await use(store);
		} finally {
			await store.close();
		}
	});
});

describe("PostgresDurableEngine & PostgresConversationStore", () => {
	it("prunes expired memos and keeps recent entries", async () => {
		await withDatabase(async (db) => {
			const store = await PostgresConversationStore.open(db);
			try {
				await store.putMemo("memo", { ok: true });
				await store.pruneMaintenanceData({ maxAgeMs: 60_000 });
				expect(await store.getMemo("memo")).toBeDefined();
				const pruned = await store.pruneMaintenanceData({ maxAgeMs: 0, now: Date.now() + 10_000 });
				expect(pruned.memosDeleted).toBe(1);
				expect(await store.getMemo("memo")).toBeUndefined();
			} finally {
				await store.close();
			}
		});
	});

	it("keeps task-owned conversations after cancellation and starts later work independently", async () => {
		await withDatabase(async (db) => {
			const engine = await PostgresDurableEngine.open(db, { pollIntervalMs: 10 });
			const store = await PostgresConversationStore.open(db);
			const runtime = createRuntime({
				models: createModels(),
				store,
				engine,
				ownsStore: true,
				ownsEngine: true,
				workflows: [
					{
						name: "review",
						async run(wf) {
							await wf.waitForSignal("go", [{ signal: "go", key: "r" }]);
							return null;
						},
					},
				],
			});
			try {
				await engine.startRun({ runId: "owner", workflow: "review", input: null });
				const chat = await runtime.createConversation({ ownerRunId: "owner", idempotencyKey: "one" });
				assert.equal(
					(await runtime.createConversation({ ownerRunId: "owner", idempotencyKey: "one" })).id,
					chat.id,
				);
				assert.deepEqual(
					(await runtime.listOwnedConversations("owner")).items.map((row) => row.id),
					[chat.id],
				);
				await engine.startRunForOwner("owner", { runId: "child", workflow: "review", input: null });
				assert.equal((await engine.getRunRecord("child"))?.parentRunId, "owner");
				await expect.poll(async () => (await engine.getRunRecord("owner"))?.status).toBe("suspended");
				const waits = async () =>
					(await db.query("SELECT step_key FROM tome_engine_signal_waits WHERE run_id = $1", ["owner"])).rows;
				expect(await waits()).toHaveLength(1);
				await engine.cancelRun("owner", "stop");
				assert.equal((await engine.waitForRun("child", AbortSignal.timeout(5000))).status, "cancelled");
				await engine.waitForRun("owner", AbortSignal.timeout(5000));
				expect(await waits()).toHaveLength(0);
				await assert.rejects(runtime.createConversation({ ownerRunId: "owner" }), /inactive/);
				await engine.startRunForOwner("owner", { runId: "late", workflow: "review", input: null });
				assert.equal((await engine.getRunRecord("late"))?.parentRunId, undefined);
				assert.equal((await store.getConversation(chat.id))?.ownerRunId, "owner");
			} finally {
				await runtime.close();
			}
		});
	});

	it("distributes runs across two worker instances sharing PostgreSQL via FOR UPDATE SKIP LOCKED", async () => {
		await withDatabase(async (db) => {
			const handledBy: Record<string, string> = {};
			const executions: string[] = [];
			const makeWf = (workerName: string) => ({
				workflows: [
					{
						name: "work.item",
						async run(
							wf: Parameters<Parameters<PostgresDurableEngine["register"]>[0]["workflows"][number]["run"]>[0],
							input: { id: string },
						) {
							return wf.step("exec", "exec", input.id);
						},
					},
				],
				activities: {
					exec: async (id: string) => {
						await new Promise((r) => setTimeout(r, 15));
						executions.push(id);
						handledBy[id] = workerName;
						return `${workerName}:${id}`;
					},
				},
			});

			const workerA = await PostgresDurableEngine.open(db, {
				workerId: "worker-a",
				concurrency: 1,
				pollIntervalMs: 15,
			});
			const workerB = await PostgresDurableEngine.open(db, {
				workerId: "worker-b",
				concurrency: 1,
				pollIntervalMs: 15,
			});
			try {
				workerA.register(makeWf("worker-a"));
				workerB.register(makeWf("worker-b"));

				const runIds = ["job-1", "job-2", "job-3", "job-4"];
				for (const id of runIds) {
					await workerA.startRun({ runId: id, workflow: "work.item", input: { id } });
				}

				const outcomes = await Promise.all(
					runIds.map((id) => workerB.waitForRun<string>(id, AbortSignal.timeout(5_000))),
				);
				for (const out of outcomes) {
					assert.equal(out.status, "completed");
				}
				assert.equal(Object.keys(handledBy).length, 4);
				assert.deepEqual(executions.sort(), runIds);
			} finally {
				await workerA.close();
				await workerB.close();
			}
		});
	});

	it("still runs cancellation cleanup after repeated cancellation of a requeued first wait", async () => {
		await withDatabase(async (db) => {
			let cleaned = 0;
			const startWorker = async () => {
				const engine = await PostgresDurableEngine.open(db, { pollIntervalMs: 10 });
				engine.register({
					workflows: [
						{
							name: "blocked",
							async run(ctx) {
								try {
									await ctx.waitForSignal("first", [{ signal: "continue", key: "key" }]);
									return null;
								} finally {
									if (ctx.signal.aborted) cleaned++;
								}
							},
						},
					],
					activities: {},
				});
				return engine;
			};
			const runId = "first-wait";
			const first = await startWorker();
			try {
				await first.startRun({ runId, workflow: "blocked", input: null });
				await expect.poll(async () => (await first.getRunRecord(runId))?.status).toBe("suspended");
			} finally {
				await first.close();
			}
			const client = await PostgresDurableEngine.open(db, { worker: false });
			try {
				await client.cancelRun(runId);
				await client.cancelRun(runId);
			} finally {
				await client.close();
			}
			const next = await startWorker();
			try {
				expect((await next.waitForRun(runId, AbortSignal.timeout(3000))).status).toBe("cancelled");
				expect(cleaned).toBe(1);
			} finally {
				await next.close();
			}
		});
	});

	it("detaches a cancelled observer and rejects remaining observers if the run disappears", async () => {
		await withDatabase(async (db) => {
			const engine = await PostgresDurableEngine.open(db, { worker: false, notifyChannel: false });
			try {
				engine.register({ workflows: [{ name: "hold", run: async () => null }], activities: {} });
				await engine.startRun({ workflow: "hold", runId: "held", input: null });
				const reads = vi.spyOn(engine, "getRun");
				const view = new AbortController();
				const first = engine.waitForRun("held", view.signal);
				const second = engine.waitForRun("held", AbortSignal.timeout(5000));
				const missing = expect(second).rejects.toThrow("Unknown run: held");
				await expect.poll(() => reads.mock.calls.length).toBe(4);
				view.abort(new Error("observer left"));
				await expect(first).rejects.toThrow("observer left");
				expect((await engine.getRunRecord("held"))?.status).toBe("queued");
				await db.query("DELETE FROM tome_engine_runs WHERE run_id = $1", ["held"]);
				await engine.drive();
				await missing;
			} finally {
				await engine.close();
			}
		});
	});

	it("does not park new waiters after shutdown or consume a queued run", async () => {
		await withDatabase(async (db) => {
			const engine = await PostgresDurableEngine.open(db, { worker: false });
			const runId = "still-queued";
			const definitions = {
				workflows: [
					{
						name: "job",
						async run() {
							return "recovered";
						},
					},
				],
				activities: {},
			};
			engine.register(definitions);
			await engine.startRun({ runId, workflow: "job", input: null });
			await engine.close();
			await expect(engine.waitForRun(runId, AbortSignal.timeout(300))).rejects.toThrow(/closed/i);
			const next = await PostgresDurableEngine.open(db, { pollIntervalMs: 15 });
			try {
				next.register(definitions);
				await expect(next.waitForRun(runId, AbortSignal.timeout(3000))).resolves.toEqual({
					status: "completed",
					value: "recovered",
				});
			} finally {
				await next.close();
			}
		});
	});

	it("fires durable recurring schedules with overlap and maxRuns policies", async () => {
		await withDatabase(async (db) => {
			let clock = Date.UTC(2026, 0, 1, 0, 0, 0);
			const runs: number[] = [];
			const engine = await PostgresDurableEngine.open(db, {
				now: () => clock,
				pollIntervalMs: 15,
			});
			try {
				engine.register({
					workflows: [
						{
							name: "scheduled.tick",
							async run(wf, input: { n: number }) {
								return wf.step("tick", "tick", input.n);
							},
						},
					],
					activities: {
						tick: async (n: number) => {
							runs.push(n);
							return runs.length;
						},
					},
				});

				const sched = await engine.createSchedule({
					scheduleId: "every-min",
					spec: { kind: "interval", everyMs: 60_000 },
					workflow: "scheduled.tick",
					input: { n: 7 },
					maxRuns: 2,
				});
				assert.equal(sched.nextRunAt, clock + 60_000);

				clock += 60_000;
				await engine.drive();
				const firstRunId = `sched:every-min:${clock}`;
				await engine.waitForRun(firstRunId, AbortSignal.timeout(3_000));
				assert.deepEqual(runs, [7]);

				clock += 60_000;
				await engine.drive();
				const secondRunId = `sched:every-min:${clock}`;
				await engine.waitForRun(secondRunId, AbortSignal.timeout(3_000));
				assert.deepEqual(runs, [7, 7]);

				const after = await engine.getSchedule("every-min");
				assert.equal(after?.paused, true);
				assert.equal(after?.runCount, 2);
				assert.equal(after?.nextRunAt, undefined);
			} finally {
				await engine.close();
			}
		});
	});

	it("validates transforming signals once and runs AgentRuntime with durable streaming progress on PostgreSQL", async () => {
		await withDatabase(async (db) => {
			const engine = await postgresEngineFactory.create({ db, pollIntervalMs: 15 });
			const store = await PostgresConversationStore.open(db);
			const scripted = fauxProvider();
			scripted.setResponses([fauxAssistantMessage([fauxText("PostgreSQL agent reply!")])]);
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();

			const runtime = createRuntime({
				models,
				engine,
				store,
				ownsEngine: false,
				ownsStore: false,
			});

			try {
				const incSignal: SignalValidator<number> = {
					name: "inc",
					parse(raw) {
						if (typeof raw !== "number") throw new Error("expected number");
						return raw + 1;
					},
				};
				const wf = {
					name: "sig.once",
					signals: [incSignal],
					async run(
						wfCtx: Parameters<Parameters<PostgresDurableEngine["register"]>[0]["workflows"][number]["run"]>[0],
					) {
						const wake = await wfCtx.waitForSignal<number>("w", [{ signal: "inc", key: "k" }]);
						return wake.kind === "signal" ? wake.value : -1;
					},
				};
				engine.register({ workflows: [wf], activities: {} });
				await engine.startRun({ runId: "sig-once-1", workflow: "sig.once", input: null });
				const send = { runId: "sig-once-1", signal: "inc", key: "k", payload: 21 };
				for (const validator of [
					{ ...incSignal, name: "unrelated" },
					{ ...incSignal, version: 2 },
				]) {
					await expect(engine.sendSignal({ ...send, validator })).rejects.toMatchObject({
						name: "SignalValidationError",
						signal: "inc",
						key: "k",
					});
				}
				const substitute = vi.fn(() => 91);

				assert.equal(
					await engine.sendSignal({ ...send, validator: { ...incSignal, parse: substitute } }),
					"delivered",
				);
				assert.deepEqual(await engine.waitForRun("sig-once-1", AbortSignal.timeout(3_000)), {
					status: "completed",
					value: 22,
				});

				expect(substitute).not.toHaveBeenCalled();

				const agent = defineAgent({
					name: "pg-agent",
					model: { provider: model.provider, modelId: model.id },
				});
				const result = await runtime.run(agent, "hello postgres");
				assert.equal(result.submission.status, "done");
				const conv = await store.getConversation(result.conversation.id);
				assert.notEqual(conv, undefined);

				await store.putProgress(result.conversation.id, "run-live-1", "model:1", {
					kind: "model",
					stepKey: "turn:1:model",
					attempt: 1,
					message: fauxAssistantMessage([fauxText("streaming partial...")]),
				});
				const prog = await store.getProgress(result.conversation.id, "run-live-1", "model:1");
				assert.equal(prog?.payload.kind, "model");
				assert.equal(
					prog?.payload.kind === "model" && prog.payload.message.content[0]?.type === "text"
						? prog.payload.message.content[0].text
						: "",
					"streaming partial...",
				);
				assert.equal((await store.listProgress(result.conversation.id)).length, 1);
				await store.deleteProgress(result.conversation.id, "run-live-1");
				assert.equal((await store.listProgress(result.conversation.id)).length, 0);
			} finally {
				await runtime.close();
				await store.close();
				await engine.close();
			}
		});
	});

	it("suspends and resumes parked AgentRuntime turns without throwing into workflow catch blocks", async () => {
		await withDatabase(async (db) => {
			const engine = await PostgresDurableEngine.open(db, { pollIntervalMs: 15 });
			const store = await PostgresConversationStore.open(db);
			const parked = Promise.withResolvers<string>();

			const gatedTool = defineTool({
				name: "need_approval",
				description: "Parks until approved",
				parameters: Type.Object({ action: Type.String() }),
				replay: "safe",
				async execute(params, api) {
					if (!api.wake) return { kind: "sleep", signals: [{ signal: "approve", key: params.action }] };
					return { output: [{ type: "text", text: `approved:${params.action}` }] };
				},
			});

			const scripted = fauxProvider();
			scripted.setResponses([
				fauxAssistantMessage([fauxToolCall("need_approval", { action: "deploy" }, { id: "call-1" })], {
					stopReason: "toolUse",
				}),
				fauxAssistantMessage([fauxText("Deploy completed after approval.")]),
			]);
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();

			const runtime = createRuntime({
				models,
				engine,
				store,
				ownsEngine: false,
				ownsStore: false,
				extensions: [defineExtension({ name: "gate", tools: [gatedTool] })],
			});
			runtime.subscribe((event) => {
				if (event.type === "tool_parked") parked.resolve(event.runId);
			});

			try {
				const conv = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id } },
				});
				const handle = await conv.submit({ type: "input", content: "Deploy now" });
				const runId = await parked.promise;
				assert.equal(await runtime.sendSignal(runId, "approve", "deploy", { ok: true }), "delivered");
				const settled = await handle.wait();
				assert.equal(settled.status, "done");
			} finally {
				await runtime.close();
				await store.close();
				await engine.close();
			}
		});
	});
});

it("drains on success, cancels children on failure, and honors cancellation during completion", async () => {
	await withDatabase(async (db) => {
		const engine = await PostgresDurableEngine.open(db, { pollIntervalMs: 5, concurrency: 4 });
		const timeout = () => AbortSignal.timeout(3000);
		engine.register({
			workflows: [
				{
					name: "parent",
					async run(wf, input) {
						await wf.startChild("child", { workflow: "child", runId: `${wf.runId}-child`, input: null });
						if (input === "fail") throw new Error("parent failed");
						return "done";
					},
				},
				{
					name: "child",
					async run(wf) {
						await wf.waitForSignal("gate", [{ signal: "release", key: "k" }]);
						return "released";
					},
				},
			],
			activities: {},
		});
		try {
			for (const id of ["finish", "stop", "fail"]) {
				await engine.startRun({ workflow: "parent", runId: id, input: id });
				if (id !== "fail") {
					const signal = timeout();
					while ((await engine.getRunRecord(id))?.status !== "completing") {
						signal.throwIfAborted();
						await new Promise((resolve) => setTimeout(resolve, 5));
					}
					if (id === "finish")
						await engine.sendSignal({ runId: `${id}-child`, signal: "release", key: "k", payload: null });
					else await engine.cancelRun(id, "stop requested");
				}
				const result = await engine.waitForRun(id, timeout());
				if (id === "finish") assert.deepEqual(result, { status: "completed", value: "done" });
				else if (id === "stop") assert.deepEqual(result, { status: "cancelled", reason: "stop requested" });
				else assert.equal(result.status, "failed");
				assert.equal(
					(await engine.waitForRun(`${id}-child`, timeout())).status,
					id === "finish" ? "completed" : "cancelled",
				);
			}
		} finally {
			await engine.close();
		}
	});
});

if (process.env.TOME_TEST_POSTGRES === "1") {
	it("does not miss a child finishing between waiter registration and suspension", async () => {
		await withDatabase(async (db) => {
			const finishing = Promise.withResolvers<number>();
			const commit = Promise.withResolvers<void>();
			let terminal: object | undefined;
			const transact = db.transaction.bind(db);
			db.transaction = (work) =>
				transact(async (tx) => {
					const result = await work(tx);
					// Hold the child's commit after its wakeups have already run.
					if (tx === terminal) {
						finishing.resolve(
							expectPresent((await tx.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]).pid,
						);
						await commit.promise;
					}
					return result;
				});
			const engine = await PostgresDurableEngine.open(db, {
				pollIntervalMs: 10,
				terminalParticipants: [
					{
						beforeTerminal({ runId }, scope) {
							if (runId === "child" && scope.kind === "postgres") terminal = scope.sql;
						},
					},
				],
			});
			engine.register({
				workflows: [
					{
						name: "child",
						async run() {
							return "ready";
						},
					},
					{
						name: "parent",
						async run(wf) {
							const child = await wf.startChild("start", { runId: "child", workflow: "child", input: null });
							await finishing.promise;
							return (await child.result()).status;
						},
					},
				],
				activities: {},
			});
			try {
				await engine.startRun({ runId: "parent", workflow: "parent", input: null });
				const pid = await finishing.promise;
				const deadline = AbortSignal.timeout(2000);
				while ((await engine.getRunRecord("parent"))?.status !== "suspended") {
					deadline.throwIfAborted();
					if (
						(await db.query("SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))", [pid])).rows
							.length
					)
						break;
					await new Promise((resolve) => setTimeout(resolve, 5));
				}
				commit.resolve();
				expect(await engine.waitForRun("parent", deadline)).toEqual({ status: "completed", value: "completed" });
			} finally {
				commit.resolve();
				await engine.close();
			}
		});
	});
}

it("re-evaluates child selection after the failed child and parent are requeued", async () => {
	await withDatabase(async (db) => {
		const engine = await PostgresDurableEngine.open(db, { pollIntervalMs: 10 });
		let attempts = 0;
		engine.register({
			workflows: [
				{
					name: "read",
					async run() {
						if (++attempts === 1) throw new Error("transient read failure");
						return "retried";
					},
				},
				{
					name: "report",
					async run(wf) {
						if (!wf.waitForAnyChild) throw new Error("Child selection unavailable");
						const { outcome } = await wf.waitForAnyChild("selection", ["file"]);
						if (outcome.status !== "completed") throw new Error("read failed");
						return outcome.value;
					},
				},
			],
			activities: {},
		});
		const wait = (id: string) => engine.waitForRun(id, AbortSignal.timeout(4000));
		try {
			await engine.startRun({ workflow: "read", runId: "file", input: null });
			expect((await wait("file")).status).toBe("failed");
			await engine.startRun({ workflow: "report", runId: "report", input: null });
			expect((await wait("report")).status).toBe("failed");
			expect(await engine.requeueFailedRun("file")).toBe(true);
			expect((await wait("file")).status).toBe("completed");
			expect(await engine.requeueFailedRun("report")).toBe(true);
			expect(await wait("report")).toEqual({ status: "completed", value: "retried" });
			expect(await engine.requeueFailedRun("report")).toBe(false);
			expect(attempts).toBe(2);
		} finally {
			await engine.close();
		}
	});
});

it("rejects an empty child selection instead of suspending a run without a wake source", async () => {
	await withDatabase(async (db) => {
		const engine = await PostgresDurableEngine.open(db, { pollIntervalMs: 10 });
		engine.register({
			workflows: [
				{
					name: "empty",
					async run(wf) {
						if (!wf.waitForAnyChild) throw new Error("Child selection unavailable");
						await wf.waitForAnyChild("empty", []);
						return null;
					},
				},
			],
			activities: {},
		});
		try {
			await engine.startRun({ workflow: "empty", runId: "empty", input: null });
			await expect.poll(async () => (await engine.getRunRecord("empty"))?.status).toMatch(/^(failed|suspended)$/);
			expect(await engine.getRun("empty")).toMatchObject({
				status: "failed",
				error: { message: expect.stringContaining("at least one run") },
			});
		} finally {
			await engine.close();
		}
	});
});

it("recovers expired leases, fails on the restart limit and grants a fresh budget on manual retry", async () => {
	await withDatabase(async (db) => {
		const engine = await PostgresDurableEngine.open(db, { worker: false, maxReclaims: 1, now: () => 100 });
		const runId = "expired";
		engine.register({
			workflows: [
				{
					name: "job",
					async run() {
						return "done";
					},
				},
			],
			activities: {},
		});
		try {
			await engine.startRun({ workflow: "job", runId, input: null });
			const claim = (expiry: number) =>
				db.query(
					"UPDATE tome_engine_runs SET status='running',lease_owner='gone',lease_expires_at=$1 WHERE run_id=$2",
					[expiry, runId],
				);
			await claim(101);
			expect(await engine.recover()).toBe(0);
			await claim(100);
			expect(await engine.recover()).toBe(1);
			expect(await engine.getRunRecord(runId)).toMatchObject({ status: "queued", reclaimCount: 1 });
			await claim(99);
			expect(await engine.recover()).toBe(1);
			expect(await engine.getRun(runId)).toMatchObject({ status: "failed", error: { code: "RESTART_LIMIT" } });
			expect(await engine.requeueFailedRun(runId, { resetJournal: true })).toBe(true);
			expect(await engine.getRunRecord(runId)).toMatchObject({ status: "queued", reclaimCount: 0 });
			const signal = new AbortController();
			const waiter = engine.waitForRun(runId, signal.signal);
			await engine.drive();
			signal.abort(new Error("close view"));
			await expect(waiter).rejects.toThrow("close view");
			expect((await engine.getRunRecord(runId))?.status).toBe("queued");
		} finally {
			await engine.close();
		}
	});
});

it("rejects non-finite worker settings before accepting work", async () => {
	await withDatabase(async (db) => {
		for (const key of ["leaseMs", "concurrency", "pollIntervalMs"] as const) {
			for (const value of [NaN, Infinity, -Infinity]) {
				await expect(
					PostgresDurableEngine.open(db, { [key]: value, worker: false, notifyChannel: false }),
				).rejects.toThrow(key);
			}
		}
		await expect(PostgresDurableEngine.open(db, { defaultStepTimeoutMs: -1 })).rejects.toThrow(RangeError);
	});
});

it("preserves an earlier abort when a second client withdraws queued inputs during commit", async () => {
	await withDatabase(async (db) => {
		const store = await PostgresConversationStore.open(db);
		try {
			const { id } = await store.createConversation();
			const other = await store.createConversation();
			const admit = (requestId: string) =>
				store.admitSubmission(
					id,
					{ type: "input", content: requestId, requestId },
					{ now: 1, runIdFactory: () => requestId },
				);
			const active = await admit("active");
			const queued = await admit("pending");
			const following = await admit("following");
			const key = queued.submission.id;
			expect(await store.abortSubmission(active.submission.id)).toBe("already_placed");
			expect(await store.abortSubmission(key, { conversationId: other.id })).toBe("not_found");
			const withdraw = () => store.withdrawQueuedSubmissions(id, "failed");
			let concurrent: ReturnType<typeof withdraw> | undefined;
			await store.transaction(async (tx) => {
				expect(await tx.store.abortSubmission(key)).toBe("aborted");
				if (process.env.TOME_TEST_POSTGRES !== "1") return;
				const scope = useApplicationTransactionScope(tx.scope);
				assert(scope.kind === "postgres");
				const [session] = (await scope.sql.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows;
				assert(session);
				concurrent = withdraw();
				await expect
					.poll(
						async () =>
							(
								await db.query("SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))", [
									session.pid,
								])
							).rows.length,
					)
					.toBeGreaterThan(0);
			});
			const withdrawn = await (concurrent ?? withdraw());
			expect(withdrawn.map((row) => row.id)).toEqual([following.submission.id]);
			expect((await store.getSubmission(key))?.settlement).toEqual({ status: "unanswered", reason: "aborted" });
			expect(await store.abortSubmission(key)).toBe("settled");
			expect(await withdraw()).toEqual([]);
			expect((await admit("pending")).duplicate).toBe(true);
		} finally {
			await store.close();
		}
	});
});

it("upgrades queued inputs on claim and settles only the runs that cannot migrate", async () => {
	await withDatabase(async (db) => {
		const queue = await PostgresDurableEngine.open(db, { worker: false });
		try {
			queue.register({
				workflows: ["batch", "removed"].map((name) => ({ name, version: 1, run: async () => null })),
				activities: {},
			});
			for (const runId of ["good", "broken", "removed"]) {
				await queue.startRun({ runId, workflow: runId === "removed" ? "removed" : "batch", input: runId });
			}
		} finally {
			await queue.close();
		}
		const engine = await PostgresDurableEngine.open(db, { pollIntervalMs: 10, missingCodePolicy: "fail" });
		try {
			engine.register({
				workflows: [
					{
						name: "batch",
						version: 2,
						migrate({ input, fromVersion, toVersion }) {
							if (input === "broken") throw new Error("invalid source");
							return { input: { key: input, fromVersion, toVersion } };
						},
						async run(_wf, input) {
							return input;
						},
					},
					{ name: "removed", version: 2, run: async () => "wrong version" },
				],
				activities: {},
			});
			const [valid, broken, unavailable] = await Promise.all(
				["good", "broken", "removed"].map((id) => engine.waitForRun(id, AbortSignal.timeout(4000))),
			);
			expect(valid).toEqual({ status: "completed", value: { key: "good", fromVersion: 1, toVersion: 2 } });
			expect(broken).toMatchObject({
				status: "failed",
				error: { code: "WORKFLOW_MIGRATION_FAILED", message: expect.stringContaining("invalid source") },
			});
			expect(unavailable).toMatchObject({ status: "failed", error: { code: "WORKFLOW_VERSION_MISMATCH" } });
			for (const [id, outcome] of [
				["good", valid],
				["broken", broken],
				["removed", unavailable],
			] as const) {
				expect((await engine.getRunRecord(id))?.outcome).toEqual(outcome);
			}
		} finally {
			await engine.close();
		}
	});
});

it("reads state at a fork boundary and records state and tool usage idempotently", async () => {
	await withDatabase(async (db) => {
		const store = await PostgresConversationStore.open(db);
		try {
			const { id } = await store.createConversation();
			await store.putState(id, "name", "before", { forkPolicy: "asOf" });
			await store.putState(id, "scratch", "private", { forkPolicy: "initial" });
			const [first] = await store.appendEntries(id, [{ kind: "test.note", data: {} }]);
			assert(first);
			await store.putState(id, "name", "after", { forkPolicy: "asOf" });
			const [later] = await store.appendEntries(id, [{ kind: "test.note", data: {} }]);
			assert(later);
			const fork = await store.forkConversation(id, first.id);
			const at = { atEntryId: first.id };
			expect(await store.getState(fork.id, "name", at)).toBe("before");
			expect(await store.getState(fork.id, "scratch", at)).toBeUndefined();
			expect(await store.getState(fork.id, "missing", at)).toBeUndefined();
			await expect(store.getState(fork.id, "name", { atEntryId: later.id })).rejects.toThrow();
			expect(await store.scanEntries({ conversationId: fork.id }, 0)).toEqual({ items: [] });
			expect(await store.listStateNamespaces(id)).toEqual(["name", "scratch"]);
			let commits = 0;
			const source = store.observationSource((view) => view.getState(id, "name"));
			const stop = source.subscribe?.(() => {
				commits++;
			});
			const change = () =>
				store.updateState<string>(id, "name", (value) => `${value}!`, { idempotencyKey: "change" });
			expect(await change()).toBe("after!");
			expect(commits).toBeGreaterThan(0);
			stop?.();
			const count = commits;
			expect(await change()).toBe("after!");
			const noop = () => store.updateState(id, "missing", () => undefined, { idempotencyKey: "noop" });
			expect(await noop()).toBeUndefined();
			expect(await noop()).toBeUndefined();
			const sample = {
				input: 1,
				output: 2,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 3,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			};
			for (const key of ["first", "first", "next"])
				await store.recordUsage(id, "tools", "read", sample, { idempotencyKey: key });
			expect((await store.getUsage(id)).tools.read?.totalTokens).toBe(6);
			expect(commits).toBe(count);
			const stale = {
				runId: "old",
				at: "postTools",
				now: 10,
				steeringMode: "all",
				followUpMode: "all",
				idempotencyKey: "stale",
			} as const;
			expect((await store.drainBoundary(id, stale)).placed).toEqual([]);
			expect((await store.drainBoundary(id, stale)).placed).toEqual([]);
		} finally {
			await store.close();
		}
	});
});

it("does not start an activity after cancellation during retry lookup", async () => {
	await withDatabase(async (db) => {
		const reading = Promise.withResolvers<void>();
		const resume = Promise.withResolvers<void>();
		const stopped = Promise.withResolvers<void>();
		const query = db.query.bind(db);
		const gate = vi
			.spyOn(db, "query")
			.mockImplementation(async <T extends object>(sql: string, args?: readonly PostgresValue[]) => {
				const result = await query<T>(sql, args);
				if (sql.includes("SELECT attempts, next_retry_at FROM")) {
					reading.resolve();
					await resume.promise;
				}
				return result;
			});
		const engine = await PostgresDurableEngine.open(db, { pollIntervalMs: 20 });
		const deliver = vi.fn(async () => "sent");
		try {
			engine.register({
				workflows: [
					{
						name: "send",
						async run(wf) {
							wf.signal.addEventListener("abort", () => stopped.resolve(), { once: true });
							return wf.step("send", "deliver", null);
						},
					},
				],
				activities: { deliver },
			});
			await engine.startRun({ runId: "one", workflow: "send", input: null });
			await reading.promise;
			const cancelled = engine.cancelRun("one", "withdrawn");
			await stopped.promise;
			resume.resolve();
			await cancelled;
			expect(await engine.waitForRun("one")).toEqual({ status: "cancelled", reason: "withdrawn" });
			expect(deliver).not.toHaveBeenCalled();
		} finally {
			resume.resolve();
			gate.mockRestore();
			await engine.close();
		}
	});
});

it("does not commit a workflow fallback after a failed retry-state lookup", async () => {
	await withDatabase(async (db) => {
		const errors: unknown[] = [];
		const engine = await PostgresDurableEngine.open(db, {
			leaseMs: 500,
			pollIntervalMs: 20,
			onError: (e) => errors.push(e),
		});
		const query = db.query.bind(db);
		const failure = new Error("storage offline");
		let injected = false;
		const spy = vi
			.spyOn(db, "query")
			.mockImplementation(async <T extends object>(sql: string, args?: readonly PostgresValue[]) => {
				if (!injected && sql.includes("SELECT attempts, next_retry_at FROM")) {
					injected = true;
					throw failure;
				}
				return query<T>(sql, args);
			});
		try {
			const work = vi.fn(async () => "delivered");
			engine.register({
				workflows: [{ name: "recover", run: (wf) => wf.step("send", "work", null).catch(() => "fallback") }],
				activities: { work },
			});
			await engine.startRun({ runId: "r", workflow: "recover", input: null });
			const result = await engine.waitForRun("r", AbortSignal.timeout(3000));
			expect(injected).toBe(true);
			expect(result).toEqual({ status: "completed", value: "delivered" });
			expect(work).toHaveBeenCalledTimes(1);
			expect(errors).toContain(failure);
		} finally {
			spy.mockRestore();
			await engine.close();
		}
	});
});

it.each(["journal", "step_attempts"])(
	"recovers from an interrupted %s insert without committing a fallback",
	async (table) => {
		await withDatabase(async (db) => {
			const errors: unknown[] = [];
			const engine = await PostgresDurableEngine.open(db, {
				leaseMs: 500,
				pollIntervalMs: 20,
				onError: (e) => errors.push(e),
			});
			try {
				// Sequence advances survive rollback. Reject one insert in the actual database.
				await db.exec(
					`CREATE SEQUENCE writes; ALTER TABLE tome_engine_${table} ADD CONSTRAINT first_write CHECK(nextval('writes') > 1)`,
				);
				let attempts = 0;
				engine.register({
					workflows: [
						{
							name: "recover",
							async run(wf) {
								try {
									return await wf.step("read", "load", null, { retry: { maxAttempts: 2, initialDelayMs: 1 } });
								} catch {
									return "fallback";
								}
							},
						},
					],
					activities: {
						async load() {
							if (++attempts === 1 && table === "step_attempts") throw new Error("retry");
							return "loaded";
						},
					},
				});
				await engine.startRun({ runId: "r", workflow: "recover", input: null });
				const result = await engine.waitForRun("r", AbortSignal.timeout(3500));
				expect(result).toEqual({ status: "completed", value: "loaded" });
				expect(attempts).toBe(2);
				expect(errors.map(String).join(" ")).toContain("first_write");
			} finally {
				await engine.close();
			}
		});
	},
);
