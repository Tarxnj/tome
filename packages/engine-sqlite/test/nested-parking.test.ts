import { expectPresent } from "../../../test/expect-present.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	createRuntime,
	defineExtension,
	defineTool,
	InProcessEngine,
	MemoryConversationStore,
	ReplayTestEngine,
	type AgentStreamEvent,
	type ConversationStore,
	type DurableEngine,
	type ToolRegistration,
	type WorkflowDefinition,
} from "@tome/agent";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { describe, expect, it } from "vitest";
import { openNodeSqliteEngine } from "../src/node.ts";
import { openNodeSqliteStore } from "@tome/agent/store/sqlite/node";

const factories: { name: string; create(): Promise<{ engine: DurableEngine; store: ConversationStore }> }[] = [
	{
		name: "in-process",
		create: async () => ({ engine: new InProcessEngine(), store: new MemoryConversationStore() }),
	},
	{
		name: "replay",
		create: async () => ({
			engine: new ReplayTestEngine({ replayOnEveryStep: true }),
			store: new MemoryConversationStore(),
		}),
	},
	{
		name: "SQLite concurrency=1",
		create: async () => ({
			engine: await openNodeSqliteEngine(":memory:", { concurrency: 1, pollIntervalMs: 10 }),
			store: await openNodeSqliteStore(":memory:"),
		}),
	},
];

async function setup(factory: (typeof factories)[number], tools: ToolRegistration[]) {
	const { engine, store } = await factory.create();
	const scripted = fauxProvider();
	scripted.setResponses([
		fauxAssistantMessage([fauxToolCall("outer", {}, { id: "outer-call" })], { stopReason: "toolUse" }),
		fauxAssistantMessage("Finished"),
	]);
	const models = createModels();
	models.setProvider(scripted.provider);
	const model = scripted.getModel();
	const runtime = createRuntime({
		models,
		engine,
		store,
		extensions: [defineExtension({ name: "nested", tools })],
		ownsEngine: true,
		ownsStore: true,
		pollIntervalMs: 10,
	});
	const conversation = await runtime.createConversation({
		agent: { model: { provider: model.provider, modelId: model.id } },
	});
	return { runtime, conversation, engine, store };
}

it.each(["safe", "unsafe"] as const)(
	"signals a saved %s nested child address after closing and reopening SQLite",
	async (replay) => {
		const directory = mkdtempSync(join(tmpdir(), "tome-nested-signal-reopen-"));
		const path = join(directory, "agent.sqlite");
		let effects = 0,
			starts = 0;
		const checkpoints: unknown[] = [];
		const memos: unknown[] = [];
		const inner = defineTool({
			name: "inner",
			description: "Durable signal",
			parameters: Type.Object({}),
			replay,
			callers: ["tools"],
			async execute(_args, api) {
				if (!api.wake) {
					starts++;
					return { kind: "sleep", signals: [{ signal: "approve", key: "saved" }], checkpoint: { receipt: 42 } };
				}
				checkpoints.push({ checkpoint: api.checkpoint, wake: api.wake, runId: api.runId });
				return {};
			},
		});
		const outer = defineTool({
			name: "outer",
			description: "Replay-safe owner",
			parameters: Type.Object({}),
			replay: "safe",
			async execute(_args, api, context) {
				if (!(await api.getMemo("effect"))) {
					effects++;
					await api.putMemo("effect", true, { ifAbsent: true });
				}
				const result = await api.executeTool("inner", {}, context, { key: "saved" });
				memos.push(await api.getMemo("legacy"));
				return { isError: result.isError };
			},
		});
		const open = async (initial: boolean) => {
			const engine = await openNodeSqliteEngine(path, {
				workerId: "signal-reopen",
				reclaimOwnLeasesOnOpen: true,
				pollIntervalMs: 10,
				concurrency: 1,
			});
			const store = await openNodeSqliteStore(path);
			const scripted = fauxProvider();
			scripted.setResponses(
				initial
					? [fauxAssistantMessage([fauxToolCall("outer", {}, { id: "outer-call" })], { stopReason: "toolUse" })]
					: [fauxAssistantMessage("Recovered")],
			);
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();
			return {
				runtime: createRuntime({
					models,
					store,
					engine,
					extensions: [defineExtension({ name: "nested", tools: [inner, outer] })],
					ownsStore: true,
					ownsEngine: true,
					pollIntervalMs: 10,
				}),
				engine,
				store,
				model,
				scripted,
			};
		};
		const first = await open(true);
		const parked = Promise.withResolvers<string>();
		first.runtime.subscribe((event) => {
			if (event.type === "tool_parked") parked.resolve(event.runId);
		});
		try {
			const conversation = await first.runtime.createConversation({
				agent: { model: { provider: first.model.provider, modelId: first.model.id } },
			});
			const handle = await conversation.submit({ type: "input", content: "Wait for approval" });
			const childRunId = await parked.promise;
			const memoStepKey = "turn:0:tool:outer-call:exec:0";
			const legacyKey = `tool-memo-v2:${handle.runId}:${memoStepKey}:legacy`;
			await first.store.putMemo(legacyKey, { receipt: 42 });
			await first.runtime.close();
			const second = await open(false);
			try {
				expect(await second.runtime.sendSignal(childRunId, "approve", "saved", { by: "operator" })).toBe(
					"delivered",
				);
				const recovered = await second.runtime.submission(handle.id);
				if (!recovered) throw new Error("Missing recovered submission");
				expect((await recovered.wait()).status).toBe("done");
				expect(effects).toBe(1);
				expect(starts).toBe(1);
				expect(memos).toEqual([{ receipt: 42 }]);
				expect(await second.store.getMemo(legacyKey)).toEqual({ receipt: 42 });
				expect(
					await second.store.getMemo(`tool-memo-v3:${JSON.stringify([handle.runId, memoStepKey, "legacy"])}`),
				).toEqual({ receipt: 42 });
				expect(second.scripted.state.callCount).toBe(1);
				expect(checkpoints).toEqual([
					{
						checkpoint: { receipt: 42 },
						wake: { kind: "signal", signal: "approve", key: "saved", value: { by: "operator" } },
						runId: childRunId,
					},
				]);
			} finally {
				await second.runtime.close();
			}
		} finally {
			await first.runtime.close();
			rmSync(directory, { recursive: true, force: true });
		}
	},
);

for (const factory of factories) {
	describe(`durable nested parks (${factory.name})`, () => {
		it("keeps an unsafe parent live while its keyed child sleeps and preserves child memos and identity", async () => {
			let outerEffects = 0;
			const calls: { runId: string; callId: string; memo: unknown; checkpoint: unknown; wake: unknown }[] = [];
			const inner = defineTool({
				name: "inner",
				description: "Park once",
				parameters: Type.Object({}),
				callers: ["tools"],
				replay: "safe",
				async execute(_args, api) {
					const memo = await api.putMemo("identity", { id: 42 }, { ifAbsent: true });
					calls.push({ runId: api.runId, callId: api.callId, memo, checkpoint: api.checkpoint, wake: api.wake });
					if (!api.wake) return { kind: "sleep", until: api.now() + 15, checkpoint: { stage: "waiting" } };
					return { output: [{ type: "text", text: "child-finished" }] };
				},
			});
			const outer = defineTool({
				name: "outer",
				description: "Unsafe live parent",
				parameters: Type.Object({}),
				async execute(_args, api, context) {
					if (!api.wake) outerEffects++;
					const child = await api.executeTool("inner", {}, context, { key: "one" });
					expect(await api.executeTool("inner", {}, context, { key: "one" })).toEqual(child);
					return { isError: child.isError, ...(child.output !== undefined && { output: child.output }) };
				},
			});
			const { runtime, conversation } = await setup(factory, [inner, outer]);
			try {
				const result = await conversation.prompt("Park a child");
				expect(result.submission.status).toBe("done");
				expect(outerEffects).toBe(1);
				expect(calls).toHaveLength(2);
				expect(calls.map((call) => call.callId)).toEqual(["outer-call/one", "outer-call/one"]);
				expect(calls[1]).toEqual({
					runId: expectPresent(calls[0]).runId,
					callId: "outer-call/one",
					memo: { id: 42 },
					checkpoint: { stage: "waiting" },
					wake: { kind: "timeout" },
				});
			} finally {
				await runtime.close();
			}
		});

		it.each(["v1", "v2"])("migrates %s child memos and reuses them on wake", async (version) => {
			const seeded = Promise.withResolvers<void>();
			const observed: unknown[] = [];
			const inner = defineTool({
				name: "inner",
				description: "Read a legacy memo",
				parameters: Type.Object({}),
				callers: ["tools"],
				replay: "safe",
				async execute(_args, api) {
					observed.push(await api.getMemo("identity"));
					if (!api.wake) return { kind: "sleep", until: api.now() + 5 };
					return {};
				},
			});
			const outer = defineTool({
				name: "outer",
				description: "Wait for the saved memo",
				parameters: Type.Object({}),
				async execute(_args, api, context) {
					await seeded.promise;
					await api.executeTool("inner", {}, context, { key: "one" });
					return {};
				},
			});
			const { runtime, conversation, store } = await setup(factory, [inner, outer]);
			try {
				const handle = await conversation.submit({ type: "input", content: "Migrate nested memo" });
				const prefix = `turn:0:tool:outer-call:exec:0`;
				const oldKey =
					version === "v1"
						? `tool-memo:${handle.runId}:${prefix}:one:identity`
						: `tool-memo-v2:${handle.runId}:${prefix}/one:identity`;
				await store.putMemo(oldKey, { legacy: 42 });
				seeded.resolve();
				expect((await handle.wait()).status).toBe("done");
				expect(observed).toEqual([{ legacy: 42 }, { legacy: 42 }]);
				expect(await store.getMemo(oldKey)).toEqual({ legacy: 42 });
				expect(
					await store.getMemo(`tool-memo-v3:${JSON.stringify([handle.runId, `${prefix}/one`, "identity"])}`),
				).toEqual({ legacy: 42 });
			} finally {
				seeded.resolve();
				await runtime.close();
			}
		});

		it("signals only the addressed nested child and keeps sibling waits independent", async () => {
			const woke: string[] = [];
			const inner = defineTool({
				name: "inner",
				description: "Signal wait",
				parameters: Type.Object({ name: Type.String() }),
				callers: ["tools"],
				replay: "safe",
				async execute({ name }, api) {
					if (!api.wake)
						return { kind: "sleep", signals: [{ signal: "go", key: "shared" }], checkpoint: { name } };
					woke.push(name);
					api.output(name);
					expect(api.checkpoint).toEqual({ name });
					expect(api.wake).toEqual({ kind: "signal", signal: "go", key: "shared", value: name });
					return { output: [{ type: "text", text: name }] };
				},
			});
			let outerCalls = 0;
			const outer = defineTool({
				name: "outer",
				description: "Wait for two children",
				parameters: Type.Object({}),
				async execute(_args, api, context) {
					outerCalls++;
					const results = await Promise.all(
						["A", "B"].map((name) => api.executeTool("inner", { name }, context, { key: name })),
					);
					return { isError: results.some((result) => result.isError) };
				},
			});
			const { runtime, conversation, engine } = await setup(factory, [inner, outer]);
			const reported: AgentStreamEvent[] = [];
			const parked: Extract<AgentStreamEvent, { type: "tool_parked" }>[] = [];
			const ready = Promise.withResolvers<void>();
			runtime.subscribe((event) => {
				reported.push(event);
				if (event.type === "tool_parked") {
					parked.push(event);
					if (parked.length === 2) ready.resolve();
				}
			});
			try {
				const handle = await conversation.submit({ type: "input", content: "Park siblings" });
				await ready.promise;
				expect(parked.map((event) => event.parentRunId)).toEqual([handle.runId, handle.runId]);
				expect(new Set(parked.map((event) => event.runId)).size).toBe(2);
				expect(parked.every((event) => event.runId !== handle.runId)).toBe(true);
				const first = expectPresent(parked.find((event) => event.callId === "A"));
				const second = expectPresent(parked.find((event) => event.callId === "B"));
				expect(await runtime.sendSignal(first.runId, "go", "shared", "A")).toBe("delivered");
				await engine.waitForRun(first.runId);
				expect(woke).toEqual(["A"]);
				expect(await engine.getRun(second.runId)).toEqual({ status: "running" });
				expect(await runtime.sendSignal(second.runId, "go", "shared", "B")).toBe("delivered");
				expect((await handle.wait()).status).toBe("done");
				expect(woke).toEqual(["A", "B"]);
				for (const child of [first, second]) {
					for (const type of ["tool_start", "tool_progress", "tool_parked", "tool_end"]) {
						expect(reported).toContainEqual(
							expect.objectContaining({
								type,
								callId: child.callId,
								runId: child.runId,
								parentCallId: "outer-call",
								parentRunId: child.parentRunId,
							}),
						);
					}
				}
				expect(outerCalls).toBe(1);
			} finally {
				await runtime.close();
			}
		});

		it("drains a background parked child's cancellation when its parent returns", async () => {
			const parked = Promise.withResolvers<string>();
			const cancelled: unknown[] = [];
			const inner = defineTool({
				name: "inner",
				description: "Owned background wait",
				parameters: Type.Object({}),
				callers: ["tools"],
				replay: "safe",
				async execute() {
					return { kind: "sleep", signals: [{ signal: "never", key: "one" }], checkpoint: { lock: "owned" } };
				},
				async cancel(_args, api) {
					await Promise.resolve();
					cancelled.push(api.checkpoint);
				},
			});
			const outer = defineTool({
				name: "outer",
				description: "Leave background child",
				parameters: Type.Object({}),
				async execute(_args, api, context) {
					await api.executeTool("inner", {}, context, { key: "background", wait: false });
					await parked.promise;
					return {};
				},
			});
			const { runtime, conversation, engine } = await setup(factory, [inner, outer]);
			runtime.subscribe((event) => {
				if (event.type === "tool_parked") parked.resolve(event.runId);
			});
			try {
				expect((await conversation.prompt("Return after park")).submission.status).toBe("done");
				expect(cancelled).toEqual([{ lock: "owned" }]);
				expect((await engine.getRun(await parked.promise))?.status).toBe("cancelled");
			} finally {
				await runtime.close();
			}
		});

		it("aborts a repeatedly parked child with its latest committed checkpoint", async () => {
			const checkpoints: unknown[] = [];
			const inner = defineTool({
				name: "inner",
				description: "Park twice",
				parameters: Type.Object({}),
				callers: ["tools"],
				replay: "safe",
				async execute(_args, api) {
					if (!api.wake) return { kind: "sleep", until: api.now(), checkpoint: { stage: 1 } };
					return { kind: "sleep", signals: [{ signal: "never", key: "one" }], checkpoint: { stage: 2 } };
				},
				async cancel(_args, api) {
					checkpoints.push(api.checkpoint);
				},
			});
			const outer = defineTool({
				name: "outer",
				description: "Await child",
				parameters: Type.Object({}),
				async execute(_args, api, context) {
					await api.executeTool("inner", {}, context);
					return {};
				},
			});
			const { runtime, conversation } = await setup(factory, [inner, outer]);
			const ready = Promise.withResolvers<void>();
			let parks = 0;
			runtime.subscribe((event) => {
				if (event.type === "tool_parked" && ++parks === 2) ready.resolve();
			});
			try {
				const handle = await conversation.submit({ type: "input", content: "Cancel second park" });
				await ready.promise;
				await conversation.abort();
				expect((await handle.wait()).status).toBe("unanswered");
				expect(checkpoints).toEqual([{ stage: 2 }]);
			} finally {
				await runtime.close();
			}
		});

		it.each(["allSettled", "any", "failFast"] as const)(
			"joins existing runs through a nested %s park",
			async (policy) => {
				let outcomes: unknown;
				const inner = defineTool({
					name: "inner",
					description: "Join workflows",
					parameters: Type.Object({}),
					callers: ["tools"],
					replay: "safe",
					async execute(_args, api) {
						if (!api.wake) return { kind: "wait", runIds: ["nested-target-good", "nested-target-bad"], policy };
						expect(api.wake.kind).toBe("children");
						if (api.wake.kind === "children") outcomes = api.wake.outcomes;
						return {};
					},
				});
				const outer = defineTool({
					name: "outer",
					description: "Join through a nested tool",
					parameters: Type.Object({}),
					async execute(_args, api, context) {
						return { isError: (await api.executeTool("inner", {}, context)).isError };
					},
				});
				const { runtime, conversation, engine } = await setup(factory, [inner, outer]);
				const targetReady = Promise.withResolvers<void>();
				let readyCount = 0;
				const target: WorkflowDefinition<{ fail: boolean }, string> = {
					name: "nested-target",
					async run(wf, input) {
						await wf.step("ready", "nested-target-ready", null);
						await wf.waitForSignal("gate", [{ signal: "finish", key: "one" }]);
						if (input.fail) throw new Error("Expected target failure");
						return "target-completed";
					},
				};
				engine.register({
					workflows: [target],
					activities: {
						"nested-target-ready": async () => {
							if (++readyCount === 2) targetReady.resolve();
							return null;
						},
					},
				});
				const parked = Promise.withResolvers<void>();
				runtime.subscribe((event) => {
					if (event.type === "tool_parked") parked.resolve();
				});
				try {
					await engine.startRun({ runId: "nested-target-good", workflow: target.name, input: { fail: false } });
					await engine.startRun({ runId: "nested-target-bad", workflow: target.name, input: { fail: true } });
					await targetReady.promise;
					const handle = await conversation.submit({ type: "input", content: "Join targets" });
					await parked.promise;
					if (policy !== "failFast")
						await engine.sendSignal({ runId: "nested-target-good", signal: "finish", key: "one", payload: true });
					if (policy !== "any")
						await engine.sendSignal({ runId: "nested-target-bad", signal: "finish", key: "one", payload: true });
					let deadline: ReturnType<typeof setTimeout> | undefined;
					try {
						const result = await Promise.race([
							handle.wait(),
							new Promise<never>((_resolve, reject) => {
								deadline = setTimeout(
									() => reject(new Error("Nested join did not release its workflow dependencies")),
									2000,
								);
							}),
						]);
						expect(result.status).toBe("done");
					} finally {
						if (deadline) clearTimeout(deadline);
					}
					if (policy === "allSettled")
						expect(outcomes).toEqual([
							{ runId: "nested-target-good", status: "completed", value: "target-completed" },
							{ runId: "nested-target-bad", status: "failed", error: "Expected target failure" },
						]);
					else if (policy === "any")
						expect(outcomes).toEqual([
							{ runId: "nested-target-good", status: "completed", value: "target-completed" },
						]);
					else
						expect(outcomes).toEqual([
							{ runId: "nested-target-bad", status: "failed", error: "Expected target failure" },
						]);
				} finally {
					await engine.cancelRun("nested-target-good");
					await engine.cancelRun("nested-target-bad");
					await runtime.close();
				}
			},
		);
	});
}
