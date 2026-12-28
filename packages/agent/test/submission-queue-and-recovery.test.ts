import { assertPresent, expectPresent } from "../../../test/expect-present.ts";
import { contentText, createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { BACKGROUND_CONTEXT as context, withAbortSignal } from "@tome/spine/context";
import { truncateHeadOf } from "@tome/spine/output";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { describe, expect, it } from "vitest";
import {
	AssistantEntry,
	ConversationIdle,
	conversationId,
	createRuntime,
	defineAgent,
	defineExtension,
	defineTool,
	InProcessEngine,
	LiveStreamHub,
	MemoryConversationStore,
	ResetEntry,
	SqliteConversationStore,
	submissionId,
	ToolResultEntry,
	type AgentStreamEvent,
	type WorkflowDefinition,
} from "../src/index.ts";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";
import { resultText } from "../../../test/tool-result.ts";

describe("Turn loop, hooks, submission controls, runtime usage, and abort safety", () => {
	it("drains queued follow-ups before onYield, resets maxTurns across boundaries, stamps thinkingLevel, and blocks unoffered tools even when zero tools are offered", async () => {
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		let yieldCalls = 0;
		let pauseRuns = 0;
		let secretRuns = 0;
		const gate = Promise.withResolvers<void>();
		const toolStarted = Promise.withResolvers<void>();

		const pauseTool = defineTool({
			name: "pause_once",
			description: "Pauses once",
			parameters: Type.Object({}),
			replay: "safe",
			async execute() {
				pauseRuns++;
				toolStarted.resolve();
				await gate.promise;
				return { output: [{ type: "text", text: "resumed" }] };
			},
		});
		const unofferedTool = defineTool({
			name: "hidden_exec",
			description: "Hidden from model",
			parameters: Type.Object({}),
			callers: ["tools"],
			async execute() {
				secretRuns++;
				return { output: [{ type: "text", text: "should-not-run" }] };
			},
		});

		let shouldYieldContinue = true;
		const yieldExt = defineExtension({
			name: "yield-ext",
			tools: [pauseTool, unofferedTool],
			hooks: {
				onYield() {
					yieldCalls++;
					if (shouldYieldContinue) {
						shouldYieldContinue = false;
						return { continue: "Auto continuation" };
					}
					return undefined;
				},
			},
		});

		const runtime = createRuntime({ models, extensions: [yieldExt] });
		try {
			const convTool = await runtime.createConversation({
				agent: {
					model: { provider: model.provider, modelId: model.id },
					thinkingLevel: "high",
					maxTurns: 2,
				},
			});
			scripted.setResponses([
				fauxAssistantMessage([fauxToolCall("pause_once", {}, { id: "p1" })], { stopReason: "toolUse" }),
				fauxAssistantMessage("Answer 1."),
				fauxAssistantMessage("Answer to queued follow-up."),
				fauxAssistantMessage("Answer after onYield continuation."),
			]);
			const h1 = await convTool.submit({ type: "input", content: "Start" });
			await toolStarted.promise;
			const h2 = await convTool.followUp("Queued follow-up");
			gate.resolve();
			const [s1, s2] = await Promise.all([h1.wait(), h2.wait()]);
			expect(s1.status).toBe("done");
			expect(s2.status).toBe("done");
			expect(yieldCalls).toBe(2);
			expect(pauseRuns).toBe(1);

			const assistants = (await convTool.entries({}, 50)).items.filter(AssistantEntry.is);
			expect(assistants.length).toBeGreaterThan(0);
			for (const entry of assistants) {
				const msg = entry.model?.[0];
				expect(msg?.role === "assistant" && msg.thinkingLevel).toBe("high");
			}

			shouldYieldContinue = false;
			const zeroToolConv = await runtime.createConversation({
				agent: {
					model: { provider: model.provider, modelId: model.id },
					maxTurns: 3,
					activeTools: [],
				},
			});
			scripted.setResponses([
				fauxAssistantMessage(
					[
						fauxToolCall("pause_once", {}, { id: "hallucinated-1" }),
						fauxToolCall("hidden_exec", {}, { id: "hallucinated-2" }),
					],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage("Recovered from blocked unoffered calls."),
			]);
			const zeroRes = await zeroToolConv.prompt("Hallucinate tools when none are offered");
			expect(zeroRes.submission.status).toBe("done");
			expect(pauseRuns).toBe(1);
			expect(secretRuns).toBe(0);
			const blockedEntries = (await zeroToolConv.entries({}, 50)).items.filter(ToolResultEntry.is);
			expect(blockedEntries).toHaveLength(2);
			expect(resultText(expectPresent(blockedEntries[0]))).toContain("is not available");
			expect(resultText(expectPresent(blockedEntries[1]))).toContain("is not available");
		} finally {
			await runtime.close();
		}
	});

	it("rejects whenIdle=reject when idle and leaves prompt answer undefined on failure", async () => {
		for (const store of [new MemoryConversationStore(), await openNodeSqliteStore(":memory:")]) {
			const scripted = fauxProvider();
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();

			const runtime = createRuntime({
				models,
				store,
				ownsStore: true,
				settings: { retry: { enabled: false, maxRetries: 0, baseDelayMs: 1, maxDelayMs: 5 } },
			});
			try {
				const conv = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id } },
				});

				await expect(conv.submit({ type: "input", content: "Reject if idle", whenIdle: "reject" })).rejects.toThrow(
					ConversationIdle,
				);

				scripted.setResponses([
					fauxAssistantMessage("Earlier valid answer."),
					fauxAssistantMessage("", { stopReason: "error", errorMessage: "Permanent provider rejection" }),
				]);
				const first = await conv.prompt("Turn 1");
				expect(first.submission.status).toBe("done");
				expect(first.answer).toBeDefined();

				const failedPrompt = await conv.prompt("Turn 2 fails");
				expect(failedPrompt.submission.status).toBe("unanswered");
				expect(failedPrompt.answer).toBeUndefined();
				expect(failedPrompt.answerEntryId).toBeUndefined();
			} finally {
				await runtime.close();
			}
		}
	});

	it("starts the queued messages in the new context after a tool and a reset meet", async () => {
		const started = Promise.withResolvers<void>();
		const finish = Promise.withResolvers<void>();
		const tool = defineTool({
			name: "change_task",
			description: "Stop and switch tasks",
			parameters: Type.Object({}),
			replay: "unsafe",
			async execute() {
				started.resolve();
				await finish.promise;
				return { output: [{ type: "text", text: "old result" }], control: { handoff: "fresh-task" } };
			},
		});
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();
		const requests: string[][] = [];
		scripted.setResponses([
			fauxAssistantMessage([fauxToolCall(tool.name, {}, { id: "before" })], { stopReason: "toolUse" }),
			({ messages }) => {
				requests.push(messages.filter((m) => m.role === "user").map((m) => contentText(m.content)));
				return fauxAssistantMessage("Finished.");
			},
		]);
		const runtime = createRuntime({ models, extensions: [defineExtension({ name: "change", tools: [tool] })] });
		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const previous = await conv.submit({ type: "input", content: "before" });
			await started.promise;
			const reset = await conv.submit({
				type: "write",
				entry: {
					kind: ResetEntry.kind,
					head: "self",
					model: [{ role: "user", content: "new task", timestamp: 1 }],
				},
			});
			const steer = await conv.steer("detail");
			const next = await conv.followUp("next");
			finish.resolve();
			expect(await previous.wait()).toMatchObject({ status: "unanswered", settlement: { reason: "reset" } });
			const deadline = withAbortSignal(AbortSignal.timeout(3000), context);
			for (const input of [reset, steer, next]) expect((await input.wait(deadline)).status).toBe("done");
			expect(requests).toEqual([["new task", "detail", "next"]]);
		} finally {
			finish.resolve();
			await runtime.close();
		}
	});

	it("keeps queued inputs on failure when afterFailedRun=keep and drains them on continue", async () => {
		for (const store of [new MemoryConversationStore(), await openNodeSqliteStore(":memory:")]) {
			const scripted = fauxProvider();
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();

			const gate = Promise.withResolvers<void>();
			const started = Promise.withResolvers<void>();
			const slowTool = defineTool({
				name: "wait_gate",
				description: "Waits on gate",
				parameters: Type.Object({}),
				replay: "safe",
				async execute() {
					started.resolve();
					await gate.promise;
					return { output: [{ type: "text", text: "ok" }] };
				},
			});

			const runtime = createRuntime({
				models,
				store,
				ownsStore: true,
				extensions: [defineExtension({ name: "slow", tools: [slowTool] })],
			});
			try {
				const conv = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id }, maxTurns: 1, afterFailedRun: "keep" },
				});

				scripted.setResponses([
					fauxAssistantMessage([fauxToolCall("wait_gate", {}, { id: "wg-1" })], { stopReason: "toolUse" }),
					fauxAssistantMessage("Kept follow-up answered after continue."),
				]);
				const runHandle = await conv.submit({ type: "input", content: "Hit turn limit" });
				await started.promise;
				const keptFollowUp = await conv.followUp("Please keep me on failure");
				gate.resolve();

				const settledLimit = await runHandle.wait();
				expect(settledLimit.status).toBe("unanswered");
				expect(settledLimit.settlement).toMatchObject({ status: "unanswered", reason: "turn_limit" });
				expect((await keptFollowUp.status()).status).toBe("queued");
				expect(await store.getActiveRun(conv.id)).toBeUndefined();

				await conv.configure({ maxTurns: 5 });
				const contHandle = await conv.submit({ type: "continue" });
				const [keptSettled, contSettled] = await Promise.all([keptFollowUp.wait(), contHandle.wait()]);
				expect(keptSettled.status).toBe("done");
				expect(contSettled.status).toBe("done");
			} finally {
				await runtime.close();
			}
		}
	});

	it("preserves onAbort=keep inputs across abort while cancelling default follow-ups", async () => {
		for (const store of [new MemoryConversationStore(), await openNodeSqliteStore(":memory:")]) {
			const scripted = fauxProvider();
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();

			const started = Promise.withResolvers<void>();
			const waitForeverTool = defineTool({
				name: "park_abort",
				description: "Parks until aborted",
				parameters: Type.Object({}),
				replay: "safe",
				async execute() {
					started.resolve();
					return { kind: "sleep", signals: [{ signal: "never", key: "x" }] };
				},
			});

			const runtime = createRuntime({
				models,
				store,
				ownsStore: true,
				extensions: [defineExtension({ name: "park", tools: [waitForeverTool] })],
			});
			try {
				const conv = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id } },
				});
				scripted.setResponses([
					fauxAssistantMessage([fauxToolCall("park_abort", {}, { id: "pa-1" })], { stopReason: "toolUse" }),
					fauxAssistantMessage("Answered kept-on-abort input."),
				]);
				const running = await conv.submit({ type: "input", content: "Park me" });
				await started.promise;
				const dropped = await conv.followUp("Drop on abort");
				const preserved = await conv.submit({
					type: "input",
					content: "Keep me on abort",
					whenBusy: "followUp",
					onAbort: "keep",
				});
				await conv.abort("cancel");
				expect((await running.wait()).settlement).toMatchObject({ status: "unanswered", reason: "aborted" });
				expect((await dropped.wait()).settlement).toMatchObject({ status: "unanswered", reason: "aborted" });
				expect((await preserved.status()).status).toBe("queued");

				const resume = await conv.submit({ type: "continue" });
				expect((await preserved.wait()).status).toBe("done");
				expect((await resume.wait()).status).toBe("done");
			} finally {
				await runtime.close();
			}
		}
	});

	it("aggregates token usage across conversations via runtime.usage()", async () => {
		for (const store of [new MemoryConversationStore(), await openNodeSqliteStore(":memory:")]) {
			const scripted = fauxProvider();
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();

			const runtime = createRuntime({ models, store, ownsStore: true });
			try {
				const conv1 = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id } },
				});
				const conv2 = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id } },
				});
				scripted.setResponses([fauxAssistantMessage("First reply."), fauxAssistantMessage("Second reply.")]);
				await conv1.prompt("First");
				await conv2.prompt("Second");

				const modelKey = `${model.provider}/${model.id}`;
				const u1 = expectPresent((await conv1.usage()).models[modelKey]).totalTokens;
				const u2 = expectPresent((await conv2.usage()).models[modelKey]).totalTokens;
				const agg = await runtime.usage();
				expect(agg.models[modelKey]?.totalTokens).toBe(u1 + u2);
			} finally {
				await runtime.close();
			}
		}
	});

	it("registers blueprint agents on restart, keeps shared SQLite DB open when ownsDb=false, and reacquires submissions", async () => {
		const db = await openNodeSqliteDatabase(":memory:");
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		const echoTool = defineTool({
			name: "echo_restart",
			description: "Echoes input",
			parameters: Type.Object({ text: Type.String() }),
			replay: "safe",
			async execute({ text }) {
				return { output: [{ type: "text", text: `echo:${text}` }] };
			},
		});
		const agent = defineAgent({
			name: "restart-agent",
			model: { provider: model.provider, modelId: model.id },
			tools: [echoTool],
		});

		const store1 = await SqliteConversationStore.open(db);
		const runtime1 = createRuntime({ models, store: store1, agents: [agent], ownsStore: true });
		let savedConvId: number;
		let savedSubId: number;
		try {
			scripted.setResponses([fauxAssistantMessage("Initial greeting.")]);
			const conv = await runtime1.fromAgent(agent);
			savedConvId = conv.id;
			const first = await conv.prompt("Hello");
			savedSubId = first.submission.id;
			expect(first.submission.status).toBe("done");
		} finally {
			await runtime1.close();
		}

		const store2 = await SqliteConversationStore.open(db);
		const runtime2 = createRuntime({ models, store: store2, agents: [agent], ownsStore: false });
		try {
			const reopened = await runtime2.openConversation(conversationId(savedConvId));
			expect(reopened).toBeDefined();
			const reacquired = await runtime2.submission(submissionId(savedSubId));
			expect((await reacquired?.status())?.status).toBe("done");

			scripted.setResponses([
				fauxAssistantMessage([fauxToolCall("echo_restart", { text: "after-restart" }, { id: "e1" })], {
					stopReason: "toolUse",
				}),
				fauxAssistantMessage("Done after restart."),
			]);
			assertPresent(reopened);
			const res = await reopened.prompt("Run tool after restart");
			expect(res.submission.status).toBe("done");
			const toolEntries = (await reopened.entries({}, 50)).items.filter(ToolResultEntry.is);
			expect(resultText(expectPresent(toolEntries[0]))).toBe("echo:after-restart");
		} finally {
			await runtime2.close();
			await db.close();
		}
	});

	it("does not poison model-result memo when turn.callModel aborts mid-stream", async () => {
		const store = await openNodeSqliteStore(":memory:");
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		const baseStream = scripted.provider.streamSimple.bind(scripted.provider);
		const streamStarted = Promise.withResolvers<void>();
		let attemptCount = 0;
		models.setProvider({
			...scripted.provider,
			streamSimple(m, ctx, opts) {
				attemptCount++;
				if (attemptCount === 1) {
					const abortedMsg = fauxAssistantMessage("", { stopReason: "aborted", errorMessage: "Stream aborted" });
					return {
						async *[Symbol.asyncIterator]() {
							streamStarted.resolve();
							await new Promise<void>((resolve) => {
								if (opts?.signal?.aborted) resolve();
								else opts?.signal?.addEventListener("abort", () => resolve(), { once: true });
							});
							yield { type: "error" as const, reason: "aborted" as const, error: abortedMsg };
						},
						async result() {
							return abortedMsg;
						},
					} as unknown as ReturnType<typeof baseStream>;
				}
				return baseStream(m, ctx, opts);
			},
		});

		scripted.setResponses([fauxAssistantMessage("Clean retry answer.")]);
		const runtime = createRuntime({ models, store, ownsStore: true });
		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const [user] = await store.appendEntries(conv.id, [
				{ kind: "tome.user", model: [{ role: "user", content: "Hello", timestamp: Date.now() }] },
			]);

			const { createAgentActivities } = await import("../src/activities/index.ts");
			const { activities, close } = createAgentActivities({
				store,
				stream: runtime.stream,
				models: () => models,
				registry: runtime.registry,
			});
			try {
				const ctrl1 = new AbortController();
				assertPresent(user);
				const firstCall = activities["turn.callModel"](
					{
						conversationId: conv.id,
						cutoffEntryId: user.id,
						modelProvider: model.provider,
						modelId: model.id,
						attempt: 1,
					},
					{
						runId: "run:abort-stream",
						stepKey: "turn:0:model:1",
						attempt: 1,
						signal: ctrl1.signal,
						heartbeat() {},
					},
				);
				await streamStarted.promise;
				ctrl1.abort(new Error("Engine shutting down"));
				await expect(firstCall).rejects.toThrow("Engine shutting down");
				expect((await conv.entries({}, 50)).items.filter(AssistantEntry.is)).toHaveLength(0);

				const secondCall = await activities["turn.callModel"](
					{
						conversationId: conv.id,
						cutoffEntryId: user.id,
						modelProvider: model.provider,
						modelId: model.id,
						attempt: 1,
					},
					{
						runId: "run:abort-stream",
						stepKey: "turn:0:model:1",
						attempt: 2,
						signal: new AbortController().signal,
						heartbeat() {},
					},
				);
				expect(secondCall.kind).toBe("ok");
			} finally {
				await close();
			}
		} finally {
			await runtime.close();
		}
	});

	it("emits compaction_end on summarization failure, closes pre-aborted watches cleanly, enforces InProcessEngine concurrencyKey and timeoutMs, and handles empty truncateHeadOf", async () => {
		expect(truncateHeadOf("", { lines: 1, bytes: 100 }).truncated).toBe(false);
		expect(truncateHeadOf("", { lines: 5, bytes: 100 }, { maxLines: 2 }).truncated).toBe(true);

		const hub = new LiveStreamHub();
		const aborted = new AbortController();
		aborted.abort(new Error("pre-aborted"));
		const preAbortedWatch = hub.watch(conversationId(1), withAbortSignal(aborted.signal, context));
		expect((await preAbortedWatch.closed).kind).toBe("aborted");
		hub.close();
		const afterCloseWatch = hub.watch(conversationId(1));
		expect((await afterCloseWatch.closed).kind).toBe("ended");

		const engine = new InProcessEngine();
		const order: string[] = [];
		const gate = Promise.withResolvers<void>();
		const wf: WorkflowDefinition<{ readonly id: string; readonly hang?: boolean }, string> = {
			name: "inproc.check",
			async run(ctx, input) {
				if (input.hang) {
					await ctx.step("hang", "hangAct", null, { timeoutMs: 25 });
					return "never";
				}
				await ctx.step("enter", "rec", `${input.id}:enter`);
				if (input.id === "1") await gate.promise;
				await ctx.step("exit", "rec", `${input.id}:exit`);
				return input.id;
			},
		};
		engine.register({
			workflows: [wf],
			activities: {
				rec: async (v) => {
					order.push(String(v));
					return String(v);
				},
				hangAct: async () => new Promise(() => {}),
			},
		});
		try {
			await engine.startRun({ runId: "k1", workflow: "inproc.check", concurrencyKey: "ck", input: { id: "1" } });
			await engine.startRun({ runId: "k2", workflow: "inproc.check", concurrencyKey: "ck", input: { id: "2" } });
			await new Promise((r) => setTimeout(r, 20));
			expect(order).toEqual(["1:enter"]);
			gate.resolve();
			await Promise.all([engine.waitForRun("k1"), engine.waitForRun("k2")]);
			expect(order).toEqual(["1:enter", "1:exit", "2:enter", "2:exit"]);

			await engine.startRun({ runId: "t1", workflow: "inproc.check", input: { id: "t", hang: true } });
			const timedOut = await engine.waitForRun("t1");
			expect(timedOut.status).toBe("failed");
		} finally {
			await engine.close();
		}

		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();
		const store = await openNodeSqliteStore(":memory:");
		const runtime = createRuntime({
			models,
			store,
			ownsStore: true,
			settings: { retry: { enabled: false, maxRetries: 0, baseDelayMs: 1, maxDelayMs: 5 } },
		});
		const events: AgentStreamEvent[] = [];
		runtime.subscribe((e) => events.push(e));
		try {
			const conv = await runtime.createConversation({
				agent: {
					model: { provider: model.provider, modelId: model.id },
					compaction: { keepRecentTokens: 1, reserveTokens: 2000 },
				},
			});
			scripted.setResponses([
				Object.defineProperty(fauxAssistantMessage("History turn with optional undefined."), "errorMessage", {
					value: undefined,
					enumerable: true,
				}),
				fauxAssistantMessage("", { stopReason: "error", errorMessage: "Compaction provider failed" }),
			]);
			await conv.prompt(
				"Seed history",
				Object.defineProperty({}, "requestId", { value: undefined, enumerable: true }),
			);
			const res = await conv.compact();
			expect(res.status).toBe("completed");
			if (res.status === "completed") expect(res.value.status).toBe("failed");
			const compEnd = events.find((e) => e.type === "compaction_end");
			expect(compEnd).toBeDefined();
			expect(compEnd?.type === "compaction_end" && compEnd.error).toContain("Compaction provider failed");
		} finally {
			await runtime.close();
		}
	});
});
