import { assertPresent, expectPresent } from "../../../test/expect-present.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall, Type } from "@tome/ai";
import { describe, expect, it } from "vitest";
import {
	AssistantEntry,
	CompactionEntry,
	createRuntime,
	defineAgent,
	defineExtension,
	defineTool,
	defineState,
	InProcessEngine,
	MemoryConversationStore,
	ReplayTestEngine,
	section,
	ToolResultEntry,
	type AgentStreamEvent,
	type ConversationId,
	type ConversationStore,
	type DurableEngine,
	type EntryId,
} from "../src/index.ts";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";

type HarnessFactory = () => Promise<{
	readonly engine: DurableEngine;
	readonly store: ConversationStore;
	readonly replayEngine?: ReplayTestEngine;
}>;

const harnesses: readonly { readonly name: string; readonly create: HarnessFactory }[] = [
	{
		name: "InProcessEngine + MemoryConversationStore",
		create: async () => ({
			engine: new InProcessEngine(),
			store: new MemoryConversationStore(),
		}),
	},
	{
		name: "ReplayTestEngine + SqliteConversationStore",
		create: async () => {
			const replayEngine = new ReplayTestEngine({ replayOnEveryStep: true });
			return {
				engine: replayEngine,
				store: await openNodeSqliteStore(":memory:"),
				replayEngine,
			};
		},
	},
];

for (const harness of harnesses) {
	describe(`AgentRuntime (${harness.name})`, () => {
		it("keeps the prior prompt and chains payload hooks across a failing extension", async () => {
			const { engine, store } = await harness.create();
			const scripted = fauxProvider();
			scripted.setResponses([fauxAssistantMessage("First"), fauxAssistantMessage("Second")]);
			const models = createModels();
			const model = scripted.getModel();
			const requests: unknown[] = [];
			const reports: unknown[] = [];
			const sent: string[] = [];
			models.setProvider({
				...scripted.provider,
				streamSimple(m, context, options) {
					sent.push(JSON.stringify(context.messages));
					requests.push(options?.onPayload?.("input", m));
					return scripted.provider.streamSimple(m, context, options);
				},
			});
			const runtime = createRuntime({
				models,
				engine,
				store,
				ownsEngine: true,
				ownsStore: true,
				onReport: (_error, info) => {
					reports.push(info);
				},
				extensions: [
					defineExtension({
						name: "reference",
						sections: [
							section("brief", async (input) => {
								await input.getState("brief");
								if (sent.length) throw new Error("Reference unavailable");
								return "Latest valid brief";
							}),
						],
						hooks: { beforeProviderRequest: ({ payload }) => ({ payload: [payload, "a"] }) },
					}),
					defineExtension({
						name: "optional",
						hooks: {
							beforeProviderRequest() {
								throw new Error("Unavailable");
							},
						},
					}),
					defineExtension({
						name: "finish",
						hooks: { beforeProviderRequest: ({ payload }) => ({ payload: [payload, "b"] }) },
					}),
				],
			});
			try {
				const conv = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id } },
				});
				for (const text of ["Start", "Continue"]) expect((await conv.prompt(text)).submission.status).toBe("done");
				const expected = [["input", "a"], "b"];
				expect(await Promise.all(requests)).toEqual([expected, expected]);
				expect(sent[0]).toContain("Latest valid brief");
				expect(sent[1]).toContain("Latest valid brief");
				expect(reports).toMatchObject([
					{ kind: "extension_error", extension: "optional", hook: "beforeProviderRequest" },
					{ kind: "extension_error", extension: "reference" },
					{ kind: "extension_error", extension: "optional", hook: "beforeProviderRequest" },
				]);
			} finally {
				await runtime.close();
			}
		});

		it("runs defineAgent with zero implicit tools, custom prompt sections, and live streaming events", async () => {
			const { engine, store, replayEngine } = await harness.create();
			const scripted = fauxProvider();
			scripted.setResponses([fauxAssistantMessage("Hello from tome!")]);
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();

			const agent = defineAgent({
				name: "greeter",
				model: { provider: model.provider, modelId: model.id },
				instructions: "Be concise.",
				sections: [section("persona", () => "Friendly assistant")],
			});

			const runtime = createRuntime({ models, engine, store, ownsEngine: true, ownsStore: true });
			const events: AgentStreamEvent[] = [];
			runtime.subscribe((e) => events.push(e));

			try {
				const input = { ...fauxText("Hi there") };
				const pending = runtime.run(agent, [input]);
				input.text = "Later draft";
				const result = await pending;
				expect(result.messages.find((message) => message.role === "user")?.content).toEqual([fauxText("Hi there")]);
				expect(result.submission.status).toBe("done");
				expect(result.answer?.content).toEqual([{ type: "text", text: "Hello from tome!" }]);
				expect((await result.conversation.agent()).tools).toEqual([]);
				expect(events.some((e) => e.type === "run_start")).toBe(true);
				expect(events.some((e) => e.type === "assistant_event")).toBe(true);
				expect(events.some((e) => e.type === "run_end")).toBe(true);

				if (replayEngine) {
					const runStart = events.find((e) => e.type === "run_start");
					expect(runStart && replayEngine.replayCount(runStart.runId)).toBeGreaterThan(2);
				}
			} finally {
				await runtime.close();
			}
		});

		it("executes multi-turn tools, enforces beforeTool block/rewrite/fail-closed, and runs afterTool/afterTools", async () => {
			const { engine, store } = await harness.create();
			const scripted = fauxProvider();
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();

			const executed: Array<{ name: string; value: number }> = [];
			const addTool = defineTool({
				name: "add",
				description: "Add two numbers",
				parameters: Type.Object({ a: Type.Number(), b: Type.Number() }),
				replay: "safe",
				async execute({ a, b }, api) {
					executed.push({ name: "add", value: a + b });
					api.output(`sum=${a + b}`);
					return { output: [{ type: "text", text: String(a + b) }] };
				},
			});
			const forbiddenTool = defineTool({
				name: "danger",
				description: "Blocked tool",
				parameters: Type.Object({}),
				async execute() {
					executed.push({ name: "danger", value: 1 });
					return { output: [{ type: "text", text: "ran" }] };
				},
			});
			const crashGateTool = defineTool({
				name: "crash_gate",
				description: "Tool whose gate throws",
				parameters: Type.Object({}),
				async execute() {
					executed.push({ name: "crash_gate", value: 1 });
					return { output: [{ type: "text", text: "ran" }] };
				},
			});

			const guardExt = defineExtension({
				name: "guards",
				tools: [addTool, forbiddenTool, crashGateTool],
				hooks: {
					beforeTool(call) {
						if (call.name === "danger") return { kind: "block", reason: "Policy denied" };
						if (call.name === "crash_gate") throw new Error("Gate exploded");
						if (call.name === "add") return { kind: "allow", arguments: { a: 20, b: 22 } };
						return undefined;
					},
					afterTool(call, result) {
						if (call.name === "add") {
							return { ...result, output: [{ type: "text", text: "42 (verified)" }] };
						}
						return undefined;
					},
				},
			});

			scripted.setResponses([
				fauxAssistantMessage(
					[
						fauxToolCall("add", { a: 1, b: 2 }, { id: "c1" }),
						fauxToolCall("danger", {}, { id: "c2" }),
						fauxToolCall("crash_gate", {}, { id: "c3" }),
					],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage("All handled."),
			]);

			const runtime = createRuntime({
				models,
				engine,
				store,
				extensions: [guardExt],
				ownsEngine: true,
				ownsStore: true,
			});

			try {
				const conv = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id }, toolExecution: "sequential" },
				});
				const result = await conv.prompt("Run tools");
				expect(result.submission.status).toBe("done");
				expect(executed).toEqual([{ name: "add", value: 42 }]);
				const toolEntries = (await conv.entries({}, 50)).items.filter(ToolResultEntry.is);
				expect(toolEntries).toHaveLength(3);
				const msgs = toolEntries.flatMap((e) => e.model ?? []);
				expect(msgs[0]).toMatchObject({
					toolCallId: "c1",
					isError: false,
					content: [{ type: "text", text: "42 (verified)" }],
				});
				expect(msgs[1]).toMatchObject({
					toolCallId: "c2",
					isError: true,
					content: [{ type: "text", text: "<runtime>\n[error] Policy denied\n</runtime>" }],
				});
				expect(msgs[2]).toMatchObject({ toolCallId: "c3", isError: true });
			} finally {
				await runtime.close();
			}
		});

		it("parks and resumes tools via ToolPark signals and handles beforeTool approval gates", async () => {
			const { engine, store } = await harness.create();
			const scripted = fauxProvider();
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();

			let approved = false;
			let resumedCheckpoint: unknown;

			const deployTool = defineTool({
				name: "deploy",
				description: "Deploy with two-step approval and wait",
				parameters: Type.Object({ env: Type.String() }),
				replay: "safe",
				async execute({ env }, api) {
					if (!api.wake) {
						return {
							kind: "sleep",
							signals: [{ signal: "deploy.done", key: env }],
							checkpoint: { stage: "waiting-ci", env },
						};
					}
					resumedCheckpoint = api.checkpoint;
					return {
						output: [{ type: "text", text: `deployed:${env}:${JSON.stringify(api.wake)}` }],
					};
				},
			});

			const approvalExt = defineExtension({
				name: "approvals",
				tools: [deployTool],
				hooks: {
					beforeTool(call) {
						if (call.name === "deploy" && !approved) {
							return {
								kind: "sleep",
								sleep: { signals: [{ signal: "human.approve", key: call.id }] },
							};
						}
						return undefined;
					},
				},
			});

			scripted.setResponses([
				fauxAssistantMessage([fauxToolCall("deploy", { env: "prod" }, { id: "call-deploy" })], {
					stopReason: "toolUse",
				}),
				fauxAssistantMessage("Deployment finished."),
			]);

			const runtime = createRuntime({
				models,
				engine,
				store,
				extensions: [approvalExt],
				ownsEngine: true,
				ownsStore: true,
			});

			const parked = Promise.withResolvers<string>();
			runtime.subscribe((event) => {
				if (event.type === "tool_parked") parked.resolve(event.runId);
			});

			try {
				const conv = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id } },
				});
				const handle = await conv.submit({ type: "input", content: "Deploy to prod" });
				const runId = expectPresent(handle.runId);

				await new Promise((r) => setTimeout(r, 25));
				approved = true;
				expect(await runtime.sendSignal(runId, "human.approve", "call-deploy", { by: "alice" })).toBe("delivered");

				await parked.promise;
				expect(await runtime.sendSignal(runId, "deploy.done", "prod", { build: 99 })).toBe("delivered");

				const settled = await handle.wait();
				expect(settled.status).toBe("done");
				expect(resumedCheckpoint).toEqual({ stage: "waiting-ci", env: "prod" });
			} finally {
				await runtime.close();
			}
		});

		it("cancels a parked tool cleanly via tool.cancel() on conversation.abort()", async () => {
			const { engine, store } = await harness.create();
			const scripted = fauxProvider();
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();

			let cancelledCheckpoint: unknown;
			const cleared = defineState({ namespace: "app.released", initial: () => 0 });
			const parked = Promise.withResolvers<void>();

			const waitTool = defineTool({
				name: "wait_forever",
				description: "Parks until cancelled",
				parameters: Type.Object({}),
				replay: "safe",
				async execute(_args, api) {
					const phase = await api.getState<string>("app.cleanup");
					await api.putState("app.cleanup", `${phase}:waiting`);
					return {
						kind: "sleep",
						signals: [{ signal: "never", key: "k" }],
						checkpoint: { ticket: "T-42" },
					};
				},
				async cancel(_args, api, context) {
					const first = (await api.entries()).items[0];
					if (!first) throw new Error("Missing input");
					expect((await api.entry(first.id))?.id).toBe(first.id);
					expect((await api.agent()).tools.some((tool) => tool.name === "wait_forever")).toBe(true);
					expect(Number.isFinite(api.now())).toBe(true);
					expect(api.retainedOutput()).toMatchObject({ text: "", truncated: false });
					expect(await api.getMemo("ticket")).toBeUndefined();
					await expect(api.putMemo("ticket", 1)).rejects.toThrow(/cancel/);
					if (!api.updateStateWithMemo) throw new Error("Missing memo handler");
					await expect(
						api.updateStateWithMemo("app.released", () => 5, { key: "ticket", value: 1 }),
					).rejects.toThrow(/cancel/);
					await expect(api.executeTool("wait_forever", {}, context)).rejects.toThrow(/nested tools/);
					expect(await api.getState("app.cleanup")).toBe("assigned:waiting");
					await api.putState("app.cleanup", "started");
					expect(await api.getState("app.cleanup")).toBe("started");
					expect(await api.readState(cleared)).toBe(0);
					await api.writeState(cleared, 1);
					await api.updateState(cleared, (n) => n + 1);
					cancelledCheckpoint = api.checkpoint;
				},
			});

			scripted.setResponses([
				fauxAssistantMessage([fauxToolCall("wait_forever", {}, { id: "c-wait" })], { stopReason: "toolUse" }),
			]);

			const runtime = createRuntime({
				models,
				engine,
				store,
				extensions: [
					defineExtension({
						name: "wait",
						tools: [waitTool],
						hooks: {
							async beforeTool(_call, api, context) {
								await api.putState("app.cleanup", "assigned", undefined, context);
							},
						},
					}),
				],
				ownsEngine: true,
				ownsStore: true,
			});

			runtime.subscribe((e) => {
				if (e.type === "tool_parked") parked.resolve();
			});

			try {
				const conv = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id } },
				});
				const handle = await conv.submit({ type: "input", content: "Wait" });
				await parked.promise;
				await conv.abort({ runId: "older-run", reason: "too late" });
				expect((await store.getActiveRun(conv.id))?.runId).toBe(handle.runId);
				await conv.abort({ runId: expectPresent(handle.runId), reason: "stop now" });
				const settled = await handle.wait();
				expect(settled.status).toBe("unanswered");
				expect(settled.settlement).toMatchObject({ status: "unanswered", reason: "aborted" });
				expect(cancelledCheckpoint).toEqual({ ticket: "T-42" });
				expect(await conv.readState(cleared)).toBe(2);
				expect(await conv.getState("app.cleanup")).toBe("started");
			} finally {
				await runtime.close();
			}
		});

		it("supports steering, follow-ups, retries, compaction, and asOf forking", async () => {
			const { engine, store } = await harness.create();
			const scripted = fauxProvider();
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();

			const gate = Promise.withResolvers<void>();
			const slowTool = defineTool({
				name: "slow",
				description: "Waits for test signal",
				parameters: Type.Object({}),
				replay: "safe",
				async execute() {
					await gate.promise;
					return { output: [{ type: "text", text: "slow-done" }] };
				},
			});

			const retryableError = fauxAssistantMessage("", {
				stopReason: "error",
				errorMessage: "429 rate limit exceeded",
			});

			scripted.setResponses([
				retryableError,
				fauxAssistantMessage([fauxToolCall("slow", {}, { id: "c-slow" })], { stopReason: "toolUse" }),
				fauxAssistantMessage([fauxText("Steered response.")]),
				fauxAssistantMessage([fauxText("Follow-up response.")]),
				fauxAssistantMessage([fauxText("## Goal\nCompacted handover summary.")]),
			]);

			const runtime = createRuntime({
				models,
				engine,
				store,
				extensions: [defineExtension({ name: "slow", tools: [slowTool] })],
				settings: { retry: { enabled: true, maxRetries: 2, baseDelayMs: 5, maxDelayMs: 10 } },
				ownsEngine: true,
				ownsStore: true,
			});

			const toolStarted = Promise.withResolvers<void>();
			runtime.subscribe((e) => {
				if (e.type === "tool_start") toolStarted.resolve();
			});

			try {
				const conv = await runtime.createConversation({
					agent: {
						model: { provider: model.provider, modelId: model.id },
						compaction: { keepRecentTokens: 1 },
					},
				});

				const firstHandle = await conv.submit({ type: "input", content: "Start slow work" });
				await toolStarted.promise;

				const steerHandle = await conv.steer("Change direction");
				const followHandle = await conv.followUp("And one more thing");
				gate.resolve();

				const [s1, s2, s3] = await Promise.all([firstHandle.wait(), steerHandle.wait(), followHandle.wait()]);
				expect(s1.status).toBe("done");
				expect(s2.status).toBe("done");
				expect(s3.status).toBe("done");

				const entriesBeforeFork = (await conv.entries({}, 100)).items;
				const firstAssistant = expectPresent(entriesBeforeFork.find(AssistantEntry.is));
				const fork = await conv.fork(firstAssistant.id);
				expect((await fork.entries({}, 100)).items.at(-1)?.id).toBe(firstAssistant.id);

				const compacted = await conv.compact("Keep key facts");
				expect(compacted.status).toBe("completed");
				if (compacted.status === "completed") {
					expect(compacted.value.status).toBe("compacted");
				}
				const afterCompact = (await conv.entries({}, 100)).items;
				expect(afterCompact.some(CompactionEntry.is)).toBe(true);
			} finally {
				await runtime.close();
			}
		});

		it("executes parallel tools concurrently without duplicating calls under replay", async () => {
			const { engine, store } = await harness.create();
			const scripted = fauxProvider();
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();

			const calls: string[] = [];
			let active = 0;
			let maxActive = 0;
			const bothStarted = Promise.withResolvers<void>();

			const workTool = defineTool({
				name: "work",
				description: "Runs concurrently",
				parameters: Type.Object({ id: Type.String() }),
				executionMode: "parallel",
				replay: "safe",
				async execute({ id }) {
					calls.push(id);
					active++;
					maxActive = Math.max(maxActive, active);
					if (active >= 2) bothStarted.resolve();
					await Promise.race([bothStarted.promise, new Promise((r) => setTimeout(r, 25))]);
					active--;
					return { output: [{ type: "text", text: `done:${id}` }] };
				},
			});

			scripted.setResponses([
				fauxAssistantMessage(
					[fauxToolCall("work", { id: "a" }, { id: "c-a" }), fauxToolCall("work", { id: "b" }, { id: "c-b" })],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage("Both completed."),
			]);

			const runtime = createRuntime({
				models,
				engine,
				store,
				extensions: [defineExtension({ name: "parallel", tools: [workTool] })],
				ownsEngine: true,
				ownsStore: true,
			});

			try {
				const conv = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id }, toolExecution: "parallel" },
				});
				const res = await conv.prompt("Run in parallel");
				expect(res.submission.status).toBe("done");
				expect(maxActive).toBe(2);
				expect([...calls].sort()).toEqual(["a", "b"]);
				const toolEntries = (await conv.entries({}, 50)).items.filter(ToolResultEntry.is);
				expect(toolEntries).toHaveLength(2);
			} finally {
				await runtime.close();
			}
		});

		it("recovers from context overflow via automatic compaction even when retries are disabled", async () => {
			const { engine, store } = await harness.create();
			const scripted = fauxProvider();
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();

			scripted.setResponses([
				fauxAssistantMessage("First answer with enough history to create a compaction cut."),
				fauxAssistantMessage("", {
					stopReason: "error",
					errorMessage: "prompt is too long: 210000 tokens > 200000 maximum",
				}),
				fauxAssistantMessage("## Goal\nRecovered from overflow via compaction."),
				fauxAssistantMessage("Succeeded after automatic overflow compaction!"),
			]);

			const runtime = createRuntime({
				models,
				engine,
				store,
				settings: { retry: { enabled: false, maxRetries: 0, baseDelayMs: 5, maxDelayMs: 10 } },
				ownsEngine: true,
				ownsStore: true,
			});

			try {
				const conv = await runtime.createConversation({
					agent: {
						model: { provider: model.provider, modelId: model.id },
						compaction: { enabled: true, keepRecentTokens: 1 },
					},
				});
				const first = await conv.prompt("Establish history");
				expect(first.submission.status).toBe("done");

				const second = await conv.prompt("Trigger overflow recovery");
				expect(second.submission.status).toBe("done");
				expect(second.answer?.content).toEqual([
					{ type: "text", text: "Succeeded after automatic overflow compaction!" },
				]);
				expect((await conv.entries({}, 100)).items.some(CompactionEntry.is)).toBe(true);
			} finally {
				await runtime.close();
			}
		});

		it("polls DeferredHandle to completion and calls cancelDeferred on abort", async () => {
			const { engine, store } = await harness.create();
			const scripted = fauxProvider({ deferred: { pendingFetches: 1, pollAfterMs: 10 } });
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();

			scripted.setResponses([fauxAssistantMessage("Deferred result arrived.")]);

			const runtime = createRuntime({
				models,
				engine,
				store,
				settings: { stream: { deferred: true } },
				ownsEngine: true,
				ownsStore: true,
			});

			try {
				const conv = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id } },
				});
				const res = await conv.prompt("Wait for deferred response");
				expect(res.submission.status).toBe("done");
				expect(res.answer?.content).toEqual([{ type: "text", text: "Deferred result arrived." }]);
				expect(scripted.state.deferredFetchCount).toBe(2);
			} finally {
				await runtime.close();
			}

			const { engine: engine2, store: store2 } = await harness.create();
			const slowDeferred = fauxProvider({ deferred: { pendingFetches: 10, pollAfterMs: 500 } });
			const models2 = createModels();
			models2.setProvider(slowDeferred.provider);
			const model2 = slowDeferred.getModel();
			slowDeferred.setResponses([fauxAssistantMessage("Never finishes")]);

			const runtime2 = createRuntime({
				models: models2,
				engine: engine2,
				store: store2,
				settings: { stream: { deferred: true } },
				ownsEngine: true,
				ownsStore: true,
			});

			try {
				const conv = await runtime2.createConversation({
					agent: { model: { provider: model2.provider, modelId: model2.id } },
				});
				const handle = await conv.submit({ type: "input", content: "Abort while deferred" });
				await new Promise((r) => setTimeout(r, 30));
				await conv.abort("cancel batch job");
				const settled = await handle.wait();
				expect(settled.status).toBe("unanswered");
				expect(slowDeferred.state.cancelledDeferred).toHaveLength(1);
			} finally {
				await runtime2.close();
			}
		});
	});
}

describe("Replay crash-recovery, stale-run healing, and SQLite reopen persistence", () => {
	it("does not duplicate AssistantEntry or re-execute completed tool when worker crashes after DB commit and before engine journal ack", async () => {
		const replayEngine = new ReplayTestEngine({ replayOnEveryStep: true });
		const store = await openNodeSqliteStore(":memory:");
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		let sideEffectRuns = 0;
		const chargeTool = defineTool({
			name: "charge_card",
			description: "Unsafe side-effect tool",
			parameters: Type.Object({ amount: Type.Number() }),
			replay: "unsafe",
			async execute({ amount }) {
				sideEffectRuns++;
				return { output: [{ type: "text", text: `charged:${amount}` }] };
			},
		});

		scripted.setResponses([
			fauxAssistantMessage([fauxToolCall("charge_card", { amount: 50 }, { id: "c-pay" })], {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage("Payment confirmed."),
		]);

		const runtime = createRuntime({
			models,
			engine: replayEngine,
			store,
			extensions: [defineExtension({ name: "billing", tools: [chargeTool] })],
			ownsEngine: true,
			ownsStore: true,
		});

		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const handle = await conv.submit({ type: "input", content: "Charge $50" });
			replayEngine.injectCrashAfterActivityOnce(expectPresent(handle.runId), "turn:0:tool:c-pay:exec:0");

			const settled = await handle.wait();
			expect(settled.status).toBe("done");
			expect(sideEffectRuns).toBe(1);

			const toolEntries = (await conv.entries({}, 100)).items.filter(ToolResultEntry.is);
			expect(toolEntries).toHaveLength(1);
			expect(expectPresent(toolEntries[0]).model?.[0]).toMatchObject({
				role: "toolResult",
				toolCallId: "c-pay",
				isError: false,
				content: [{ type: "text", text: "charged:50" }],
			});
		} finally {
			await runtime.close();
		}
	});

	it("heals a stale activeRun via conversation.abort() after an external engine crash", async () => {
		const store = await openNodeSqliteStore(":memory:");
		const engine = new InProcessEngine();
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();
		scripted.setResponses([fauxAssistantMessage("Recovered cleanly!")]);

		const runtime = createRuntime({ models, engine, store, ownsEngine: true, ownsStore: true });
		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const orphaned = await store.admitSubmission(
				conv.id,
				{ type: "input", content: "Orphaned prompt" },
				{ now: Date.now(), runIdFactory: () => "run:dead-worker-99" },
			);
			expect(orphaned.action).toBe("start_run");
			expect((await store.getActiveRun(conv.id))?.runId).toBe("run:dead-worker-99");

			await conv.abort("heal stale worker");
			expect(await store.getActiveRun(conv.id)).toBeUndefined();

			const next = await conv.prompt("Continue after heal");
			expect(next.submission.status).toBe("done");
			expect(next.answer?.content).toEqual([{ type: "text", text: "Recovered cleanly!" }]);
		} finally {
			await runtime.close();
		}
	});

	it("persists history, state, and forks across closing and reopening a file-backed SQLite store", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-reopen-"));
		const dbPath = join(dir, "tome.sqlite");
		try {
			const scripted1 = fauxProvider();
			const models1 = createModels();
			models1.setProvider(scripted1.provider);
			const model1 = scripted1.getModel();
			scripted1.setResponses([fauxAssistantMessage("First process answer.")]);

			const runtime1 = createRuntime({
				models: models1,
				store: await openNodeSqliteStore(dbPath),
				ownsStore: true,
			});
			let convId: ConversationId;
			let firstAnswerId: EntryId;
			try {
				const conv = await runtime1.createConversation({
					agent: { model: { provider: model1.provider, modelId: model1.id } },
				});
				convId = conv.id;
				await conv.putState("app.meta", { counter: 7 }, { forkPolicy: "asOf" });
				const first = await conv.prompt("Hello from process 1");
				expect(first.submission.status).toBe("done");
				firstAnswerId = expectPresent(first.answerEntryId);
			} finally {
				await runtime1.close();
			}

			const scripted2 = fauxProvider();
			const models2 = createModels();
			models2.setProvider(scripted2.provider);
			scripted2.setResponses([fauxAssistantMessage("Second process answer.")]);

			const runtime2 = createRuntime({
				models: models2,
				store: await openNodeSqliteStore(dbPath),
				ownsStore: true,
			});
			try {
				const reopened = await runtime2.openConversation(convId);
				expect(reopened).toBeDefined();
				assertPresent(reopened);
				expect(await reopened.getState("app.meta")).toEqual({ counter: 7 });

				await reopened.putState("app.meta", { counter: 99 }, { forkPolicy: "asOf" });
				const forked = await reopened.fork(firstAnswerId);
				expect(await forked.getState("app.meta")).toEqual({ counter: 7 });

				const second = await reopened.prompt("Hello from process 2");
				expect(second.submission.status).toBe("done");
				expect(second.answer?.content).toEqual([{ type: "text", text: "Second process answer." }]);
				expect(second.messages.filter((m) => m.role === "assistant")).toHaveLength(2);
			} finally {
				await runtime2.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
