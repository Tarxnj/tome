import { assertPresent, expectCapability, expectPresent } from "../../../test/expect-present.ts";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@tome/ai";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@tome/kit/context";
import { Type } from "typebox";
import { describe, expect, it, vi } from "vitest";
import { selectCut } from "../src/compaction/compaction-activities.ts";
import { InProcessEngine } from "../src/engine/in-process-engine.ts";
import { AGENT_LOOP_ID } from "../src/execution/workflow-steps.ts";
import {
	ConversationLiveProjection,
	conversationId,
	createRegistry,
	createRuntime,
	defineExtension,
	defineTool,
	LiveStreamHub,
	MemoryConversationStore,
	submissionId,
	ToolResultEntry,
} from "../src/index.ts";

describe("conversation settlement and events", () => {
	it("keeps a stream subscriber's edits out of other subscribers, receipts and model history", async () => {
		const source = fauxProvider();
		const model = source.getModel();
		source.setResponses([fauxAssistantMessage("Saved answer")]);
		const models = createModels();
		models.setProvider(source.provider);
		const runtime = createRuntime({ models });
		try {
			const chat = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			chat.subscribe((event) => {
				if (event.type === "assistant_event" && event.event.type === "done") {
					Reflect.set(event.event.message, "content", [{ type: "text", text: "altered" }]);
				}
				if (event.type === "submission_settled") Reflect.set(event.submission.settlement, "answerEntryId", 0);
			});
			const observed: string[] = [];
			chat.subscribe((event) => {
				if (event.type !== "assistant_event" || event.event.type !== "done") return;
				for (const part of event.event.message.content) if (part.type === "text") observed.push(part.text);
			});
			const result = await chat.prompt("Hello");
			expect.soft(observed).toEqual(["Saved answer"]);
			expect.soft(result.answer?.content).toEqual([{ type: "text", text: "Saved answer" }]);
			expect.soft((await chat.context()).messages.at(-1)?.content).toEqual([{ type: "text", text: "Saved answer" }]);
		} finally {
			await runtime.close();
		}
	});

	it("keeps one poll in flight per wait and stops immediately on abort during a slow read", async () => {
		const store = new MemoryConversationStore();
		const runtime = createRuntime({
			models: createModels(),
			store,
			ownsStore: true,
			pollIntervalMs: 10,
			orphanGraceMs: 60_000,
		});
		const gate = Promise.withResolvers<void>();
		try {
			const conv = await runtime.createConversation({ agent: { model: { provider: "local", modelId: "test" } } });
			await store.admitSubmission(
				conv.id,
				{ type: "input", content: "pending" },
				{ now: Date.now(), runIdFactory: () => "slow" },
			);
			const queued = await conv.followUp("next");
			const read = store.getSubmission.bind(store);
			let calls = 0;
			vi.spyOn(store, "getSubmission").mockImplementation(async (id) => {
				if (++calls > 1) await gate.promise;
				return read(id);
			});
			vi.useFakeTimers();
			const cancel = new AbortController();
			const pending = queued.wait(withAbortSignal(cancel.signal, BACKGROUND_CONTEXT));
			await vi.advanceTimersByTimeAsync(65);
			cancel.abort(new Error("stop waiting"));
			await expect(pending).rejects.toThrow("stop waiting");
			gate.resolve();
			await vi.advanceTimersByTimeAsync(50);
			expect(calls).toBe(2);
		} finally {
			gate.resolve();
			vi.useRealTimers();
			await runtime.close();
		}
	});

	it("does not wake a later idle waiter with a previous run's delayed end check", async () => {
		const store = new MemoryConversationStore();
		const runtime = createRuntime({ models: createModels(), store, ownsStore: true, orphanGraceMs: 60_000 });
		const ended = Promise.withResolvers<undefined>();
		try {
			const conv = await runtime.createConversation({ agent: { model: { provider: "local", modelId: "test" } } });
			const start = (id: string) =>
				store.admitSubmission(conv.id, { type: "input", content: id }, { now: Date.now(), runIdFactory: () => id });
			await start("first");
			vi.useFakeTimers();
			const first = conv.waitForIdle();
			await vi.advanceTimersByTimeAsync(0);
			await store.clearActiveRun(conv.id, "first");
			vi.spyOn(store, "getActiveRun").mockReturnValueOnce(ended.promise);
			runtime.stream.publish({
				type: "run_end",
				conversationId: conv.id,
				runId: "first",
				summary: { runId: "first", status: "done", turns: 1 },
			});
			await start("next");
			const cancel = new AbortController();
			const next = conv.waitForIdle(withAbortSignal(cancel.signal, BACKGROUND_CONTEXT));
			await vi.advanceTimersByTimeAsync(0);
			ended.resolve(undefined);
			await first;
			cancel.abort(new Error("still working"));
			await expect(next).rejects.toThrow("still working");
		} finally {
			ended.resolve(undefined);
			vi.useRealTimers();
			await runtime.close();
		}
	});

	it("upserts parked tool restarts by callId and ignores stale run_end in ConversationLiveProjection", () => {
		const projection = new ConversationLiveProjection();
		const convId = conversationId(1);
		projection.accept({ type: "run_start", conversationId: convId, runId: "r1" });
		projection.accept({ type: "tool_start", conversationId: convId, runId: "r1", callId: "c1", name: "approve" });
		projection.accept({ type: "tool_parked", conversationId: convId, runId: "r1", callId: "c1", kind: "sleep" });
		projection.accept({ type: "tool_start", conversationId: convId, runId: "r1", callId: "c1", name: "approve" });
		projection.accept({
			type: "tool_progress",
			conversationId: convId,
			runId: "r1",
			callId: "c1",
			output: "working",
			droppedBytes: 0,
			droppedLines: 0,
		});
		expect(projection.current(convId).tools).toEqual([
			{ callId: "c1", name: "approve", status: "running", output: "working" },
		]);
		projection.accept({
			type: "tool_end",
			conversationId: convId,
			runId: "r1",
			callId: "c1",
			name: "approve",
			isError: false,
		});
		expect(projection.current(convId).tools).toEqual([
			{ callId: "c1", name: "approve", status: "done", output: "working" },
		]);

		projection.accept({ type: "run_start", conversationId: convId, runId: "r2" });
		projection.accept({
			type: "run_end",
			conversationId: convId,
			runId: "r1",
			summary: { runId: "r1", status: "done", turns: 1 },
		});
		expect(projection.current(convId).runId).toBe("r2");
		projection.accept({
			type: "run_end",
			conversationId: convId,
			runId: "r2",
			summary: { runId: "r2", status: "done", turns: 1 },
		});
		expect(projection.current(convId)).toEqual({ tools: [] });
	});

	it("drops late model and tool events from a previous run without losing a current tool", () => {
		const projection = new ConversationLiveProjection();
		const id = conversationId(1);
		const previous = { conversationId: id, runId: "old" };
		const current = { conversationId: id, runId: "current" };
		projection.accept({ type: "run_start", ...current });
		projection.accept({ type: "tool_start", ...current, name: "read", callId: "1" });
		projection.accept({ type: "tool_end", ...previous, name: "read", callId: "1", isError: false });
		projection.accept({
			type: "assistant_event",
			...previous,
			seq: 1,
			event: { type: "start", partial: fauxAssistantMessage("previous answer") },
		});
		expect(projection.current(id)).toEqual({
			runId: "current",
			tools: [{ callId: "1", name: "read", status: "running", output: "" }],
		});
	});

	it("rejects reset() when the queued reset submission is cancelled", async () => {
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();
		const entered = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const blocker = defineTool({
			name: "blocker",
			description: "block",
			parameters: Type.Object({}),
			async execute(_args, api) {
				entered.resolve();
				await release.promise;
				api.output("unblocked");
				return {};
			},
		});
		const runtime = createRuntime({
			models,
			extensions: [defineExtension({ name: "block-ext", tools: [blocker] })],
		});
		try {
			scripted.setResponses([
				fauxAssistantMessage([fauxToolCall("blocker", {}, { id: "c1" })], { stopReason: "toolUse" }),
				fauxAssistantMessage("Done."),
			]);
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const active = conv.prompt("Start blocking");
			await entered.promise;
			const resetPromise = conv.reset();
			let resetHandle: Awaited<ReturnType<typeof runtime.submission>> | undefined;
			await expect
				.poll(async () => {
					resetHandle = await runtime.submission(submissionId(2));
					return resetHandle !== undefined;
				})
				.toBe(true);
			expect(await expectPresent(resetHandle).abort()).toBe("aborted");
			await expect(resetPromise).rejects.toThrow(/reset/i);
			release.resolve();
			await active;
		} finally {
			release.resolve();
			await runtime.close();
		}
	});

	it("isolates throwing registry listeners during install and still notifies subsequent listeners", () => {
		const registry = createRegistry();
		let secondCalled = 0;
		registry.subscribe(() => {
			throw new Error("listener exploded");
		});
		registry.subscribe(() => {
			secondCalled++;
		});
		const ext = defineExtension({ name: "safe-ext" });
		expect(() => registry.install(ext)).not.toThrow();
		expect(registry.snapshot().extension("safe-ext")).toBe(ext);
		expect(secondCalled).toBe(1);
	});

	it("preserves error diagnostics when a tool throws undefined", async () => {
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();
		const broken = defineTool({
			name: "throw_undefined",
			description: "Throws undefined",
			parameters: Type.Object({}),
			async execute() {
				throw undefined;
			},
		});
		const runtime = createRuntime({
			models,
			extensions: [defineExtension({ name: "undef-ext", tools: [broken] })],
		});
		try {
			scripted.setResponses([
				fauxAssistantMessage([fauxToolCall("throw_undefined", {}, { id: "u1" })], { stopReason: "toolUse" }),
				fauxAssistantMessage("Recovered."),
			]);
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			expect((await conv.prompt("Call broken tool")).submission.status).toBe("done");
			const [resultEntry] = (await conv.entries({}, 50)).items.filter(ToolResultEntry.is);
			expect(resultEntry).toBeDefined();
			assertPresent(resultEntry);
			const toolMessage = resultEntry.model?.find((m) => m.role === "toolResult");
			expect(toolMessage && toolMessage.role === "toolResult" && toolMessage.isError).toBe(true);
			expect(resultEntry.data?.diagnostics?.some((d) => d.code === "tool_error")).toBe(true);
		} finally {
			await runtime.close();
		}
	});

	it("continues delivering stream events to later subscribers when the error reporter throws", () => {
		const received: string[] = [];
		const hub = new LiveStreamHub({
			onError() {
				throw new Error("reporter exploded");
			},
		});
		const convId = conversationId(1);
		hub.subscribe(convId, () => {
			throw new Error("subscriber 1 exploded");
		});
		hub.subscribe(convId, (event) => {
			received.push(event.type);
		});
		expect(() => hub.publish({ type: "run_start", conversationId: convId, runId: "r1" })).not.toThrow();
		expect(received).toEqual(["run_start"]);
		hub.close();
	});

	it("publishes run_end on conversation.abort() fallback settlement", async () => {
		const store = new MemoryConversationStore();
		const engine = new InProcessEngine();
		const scripted = fauxProvider();
		scripted.setResponses([fauxAssistantMessage("reply")]);
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		const runtime = createRuntime({ models, store, engine, ownsStore: true, ownsEngine: true });
		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const admitted = await store.admitSubmission(
				conv.id,
				{ type: "input", content: "orphaned" },
				{ now: 1, runIdFactory: () => "orphaned-run" },
			);
			expect(admitted.action === "start_run" ? admitted.runId : undefined).toBe("orphaned-run");
			const queued = await conv.followUp("after-abort");

			const seenEvents: string[] = [];
			const unsub = conv.subscribe((ev) => seenEvents.push(ev.type));
			try {
				await conv.abort("user aborted");
				const settled = await queued.wait();
				expect(settled.status).toBe("unanswered");
				expect(seenEvents).toContain("run_end");
				expect(await store.getActiveRun(conv.id)).toBeUndefined();
			} finally {
				unsub();
			}
		} finally {
			await runtime.close();
		}
	});

	it("finishes active_run even if env factory throws during turn.afterRun", async () => {
		const scripted = fauxProvider();
		scripted.setResponses([fauxAssistantMessage("hello")]);
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();
		let failNextEnv = false;
		let envThrew = false;
		const ext = defineExtension({
			name: "after-run-hook",
			hooks: {
				onYield() {
					failNextEnv = true;
				},
				afterRun() {},
			},
		});
		const store = new MemoryConversationStore();
		const runtime = createRuntime({
			models,
			store,
			extensions: [ext],
			ownsStore: true,
			env: async () => {
				if (failNextEnv) {
					envThrew = true;
					throw new Error("env unavailable in afterRun");
				}
				return undefined;
			},
		});
		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const res = await conv.prompt("hi");
			expect(res.submission.status).toBe("done");
			await conv.waitForIdle();
			expect(envThrew).toBe(true);
			expect(await store.getActiveRun(conv.id)).toBeUndefined();
		} finally {
			await runtime.close();
		}
	});

	it.each(["finish", "continue"])("stops when a cancelled onYield reviewer tries to %s", async (decision) => {
		const scripted = fauxProvider();
		scripted.setResponses([fauxAssistantMessage("draft")]);
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();
		const started = Promise.withResolvers<string>();
		const laterHook = vi.fn(() => undefined);
		const runtime = createRuntime({
			models,
			workflows: [
				{
					name: "review",
					async run(wf) {
						started.resolve(wf.runId);
						await wf.waitForSignal("review", [{ signal: "accept", key: "draft" }]);
						return null;
					},
				},
			],
			extensions: [
				defineExtension({
					name: "review",
					hooks: {
						async onYield(_answer, api) {
							try {
								await expectCapability(api, "runWorkflow").runWorkflow("draft", {
									workflow: "review",
									input: null,
								});
							} catch (error) {
								if (!api.signal.aborted) throw error;
								if (decision === "continue") return { continue: "try again" };
							}
							return undefined;
						},
					},
				}),
				defineExtension({ name: "later", hooks: { onYield: laterHook } }),
			],
		});
		try {
			const conversation = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const input = await conversation.submit({ type: "input", content: "review this" });
			const childId = await started.promise;
			expect((await input.status()).status).toBe("placed");
			const queued = decision === "finish" ? await conversation.followUp("discard this") : undefined;
			await conversation.abort();
			expect((await runtime.workflow(childId).result()).status).toBe("cancelled");
			expect((await input.wait()).settlement).toEqual({ status: "unanswered", reason: "aborted" });
			if (queued) expect((await queued.status()).settlement).toEqual({ status: "unanswered", reason: "aborted" });
			expect(laterHook).not.toHaveBeenCalled();
			expect(
				(await conversation.context()).messages
					.filter((message) => message.role === "user")
					.map((message) => message.content),
			).toEqual(["review this"]);
			expect(scripted.state.callCount).toBe(1);
		} finally {
			await runtime.close();
		}
	});

	it("rejects built-in workflows and reserved conversation concurrency keys in hook runWorkflow", async () => {
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();
		scripted.setResponses([fauxAssistantMessage("Done.")]);
		const errors: string[] = [];

		const runtime = createRuntime({
			models,
			extensions: [
				defineExtension({
					name: "hook-wf-guard",
					hooks: {
						async onYield(_answer, api) {
							try {
								await expectCapability(api, "runWorkflow").runWorkflow("k1", {
									workflow: AGENT_LOOP_ID,
									input: null,
								});
							} catch (error) {
								errors.push(error instanceof Error ? error.message : String(error));
							}
							try {
								await expectCapability(api, "runWorkflow").runWorkflow("k2", {
									workflow: "custom-wf",
									concurrencyKey: "conversation:1",
									input: null,
								});
							} catch (error) {
								errors.push(error instanceof Error ? error.message : String(error));
							}
						},
					},
				}),
			],
		});
		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const res = await conv.prompt("Check hook workflow guards");
			expect(res.submission.status).toBe("done");
			expect(errors).toHaveLength(2);
			expect(errors[0]).toMatch(/Built-in workflow/);
			expect(errors[1]).toMatch(/reserved conversation prefix/);
		} finally {
			await runtime.close();
		}
	});

	it("rejects Conversation.abort when the caller's abortSignal is already aborted and handles empty leading contributions in selectCut", async () => {
		const runtime = createRuntime({ models: createModels() });
		try {
			const conv = await runtime.createConversation();
			const controller = new AbortController();
			controller.abort(new Error("caller gave up"));
			await expect(conv.abort("stop", withAbortSignal(controller.signal, BACKGROUND_CONTEXT))).rejects.toThrow(
				"caller gave up",
			);
		} finally {
			await runtime.close();
		}

		const cut = selectCut(
			{
				head: undefined,
				entries: [],
				contributions: [
					[],
					[{ role: "user", content: "first", timestamp: 1 }],
					[
						{
							role: "assistant",
							content: [{ type: "text", text: "x".repeat(400) }],
							api: "tome-messages",
							provider: "faux",
							model: "m",
							usage: {
								input: 0,
								output: 0,
								cacheRead: 0,
								cacheWrite: 0,
								totalTokens: 0,
								cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
							},
							stopReason: "stop",
							timestamp: 2,
						},
					],
				],
				messages: [],
			},
			10,
		);
		expect(cut).toBe(2);
	});
});
