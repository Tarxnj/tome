import { checkInvalidOutput, outcomes } from "../../../test/workflow-results.ts";
import { checkCheckpointFailure, reviewTask } from "../../../test/checkpoint-failure.ts";
import { checkRunSnapshot, starts, snapshotDefinitions } from "../../../test/run-snapshots.ts";
import { expectCapability, expectPresent } from "../../../test/expect-present.ts";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import assert from "node:assert/strict";
import { createRuntime, defineAgent, defineSignal, readTaskGraph } from "@tome/agent";
import { createModels, fauxAssistantMessage, fauxProvider, fauxText, Type } from "@tome/ai";
import type { ActivityMap, EngineJsonValue, WorkflowDefinition } from "@tome/core/engine";
import { describe, it } from "vitest";
import {
	CloudflareWorkflowsEngine,
	openCloudflareOwnership,
	cloudflareWorkflowsEngineFactory,
	createCloudflareWorkflowHandler,
	encodeCloudflareEventType,
	type CloudflareInstanceStatus,
	type CloudflareWorkflowBinding,
	type CloudflareWorkflowEvent,
	type CloudflareWorkflowInstance,
	type CloudflareWorkflowPayload,
	type CloudflareWorkflowStep,
	type CloudflareWorkflowStepConfig,
} from "../src/index.ts";

function createCloudflareWorkflowSimulator(
	createHandler: (
		binding: CloudflareWorkflowBinding<CloudflareWorkflowPayload>,
	) => (
		event: CloudflareWorkflowEvent<CloudflareWorkflowPayload>,
		step: CloudflareWorkflowStep,
	) => Promise<EngineJsonValue>,
) {
	type StoredEvent = { readonly type: string; readonly payload: string; readonly timestamp: Date; consumed: boolean };
	type Waiter = {
		readonly type: string;
		readonly resolve: (ev: { readonly payload: string; readonly timestamp: Date; readonly type: string }) => void;
		readonly reject: (err: Error) => void;
		timer?: ReturnType<typeof setTimeout>;
	};
	type SimInstance = {
		readonly id: string;
		readonly params: CloudflareWorkflowPayload;
		readonly cache: Map<string, string>;
		readonly failures: Map<string, unknown>;
		readonly events: StoredEvent[];
		readonly waiters: Set<Waiter>;
		status: CloudflareInstanceStatus;
		terminated: boolean;
		replays: number;
	};

	const instances = new Map<string, SimInstance>();

	const runInstance = async (inst: SimInstance): Promise<void> => {
		inst.replays++;
		inst.status = { status: "running" };
		const step: CloudflareWorkflowStep = {
			async do(
				name: string,
				configOrCallback: CloudflareWorkflowStepConfig | (() => Promise<string>),
				maybeCallback?: () => Promise<string>,
			): Promise<string> {
				if (inst.terminated) throw new Error("Workflow terminated");
				if (inst.failures.has(name)) throw inst.failures.get(name);
				const hit = inst.cache.get(name);
				if (hit !== undefined) return hit;
				const config = typeof configOrCallback === "function" ? undefined : configOrCallback;
				const callback = typeof configOrCallback === "function" ? configOrCallback : expectPresent(maybeCallback);
				const maxAttempts = 1 + (config?.retries?.limit ?? 0);
				let lastError: unknown;
				for (let attempt = 1; attempt <= maxAttempts; attempt++) {
					try {
						const out = await callback();
						if (inst.terminated) throw new Error("Workflow terminated");
						inst.cache.set(name, out);
						return out;
					} catch (err) {
						lastError = err;
						if (attempt < maxAttempts) {
							await new Promise((r) => setTimeout(r, Math.min(20, config?.retries?.delay ?? 5)));
						}
					}
				}
				inst.failures.set(name, lastError);
				throw lastError;
			},
			async sleep(name: string, duration: number): Promise<void> {
				if (inst.cache.has(`sleep:${name}`)) return;
				await new Promise((r) => setTimeout(r, Math.min(30, Math.max(1, duration))));
				inst.cache.set(`sleep:${name}`, "1");
			},
			async sleepUntil(name: string, timestamp: Date | number): Promise<void> {
				if (inst.cache.has(`sleepUntil:${name}`)) return;
				const target = timestamp instanceof Date ? timestamp.getTime() : timestamp;
				const waitMs = Math.max(0, target - Date.now());
				if (waitMs > 0) await new Promise((r) => setTimeout(r, Math.min(50, waitMs)));
				inst.cache.set(`sleepUntil:${name}`, "1");
			},
			async waitForEvent(name: string, options: { readonly type: string; readonly timeout?: number }) {
				const cacheKey = `event:${name}`;
				const cached = inst.cache.get(cacheKey);
				if (cached !== undefined) {
					const parsed = JSON.parse(cached) as { payload: string; timestamp: string; type: string };
					return { payload: parsed.payload, timestamp: new Date(parsed.timestamp), type: parsed.type };
				}
				const buffered = inst.events.find((e) => !e.consumed && e.type === options.type);
				if (buffered) {
					buffered.consumed = true;
					const ev = { payload: buffered.payload, timestamp: buffered.timestamp, type: buffered.type };
					inst.cache.set(cacheKey, JSON.stringify({ ...ev, timestamp: ev.timestamp.toISOString() }));
					return ev;
				}
				return new Promise((resolve, reject) => {
					const waiter: Waiter = {
						type: options.type,
						resolve(ev) {
							if (waiter.timer) clearTimeout(waiter.timer);
							inst.waiters.delete(waiter);
							inst.cache.set(cacheKey, JSON.stringify({ ...ev, timestamp: ev.timestamp.toISOString() }));
							resolve(ev);
						},
						reject(err) {
							if (waiter.timer) clearTimeout(waiter.timer);
							inst.waiters.delete(waiter);
							reject(err);
						},
					};
					if (options.timeout !== undefined) {
						waiter.timer = setTimeout(
							() => {
								waiter.reject(new Error(`waitForEvent "${name}" timed out`));
							},
							Math.min(80, Math.max(1, options.timeout)),
						);
					}
					inst.waiters.add(waiter);
				});
			},
		};

		try {
			const output = await handler({ payload: inst.params, timestamp: new Date(), instanceId: inst.id }, step);
			if (!inst.terminated) inst.status = { status: "complete", output };
		} catch (error) {
			if (!inst.terminated) {
				inst.status = {
					status: "errored",
					error: {
						name: error instanceof Error ? error.name : "Error",
						message: error instanceof Error ? error.message : String(error),
					},
				};
			}
		}
	};

	const wrapInstance = (inst: SimInstance): CloudflareWorkflowInstance => ({
		id: inst.id,
		async status() {
			return inst.status;
		},
		async sendEvent({ type, payload }) {
			if (
				inst.status.status === "complete" ||
				inst.status.status === "errored" ||
				inst.status.status === "terminated"
			) {
				throw new Error("Instance already completed");
			}
			const serialized = typeof payload === "string" ? payload : JSON.stringify(payload);
			const ev = { payload: serialized, timestamp: new Date(), type };
			for (const waiter of [...inst.waiters]) {
				if (waiter.type === type) {
					waiter.resolve(ev);
					return;
				}
			}
			inst.events.push({ ...ev, consumed: false });
		},
		async terminate() {
			if (
				inst.status.status === "complete" ||
				inst.status.status === "errored" ||
				inst.status.status === "terminated"
			) {
				throw new Error("Instance already terminated");
			}
			inst.terminated = true;
			inst.status = { status: "terminated" };
			for (const waiter of [...inst.waiters]) {
				waiter.reject(new Error("Workflow terminated"));
			}
		},
	});

	const binding: CloudflareWorkflowBinding<CloudflareWorkflowPayload> = {
		async get(id: string) {
			const inst = instances.get(id);
			if (!inst) throw new Error(`Instance not found: ${id}`);
			return wrapInstance(inst);
		},
		async create(options) {
			const id = options?.id ?? `cf-${instances.size + 1}`;
			if (instances.has(id)) throw new Error(`Instance already exists: ${id}`);
			const inst: SimInstance = {
				id,
				params: expectPresent(expectPresent(options).params),
				cache: new Map(),
				failures: new Map(),
				events: [],
				waiters: new Set(),
				status: { status: "queued" },
				terminated: false,
				replays: 0,
			};
			instances.set(id, inst);
			void runInstance(inst);
			return wrapInstance(inst);
		},
	};

	const handler = createHandler(binding);
	return {
		binding,
		replay(id: string) {
			const inst = expectPresent(instances.get(id));
			return runInstance(inst);
		},
		getInstance(id: string) {
			return instances.get(id);
		},
	};
}

describe("CloudflareWorkflowsEngine & createCloudflareWorkflowHandler", () => {
	it("rejects damaged dispatch records before handing them back to a parent", async () => {
		const db = await openNodeSqliteDatabase(":memory:");
		try {
			const ownership = await openCloudflareOwnership(db);
			const payload = { workflow: "demo", input: {}, trace: { attempt: "1" }, journalVersion: 2 as const };
			await ownership.reserve("demo", payload);
			assert.deepEqual((await ownership.reserve("demo", payload)).pending, payload);
			for (const invalid of [
				{},
				{ ...payload, trace: { attempt: false } },
				{ ...payload, parentClosePolicy: "pause" },
				{ ...payload, journalVersion: 9 },
				{ ...payload, parentClosePolicy: "cancel", parentRunId: "unexpected" },
				{ ...payload, version: 0.25 },
			]) {
				await db.run("UPDATE tome_workflow_ownership SET pending=?", JSON.stringify(invalid));
				await assert.rejects(ownership.reserve("demo", payload), /pending|trace/i);
			}
		} finally {
			await db.close();
		}
	});
	it("drains owned turns, survives a new client and cascades cancellation before closing the parent", async () => {
		const db = await openNodeSqliteDatabase(":memory:");
		const ownership = await openCloudflareOwnership(db);
		const workflows: WorkflowDefinition[] = [
			{
				name: "wait",
				async run(wf) {
					await wf.waitForSignal("hold", [{ signal: "release", key: "done" }]);
					return wf.runId;
				},
			},
		];
		const sim = createCloudflareWorkflowSimulator((binding) =>
			createCloudflareWorkflowHandler({ binding, ownership, workflows, activities: {} }),
		);
		const connect = () => {
			const client = new CloudflareWorkflowsEngine({ binding: sim.binding, ownership, pollIntervalMs: 25 });
			client.register({ workflows, activities: {} });
			return client;
		};
		const first = connect();
		const engine = connect();
		const request = (runId: string) => ({ runId, workflow: "wait", input: null });
		const release = (runId: string) => engine.sendSignal({ runId, signal: "release", key: "done", payload: true });
		try {
			await first.startRun(request("owner"));
			assert.equal(await expectCapability(first, "canOwnConversation").canOwnConversation("owner"), true);
			assert.equal(
				(await expectCapability(first, "startRunForOwner").startRunForOwner("owner", request("turn"))).created,
				true,
			);
			await first.close();
			assert.equal(
				(await expectCapability(engine, "startRunForOwner").startRunForOwner("owner", request("turn"))).created,
				false,
			);
			assert.equal(sim.getInstance("turn")?.params.parentRunId, "owner");
			await release("owner");
			for (
				let n = 0;
				n < 100 && (await expectCapability(engine, "canOwnConversation").canOwnConversation("owner"));
				n++
			)
				await new Promise((r) => setTimeout(r, 2));
			assert.equal(await expectCapability(engine, "canOwnConversation").canOwnConversation("owner"), false);
			assert.equal((await engine.getRun("owner"))?.status, "running");
			await release("turn");
			assert.equal((await engine.waitForRun("owner")).status, "completed");
			assert.deepEqual(
				await expectCapability(engine, "startRunForOwner").startRunForOwner("owner", request("turn")),
				{
					runId: "turn",
					created: false,
				},
			);
			await assert.rejects(
				expectCapability(engine, "startRunForOwner").startRunForOwner("unrelated", request("turn")),
				/different owner/,
			);
			await expectCapability(engine, "startRunForOwner").startRunForOwner("owner", request("later"));
			assert.equal(sim.getInstance("later")?.params.parentRunId, undefined);
			await expectCapability(engine, "startRunForOwner").startRunForOwner("later", request("child"));
			await expectCapability(engine, "startRunForOwner").startRunForOwner("child", request("grandchild"));
			await engine.cancelRun("later");
			for (const id of ["grandchild", "child", "later"])
				assert.equal((await engine.getRun(id))?.status, "cancelled");
		} finally {
			await first.close();
			await engine.close();
			await db.close();
		}
	});
	it("validates registrations before installing client or worker definitions", async () => {
		const sim = createCloudflareWorkflowSimulator(() => async () => null);
		const engine = new CloudflareWorkflowsEngine({ binding: sim.binding });
		try {
			const invalidActivity = { workflows: [], activities: { "bad\0name": async () => null } };
			assert.throws(() => engine.register(invalidActivity), /activity name/i);
			assert.throws(() => createCloudflareWorkflowHandler(invalidActivity), /activity name/i);
			const signal = { name: "event", parse: () => null };
			for (const invalid of [{ version: 0 }, { signals: [signal, signal] }]) {
				const definitions = { workflows: [{ name: "invalid", run: async () => null, ...invalid }], activities: {} };
				assert.throws(() => engine.register(definitions), /version must be a positive integer|duplicate signal/);
				assert.throws(
					() => createCloudflareWorkflowHandler(definitions),
					/version must be a positive integer|duplicate signal/,
				);
			}
		} finally {
			await engine.close();
		}
	});

	it("rejects invalid engine defaults instead of silently disabling the deadline", () => {
		for (const defaultStepTimeoutMs of [-1, NaN, -Infinity]) {
			assert.throws(
				() => createCloudflareWorkflowHandler({ workflows: [], activities: {}, defaultStepTimeoutMs }),
				RangeError,
			);
		}
	});

	it("rejects invalid step options before dispatch and expires unresponsive activities", async () => {
		let writes = 0;
		const workflow: WorkflowDefinition = {
			name: "deadlines",
			async run(wf) {
				await assert.rejects(() => wf.sleepUntil("invalid", NaN), RangeError);
				await assert.rejects(() => wf.step("invalid", "write", null, { timeoutMs: -1 }), RangeError);
				await assert.rejects(() => wf.step("slow", "write", null, { timeoutMs: 15 }), /timed out/);
				await assert.rejects(() => wf.step("silent", "write", null, { heartbeatTimeoutMs: 15 }), /heartbeat/);
				return wf.step("retry", "write", null, { heartbeatTimeoutMs: 20, retry: { maxAttempts: 2 } });
			},
		};
		const definitions = {
			workflows: [workflow],
			activities: {
				write: async (_input, ctx) => {
					++writes;
					if (ctx.attempt === 1) return new Promise<never>(() => {});
					expectCapability(ctx, "heartbeat").heartbeat();
					return "done";
				},
			} satisfies ActivityMap,
		};
		const sim = createCloudflareWorkflowSimulator(() => createCloudflareWorkflowHandler(definitions));
		const engine = await cloudflareWorkflowsEngineFactory.create({ binding: sim.binding, pollIntervalMs: 10 });
		try {
			engine.register(definitions);
			await engine.startRun({ runId: "options", workflow: workflow.name, input: null });
			assert.deepEqual(await engine.waitForRun("options", AbortSignal.timeout(3000)), {
				status: "completed",
				value: "done",
			});
			assert.equal(writes, 4);
		} finally {
			await engine.close();
		}
	});

	it("uses the revision from admission when a gate is first reached after deployment", async () => {
		const make = (revision: string): WorkflowDefinition => ({
			name: "native-upgrade",
			revision,
			async run(wf) {
				return expectCapability(wf, "version").version("new-step", 1, 2);
			},
		});
		const old = make("before");
		const current = make("after");
		const sim = createCloudflareWorkflowSimulator(() =>
			createCloudflareWorkflowHandler({ workflows: [current], activities: {} }),
		);
		const engine = await cloudflareWorkflowsEngineFactory.create({ binding: sim.binding, pollIntervalMs: 10 });
		try {
			engine.register({ workflows: [old], activities: {} });
			await engine.startRun({ runId: "old", workflow: old.name, input: null });
			engine.register({ workflows: [current], activities: {} });
			await engine.startRun({ runId: "new", workflow: current.name, input: null });
			assert.deepEqual(await engine.waitForRun("old", AbortSignal.timeout(3000)), { status: "completed", value: 1 });
			assert.deepEqual(await engine.waitForRun("new", AbortSignal.timeout(3000)), { status: "completed", value: 2 });
		} finally {
			await engine.close();
		}
	});

	it("runs deterministic steps, retries, versions, sleepUntil, signals, timeouts, and child workflows", async () => {
		let flakyCalls = 0;
		const approveSignal = defineSignal({
			name: "tool.approve",
			schema: Type.Object({ ok: Type.Boolean() }),
		});

		const childWf: WorkflowDefinition<{ x: number }, number, typeof activities> = {
			name: "cf.child",
			async run(wf, input) {
				return wf.step("double", "double", input.x);
			},
		};

		const mainWf: WorkflowDefinition<
			{ base: number },
			{
				id: string;
				ver: number;
				flaky: string;
				signal: EngineJsonValue;
				timedOut: EngineJsonValue;
				child: EngineJsonValue;
			},
			typeof activities
		> = {
			name: "cf.main",
			version: 1,
			signals: [approveSignal],
			async run(wf, input) {
				const id = await wf.uuid("req");
				const ver = await expectCapability(wf, "version").version("v-gate", 1, 2);
				const flaky = await wf.step("flaky", "flaky", null, {
					retry: { maxAttempts: 3, initialDelayMs: 5 },
				});
				const now = await wf.now("t0");
				await wf.sleepUntil("brief", now + 10);
				const signal = await wf.waitForSignal("approval", [{ signal: "tool.approve", key: "call:1" }]);
				const timedOut = await wf.waitForSignal("miss", [{ signal: "never", key: "k" }], {
					deadlineMs: (await wf.now("t1")) + 20,
				});
				const child = await wf.startChild("spawn", {
					runId: `${wf.runId}:child`,
					workflow: "cf.child",
					input: { x: input.base },
				});
				const childOutcome = await child.result();
				return {
					id,
					ver,
					flaky,
					signal,
					timedOut,
					child: childOutcome,
				};
			},
		};

		const activities = {
			flaky: async (_input: null) => {
				flakyCalls++;
				if (flakyCalls < 2) throw new Error("transient");
				return "recovered";
			},
			double: async (x: number) => x * 2,
		} satisfies ActivityMap;

		const sim = createCloudflareWorkflowSimulator((binding) =>
			createCloudflareWorkflowHandler({
				workflows: [mainWf, childWf],
				activities,
				binding,
				childPollIntervalMs: 10,
			}),
		);

		const engine = await cloudflareWorkflowsEngineFactory.create({
			binding: sim.binding,
			pollIntervalMs: 25,
		});
		engine.register({ workflows: [mainWf, childWf], activities });

		const evType = encodeCloudflareEventType("tool.approve", "call:1");
		assert.match(evType, /^[a-zA-Z0-9_][a-zA-Z0-9_-]*$/);
		assert.notEqual(evType, encodeCloudflareEventType("tool_approve", "call_1"));

		const started = await engine.startRun({ runId: "cf-run-1", workflow: "cf.main", input: { base: 21 } });
		assert.equal(started.created, true);
		const dup = await engine.startRun({ runId: "cf-run-1", workflow: "cf.main", input: { base: 99 } });
		assert.equal(dup.created, false);

		const signal = { runId: "cf-run-1", signal: "tool.approve", key: "call:1", payload: { ok: true } };
		const substitute = { name: "tool.approve", parse: () => ({ ok: true }) };
		await assert.rejects(
			engine.sendSignal({ ...signal, validator: { ...substitute, name: "other" } }),
			/does not match signal/,
		);
		await assert.rejects(
			engine.sendSignal({ ...signal, validator: { ...substitute, version: 2 } }),
			/validator version/,
		);
		await assert.rejects(
			engine.sendSignal<EngineJsonValue>({ ...signal, payload: { bad: true }, validator: substitute }),
			/tool\.approve|validation|expected|required|invalid/i,
		);
		await assert.rejects(
			() => engine.sendSignal({ runId: "cf-run-1", signal: "tool.approve", key: "call:1", payload: { bad: true } }),
			/tool\.approve|validation|expected|required|invalid/i,
		);
		assert.equal(
			await engine.sendSignal({ runId: "cf-run-1", signal: "tool.approve", key: "call:1", payload: { ok: true } }),
			"delivered",
		);

		const outcome = await engine.waitForRun<{
			id: string;
			ver: number;
			flaky: string;
			signal: { kind: string; value: { ok: boolean } };
			timedOut: { kind: string };
			child: { status: string; value: number };
		}>("cf-run-1", AbortSignal.timeout(5_000));

		assert.equal(outcome.status, "completed");
		if (outcome.status === "completed") {
			assert.equal(typeof outcome.value.id, "string");
			assert.equal(outcome.value.ver, 2);
			assert.equal(outcome.value.flaky, "recovered");
			assert.deepEqual(outcome.value.signal, {
				kind: "signal",
				signal: "tool.approve",
				key: "call:1",
				value: { ok: true },
			});
			assert.deepEqual(outcome.value.timedOut, { kind: "timeout" });
			assert.deepEqual(outcome.value.child, { status: "completed", value: 42 });
		}
		assert.equal(flakyCalls, 2);

		await sim.replay("cf-run-1");
		assert.equal(flakyCalls, 2);
		await engine.close();
	});

	it("cancels running Cloudflare instances and executes an end-to-end AgentRuntime turn", async () => {
		const scripted = fauxProvider();
		scripted.setResponses([fauxAssistantMessage([fauxText("Cloudflare Workflows agent reply!")])]);
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		class LocalCloudflareTestEngine extends CloudflareWorkflowsEngine {
			workflows: WorkflowDefinition[] = [];
			activities: ActivityMap = {};
			override register(defs: {
				readonly workflows: readonly WorkflowDefinition[];
				readonly activities: ActivityMap;
			}): void {
				this.workflows = [...this.workflows, ...defs.workflows];
				this.activities = { ...this.activities, ...defs.activities };
				super.register(defs);
			}
		}

		const sim = createCloudflareWorkflowSimulator((binding) => (event, step) => {
			const handler = createCloudflareWorkflowHandler({
				workflows: testEngine.workflows,
				activities: testEngine.activities,
				binding,
				childPollIntervalMs: 10,
			});
			return handler(event, step);
		});
		const testEngine = new LocalCloudflareTestEngine({ binding: sim.binding, pollIntervalMs: 25 });

		const runtime = createRuntime({ models, engine: testEngine, ownsEngine: false });
		try {
			const agent = defineAgent({
				name: "cf-agent",
				model: { provider: model.provider, modelId: model.id },
			});
			const res = await runtime.run(agent, "hi cloudflare");
			assert.equal(res.submission.status, "done");

			testEngine.register({
				workflows: [
					{
						name: "cf.park",
						async run(wf) {
							await wf.waitForSignal("hold", [{ signal: "never", key: "k" }]);
							return "never";
						},
					},
				],
				activities: {},
			});
			await testEngine.startRun({ runId: "cf-cancel-1", workflow: "cf.park", input: null });
			assert.equal(await testEngine.cancelRun("cf-cancel-1"), "cancelled");
			const out = await testEngine.waitForRun("cf-cancel-1", AbortSignal.timeout(2_000));
			assert.equal(out.status, "cancelled");
		} finally {
			await runtime.close();
			await testEngine.close();
		}
	});
});

it("replays a child race without dispatching again and can cancel a child from an activity", async () => {
	let started = 0;
	const activities: ActivityMap = {
		async delegate(_, ctx) {
			assert.ok(ctx.startChild);
			started++;
			const work = await ctx.startChild("work", {
				runId: "work",
				workflow: "slow",
				input: 7,
				trace: { key: "value" },
				concurrencyKey: "queue",
			});
			const blocked = await ctx.startChild("blocked", { runId: "blocked", workflow: "hold", input: null });
			await blocked.cancel();
			assert.equal((await blocked.result()).status, "cancelled");
			return work.result();
		},
	};
	const workflows: WorkflowDefinition[] = [
		{
			name: "hold",
			async run(wf) {
				return wf.waitForSignal("pause", [{ signal: "resume", key: "job" }]);
			},
		},
		{
			name: "slow",
			async run(wf, input) {
				await wf.sleepUntil("sleep", (await wf.now("start")) + 30);
				return input;
			},
		},
		{
			name: "parent",
			async run(wf) {
				assert.ok(wf.waitForAnyChild);
				await assert.rejects(wf.waitForAnyChild("empty", []), /at least one/);
				const held = await wf.startChild("hold", { runId: "held", workflow: "hold", input: null });
				const quick = await wf.startChild("race", { runId: "fast", workflow: "slow", input: 42 });
				const selected = await wf.waitForAnyChild("winner", [held.runId, quick.runId]);
				await held.cancel();
				const result = await wf.step("delegate", "delegate", null);
				return { selected, result };
			},
		},
	];
	const sim = createCloudflareWorkflowSimulator((binding) =>
		createCloudflareWorkflowHandler({ binding, workflows, activities, childPollIntervalMs: 100 }),
	);
	const engine = new CloudflareWorkflowsEngine({ binding: sim.binding, pollIntervalMs: 25 });
	engine.register({ workflows, activities });
	try {
		await engine.startRun({ runId: "root", workflow: "parent", input: null });
		const expected = {
			status: "completed",
			value: {
				selected: { runId: "fast", outcome: { status: "completed", value: 42 } },
				result: { status: "completed", value: 7 },
			},
		};
		assert.deepEqual(await engine.waitForRun("root", AbortSignal.timeout(3000)), expected);
		for (const id of ["held", "blocked"]) assert.equal(sim.getInstance(id)?.status.status, "terminated");
		assert.equal(sim.getInstance("work")?.params.parentRunId, "root");
		assert.equal(sim.getInstance("work")?.params.concurrencyKey, "queue");
		assert.deepEqual(sim.getInstance("work")?.params.trace, { key: "value" });
		await sim.replay("root");
		assert.deepEqual(await engine.waitForRun("root", AbortSignal.timeout(3000)), expected);
		assert.equal(started, 1);
	} finally {
		await engine.close();
	}
});

it("cancels each child once when the step keys and run IDs contain colons", async () => {
	const workflows: WorkflowDefinition[] = [
		{ name: "hold", run: (wf) => wf.waitForSignal("hold", [{ signal: "release", key: "go" }]) },
		{
			name: "parent",
			async run(wf) {
				const child = { workflow: "hold", input: null };
				const first = await wf.startChild("a:b", { ...child, runId: "c" });
				const second = await wf.startChild("a", { ...child, runId: "b:c" });
				await first.cancel();
				await second.cancel();
				return true;
			},
		},
	];
	const sim = createCloudflareWorkflowSimulator((binding) =>
		createCloudflareWorkflowHandler({ binding, workflows, activities: {} }),
	);
	const stopped: string[] = [];
	const get = sim.binding.get;
	sim.binding.get = async (id) => {
		const instance = await get(id);
		return {
			...instance,
			async terminate() {
				stopped.push(id);
				await instance.terminate();
			},
		};
	};
	const engine = new CloudflareWorkflowsEngine({ binding: sim.binding, pollIntervalMs: 25 });
	try {
		await engine.startRun({ runId: "parent", workflow: "parent", input: null });
		assert.equal((await engine.waitForRun("parent", AbortSignal.timeout(3000))).status, "completed");
		for (const id of ["c", "b:c"]) assert.equal((await engine.getRun(id))?.status, "cancelled");
		await sim.replay("parent");
		assert.deepEqual(await engine.getRun("parent"), { status: "completed", value: true });
		assert.deepEqual(stopped, ["c", "b:c"]);
	} finally {
		await engine.close();
	}
});

it.each([undefined, 2] as const)(
	"keeps previously journaled child cancellations on version %s",
	async (journalVersion) => {
		const unexpected = async () => assert.fail("Replay must use recorded steps");
		const journal = new Map([
			["child:a", '"b:c"'],
			["child_cancel:a:b:c", "true"],
		]);
		const handler = createCloudflareWorkflowHandler({
			activities: {},
			binding: { get: unexpected, create: unexpected },
			workflows: [
				{
					name: "parent",
					async run(wf) {
						const child = await wf.startChild("a", { runId: "b:c", workflow: "hold", input: null });
						await child.cancel();
						return child.runId;
					},
				},
			],
		});
		const payload = { workflow: "parent", input: null, ...(journalVersion && { journalVersion }) };
		const result = await handler(
			{ instanceId: "old", timestamp: new Date(0), payload },
			{
				do: async (name) => expectPresent(journal.get(name)),
				sleep: unexpected,
				sleepUntil: unexpected,
				waitForEvent: unexpected,
			},
		);
		assert.equal(result, "b:c");
	},
);

it("replays the recorded signal winner and distinguishes elapsed, empty and multi-signal deadlines", async () => {
	const subs = [
		{ signal: "yes", key: "review" },
		{ signal: "no", key: "review" },
	];
	const workflows: WorkflowDefinition[] = [
		{
			name: "choose",
			async run(wf) {
				const now = await wf.now("start");
				const selected = await wf.waitForSignal("choice", subs, { deadlineMs: now + 3000 });
				const elapsed = await wf.waitForSignal("elapsed", subs, { deadlineMs: now - 1 });
				const empty = await wf.waitForSignal("empty", [], { deadlineMs: now });
				const timeout = await wf.waitForSignal(
					"timeout",
					subs.map((sub) => ({ ...sub, key: "more" })),
					{ deadlineMs: (await wf.now("later")) + 30 },
				);
				return { selected, elapsed, empty, timeout };
			},
		},
	];
	const sim = createCloudflareWorkflowSimulator((binding) =>
		createCloudflareWorkflowHandler({ binding, workflows, activities: {} }),
	);
	const engine = new CloudflareWorkflowsEngine({ binding: sim.binding, pollIntervalMs: 25 });
	engine.register({ workflows, activities: {} });
	try {
		await engine.startRun({ runId: "choice", workflow: "choose", input: null });
		assert.equal(
			await engine.sendSignal({ runId: "choice", signal: "no", key: "review", payload: false }),
			"delivered",
		);
		const timedOut = { kind: "timeout" };
		const expected = {
			status: "completed",
			value: {
				selected: { kind: "signal", signal: "no", key: "review", value: false },
				elapsed: timedOut,
				empty: timedOut,
				timeout: timedOut,
			},
		};
		assert.deepEqual(await engine.waitForRun("choice", AbortSignal.timeout(3000)), expected);
		await sim.replay("choice");
		assert.deepEqual(await engine.waitForRun("choice", AbortSignal.timeout(3000)), expected);
	} finally {
		await engine.close();
	}
});

it.each([
	{ scenario: "an indexed step key", first: "yes", next: "confirm", key: "choice:0", overlap: false },
	{ scenario: "a losing subscription", first: "no", next: "yes", key: "again", overlap: false },
	{ scenario: "overlapping choices", first: "no", next: "yes", key: "again", overlap: true },
])("keeps separate signal deliveries for $scenario across replay", async ({ first, next, key, overlap }) => {
	const address = (signal: string) => ({ signal, key: "review" });
	const workflows: WorkflowDefinition[] = [
		{
			name: "choose",
			async run(wf) {
				const choices = [wf.waitForSignal("choice", [address("yes"), address("no")])];
				if (overlap) choices.push(wf.waitForSignal("other", [address("yes"), address("skip")]));
				const selected = await Promise.all(choices);
				const second = await wf.waitForSignal(key, [address(next)], { deadlineMs: (await wf.now("start")) + 5000 });
				return [...selected, second];
			},
		},
	];
	const sim = createCloudflareWorkflowSimulator(() => createCloudflareWorkflowHandler({ workflows, activities: {} }));
	const engine = new CloudflareWorkflowsEngine({ binding: sim.binding, pollIntervalMs: 25 });
	try {
		const runId = "decisions";
		await engine.startRun({ runId, workflow: "choose", input: null });
		const deliveries = overlap ? [first, "skip", next] : [first, next];
		for (const [index, signal] of deliveries.entries()) {
			await engine.sendSignal({ runId, ...address(signal), payload: index + 1 });
		}
		const expected = {
			status: "completed",
			value: deliveries.map((signal, index) => ({ kind: "signal", ...address(signal), value: index + 1 })),
		};
		assert.deepEqual(await engine.waitForRun(runId, AbortSignal.timeout(3000)), expected);
		await sim.replay(runId);
		assert.deepEqual(await engine.getRun(runId), expected);
	} finally {
		await engine.close();
	}
});

it("resumes unversioned signal deadlines, handle results and draining from the original journal", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const completed = { status: "completed", value: "recorded" };
	const journal = new Map([
		["now:signal_now:reply", "20"],
		["child:launch", '"first"'],
		["wait_child:launch:result:0", JSON.stringify(completed)],
		["ownership:close", '["first"]'],
		["wait_child:owned:0:0", '{"status":"running"}'],
		["wait_child:owned:0:1", JSON.stringify(completed)],
	]);
	const unexpected = async () => assert.fail("Replay must use recorded steps");
	try {
		const handler = createCloudflareWorkflowHandler({
			ownership: await openCloudflareOwnership(db),
			binding: { create: unexpected, get: unexpected },
			activities: {},
			workflows: [
				{
					name: "legacy",
					async run(wf) {
						const wait = await wf.waitForSignal("reply", [{ signal: "approve", key: "go" }], { deadlineMs: 10 });
						const child = await wf.startChild("launch", { runId: "first", workflow: "job", input: null });
						return [wait, await child.result()];
					},
				},
			],
		});
		const result = await handler(
			{
				instanceId: "old",
				timestamp: new Date(0),
				payload: { workflow: "legacy", input: null, managedOwnership: true },
			},
			{
				do: async (name) => expectPresent(journal.get(name)),
				sleep: async (name) => assert.equal(name, "wait_child_sleep:owned:0:0"),
				sleepUntil: unexpected,
				waitForEvent: unexpected,
			},
		);
		assert.deepEqual(result, [{ kind: "timeout" }, completed]);
	} finally {
		await db.close();
	}
});

it("replays clocks and indexed signals when concurrent activity results resume in a different order", async () => {
	const address = (signal: string) => ({ signal, key: "go" });
	const release = Promise.withResolvers<void>();
	let ticks = 100;
	const workflows: WorkflowDefinition[] = [
		{
			name: "parallel",
			async run(wf) {
				return Promise.all([
					wf
						.step("later", "delay", null)
						.then(() =>
							Promise.all([wf.now("signal_now:check"), wf.waitForSignal("choice:0", [address("one")])]),
						),
					wf
						.step("first", "ready", null)
						.then(() =>
							Promise.all([
								wf.waitForSignal("check", [address("late")], { deadlineMs: 1 }),
								wf.waitForSignal("choice", [address("many"), address("other")]),
							]),
						),
				]);
			},
		},
	];
	const sim = createCloudflareWorkflowSimulator(() =>
		createCloudflareWorkflowHandler({
			workflows,
			activities: {
				async delay() {
					await release.promise;
					return null;
				},
				ready: async () => null,
			},
			now() {
				release.resolve();
				return ++ticks;
			},
		}),
	);
	const engine = new CloudflareWorkflowsEngine({ binding: sim.binding, pollIntervalMs: 25 });
	try {
		await engine.startRun({ runId: "job", workflow: "parallel", input: null });
		for (const signal of ["many", "one"])
			await engine.sendSignal({ runId: "job", ...address(signal), payload: true });
		const wake = (signal: string) => ({ kind: "signal", ...address(signal), value: true });
		const expected = {
			status: "completed",
			value: [
				[102, wake("one")],
				[{ kind: "timeout" }, wake("many")],
			],
		};
		assert.deepEqual(await engine.waitForRun("job", AbortSignal.timeout(3000)), expected);
		await sim.replay("job");
		assert.deepEqual(await engine.getRun("job"), expected);
		assert.equal(ticks, 102);
	} finally {
		await engine.close();
	}
});

it.each([
	{ first: "shared", second: "b" },
	{ first: "a", second: "shared" },
])(
	"replays overlapping signal winners $first and $second in reverse activity order",
	async ({ first, second }) => {
		const address = (signal: string) => ({ signal, key: "go" });
		const release = Promise.withResolvers<null>();
		const listening = Promise.withResolvers<void>();
		const order: string[] = [];
		const workflows: WorkflowDefinition[] = [
			{
				name: "parallel",
				async run(wf) {
					const wait = (key: string) => {
						const result = wf.waitForSignal(key, [address("shared"), address(key)]);
						order.push(key);
						if (key === "a") release.resolve(null);
						else listening.resolve();
						return result;
					};
					return Promise.all([
						wf.step("b", "delay", null).then(() => wait("b")),
						wf.step("a", "ready", null).then(() => wait("a")),
					]);
				},
			},
		];
		const activities = { delay: () => release.promise, ready: async () => null };
		const sim = createCloudflareWorkflowSimulator(() => createCloudflareWorkflowHandler({ workflows, activities }));
		const engine = new CloudflareWorkflowsEngine({ binding: sim.binding, pollIntervalMs: 25 });
		try {
			const runId = "job";
			await engine.startRun({ runId, workflow: "parallel", input: null });
			await listening.promise;
			assert.deepEqual(order, ["a", "b"]);
			for (const signal of [first, second]) {
				await engine.sendSignal({ runId, ...address(signal), payload: signal });
			}
			const expected = {
				status: "completed",
				value: [second, first].map((signal) => ({ kind: "signal", ...address(signal), value: signal })),
			};
			assert.deepEqual(await engine.waitForRun(runId, AbortSignal.timeout(3000)), expected);
			const replay = sim.replay(runId);
			assert.deepEqual(await engine.waitForRun(runId, AbortSignal.timeout(1000)), expected);
			await replay;
			assert.deepEqual(order, ["a", "b", "b", "a"]);
		} finally {
			await engine.close();
		}
	},
	5000,
);

it("keeps the deadline clock separate from public time keys in either order across replay", async () => {
	let ticks = 100;
	const workflows: WorkflowDefinition[] = [
		{
			name: "clocks",
			async run(wf) {
				const events = [{ signal: "approve", key: "review" }];
				const first = await wf.now("signal_now:first");
				const missed = await wf.waitForSignal("first", events, { deadlineMs: 1 });
				const [expired, second] = await Promise.all([
					wf.waitForSignal("second", events, { deadlineMs: 1 }),
					wf.now("signal_now:second"),
				]);
				await assert.rejects(wf.now("signal_now:second"), /Duplicate stepKey/);
				return [first, missed, expired, second];
			},
		},
	];
	const sim = createCloudflareWorkflowSimulator(() =>
		createCloudflareWorkflowHandler({ workflows, activities: {}, now: () => ++ticks }),
	);
	const engine = new CloudflareWorkflowsEngine({ binding: sim.binding, pollIntervalMs: 25 });
	try {
		await engine.startRun({ runId: "job", workflow: "clocks", input: null });
		const expected = { status: "completed", value: [101, { kind: "timeout" }, { kind: "timeout" }, 104] };
		assert.deepEqual(await engine.waitForRun("job", AbortSignal.timeout(3000)), expected);
		await sim.replay("job");
		assert.deepEqual(await engine.getRun("job"), expected);
		assert.equal(ticks, 104);
	} finally {
		await engine.close();
	}
});

it.each(["owned:0", "launch:result"])("keeps a public %s wait separate from the adapter's child wait", async (key) => {
	const db = await openNodeSqliteDatabase(":memory:");
	const ownership = await openCloudflareOwnership(db);
	const workflows: WorkflowDefinition[] = [
		{ name: "ready", run: async () => "ready" },
		{ name: "hold", run: (wf) => wf.waitForSignal("wait", [{ signal: "resume", key: "go" }]) },
		{
			name: "parent",
			async run(wf) {
				const child = await wf.startChild("launch", { runId: "first", workflow: "hold", input: null });
				await wf.startChild("other", { runId: "second", workflow: "ready", input: null });
				const result = await wf.waitForChild(key, "second");
				await assert.rejects(wf.waitForChild(key, "second"), /Duplicate stepKey/);
				if (key === "launch:result")
					assert.deepEqual(await child.result(), {
						status: "completed",
						value: { kind: "signal", signal: "resume", key: "go", value: true },
					});
				return result;
			},
		},
	];
	const sim = createCloudflareWorkflowSimulator((binding) =>
		createCloudflareWorkflowHandler({ workflows, activities: {}, binding, ownership }),
	);
	const polling = Promise.withResolvers<void>();
	const get = sim.binding.get;
	sim.binding.get = async (id) => {
		if (id === "first") polling.resolve();
		return get(id);
	};
	const engine = new CloudflareWorkflowsEngine({ binding: sim.binding, ownership, pollIntervalMs: 25 });
	try {
		await engine.startRun({ runId: "parent", workflow: "parent", input: null });
		const done = engine.waitForRun("parent", AbortSignal.timeout(3000));
		assert.equal(await Promise.race([polling.promise, done]), undefined);
		await engine.sendSignal({ runId: "first", signal: "resume", key: "go", payload: true });
		const expected = { status: "completed", value: { status: "completed", value: "ready" } };
		assert.deepEqual(await done, expected);
		await sim.replay("parent");
		assert.deepEqual(await engine.getRun("parent"), expected);
	} finally {
		await engine.close();
		await db.close();
	}
});

it("keeps a later deadline independent of the other listener and replays the timeout", async () => {
	const answer = { signal: "answer", key: "review" };
	const skip = { signal: "skip", key: "review" };
	const workflows: WorkflowDefinition[] = [
		{
			name: "skip",
			async run(wf) {
				await wf.waitForSignal("choice", [answer, skip]);
				const missed = await wf.waitForSignal("short", [answer], { deadlineMs: (await wf.now("start")) + 20 });
				await wf.step("ready", "ready", null);
				return [missed, await wf.waitForSignal("later", [answer])];
			},
		},
	];
	const ready = Promise.withResolvers<void>();
	const activities = {
		ready: async () => {
			ready.resolve();
			return null;
		},
	};
	const sim = createCloudflareWorkflowSimulator(() => createCloudflareWorkflowHandler({ workflows, activities }));
	const engine = new CloudflareWorkflowsEngine({ binding: sim.binding, pollIntervalMs: 25 });
	try {
		const runId = "decision";
		await engine.startRun({ runId, workflow: "skip", input: null });
		await engine.sendSignal({ runId, ...skip, payload: null });
		await ready.promise;
		await engine.sendSignal({ runId, ...answer, payload: "later" });
		const expected = {
			status: "completed",
			value: [{ kind: "timeout" }, { kind: "signal", ...answer, value: "later" }],
		};
		assert.deepEqual(await engine.waitForRun(runId, AbortSignal.timeout(1000)), expected);
		await sim.replay(runId);
		assert.deepEqual(await engine.getRun(runId), expected);
	} finally {
		await engine.close();
	}
}, 5000);

it("fences incompatible owners and seals new dispatches after a parent fails", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		const ownership = await openCloudflareOwnership(db);
		const payload = { workflow: "hold", input: null };
		const nested = { ...payload, parentRunId: "parent", parentClosePolicy: "cancel" as const };
		await ownership.reserve("parent", payload);
		await ownership.reserve("child", nested);
		await assert.rejects(ownership.reserve("child", payload), /different owner/);
		await ownership.started("child");
		await ownership.seal("parent");
		await assert.rejects(ownership.reserve("late", nested), /owner is closed/);
		assert.deepEqual(await ownership.seal("parent"), [{ runId: "child" }]);
	} finally {
		await db.close();
	}
});

it("checks worker bindings, raw event payloads and stored results before resuming", async () => {
	const stamp = new Date(1000);
	const step: CloudflareWorkflowStep = {
		async do(
			_name: string,
			option: CloudflareWorkflowStepConfig | (() => Promise<string>),
			invoke?: () => Promise<string>,
		) {
			return typeof option === "function" ? option() : expectPresent(invoke)();
		},
		async sleep() {
			assert.fail("unexpected sleep");
		},
		async sleepUntil() {
			assert.fail("unexpected sleep");
		},
		async waitForEvent() {
			throw new Error("queue unavailable");
		},
	};
	const workflows: WorkflowDefinition[] = [
		{
			name: "receive",
			async run(wf, input) {
				switch (input) {
					case "start":
						return (await wf.startChild("s", { runId: "child", workflow: "receive", input: null })).runId;
					case "wait":
						return (await wf.waitForChild("w", "child")).status;
					case "any":
						return (await expectCapability(wf, "waitForAnyChild").waitForAnyChild("winner", ["child"])).runId;
					case "several":
						return wf.waitForSignal("events", [
							{ signal: "one", key: "x" },
							{ signal: "two", key: "x" },
						]);
					case "read":
						return wf.step("version", "read", null);
					case "finish":
						return true;
					default:
						return wf.nonCancellable(() => wf.waitForSignal("event", [{ signal: "one", key: "x" }]));
				}
			},
		},
	];
	const options = { workflows, activities: { read: async () => "first" } };
	const handle = createCloudflareWorkflowHandler(options);
	options.activities.read = async () => "later";
	const event = (input: string) => ({
		instanceId: "worker",
		timestamp: stamp,
		payload: { workflow: "receive", input },
	});
	assert.equal(await handle(event("read"), step, { activities: { read: async () => "override" } }), "override");
	await assert.rejects(handle(event("read"), step, { activities: { "": async () => 1 } }), /activity name/i);
	assert.equal(await handle(event("read"), step), "first");
	await assert.rejects(
		handle({ ...event(""), payload: { workflow: "unknown", version: 2, input: null } }, step),
		/unknown v2/,
	);
	const managed = { ...event("finish"), payload: { ...event("finish").payload, managedOwnership: true as const } };
	await assert.rejects(handle(managed, step), /shared coordinator/);
	for (const operation of ["start", "wait", "any"]) await assert.rejects(handle(event(operation), step), /binding/);
	await assert.rejects(handle(event("several"), step), AggregateError);
	await assert.rejects(
		handle(event("signal"), {
			...step,
			async waitForEvent() {
				return { timestamp: stamp, type: encodeCloudflareEventType("old", "x"), payload: "other" };
			},
		}),
		/invalid stored signal/i,
	);
	for (const payload of ["plain text", undefined, { answer: 42 }]) {
		const wake = await handle(event("signal"), {
			...step,
			async waitForEvent(_, request) {
				return { timestamp: stamp, type: request.type, payload };
			},
		});
		assert.deepEqual(wake, { kind: "signal", signal: "one", key: "x", value: payload ?? null });
	}
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		const ownership = await openCloudflareOwnership(db);
		await ownership.reserve("worker", managed.payload);
		const binding: CloudflareWorkflowBinding = {
			async create() {
				throw new Error("unexpected dispatch");
			},
			async get() {
				throw new Error("unreachable binding");
			},
		};
		for (const status of ["waitingForPause", "paused"] as const) {
			const intercept = createCloudflareWorkflowHandler({
				...options,
				ownership,
				binding: {
					...binding,
					async get(id) {
						return {
							id,
							async status() {
								return { status };
							},
							async terminate() {
								assert.fail("pause must keep the child alive");
							},
							async sendEvent() {
								assert.fail("pause must not deliver events");
							},
						};
					},
				},
			});
			await assert.rejects(
				intercept({ ...managed, payload: { ...managed.payload, input: "signal" } }, step),
				/queue unavailable/,
			);
			assert.equal(await ownership.accepting("worker"), true);
		}
		const run = createCloudflareWorkflowHandler({ ...options, binding, ownership });
		await assert.rejects(
			run(managed, {
				...step,
				async do() {
					return "[null]";
				},
			}),
			/invalid stored child/i,
		);
		await assert.rejects(
			run({ ...managed, payload: { ...managed.payload, input: "signal" } }, step),
			/queue unavailable/,
		);
		assert.equal(await ownership.accepting("worker"), false);
		const child = { workflow: "receive", input: null, parentRunId: "parent", parentClosePolicy: "cancel" as const };
		await ownership.reserve("parent", managed.payload);
		await ownership.reserve("child", child);
		await ownership.started("child");
		await assert.rejects(
			run({ ...managed, instanceId: "parent", payload: { ...managed.payload, input: "signal" } }, step),
			/unreachable binding/,
		);
	} finally {
		await db.close();
	}
});

it.each(starts)("snapshots %s requests before dispatch", async (start) => {
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		const ownership = await openCloudflareOwnership(db);
		const sim = createCloudflareWorkflowSimulator((binding) =>
			createCloudflareWorkflowHandler({
				...snapshotDefinitions,
				binding,
				ownership,
				childPollIntervalMs: 25,
			}),
		);
		await checkRunSnapshot(
			new CloudflareWorkflowsEngine({ binding: sim.binding, ownership, pollIntervalMs: 25 }),
			start,
		);
	} finally {
		await db.close();
	}
});

it("retains the checkpoint error name reported by the workflow binding", async () => {
	const sim = createCloudflareWorkflowSimulator((binding) =>
		createCloudflareWorkflowHandler({ ...reviewTask, binding }),
	);
	await checkCheckpointFailure(new CloudflareWorkflowsEngine({ binding: sim.binding, pollIntervalMs: 25 }), "name");
});

it("rejects invalid versions before reservation or dispatch", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const ownership = await openCloudflareOwnership(db);
	const sim = createCloudflareWorkflowSimulator(() =>
		createCloudflareWorkflowHandler({ workflows: [], activities: {} }),
	);
	const engine = new CloudflareWorkflowsEngine({ binding: sim.binding, ownership });
	try {
		for (const version of [0.25, -1, 0, 2 ** 53]) {
			const payload = { workflow: "demo", version, input: null };
			await assert.rejects(engine.startRun({ ...payload, runId: "bad" }), /version/);
			await assert.rejects(ownership.reserve("bad", payload), /version/);
		}
		assert.equal(sim.getInstance("bad"), undefined);
		assert.equal(await ownership.accepting("bad"), false);
		await ownership.reserve("bad", { workflow: "demo", version: 1, input: null });
	} finally {
		await engine.close();
		await db.close();
	}
});

it("allows only workflows to start detached children", async () => {
	const request = { workflow: "child", input: null, parentClosePolicy: "abandon" } as const;
	const sim = createCloudflareWorkflowSimulator((binding) =>
		createCloudflareWorkflowHandler({
			binding,
			workflows: [
				{
					name: "parent",
					async run(wf) {
						await wf.step("call", "call", null);
						const child = await wf.startChild("detached", { ...request, runId: "allowed" });
						return child.runId;
					},
				},
				{ name: "child", run: async () => true },
			],
			activities: {
				async call(_, ctx) {
					const start = expectCapability(ctx, "startChild").startChild;
					await assert.rejects(start("child", { ...request, runId: "denied" }), /must be owned/);
					return null;
				},
			},
		}),
	);
	const engine = new CloudflareWorkflowsEngine({ binding: sim.binding, pollIntervalMs: 25 });
	try {
		await engine.startRun({ runId: "parent", workflow: "parent", input: null });
		assert.deepEqual(await engine.waitForRun("parent", AbortSignal.timeout(3000)), {
			status: "completed",
			value: "allowed",
		});
		assert.equal(sim.getInstance("denied"), undefined);
		assert.ok(sim.getInstance("allowed"));
	} finally {
		await engine.close();
	}
});

it("prevents a finished activity from dispatching child work", async () => {
	let startLate: (() => Promise<unknown>) | undefined;
	const sim = createCloudflareWorkflowSimulator((binding) =>
		createCloudflareWorkflowHandler({
			binding,
			workflows: [
				{ name: "parent", run: (wf) => wf.step("launch", "launch", null) },
				{ name: "child", run: async () => true },
			],
			activities: {
				async launch(_, ctx) {
					const start = expectCapability(ctx, "startChild").startChild;
					startLate = () => start("late", { runId: "late", workflow: "child", input: null });
					return true;
				},
			},
		}),
	);
	const engine = new CloudflareWorkflowsEngine({ binding: sim.binding, pollIntervalMs: 25 });
	try {
		await engine.startRun({ runId: "parent", workflow: "parent", input: null });
		assert.deepEqual(await engine.waitForRun("parent", AbortSignal.timeout(3000)), {
			status: "completed",
			value: true,
		});
		await assert.rejects(expectPresent(startLate)(), /completed/);
		assert.equal(sim.getInstance("late"), undefined);
	} finally {
		await engine.close();
	}
});

it("rejects duplicate activity keys within a workflow pass before starting another attempt", async () => {
	let writes = 0;
	const sim = createCloudflareWorkflowSimulator(() =>
		createCloudflareWorkflowHandler({
			workflows: [
				{
					name: "job",
					async run(wf) {
						const results = await Promise.allSettled([
							wf.step("out", "save", null),
							wf.step("out", "save", null),
						]);
						return results.map((result) => result.status);
					},
				},
			],
			activities: { save: async () => ++writes },
		}),
	);
	const engine = new CloudflareWorkflowsEngine({ binding: sim.binding, pollIntervalMs: 25 });
	try {
		await engine.startRun({ runId: "job", workflow: "job", input: null });
		for (let pass = 0; pass < 2; pass++) {
			if (pass) await sim.replay("job");
			assert.deepEqual(await engine.waitForRun("job", AbortSignal.timeout(3000)), {
				status: "completed",
				value: ["fulfilled", "rejected"],
			});
			assert.equal(writes, 1);
		}
	} finally {
		await engine.close();
	}
});

it("captures the original owner and dispatch contents before storage runs", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		const ownership = await openCloudflareOwnership(db);
		const payload = { workflow: "job", input: { stock: 2 }, trace: { source: "first" } };
		await ownership.reserve("parent", payload);
		const child = { ...payload, parentRunId: "parent", parentClosePolicy: "cancel" as const };
		const expected = { runId: "child", pending: structuredClone(child) };
		const saving = ownership.reserve("child", child);
		child.parentRunId = "late";
		child.input.stock = 0;
		child.trace.source = "late";
		assert.deepEqual(await saving, expected);
		const reopened = await openCloudflareOwnership(db);
		assert.deepEqual(await reopened.seal("parent"), [expected]);
	} finally {
		await db.close();
	}
});

it("rejects invalid owner IDs without changing another workflow's reservation", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		const ownership = await openCloudflareOwnership(db);
		const valid = "\ufffd",
			invalid = "\ud800";
		const payload = { workflow: "task", input: true };
		await ownership.reserve(valid, payload);
		await assert.rejects(ownership.accepting(invalid), TypeError);
		await assert.rejects(ownership.reserve(invalid, payload), TypeError);
		await assert.rejects(
			ownership.reserve("child", { ...payload, parentRunId: invalid, parentClosePolicy: "cancel" }),
			TypeError,
		);
		await assert.rejects(ownership.started(invalid), TypeError);
		await assert.rejects(ownership.seal(invalid), TypeError);
		assert.equal(await ownership.accepting(valid), true);
		assert.deepEqual((await ownership.reserve(valid, payload)).pending, payload);
	} finally {
		await db.close();
	}
});

it("isolates an activity retry from the previous attempt and the workflow's mutable input", async () => {
	const workflows: WorkflowDefinition[] = [
		{
			name: "retry",
			async run(wf, input) {
				assert(Array.isArray(input));
				const payload = { values: input };
				const response = wf.step("fetch", "send", payload, { retry: { maxAttempts: 2 } });
				payload.values.push(3);
				return response;
			},
		},
	];
	let attempts = 0;
	const activities = {
		async send(input: { values: number[] }) {
			if (++attempts === 1) {
				input.values.push(2);
				throw new Error("retry this");
			}
			return input;
		},
	};
	const sim = createCloudflareWorkflowSimulator(() => createCloudflareWorkflowHandler({ workflows, activities }));
	const engine = new CloudflareWorkflowsEngine({ binding: sim.binding, pollIntervalMs: 25 });
	try {
		await engine.startRun({ runId: "job", workflow: "retry", input: [1] });
		assert.deepEqual(await engine.waitForRun("job", AbortSignal.timeout(3000)), {
			status: "completed",
			value: { values: [1] },
		});
		assert.deepEqual(sim.getInstance("job")?.params.input, [1]);
		assert.equal(attempts, 2);
	} finally {
		await engine.close();
	}
});

it.each([
	["removed", /Unknown tome workflow/],
	["invalid-result", /strict JSON/],
] as const)("closes managed ownership and cancels reserved children when %s fails", async (workflow, reason) => {
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		const ownership = await openCloudflareOwnership(db);
		const payload = { workflow, input: null, managedOwnership: true as const };
		await ownership.reserve("owner", payload);
		const child = { ...payload, workflow: "wait", parentRunId: "owner", parentClosePolicy: "cancel" as const };
		await ownership.reserve("child", child);
		const workflows: WorkflowDefinition[] = [
			{
				name: "wait",
				run: (wf) => wf.waitForSignal("idle", [{ signal: "resume", key: "go" }], { deadlineMs: Date.now() + 5000 }),
			},
			{ name: "invalid-result", run: async () => NaN },
		];
		const sim = createCloudflareWorkflowSimulator((binding) =>
			createCloudflareWorkflowHandler({ workflows, activities: {}, binding, ownership }),
		);
		const engine = new CloudflareWorkflowsEngine({ binding: sim.binding, ownership, pollIntervalMs: 25 });
		try {
			await engine.startRun({ runId: "owner", workflow, input: null });
			const status = await engine.waitForRun("owner", AbortSignal.timeout(3000));
			assert.equal(status.status, "failed");
			assert.match(status.error.message, reason);
			await sim.replay("owner");
			assert.equal((await engine.getRun("owner"))?.status, "failed");
		} finally {
			await engine.close();
		}
		assert.equal(await ownership.accepting("owner"), false);
		assert.equal(sim.getInstance("child")?.status.status, "terminated");
	} finally {
		await db.close();
	}
});

it("keeps a failed dispatch pending across reconnect and verifies a duplicate after a lost response", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const failure = new Error("Temporary write conflict");
	const lost = new Error("Connection interrupted");
	const unavailable = new Error("Status service unavailable");
	const accepted: CloudflareWorkflowPayload[] = [];
	let attempts = 0;
	let statusAvailable = false;
	const instance: CloudflareWorkflowInstance = {
		id: "work",
		async status() {
			if (!statusAvailable) throw unavailable;
			return { status: "running" };
		},
		sendEvent: async () => {},
		terminate: async () => {},
	};
	const binding: CloudflareWorkflowBinding = {
		async create(options) {
			if (++attempts === 1) throw failure;
			if (accepted.length) throw new Error("Instance already exists");
			accepted.push(expectPresent(options?.params));
			throw lost;
		},
		async get() {
			if (!accepted.length) throw new Error("Instance not found");
			return instance;
		},
	};
	const connect = async () => new CloudflareWorkflowsEngine({ binding, ownership: await openCloudflareOwnership(db) });
	let engine = await connect();
	const request = { runId: instance.id, workflow: "job", input: { value: 1 } };
	try {
		await assert.rejects(engine.startRun(request), (error) => error === failure);
		await engine.close();
		engine = await connect();
		await assert.rejects(engine.startRun({ ...request, input: null }), (error) => error === lost);
		await engine.close();
		engine = await connect();
		await assert.rejects(engine.startRun(request), (error) => error === unavailable);
		statusAvailable = true;
		assert.deepEqual(await engine.startRun(request), { runId: instance.id, created: false });
		assert.deepEqual(await engine.startRun(request), { runId: instance.id, created: false });
		assert.equal(attempts, 4);
		assert.deepEqual(
			accepted.map((params) => params.input),
			[{ value: 1 }],
		);
	} finally {
		await engine.close();
		await db.close();
	}
});

it("retries unfinished child cancellation after the managed parent failed and the client reopens", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const ownership = await openCloudflareOwnership(db);
	const workflows: WorkflowDefinition[] = [
		{ name: "wait", run: (wf) => wf.waitForSignal("hold", [{ signal: "release", key: "done" }]) },
		{
			name: "parent",
			async run(wf) {
				const child = { workflow: "wait", input: null };
				await wf.startChild("one", { ...child, runId: "owned" });
				await wf.startChild("two", { ...child, runId: "detached", parentClosePolicy: "abandon" });
				throw new Error("Failed to finish");
			},
		},
	];
	const sim = createCloudflareWorkflowSimulator((binding) =>
		createCloudflareWorkflowHandler({ workflows, activities: {}, binding, ownership }),
	);
	const get = sim.binding.get;
	const offline = new Error("Termination service unavailable");
	let unavailable = true;
	const stopped: string[] = [];
	sim.binding.get = async (id) => {
		const instance = await get(id);
		return {
			...instance,
			async terminate() {
				if (id === "owned" && unavailable) throw offline;
				stopped.push(id);
				await instance.terminate();
			},
		};
	};
	const connect = async () =>
		new CloudflareWorkflowsEngine({
			binding: sim.binding,
			ownership: await openCloudflareOwnership(db),
			pollIntervalMs: 25,
		});
	let engine = await connect();
	try {
		await engine.startRun({ runId: "parent", workflow: "parent", input: null });
		const failed = await engine.waitForRun("parent", AbortSignal.timeout(3000));
		assert.equal(failed.status, "failed");
		assert.equal(failed.error.message, offline.message);
		await sim.replay("parent");
		await engine.close();
		engine = await connect();
		await assert.rejects(engine.cancelRun("parent"), (error) => error === offline);
		assert.equal((await engine.getRun("owned"))?.status, "running");
		unavailable = false;
		assert.equal(await engine.cancelRun("parent"), "settled");
		assert.equal((await engine.getRun("owned"))?.status, "cancelled");
		assert.deepEqual(await engine.getRun("parent"), failed);
		assert.equal(await engine.cancelRun("parent"), "settled");
		assert.deepEqual(stopped, ["owned"]);
		assert.deepEqual(
			(await readTaskGraph(engine)).nodes.map((node) => node.runId),
			["detached"],
		);
	} finally {
		await engine.close();
		await db.close();
	}
});

it("keeps cancelling siblings after a transient child failure and lets the caller retry", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const ownership = await openCloudflareOwnership(db);
	const stopped = new Set<string>();
	const unavailable = new Error("Cannot terminate while service is unavailable");
	let offline = true;
	const instance = (id: string): CloudflareWorkflowInstance => ({
		id,
		async status() {
			return { status: stopped.has(id) ? "terminated" : "running" };
		},
		async sendEvent() {},
		async terminate() {
			if (offline && id === "first") throw unavailable;
			if (stopped.has(id)) throw new Error("Cannot terminate an inactive instance");
			stopped.add(id);
		},
	});
	const binding: CloudflareWorkflowBinding = {
		async get(id) {
			return instance(id);
		},
		async create(options) {
			return instance(expectPresent(options?.id));
		},
	};
	const engine = new CloudflareWorkflowsEngine({ binding, ownership });
	try {
		const job = { workflow: "wait", input: null };
		await engine.startRun({ ...job, runId: "parent" });
		const start = expectCapability(engine, "startRunForOwner").startRunForOwner;
		for (const runId of ["first", "second"]) await start("parent", { ...job, runId });
		await assert.rejects(engine.cancelRun("parent"), (error) => error === unavailable);
		assert.deepEqual([...stopped], ["second"]);
		assert.deepEqual(
			(await readTaskGraph(engine)).nodes.map((node) => node.runId),
			["first", "parent"],
		);
		offline = false;
		assert.equal(await engine.cancelRun("parent"), "cancelled");
		assert.deepEqual([...stopped], ["second", "first", "parent"]);
		assert.deepEqual((await readTaskGraph(engine)).nodes, []);
		assert.deepEqual(await ownership.listTasks?.(), []);
	} finally {
		await engine.close();
		await db.close();
	}
});

it("validates signals against the reserved workflow after retrying an interrupted admission", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const ownership = await openCloudflareOwnership(db);
	const instance: CloudflareWorkflowInstance = {
		id: "batch",
		status: async () => ({ status: "running" }),
		sendEvent: async () => {},
		terminate: async () => {},
	};
	const binding: CloudflareWorkflowBinding = {
		get: async () => instance,
		create: async (request) => {
			assert.equal(request?.params?.workflow, "saved");
			return instance;
		},
	};
	const engine = new CloudflareWorkflowsEngine({ binding, ownership });
	try {
		await ownership.reserve(instance.id, { workflow: "saved", input: null, managedOwnership: true });
		engine.register({
			activities: {},
			workflows: [
				{
					name: "saved",
					run: async () => null,
					signals: [defineSignal({ name: "reply", schema: Type.Boolean() })],
				},
				{ name: "new", run: async () => null, signals: [defineSignal({ name: "reply", schema: Type.String() })] },
			],
		});
		await engine.startRun({ runId: instance.id, workflow: "new", input: null });
		const event = { runId: instance.id, signal: "reply", key: "decision" };
		assert.equal(await engine.sendSignal({ ...event, payload: true }), "delivered");
		await assert.rejects(engine.sendSignal({ ...event, payload: "yes" }));
	} finally {
		await engine.close();
		await db.close();
	}
});

it.each(outcomes)("handles invalid %s output in a workflow", async (test) => {
	let replay: (id: string) => Promise<void>;
	await checkInvalidOutput(
		test,
		(definitions) => {
			const sim = createCloudflareWorkflowSimulator((binding) =>
				createCloudflareWorkflowHandler({ ...definitions, binding }),
			);
			replay = sim.replay;
			return new CloudflareWorkflowsEngine({ binding: sim.binding, pollIntervalMs: 25 });
		},
		(id) => replay(id),
	);
});
