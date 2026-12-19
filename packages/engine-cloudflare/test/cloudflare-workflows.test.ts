import { expectCapability, expectPresent } from "../../../test/expect-present.ts";
import { openNodeSqliteDatabase } from "@tome/core/sqlite/node";
import assert from "node:assert/strict";
import { createRuntime, defineAgent, defineSignal } from "@tome/agent";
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
			const payload = { workflow: "demo", input: {}, trace: { attempt: "1" } };
			await ownership.reserve("demo", payload);
			assert.deepEqual((await ownership.reserve("demo", payload)).pending, payload);
			for (const invalid of [
				{},
				{ ...payload, trace: { attempt: false } },
				{ ...payload, parentClosePolicy: "pause" },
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
			}
		> = {
			name: "cf.main",
			version: 1,
			signals: [approveSignal],
			async run(wf, input) {
				const id = await wf.uuid("req");
				const ver = await expectCapability(wf, "version").version("v-gate", 1, 2);
				const flaky = (await wf.step("flaky", "flaky", null, {
					retry: { maxAttempts: 3, initialDelayMs: 5 },
				})) as string;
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
					signal: signal as unknown as EngineJsonValue,
					timedOut: timedOut as unknown as EngineJsonValue,
					child: childOutcome as unknown as EngineJsonValue,
				};
			},
		};

		const activities = {
			flaky: async () => {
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
					case "finish":
						return true;
					default:
						return wf.nonCancellable(() => wf.waitForSignal("event", [{ signal: "one", key: "x" }]));
				}
			},
		},
	];
	const options = { workflows, activities: {} };
	const handle = createCloudflareWorkflowHandler(options);
	const event = (input: string) => ({
		instanceId: "worker",
		timestamp: stamp,
		payload: { workflow: "receive", input },
	});
	await assert.rejects(
		handle({ ...event(""), payload: { workflow: "unknown", version: 2, input: null } }, step),
		/unknown v2/,
	);
	const managed = { ...event("finish"), payload: { ...event("finish").payload, managedOwnership: true as const } };
	await assert.rejects(handle(managed, step), /shared coordinator/);
	for (const operation of ["start", "wait", "any"]) await assert.rejects(handle(event(operation), step), /binding/);
	await assert.rejects(handle(event("several"), step), AggregateError);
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
