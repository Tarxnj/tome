import { checkInvalidOutput, outcomes } from "../../../test/workflow-results.ts";
import { checkCheckpointFailure, reviewTask } from "../../../test/checkpoint-failure.ts";
import { checkRunSnapshot, starts, snapshotDefinitions } from "../../../test/run-snapshots.ts";
import { expectCapability, expectPresent } from "../../../test/expect-present.ts";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import assert from "node:assert/strict";
import { createRuntime, defineAgent, defineSignal, readTaskGraph } from "@tome/agent";
import { createModels, fauxAssistantMessage, fauxProvider, fauxText, Type } from "@tome/ai";
import type { ActivityContext, ActivityMap, EngineJsonValue, WorkflowDefinition } from "@tome/core/engine";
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
	type CloudflareOwnership,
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
						if (inst.status.status === "paused" || inst.status.status === "waitingForPause") throw err;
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

it("shares the first version decision across concurrent callers and replay", async () => {
	const workflow: WorkflowDefinition = {
		name: "version-decision",
		async run(wf) {
			const version = expectCapability(wf, "version").version;
			const selected = await Promise.all([version("ship", 1, 2), version("ship", 1, 3)]);
			await assert.rejects(version("ship", 3, 3), /outside supported range/);
			return [...selected, await version("ship", 1, 3)];
		},
	};
	const sim = createCloudflareWorkflowSimulator(() =>
		createCloudflareWorkflowHandler({ workflows: [workflow], activities: {} }),
	);
	const engine = new CloudflareWorkflowsEngine({ binding: sim.binding, pollIntervalMs: 25 });
	try {
		engine.register({ workflows: [workflow], activities: {} });
		await engine.startRun({ runId: "version-decision", workflow: workflow.name, input: null });
		for (let pass = 0; pass < 2; pass++) {
			if (pass) await sim.replay("version-decision");
			assert.deepEqual(await engine.waitForRun("version-decision", AbortSignal.timeout(3000)), {
				status: "completed",
				value: [2, 2, 2],
			});
			assert.equal(sim.getInstance("version-decision")?.cache.get("version:ship"), "2");
		}
	} finally {
		await engine.close();
	}
});

const retryParent: WorkflowDefinition = {
	name: "parent",
	run: (wf) => wf.step("send", "send", null, { retry: { maxAttempts: 2 } }),
};
const echoChild: WorkflowDefinition = { name: "child", run: async (_, input) => input };
function startStableChild(ctx: ActivityContext) {
	return expectCapability(ctx, "startChild").startChild("stable", {
		runId: `child-${ctx.attempt}`,
		workflow: "child",
		input: ctx.attempt,
	});
}
async function retryChild(_: unknown, ctx: ActivityContext) {
	const child = await startStableChild(ctx);
	if (ctx.attempt === 1) throw new Error("retry the same child");
	return child.result();
}

it.each([false, true])("retains an activity child key across retries with a coordinator %s", async (managed) => {
	const db = await openNodeSqliteDatabase(":memory:");
	const ownership = managed ? await openCloudflareOwnership(db) : undefined;
	let calls = 0;
	const workflows: WorkflowDefinition[] = [
		retryParent,
		{ name: "child", run: (wf, input) => wf.step("write", "write", input) },
	];
	const activities: ActivityMap = {
		send: retryChild,
		async write(input) {
			calls++;
			return input;
		},
	};
	const sim = createCloudflareWorkflowSimulator((binding) =>
		createCloudflareWorkflowHandler({ binding, ...(ownership && { ownership }), workflows, activities }),
	);
	const engine = new CloudflareWorkflowsEngine({
		binding: sim.binding,
		...(ownership && { ownership }),
		pollIntervalMs: 25,
	});
	try {
		await engine.startRun({ runId: "parent", workflow: "parent", input: null });
		assert.deepEqual(await engine.waitForRun("parent", AbortSignal.timeout(3000)), {
			status: "completed",
			value: { status: "completed", value: 1 },
		});
		assert.equal(calls, 1);
		assert.equal(sim.getInstance("child-2"), undefined);
	} finally {
		await engine.close();
		await db.close();
	}
});

it("rejects a duplicate activity child key before a second dispatch", async () => {
	const sim = createCloudflareWorkflowSimulator((binding) =>
		createCloudflareWorkflowHandler({
			binding,
			workflows: [{ name: "parent", run: (wf) => wf.step("send", "send", null) }, echoChild],
			activities: {
				async send(_, ctx) {
					const start = expectCapability(ctx, "startChild").startChild;
					const first = start("same", { runId: "first", workflow: "child", input: 1 });
					await assert.rejects(start("same", { runId: "second", workflow: "child", input: 2 }), /Duplicate/);
					return (await first).result();
				},
			},
		}),
	);
	const engine = new CloudflareWorkflowsEngine({ binding: sim.binding, pollIntervalMs: 25 });
	try {
		await engine.startRun({ runId: "parent", workflow: "parent", input: null });
		assert.deepEqual(await engine.waitForRun("parent", AbortSignal.timeout(3000)), {
			status: "completed",
			value: { status: "completed", value: 1 },
		});
		assert.equal(sim.getInstance("second"), undefined);
	} finally {
		await engine.close();
	}
});

it.each(["return", "retry", "failure", "timeout"] as const)(
	"cancels unclaimed activity work before the workflow continues after %s",
	async (mode) => {
		const sim = createCloudflareWorkflowSimulator((binding) =>
			createCloudflareWorkflowHandler({
				binding,
				workflows: [
					{
						name: "parent",
						async run(wf) {
							try {
								await wf.step("launch", "launch", null, {
									retry: { maxAttempts: mode === "retry" ? 2 : 1 },
									timeoutMs: mode === "timeout" ? 30 : 1000,
								});
							} catch (error) {
								assert.match(error instanceof Error ? error.message : String(error), /stop|timed out/);
							}
							return (await (await binding.get("unclaimed")).status()).status;
						},
					},
					{ name: "hold", run: (wf) => wf.waitForSignal("wait", [{ signal: "release", key: "job" }]) },
				],
				activities: {
					async launch(_, ctx) {
						if (ctx.attempt === 1) {
							await expectCapability(ctx, "startChild").startChild("unclaimed", {
								runId: "unclaimed",
								workflow: "hold",
								input: null,
							});
							if (mode === "retry" || mode === "failure") throw new Error("stop");
							if (mode === "timeout") await new Promise<never>(() => {});
						}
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
				value: "terminated",
			});
		} finally {
			await engine.cancelRun("unclaimed");
			await engine.close();
		}
	},
);

it.each([false, true])(
	"recovers activity receipts after a fresh handler only with a coordinator %s",
	async (managed) => {
		const db = await openNodeSqliteDatabase(":memory:");
		let ownership = managed ? await openCloudflareOwnership(db) : undefined;
		let attempts = 0;
		let writes = 0;
		const workflows: WorkflowDefinition[] = [
			{
				name: "parent",
				supervision: "manual",
				async run(wf) {
					const outcome = await wf.step("send", "send", null, { retry: { maxAttempts: 2 } });
					return { outcome, skipped: (await (await sim.binding.get("skipped")).status()).status };
				},
			},
			{ name: "child", run: (wf, input) => wf.step("write", "write", input) },
			{ name: "hold", run: (wf) => wf.waitForSignal("wait", [{ signal: "release", key: "job" }]) },
		];
		const activities: ActivityMap = {
			async send(_, ctx) {
				attempts++;
				const child = await expectCapability(ctx, "startChild").startChild("stable", {
					runId: `child-${attempts}`,
					workflow: "child",
					input: attempts,
				});
				if (attempts === 1) {
					await expectCapability(ctx, "startChild").startChild("skipped", {
						runId: "skipped",
						workflow: "hold",
						input: null,
					});
					expectPresent(sim.getInstance("parent")).status = { status: "paused" };
					throw new Error("interrupted before the activity result was journaled");
				}
				return child.result();
			},
			async write(input) {
				writes++;
				return input;
			},
		};
		const sim = createCloudflareWorkflowSimulator(
			(binding) => async (event, step) =>
				createCloudflareWorkflowHandler({ binding, ...(ownership && { ownership }), workflows, activities })(
					event,
					step,
				),
		);
		const engine = new CloudflareWorkflowsEngine({
			binding: sim.binding,
			...(ownership && { ownership }),
			pollIntervalMs: 25,
		});
		try {
			await engine.startRun({ runId: "parent", workflow: "parent", input: null });
			const parent = expectPresent(sim.getInstance("parent"));
			assert.equal((await engine.waitForRun("parent", AbortSignal.timeout(3000))).status, "failed");
			assert.equal(attempts, 1);
			assert.equal(writes, 1);
			parent.failures.delete("step:send");
			if (managed) ownership = await openCloudflareOwnership(db);
			await sim.replay("parent");
			assert.deepEqual(await engine.waitForRun("parent", AbortSignal.timeout(3000)), {
				status: "completed",
				value: {
					outcome: { status: "completed", value: managed ? 1 : 2 },
					skipped: managed ? "terminated" : "running",
				},
			});
			assert.equal(writes, managed ? 1 : 2);
			assert.equal(sim.getInstance("skipped")?.status.status, managed ? "terminated" : "running");
			assert.equal(sim.getInstance("child-2") !== undefined, !managed);
		} finally {
			await engine.cancelRun("skipped");
			await engine.close();
			await db.close();
		}
	},
);

it.each([false, true])("keeps an activity handoff and cleans up skipped work after restart %s", async (restart) => {
	const db = await openNodeSqliteDatabase(":memory:");
	let ownership = await openCloudflareOwnership(db);
	const continued = Promise.withResolvers<string>();
	let attempts = 0;
	const workflows: WorkflowDefinition[] = [
		{
			name: "parent",
			async run(wf) {
				const id = await wf.step("start", "start", null, { retry: { maxAttempts: 2 } });
				assert.equal(id, "kept");
				continued.resolve((await (await sim.binding.get("unclaimed")).status()).status);
				return wf.waitForChild("join", "kept");
			},
		},
		{ name: "hold", run: (wf) => wf.waitForSignal("wait", [{ signal: "release", key: "job" }]) },
	];
	const activities: ActivityMap = {
		async start(_, ctx) {
			attempts++;
			if (attempts === 1) {
				const start = expectCapability(ctx, "startChild").startChild;
				await start("unclaimed", { runId: "unclaimed", workflow: "hold", input: null });
				const kept = await start("kept", { runId: "kept", workflow: "hold", input: null });
				expectCapability(kept, "handoff").handoff();
				if (restart) {
					expectPresent(sim.getInstance("parent")).status = { status: "paused" };
					throw new Error("interrupted after saving the handoff");
				}
			} else {
				assert.equal(ctx.attempt, 2);
				expectCapability(ctx, "restoreChildHandoffs").restoreChildHandoffs(["kept", "unrelated"]);
			}
			return "kept";
		},
	};
	const sim = createCloudflareWorkflowSimulator(
		(binding) => async (event, step) =>
			createCloudflareWorkflowHandler({ binding, ...(ownership && { ownership }), workflows, activities })(
				event,
				step,
			),
	);
	const engine = new CloudflareWorkflowsEngine({
		binding: sim.binding,
		...(ownership && { ownership }),
		pollIntervalMs: 25,
	});
	try {
		await engine.startRun({ runId: "parent", workflow: "parent", input: null });
		let replay: Promise<void> | undefined;
		if (restart) {
			assert.equal((await engine.waitForRun("parent", AbortSignal.timeout(3000))).status, "failed");
			expectPresent(sim.getInstance("parent")).failures.delete("step:start");
			ownership = await openCloudflareOwnership(db);
			replay = sim.replay("parent");
		}
		assert.equal(await continued.promise, "terminated");
		assert.deepEqual(await engine.getRun("kept"), { status: "running" });
		await engine.sendSignal({ runId: "kept", signal: "release", key: "job", payload: null });
		await replay;
		assert.deepEqual(await engine.waitForRun("parent", AbortSignal.timeout(3000)), {
			status: "completed",
			value: { status: "completed", value: { kind: "signal", signal: "release", key: "job", value: null } },
		});
	} finally {
		await engine.cancelRun("kept");
		await engine.cancelRun("parent");
		await engine.close();
		await db.close();
	}
});

it.each([false, true])(
	"replaces an explicitly cancelled activity child on retry with a coordinator %s",
	async (managed) => {
		const db = await openNodeSqliteDatabase(":memory:");
		const ownership = managed ? await openCloudflareOwnership(db) : undefined;
		const sim = createCloudflareWorkflowSimulator((binding) =>
			createCloudflareWorkflowHandler({
				binding,
				...(ownership && { ownership }),
				workflows: [retryParent, echoChild],
				activities: {
					async send(_, ctx) {
						const child = await expectCapability(ctx, "startChild").startChild("replace", {
							runId: `child-${ctx.attempt}`,
							workflow: "child",
							input: ctx.attempt,
						});
						if (ctx.attempt === 1) {
							await child.result();
							await Promise.all([child.cancel(), child.cancel()]);
							throw new Error("replace a settled child");
						}
						return child.result();
					},
				},
			}),
		);
		const engine = new CloudflareWorkflowsEngine({
			binding: sim.binding,
			...(ownership && { ownership }),
			pollIntervalMs: 25,
		});
		try {
			await engine.startRun({ runId: "parent", workflow: "parent", input: null });
			assert.deepEqual(await engine.waitForRun("parent", AbortSignal.timeout(3000)), {
				status: "completed",
				value: { status: "completed", value: 2 },
			});
			assert.equal(sim.getInstance("child-2")?.params.input, 2);
		} finally {
			await engine.close();
			await db.close();
		}
	},
);

describe("CloudflareWorkflowsEngine & createCloudflareWorkflowHandler", () => {
	it("rejects damaged dispatch records before handing them back to a parent", async () => {
		const db = await openNodeSqliteDatabase(":memory:");
		try {
			const ownership = await openCloudflareOwnership(db);
			const payload = {
				workflow: "demo",
				input: {},
				trace: { attempt: "1" },
				journalVersion: 2 as const,
				version: 2,
				definitionRevision: "abc",
				concurrencyKey: "batch",
				parentClosePolicy: "cancel" as const,
			};
			await ownership.reserve("demo", payload);
			assert.deepEqual((await ownership.reserve("demo", payload)).pending, payload);
			for (const invalid of [
				{},
				{ ...payload, trace: { attempt: false } },
				{ ...payload, parentClosePolicy: "pause" },
				{ ...payload, journalVersion: 9 },
				{ ...payload, parentClosePolicy: "cancel", parentRunId: "unexpected" },
				{ ...payload, version: 0.25 },
				{ ...payload, version: 0 },
				{ ...payload, definitionRevision: 3 },
				{ ...payload, concurrencyKey: null },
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

function immediateStep(): CloudflareWorkflowStep {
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
	return step;
}
it("cancels unfinished remote children under manual supervision without a task directory", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		const ownership = await openCloudflareOwnership(db);
		const manual = {
			name: "manual",
			supervision: "manual" as const,
			async run() {
				return null;
			},
		};
		const stopped: string[] = [];
		const ownedRun = {
			timestamp: new Date(1000),
			instanceId: "manual-parent",
			payload: { input: null, managedOwnership: true as const, workflow: manual.name },
		};
		await ownership.reserve(ownedRun.instanceId, ownedRun.payload);
		const childInstance: CloudflareWorkflowInstance = {
			id: "worker-task",
			async status() {
				return { status: "running" };
			},
			async sendEvent() {
				assert.fail("unexpected event");
			},
			async terminate() {
				stopped.push(this.id);
			},
		};
		const childBinding: CloudflareWorkflowBinding = {
			async create(request) {
				assert.equal(request?.params?.workflow, "another-worker");
				assert.equal(request?.params?.definitionRevision, undefined);
				return childInstance;
			},
			async get(id) {
				assert.equal(id, childInstance.id);
				return childInstance;
			},
		};
		const { accepting, seal, started, reserve } = ownership;
		const client = new CloudflareWorkflowsEngine({
			binding: childBinding,
			ownership: { accepting, seal, started, reserve },
		});
		try {
			assert.equal(client.taskGraphSource, undefined);
			assert.equal(await client.canOwnConversation?.(ownedRun.instanceId, { kind: "sqlite" }), undefined);
		} finally {
			await client.close();
		}
		// Workflows loaded from JavaScript can return without an explicit value.
		Reflect.set(manual, "run", async (wf: Parameters<WorkflowDefinition["run"]>[0]) => {
			await wf.startChild("delegate", { runId: childInstance.id, workflow: "another-worker", input: null });
		});
		const execute = createCloudflareWorkflowHandler({
			workflows: [manual],
			activities: {},
			binding: childBinding,
			ownership,
		});
		assert.equal(await execute(ownedRun, immediateStep()), null);
		assert.deepEqual(stopped, [childInstance.id]);
	} finally {
		await db.close();
	}
});
it("checks worker bindings, raw event payloads and stored results before resuming", async () => {
	const stamp = new Date(1000);
	const step = immediateStep();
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
					case "duplicate": {
						const sub = { signal: "!", key: "." };
						return wf.waitForSignal("reply", [sub, sub], { deadlineMs: 50 });
					}
					case "missing":
						return wf.step("check", "not-registered", null);
					case "retry":
						return wf.step("check", "read", null, {
							timeoutMs: 0,
							retry: { maxAttempts: 3, backoffCoefficient: 1 },
						});
					case "finish":
						return true;
					default:
						return wf.nonCancellable(() => wf.waitForSignal("event", [{ signal: "one", key: "x" }]));
				}
			},
		},
	];
	const options = { workflows, activities: { read: async () => "first" }, now: () => 0 };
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
	await assert.rejects(handle(event("missing"), step), /Unknown activity: not-registered/);
	assert.equal(
		await handle(event("retry"), {
			...step,
			async do(
				_: string,
				config: CloudflareWorkflowStepConfig | (() => Promise<string>),
				invoke?: () => Promise<string>,
			) {
				assert.deepEqual(config, { retries: { delay: 100, limit: 2, backoff: "constant" } });
				return expectPresent(invoke)();
			},
		}),
		"first",
	);
	let calls = 0;
	assert.deepEqual(
		await handle(event("duplicate"), {
			...step,
			async waitForEvent(_, req) {
				calls++;
				assert.match(req.type, /^tome_s_s_[a-f0-9]{8}$/);
				assert.equal(req.timeout, 50);
				return Promise.reject("event timeout");
			},
		}),
		{ kind: "timeout" },
	);
	assert.equal(calls, 1);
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
			run(event("start"), {
				...step,
				async do() {
					return '{"runId":42}';
				},
			}),
			/Invalid stored child run ID/,
		);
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

it.each([1, 2])("continues sibling cancellation after %i transient failures and allows retry", async (failures) => {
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
			if (offline && (id === "first" || (failures === 2 && id === "third"))) throw unavailable;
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
		const unavailableIds = failures === 1 ? ["first"] : ["first", "third"];
		for (const runId of [...unavailableIds, "second"]) await start("parent", { ...job, runId });
		await assert.rejects(engine.cancelRun("parent"), (error) =>
			failures === 1
				? error === unavailable
				: error instanceof AggregateError &&
					error.errors.length === 2 &&
					error.errors.every((e) => e === unavailable),
		);
		assert.deepEqual([...stopped], ["second"]);
		assert.deepEqual(
			(await readTaskGraph(engine)).nodes.map((node) => node.runId),
			[...unavailableIds, "parent"].sort(),
		);
		offline = false;
		assert.equal(await engine.cancelRun("parent"), "cancelled");
		assert.deepEqual([...stopped], ["second", ...unavailableIds, "parent"]);
		assert.deepEqual((await readTaskGraph(engine)).nodes, []);
		assert.deepEqual(await ownership.listTasks?.(), []);
	} finally {
		await engine.close();
		await db.close();
	}
});

it.each(["create", "conflict"])("uses the reserved signal schema after a %s", async (mode) => {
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
			if (mode === "conflict") throw new Error("Instance already exists");
			return instance;
		},
	};
	const engine = new CloudflareWorkflowsEngine({ binding, ownership });
	try {
		await ownership.reserve(instance.id, { workflow: "saved", version: 1, input: null, managedOwnership: true });
		engine.register({
			activities: {},
			workflows: [
				{
					name: "saved",
					run: async () => null,
					signals: [defineSignal({ name: "reply", schema: Type.Boolean() })],
				},
				{
					name: "saved",
					version: 2,
					run: async () => null,
					signals: [defineSignal({ name: "reply", schema: Type.String() })],
				},
				{ name: "new", run: async () => null, signals: [defineSignal({ name: "reply", schema: Type.String() })] },
			],
		});
		const retry = await engine.startRun({ runId: instance.id, workflow: "new", input: null });
		assert.equal(retry.created, mode === "create");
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

it.each([
	[false, false],
	[false, true],
	[true, false],
	[true, true],
])("retries child dispatch with its original payload (managed %s, lost response %s)", async (managed, lostResponse) => {
	const db = await openNodeSqliteDatabase(":memory:");
	const ownership = managed ? await openCloudflareOwnership(db) : undefined;
	let interrupted = false;
	let writes = 0;
	const sim = createCloudflareWorkflowSimulator((binding) =>
		createCloudflareWorkflowHandler({
			...(ownership && { ownership }),
			binding: {
				get: binding.get,
				async create(options) {
					if (!interrupted && options?.id === "child-1") {
						interrupted = true;
						if (lostResponse) await binding.create(options);
						throw new Error(lostResponse ? "Temporary child dispatch failure" : "Temporary write conflict");
					}
					return binding.create(options);
				},
			},
			workflows: [retryParent, { name: "child", run: (wf, input) => wf.step("write", "write", input) }],
			activities: {
				async send(_, ctx) {
					const child = await startStableChild(ctx);
					return child.result();
				},
				async write(input) {
					writes++;
					return input;
				},
			},
		}),
	);
	const engine = new CloudflareWorkflowsEngine({
		binding: sim.binding,
		...(ownership && { ownership }),
		pollIntervalMs: 25,
	});
	try {
		await engine.startRun({ runId: "parent", workflow: "parent", input: null });
		assert.deepEqual(await engine.waitForRun("parent", AbortSignal.timeout(3000)), {
			status: "completed",
			value: { status: "completed", value: 1 },
		});
		assert.equal(writes, 1);
		assert.equal(sim.getInstance("child-2"), undefined);
	} finally {
		await engine.close();
		await db.close();
	}
});

it.each([false, true])(
	"cleans an activity reservation after a final lost create response (managed %s)",
	async (managed) => {
		const db = await openNodeSqliteDatabase(":memory:");
		const ownership = managed ? await openCloudflareOwnership(db) : undefined;
		const sim = createCloudflareWorkflowSimulator((binding) =>
			createCloudflareWorkflowHandler({
				...(ownership && { ownership }),
				binding: {
					get: binding.get,
					async create(options) {
						await binding.create(options);
						throw new Error("Lost create response");
					},
				},
				workflows: [
					{
						name: "parent",
						async run(wf) {
							await assert.rejects(wf.step("send", "send", null), /Lost create response/);
							return (await (await binding.get("child")).status()).status;
						},
					},
					{ name: "hold", run: (wf) => wf.waitForSignal("wait", [{ signal: "release", key: "job" }]) },
				],
				activities: {
					async send(_, ctx) {
						await expectCapability(ctx, "startChild").startChild("child", {
							runId: "child",
							workflow: "hold",
							input: null,
						});
						return null;
					},
				},
			}),
		);
		const engine = new CloudflareWorkflowsEngine({
			binding: sim.binding,
			...(ownership && { ownership }),
			pollIntervalMs: 25,
		});
		try {
			await engine.startRun({ runId: "parent", workflow: "parent", input: null });
			assert.deepEqual(await engine.waitForRun("parent", AbortSignal.timeout(3000)), {
				status: "completed",
				value: "terminated",
			});
		} finally {
			await engine.cancelRun("child");
			await engine.close();
			await db.close();
		}
	},
);

it("collects a dropped activity admission that rejects after the callback returns", async () => {
	let opening: Promise<unknown> | undefined;
	const sim = createCloudflareWorkflowSimulator((binding) =>
		createCloudflareWorkflowHandler({
			binding,
			workflows: [
				{ name: "parent", run: (wf) => wf.step("send", "send", null) },
				{ name: "child", run: async () => true },
			],
			activities: {
				async send(_, ctx) {
					opening = expectCapability(ctx, "startChild").startChild("child", {
						runId: "child",
						workflow: "child",
						input: null,
					});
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
			value: null,
		});
		await assert.rejects(expectPresent(opening), /Activity already completed/);
		assert.equal(sim.getInstance("child"), undefined);
	} finally {
		await engine.close();
	}
});

it.each([false, true])(
	"reports activity cleanup failure after trying its other children (managed %s)",
	async (managed) => {
		const db = await openNodeSqliteDatabase(":memory:");
		const ownership = managed ? await openCloudflareOwnership(db) : undefined;
		let unavailable = true;
		const sim = createCloudflareWorkflowSimulator((binding) =>
			createCloudflareWorkflowHandler({
				...(ownership && { ownership }),
				binding: {
					create: binding.create,
					async get(id) {
						const instance = await binding.get(id);
						return id === "first"
							? {
									...instance,
									async terminate() {
										if (unavailable) {
											unavailable = false;
											throw new Error("Cleanup unavailable");
										}
										await instance.terminate();
									},
								}
							: instance;
					},
				},
				workflows: [
					{
						name: "parent",
						supervision: "manual",
						async run(wf) {
							await assert.rejects(wf.step("send", "send", null), /Cleanup unavailable/);
							return Promise.all(
								["first", "second"].map(async (id) => (await (await binding.get(id)).status()).status),
							);
						},
					},
					{ name: "hold", run: (wf) => wf.waitForSignal("wait", [{ signal: "release", key: "job" }]) },
				],
				activities: {
					async send(_, ctx) {
						const start = expectCapability(ctx, "startChild").startChild;
						await start("first", { runId: "first", workflow: "hold", input: null });
						await start("second", { runId: "second", workflow: "hold", input: null });
						return null;
					},
				},
			}),
		);
		const engine = new CloudflareWorkflowsEngine({
			binding: sim.binding,
			...(ownership && { ownership }),
			pollIntervalMs: 25,
		});
		try {
			await engine.startRun({ runId: "parent", workflow: "parent", input: null });
			assert.deepEqual(await engine.waitForRun("parent", AbortSignal.timeout(3000)), {
				status: "completed",
				value: ["running", "terminated"],
			});
		} finally {
			await engine.cancelRun("first");
			await engine.close();
			await db.close();
		}
	},
);

it.each(["paused", "waitingForPause"] as const)(
	"retains activity children while the platform reports %s",
	async (status) => {
		const db = await openNodeSqliteDatabase(":memory:");
		const ownership = await openCloudflareOwnership(db);
		const sim = createCloudflareWorkflowSimulator((binding) =>
			createCloudflareWorkflowHandler({
				binding,
				ownership,
				workflows: [
					{ name: "parent", run: (wf) => wf.step("send", "send", null) },
					{ name: "hold", run: (wf) => wf.waitForSignal("wait", [{ signal: "release", key: "job" }]) },
				],
				activities: {
					async send(_, ctx) {
						await expectCapability(ctx, "startChild").startChild("child", {
							runId: "child",
							workflow: "hold",
							input: null,
						});
						expectPresent(sim.getInstance("parent")).status = { status };
						throw new Error("Platform interrupted the activity");
					},
				},
			}),
		);
		const engine = new CloudflareWorkflowsEngine({ binding: sim.binding, ownership, pollIntervalMs: 25 });
		try {
			await engine.startRun({ runId: "parent", workflow: "parent", input: null });
			assert.equal((await engine.waitForRun("parent", AbortSignal.timeout(3000))).status, "failed");
			assert.equal(await ownership.accepting("parent"), true);
			assert.deepEqual(await engine.getRun("child"), { status: "running" });
		} finally {
			await engine.cancelRun("parent");
			await engine.close();
			await db.close();
		}
	},
);

it.each([undefined, false, true])(
	"opts into activity receipts on an RPC-like coordinator with %s",
	async (receipts) => {
		const db = await openNodeSqliteDatabase(":memory:");
		const direct = await openCloudflareOwnership(db);
		const legacy: CloudflareOwnership = {
			accepting: direct.accepting,
			reserve: direct.reserve,
			started: direct.started,
			seal: direct.seal,
		};
		let unknownCalls = 0;
		let opens = 0;
		const ownership = new Proxy(receipts === undefined ? legacy : direct, {
			get(target, key) {
				const method = key === "activityChildReceipts" ? undefined : Reflect.get(target, key);
				const invoke = (...args: unknown[]) => {
					if (typeof method !== "function") {
						unknownCalls++;
						throw new Error(`RPC method ${String(key)} is unavailable`);
					}
					if (key === "openActivity") opens++;
					return Reflect.apply(method, target, args);
				};
				return new Proxy(invoke, {
					get(target, property) {
						if (property === "bind")
							return () => {
								unknownCalls++;
								throw new Error("RPC method bind is unavailable");
							};
						return Reflect.get(target, property);
					},
				});
			},
		});
		const sim = createCloudflareWorkflowSimulator((binding) =>
			createCloudflareWorkflowHandler({
				binding,
				ownership,
				...(receipts === undefined ? {} : { activityChildReceipts: receipts }),
				workflows: [retryParent, echoChild],
				activities: { send: retryChild },
			}),
		);
		const engine = new CloudflareWorkflowsEngine({ binding: sim.binding, ownership, pollIntervalMs: 25 });
		try {
			await engine.startRun({ runId: "parent", workflow: "parent", input: null });
			assert.deepEqual(await engine.waitForRun("parent", AbortSignal.timeout(3000)), {
				status: "completed",
				value: { status: "completed", value: 1 },
			});
			assert.equal(opens, receipts === true ? 2 : 0);
			if (receipts !== undefined) assert.deepEqual((await readTaskGraph(engine)).nodes, []);
			assert.equal(unknownCalls, 0);
			assert.equal(sim.getInstance("child-2"), undefined);
		} finally {
			await engine.close();
			await db.close();
		}
	},
);

it.each(["binding", "legacy", "receipts"] as const)(
	"rejects an unadmitted activity claim without cancelling another run (%s)",
	async (mode) => {
		const db = await openNodeSqliteDatabase(":memory:");
		const registry = await openCloudflareOwnership(db);
		const ownership =
			mode === "binding"
				? undefined
				: mode === "receipts"
					? registry
					: {
							accepting: registry.accepting,
							reserve: registry.reserve,
							started: registry.started,
							seal: registry.seal,
						};
		let claimed = false;
		const sim = createCloudflareWorkflowSimulator((binding) =>
			createCloudflareWorkflowHandler({
				binding,
				...(ownership && { ownership }),
				workflows: [
					{
						name: "parent",
						async run(wf) {
							await assert.rejects(
								wf.step("claim", "claim", null, { retry: { maxAttempts: 2 } }),
								/no recorded admission|different owner/,
							);
							return (await (await binding.get("foreign")).status()).status;
						},
					},
					{ name: "hold", run: (wf) => wf.waitForSignal("wait", [{ signal: "release", key: "job" }]) },
				],
				activities: {
					async claim(_, ctx) {
						const child = await expectCapability(ctx, "startChild").startChild("foreign", {
							runId: "foreign",
							workflow: "hold",
							input: null,
						});
						claimed = true;
						return child.runId;
					},
				},
			}),
		);
		const engine = new CloudflareWorkflowsEngine({
			binding: sim.binding,
			...(ownership && { ownership }),
			pollIntervalMs: 25,
		});
		try {
			await engine.startRun({ runId: "foreign", workflow: "hold", input: null });
			await engine.startRun({ runId: "parent", workflow: "parent", input: null });
			assert.deepEqual(await engine.waitForRun("parent", AbortSignal.timeout(3000)), {
				status: "completed",
				value: "running",
			});
			assert.equal(claimed, false);
			assert.deepEqual(await engine.getRun("foreign"), { status: "running" });
		} finally {
			await engine.cancelRun("foreign");
			await engine.close();
			await db.close();
		}
	},
);

it.each(["unmanaged", "openActivity", "reserveActivityChild", "forgetActivityChildren"] as const)(
	"rejects explicit activity receipts before execution when %s is unavailable",
	async (missing) => {
		const db = await openNodeSqliteDatabase(":memory:");
		const ownership = await openCloudflareOwnership(db);
		if (missing !== "unmanaged") delete ownership[missing];
		let calls = 0;
		const sim = createCloudflareWorkflowSimulator((binding) =>
			createCloudflareWorkflowHandler({
				binding,
				ownership,
				activityChildReceipts: true,
				workflows: [{ name: "parent", run: (wf) => wf.step("send", "send", null) }],
				activities: {
					async send() {
						calls++;
						return null;
					},
				},
			}),
		);
		const engine = new CloudflareWorkflowsEngine({
			binding: sim.binding,
			...(missing === "unmanaged" ? {} : { ownership }),
			pollIntervalMs: 25,
		});
		try {
			await engine.startRun({ runId: "parent", workflow: "parent", input: null });
			const result = await engine.waitForRun("parent", AbortSignal.timeout(3000));
			assert.equal(result.status, "failed");
			assert.match(
				result.status === "failed" ? result.error.message : "",
				/require managed ownership and all three/,
			);
			assert.equal(calls, 0);
		} finally {
			await engine.close();
			await db.close();
		}
	},
);

it.each(["openActivity", "reserveActivityChild", "forgetActivityChildren"] as const)(
	"retains the binding-only activity behavior when a coordinator omits %s",
	async (omitted) => {
		const db = await openNodeSqliteDatabase(":memory:");
		const ownership = await openCloudflareOwnership(db);
		delete ownership[omitted];
		const sim = createCloudflareWorkflowSimulator((binding) =>
			createCloudflareWorkflowHandler({
				binding,
				...(ownership && { ownership }),
				workflows: [retryParent, echoChild],
				activities: { send: retryChild },
			}),
		);
		const engine = new CloudflareWorkflowsEngine({
			binding: sim.binding,
			...(ownership && { ownership }),
			pollIntervalMs: 25,
		});
		try {
			await engine.startRun({ runId: "parent", workflow: "parent", input: null });
			assert.deepEqual(await engine.waitForRun("parent", AbortSignal.timeout(3000)), {
				status: "completed",
				value: { status: "completed", value: 1 },
			});
			assert.equal(sim.getInstance("child-2"), undefined);
		} finally {
			await engine.close();
			await db.close();
		}
	},
);
