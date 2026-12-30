import { assertPresent, expectPresent } from "../../../test/expect-present.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	createModels,
	fauxAssistantMessage,
	fauxProvider,
	fauxText,
	fauxToolCall,
	Type,
	type AssistantMessage,
	type AssistantMessageEvent,
} from "@tome/ai";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import { describe, expect, it, vi } from "vitest";
import { createAgentActivities } from "../src/activities/index.ts";
import {
	AssistantEntry,
	ConversationLiveProjection,
	createRuntime,
	defineExtension,
	defineTool,
	LiveStreamHub,
	MemoryConversationStore,
	SqliteConversationStore,
	ToolResultEntry,
} from "../src/index.ts";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";

function makePartialAssistant(text: string): AssistantMessage {
	return fauxAssistantMessage([fauxText(text)], { stopReason: "pending" });
}

describe("Durable batched streaming progress and crash recovery", () => {
	it("clears only the committed model step's draft when replaying after a crash", async () => {
		const store = await openNodeSqliteStore(":memory:");
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();
		scripted.setResponses([fauxAssistantMessage("Saved answer")]);
		const reader = createRuntime({ store, models: createModels(), ownsStore: true });
		const stream = new LiveStreamHub();
		const worker = createAgentActivities({ store, stream, models: () => models, registry: reader.registry });
		try {
			const chat = await reader.createConversation();
			const runId = "run:committed";
			const admitted = await store.admitSubmission(
				chat.id,
				{ type: "input", content: "Start" },
				{ now: Date.now(), runIdFactory: () => runId },
			);
			const call = (attempt: number) =>
				worker.activities["turn.callModel"](
					{
						conversationId: chat.id,
						cutoffEntryId: expectPresent(admitted.entry).id,
						modelProvider: model.provider,
						modelId: model.id,
						attempt: 1,
					},
					{ runId, stepKey: "turn:0:model:1", attempt, signal: new AbortController().signal, heartbeat() {} },
				);
			const append = store.appendEntries.bind(store);
			vi.spyOn(store, "appendEntries").mockImplementationOnce(async (...args) => {
				await append(...args);
				throw new Error("Worker lost after commit");
			});
			await expect(call(1)).rejects.toThrow("Worker lost after commit");
			expect(await chat.liveProgress()).toMatchObject([{ payload: { kind: "model" } }]);
			const result = await call(2);
			expect(result.kind).toBe("ok");
			const watch = await chat.watchView();
			expect(watch.value.entries.filter(AssistantEntry.is)).toHaveLength(1);
			expect.soft(watch.value.live.generation).toBeUndefined();
			await watch.stop();
			expect.soft(await chat.liveProgress()).toEqual([]);

			const next = {
				kind: "model" as const,
				stepKey: "turn:1:model:1",
				attempt: 1,
				message: makePartialAssistant("Next"),
			};
			await store.putProgress(chat.id, runId, `model:${next.stepKey}`, next);
			expect(await call(3)).toEqual(result);
			expect(await chat.liveProgress()).toMatchObject([{ payload: next }]);
			expect(scripted.state.callCount).toBe(1);
		} finally {
			await worker.close();
			stream.close();
			await reader.close();
		}
	});

	it("persists batched model progress and commits partial reply without re-billing on recovery", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-durable-model-"));
		const dbPath = join(dir, "state.sqlite");
		try {
			const db = await openNodeSqliteDatabase(dbPath);
			const store = await SqliteConversationStore.open(db);
			const scripted = fauxProvider();
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();

			const streamed = Promise.withResolvers<void>();
			let providerCalls = 0;
			const baseStream = scripted.provider.streamSimple.bind(scripted.provider);
			models.setProvider({
				...scripted.provider,
				streamSimple(m, ctx, opts) {
					providerCalls++;
					if (providerCalls === 1) {
						const part1 = makePartialAssistant("Drafting deployment plan: ");
						const part2 = makePartialAssistant("Drafting deployment plan: step 1 complete.");
						const aborted = fauxAssistantMessage([fauxText("Drafting deployment plan: step 1 complete.")], {
							stopReason: "aborted",
							errorMessage: "Worker killed",
						});
						return {
							async *[Symbol.asyncIterator](): AsyncGenerator<AssistantMessageEvent> {
								yield { type: "start", partial: part1 };
								yield {
									type: "text_delta",
									contentIndex: 0,
									delta: "Drafting deployment plan: ",
									partial: part1,
								};
								yield { type: "text_delta", contentIndex: 0, delta: "step 1 complete.", partial: part2 };
								streamed.resolve();
								await new Promise<void>((resolve) => {
									if (opts?.signal?.aborted) resolve();
									else opts?.signal?.addEventListener("abort", () => resolve(), { once: true });
								});
								yield { type: "error", reason: "aborted", error: aborted };
							},
							async result() {
								return aborted;
							},
						} as unknown as ReturnType<typeof baseStream>;
					}
					return baseStream(m, ctx, opts);
				},
			});

			const runtime = createRuntime({
				models,
				store,
				settings: { progress: { outputIntervalMs: 10, persist: true, interruptedModelStream: "commit_partial" } },
			});
			try {
				const conv = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id } },
				});
				const [user] = await store.appendEntries(conv.id, [
					{ kind: "tome.user", model: [{ role: "user", content: "Plan deployment", timestamp: Date.now() }] },
				]);
				const { activities, close } = createAgentActivities({
					store,
					stream: runtime.stream,
					models: () => models,
					registry: runtime.registry,
					settings: () => ({
						progress: { outputIntervalMs: 10, persist: true, interruptedModelStream: "commit_partial" },
					}),
				});
				try {
					const ctrl = new AbortController();
					assertPresent(user);
					const firstAttempt = activities["turn.callModel"](
						{
							conversationId: conv.id,
							cutoffEntryId: user.id,
							modelProvider: model.provider,
							modelId: model.id,
							attempt: 1,
						},
						{
							runId: "run:crash-model",
							stepKey: "turn:0:model:1",
							attempt: 1,
							signal: ctrl.signal,
							heartbeat() {},
						},
					);
					await streamed.promise;
					await expect
						.poll(async () => {
							const rows = await store.listProgress(conv.id, { runId: "run:crash-model" });
							return rows.find((r) => r.payload.kind === "model")?.payload;
						})
						.toMatchObject({ kind: "model" });

					ctrl.abort(new Error("Simulated SIGKILL / lease loss"));
					await expect(firstAttempt).rejects.toThrow("Simulated SIGKILL / lease loss");

					const persisted = await store.listProgress(conv.id, { runId: "run:crash-model" });
					expect(persisted).toHaveLength(1);
					const { payload } = expectPresent(persisted[0]);
					expect(payload.kind).toBe("model");
					if (payload.kind === "model") {
						expect(payload.message.content).toEqual([
							{ type: "text", text: "Drafting deployment plan: step 1 complete." },
						]);
					}

					const recovered = await activities["turn.callModel"](
						{
							conversationId: conv.id,
							cutoffEntryId: user.id,
							modelProvider: model.provider,
							modelId: model.id,
							attempt: 1,
						},
						{
							runId: "run:crash-model",
							stepKey: "turn:0:model:1",
							attempt: 2,
							signal: new AbortController().signal,
							heartbeat() {},
						},
					);
					expect(providerCalls).toBe(1);
					expect(recovered.kind).toBe("error");
					expect(await store.listProgress(conv.id, { runId: "run:crash-model" })).toEqual([]);

					const entries = (await conv.entries({}, 50)).items.filter(AssistantEntry.is);
					expect(entries).toHaveLength(1);
					const committed = expectPresent(entries[0]).model?.find((m) => m.role === "assistant");
					expect(committed?.stopReason).toBe("aborted");
					expect(committed?.content).toEqual([
						{ type: "text", text: "Drafting deployment plan: step 1 complete." },
					]);
				} finally {
					await close();
				}
			} finally {
				await runtime.close();
				await store.close();
				await db.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("retries cleanly from scratch when interruptedModelStream is set to retry", async () => {
		const store = new MemoryConversationStore();
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		const streamed = Promise.withResolvers<void>();
		let providerCalls = 0;
		const baseStream = scripted.provider.streamSimple.bind(scripted.provider);
		models.setProvider({
			...scripted.provider,
			streamSimple(m, ctx, opts) {
				providerCalls++;
				if (providerCalls === 1) {
					const part = makePartialAssistant("Half answer...");
					const aborted = fauxAssistantMessage([fauxText("Half answer...")], {
						stopReason: "aborted",
						errorMessage: "Interrupted",
					});
					return {
						async *[Symbol.asyncIterator](): AsyncGenerator<AssistantMessageEvent> {
							yield { type: "text_delta", contentIndex: 0, delta: "Half answer...", partial: part };
							streamed.resolve();
							await new Promise<void>((resolve) => {
								if (opts?.signal?.aborted) resolve();
								else opts?.signal?.addEventListener("abort", () => resolve(), { once: true });
							});
							yield { type: "error", reason: "aborted", error: aborted };
						},
						async result() {
							return aborted;
						},
					} as unknown as ReturnType<typeof baseStream>;
				}
				return baseStream(m, ctx, opts);
			},
		});
		scripted.setResponses([fauxAssistantMessage("Fresh complete answer.")]);

		const runtime = createRuntime({
			models,
			store,
			settings: { progress: { outputIntervalMs: 10, persist: true, interruptedModelStream: "retry" } },
		});
		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const [user] = await store.appendEntries(conv.id, [
				{ kind: "tome.user", model: [{ role: "user", content: "Retry me", timestamp: Date.now() }] },
			]);
			const reported: unknown[] = [];
			const { activities, close } = createAgentActivities({
				report: (err, info) => reported.push({ err, info }),
				store,
				stream: runtime.stream,
				models: () => models,
				registry: runtime.registry,
				settings: () => ({ progress: { outputIntervalMs: 10, persist: true, interruptedModelStream: "retry" } }),
			});
			try {
				const ctrl = new AbortController();
				assertPresent(user);
				const first = activities["turn.callModel"](
					{
						conversationId: conv.id,
						cutoffEntryId: user.id,
						modelProvider: model.provider,
						modelId: model.id,
						attempt: 1,
					},
					{ runId: "run:retry-model", stepKey: "turn:0:model:1", attempt: 1, signal: ctrl.signal, heartbeat() {} },
				);
				await streamed.promise;
				const checkpointFailure = new Error("Failed to save final checkpoint");
				const checkpoint = vi.spyOn(store, "putProgress").mockRejectedValue(checkpointFailure);
				ctrl.abort(new Error("Lease lost"));
				await expect(first).rejects.toThrow("Lease lost");
				checkpoint.mockRestore();
				expect(reported).toContainEqual({
					err: checkpointFailure,
					info: { kind: "host_error", callback: "store.putProgress" },
				});

				const second = await activities["turn.callModel"](
					{
						conversationId: conv.id,
						cutoffEntryId: user.id,
						modelProvider: model.provider,
						modelId: model.id,
						attempt: 1,
					},
					{
						runId: "run:retry-model",
						stepKey: "turn:0:model:1",
						attempt: 2,
						signal: new AbortController().signal,
						heartbeat() {},
					},
				);
				expect(providerCalls).toBe(2);
				expect(second.kind).toBe("ok");
				expect(await store.listProgress(conv.id, { runId: "run:retry-model" })).toEqual([]);
			} finally {
				await close();
			}
		} finally {
			await runtime.close();
		}
	});

	it("preserves partial tool output in the interrupted result when an unsafe tool crashes mid-run", async () => {
		const store = await openNodeSqliteStore(":memory:");
		const models = createModels();
		const started = Promise.withResolvers<void>();
		let execCount = 0;

		const deployTool = defineTool({
			name: "deploy_script",
			description: "Unsafe long-running deploy script",
			parameters: Type.Object({}),
			replay: "unsafe",
			async execute(_args, api) {
				execCount++;
				api.output("Step 1: built artifacts\n");
				api.output("Step 2: uploading bundle...\n");
				api.details({ phase: "upload" });
				started.resolve();
				await new Promise<void>((_resolve, reject) => {
					api.signal.addEventListener("abort", () => reject(api.signal.reason), { once: true });
				});
				return {};
			},
		});

		const runtime = createRuntime({
			models,
			store,
			extensions: [defineExtension({ name: "ops", tools: [deployTool] })],
			settings: { progress: { outputIntervalMs: 10, persist: true } },
			ownsStore: true,
		});
		try {
			const conv = await runtime.createConversation();
			const [assistant] = await store.appendEntries(conv.id, [
				{
					kind: AssistantEntry.kind,
					model: [
						fauxAssistantMessage([fauxToolCall("deploy_script", {}, { id: "call-deploy" })], {
							stopReason: "toolUse",
						}),
					],
				},
			]);
			const reported: unknown[] = [];
			const { activities, close } = createAgentActivities({
				report: (err, info) => reported.push({ err, info }),
				store,
				stream: runtime.stream,
				models: () => models,
				registry: runtime.registry,
				settings: () => ({ progress: { outputIntervalMs: 10, persist: true } }),
			});
			try {
				const ctrl = new AbortController();
				assertPresent(assistant);
				const attempt1 = activities["tool.exec"](
					{
						conversationId: conv.id,
						assistantEntryId: assistant.id,
						callId: "call-deploy",
						args: {},
					},
					{
						runId: "run:tool-crash",
						stepKey: "turn:0:tool:call-deploy:exec:0",
						attempt: 1,
						signal: ctrl.signal,
						heartbeat() {},
					},
				);
				await started.promise;
				await expect
					.poll(async () => {
						const rows = await store.listProgress(conv.id, { runId: "run:tool-crash" });
						return rows[0]?.payload.kind === "tool" ? rows[0].payload.output : "";
					})
					.toContain("Step 2: uploading bundle...");

				const checkpointFailure = new Error("Failed to save final checkpoint");
				const checkpoint = vi.spyOn(store, "putProgress").mockRejectedValue(checkpointFailure);
				ctrl.abort(new Error("Worker process crashed"));
				await expect(attempt1).rejects.toThrow("Worker process crashed");
				checkpoint.mockRestore();
				expect(reported).toContainEqual({
					err: checkpointFailure,
					info: { kind: "host_error", callback: "store.putProgress" },
				});

				const attempt2 = await activities["tool.exec"](
					{
						conversationId: conv.id,
						assistantEntryId: assistant.id,
						callId: "call-deploy",
						args: {},
					},
					{
						runId: "run:tool-crash",
						stepKey: "turn:0:tool:call-deploy:exec:0",
						attempt: 2,
						signal: new AbortController().signal,
						heartbeat() {},
					},
				);
				expect(execCount).toBe(1);
				expect(attempt2.kind).toBe("done");
				if (attempt2.kind !== "done") throw new Error("Expected done");
				expect(attempt2.isError).toBe(true);
				expect(await store.listProgress(conv.id, { runId: "run:tool-crash" })).toEqual([]);

				const resultEntry = (await conv.entries({}, 20)).items.find(ToolResultEntry.is);
				const msg = resultEntry?.model?.find((m) => m.role === "toolResult");
				expect(msg?.isError).toBe(true);
				const text = msg?.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("\n");
				expect(text).toContain("Step 1: built artifacts");
				expect(text).toContain("Step 2: uploading bundle...");
				expect(text).toContain("partial output before interruption is included above");
				expect(msg?.details).toMatchObject({
					interrupted: true,
					partialOutput: "Step 1: built artifacts\nStep 2: uploading bundle...\n",
					toolDetails: { phase: "upload" },
				});
			} finally {
				await close();
			}
		} finally {
			await runtime.close();
		}
	});

	it("recovers child and grandchild output through a second connection without exposing other runs", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-nested-view-"));
		const dbPath = join(dir, "shared.sqlite");
		const release = Promise.withResolvers<void>();
		const ids = new Map<string, string>();
		const report = defineTool({
			name: "report",
			description: "Report progress",
			parameters: Type.Object({ label: Type.String() }),
			async execute({ label }, api) {
				ids.set(label, api.runId);
				api.output(label);
				await release.promise;
				return {};
			},
		});
		const branch = defineTool({
			name: "branch",
			description: "Delegate without printing",
			parameters: Type.Object({}),
			async execute(_, api, context) {
				ids.set("branch", api.runId);
				await api.executeTool("report", { label: "grandchild" }, context, { key: "part" });
				return {};
			},
		});
		const driver = defineTool({
			name: "driver",
			description: "Run both paths",
			parameters: Type.Object({}),
			async execute(_, api, context) {
				const options = { key: "quiet", progress: false };
				const pending = Promise.all([
					api.executeTool("report", { label: "child" }, context, { key: "part" }),
					api.executeTool("branch", {}, context, { key: "branch" }),
					api.executeTool("report", { label: "quiet" }, context, options),
				]);
				options.progress = true;
				await pending;
				return {};
			},
		});
		const scripted = fauxProvider();
		scripted.setResponses([
			fauxAssistantMessage([fauxToolCall("driver", {}, { id: "root" })]),
			fauxAssistantMessage("done"),
		]);
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();
		const store = await openNodeSqliteStore(dbPath);
		const writer = createRuntime({
			models,
			store,
			ownsStore: true,
			extensions: [defineExtension({ name: "jobs", tools: [driver, branch, report] })],
			settings: { progress: { outputIntervalMs: 10 } },
		});
		try {
			const chat = await writer.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const local = new ConversationLiveProjection();
			chat.subscribe((event) => local.accept(event));
			const task = await chat.submit({ type: "input", content: "Start" });
			await expect
				.poll(async () => {
					const rows = await store.listProgress(chat.id);
					return rows.flatMap(({ payload }) => (payload.kind === "tool" ? [payload.output] : [])).sort();
				})
				.toEqual(["child", "grandchild", "quiet"]);
			await store.putProgress(chat.id, `${task.runId}:nested:other`, "unrelated", {
				kind: "tool",
				stepKey: "exec:0",
				toolName: "report",
				parentCallId: "root",
				parentRunId: "previous",
				callId: "part",
				output: "unrelated",
				droppedBytes: 0,
				droppedLines: 0,
			});
			const reader = createRuntime({
				models: createModels(),
				store: await openNodeSqliteStore(dbPath),
				ownsStore: true,
			});
			try {
				const reopened = expectPresent(await reader.openConversation(chat.id));
				const watch = await reopened.watchView({ pollIntervalMs: 0 });
				const expected = [
					{ callId: "part", output: "child", parentRunId: task.runId, parentCallId: "root" },
					{ callId: "part", output: "grandchild", parentRunId: ids.get("branch"), parentCallId: "root/branch" },
				];
				expect(watch.value.live.runId).toBe(task.runId);
				expect(local.current(chat.id).tools.find((tool) => tool.callId === "quiet")?.output).toBe("");
				const parts = local.current(chat.id).tools.filter((tool) => tool.callId === "part");
				expect.soft(parts.toSorted((a, b) => a.output.localeCompare(b.output))).toMatchObject(expected);
				expect
					.soft(watch.value.live.tools.toSorted((a, b) => a.output.localeCompare(b.output)))
					.toMatchObject(expected);
				expect
					.soft((await reopened.liveProgress()).map((row) => row.runId).sort())
					.toEqual([ids.get("child"), ids.get("grandchild")].sort());
				await watch.stop();
				release.resolve();
				expect((await task.wait()).status).toBe("done");
				expect(await reopened.liveProgress()).toEqual([]);
			} finally {
				await reader.close();
			}
		} finally {
			release.resolve();
			await writer.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("surfaces persisted live progress through watchView across separate connections", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-live-view-"));
		const dbPath = join(dir, "shared.sqlite");
		try {
			const writerStore = await openNodeSqliteStore(dbPath);
			const readerStore = await openNodeSqliteStore(dbPath);
			const readerRuntime = createRuntime({ models: createModels(), store: readerStore, ownsStore: true });
			try {
				const conv = await readerRuntime.createConversation();
				const admitted = await writerStore.admitSubmission(
					conv.id,
					{ type: "input", content: "Run check" },
					{ now: Date.now(), runIdFactory: () => "run:remote-1" },
				);
				expect(admitted.action).toBe("start_run");
				if (admitted.action !== "start_run") throw new Error("Expected start_run");

				const watch = await conv.watchView({ pollIntervalMs: 15 });
				let observedText = "";
				let observedToolOutput = "";
				watch.start(async (call) => {
					if (call.kind !== "value") return;
					const gen = call.value.live.generation;
					const textPart = gen?.content.find((p) => p.type === "text");
					if (textPart?.type === "text") observedText = textPart.text;
					const tool = call.value.live.tools.find((t) => t.callId === "c1");
					if (tool) observedToolOutput = tool.output;
				});

				await writerStore.putProgress(conv.id, admitted.runId, "model:turn:0:model:1", {
					kind: "model",
					stepKey: "turn:0:model:1",
					attempt: 1,
					message: makePartialAssistant("Streaming from worker B"),
				});
				await writerStore.putProgress(conv.id, admitted.runId, "tool:turn:0:tool:c1:exec:0", {
					kind: "tool",
					stepKey: "turn:0:tool:c1:exec:0",
					callId: "c1",
					toolName: "shell",
					output: "compiling 50%...\n",
					droppedBytes: 0,
					droppedLines: 0,
				});

				await expect.poll(() => observedText, { timeout: 5_000 }).toBe("Streaming from worker B");
				await expect.poll(() => observedToolOutput, { timeout: 5_000 }).toBe("compiling 50%...\n");

				const listed = await conv.liveProgress();
				expect(listed).toHaveLength(2);
				await watch.stop();
			} finally {
				await readerRuntime.close();
				await writerStore.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("preserves partial streamed assistant text on conversation.abort() instead of dropping it", async () => {
		const store = await openNodeSqliteStore(":memory:");
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		const streamed = Promise.withResolvers<void>();
		const baseStream = scripted.provider.streamSimple.bind(scripted.provider);
		models.setProvider({
			...scripted.provider,
			streamSimple(_m, _ctx, opts) {
				const part = makePartialAssistant("Partial answer before stop.");
				const aborted = fauxAssistantMessage([fauxText("Partial answer before stop.")], {
					stopReason: "aborted",
					errorMessage: "Aborted by user",
				});
				return {
					async *[Symbol.asyncIterator](): AsyncGenerator<AssistantMessageEvent> {
						yield { type: "start", partial: part };
						yield { type: "text_delta", contentIndex: 0, delta: "Partial answer before stop.", partial: part };
						streamed.resolve();
						await new Promise<void>((resolve) => {
							if (opts?.signal?.aborted) resolve();
							else opts?.signal?.addEventListener("abort", () => resolve(), { once: true });
						});
						yield { type: "error", reason: "aborted", error: aborted };
					},
					async result() {
						return aborted;
					},
				} as unknown as ReturnType<typeof baseStream>;
			},
		});

		const runtime = createRuntime({
			models,
			store,
			settings: { progress: { outputIntervalMs: 10, persist: true, interruptedModelStream: "commit_partial" } },
			ownsStore: true,
		});
		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const handle = await conv.submit({ type: "input", content: "Write a long essay" });
			await streamed.promise;
			await conv.abort("user clicked stop");
			const settled = await handle.wait();
			expect(settled.status).toBe("unanswered");
			const assistants = (await conv.entries({}, 20)).items.filter(AssistantEntry.is);
			expect(assistants).toHaveLength(1);
			const msg = expectPresent(assistants[0]).model?.find((m) => m.role === "assistant");
			expect(msg?.stopReason).toBe("aborted");
			expect(msg?.content).toEqual([{ type: "text", text: "Partial answer before stop." }]);
			expect(await conv.liveProgress()).toEqual([]);
		} finally {
			await runtime.close();
		}
	});

	it("supports commit_and_retry mode to commit partial output and schedule a retry", async () => {
		const store = new MemoryConversationStore();
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		const streamed = Promise.withResolvers<void>();
		const baseStream = scripted.provider.streamSimple.bind(scripted.provider);
		models.setProvider({
			...scripted.provider,
			streamSimple(_m, _ctx, opts) {
				const part = makePartialAssistant("Before crash");
				const aborted = fauxAssistantMessage([fauxText("Before crash")], {
					stopReason: "aborted",
					errorMessage: "Killed",
				});
				return {
					async *[Symbol.asyncIterator](): AsyncGenerator<AssistantMessageEvent> {
						yield { type: "text_delta", contentIndex: 0, delta: "Before crash", partial: part };
						streamed.resolve();
						await new Promise<void>((resolve) => {
							if (opts?.signal?.aborted) resolve();
							else opts?.signal?.addEventListener("abort", () => resolve(), { once: true });
						});
						yield { type: "error", reason: "aborted", error: aborted };
					},
					async result() {
						return aborted;
					},
				} as unknown as ReturnType<typeof baseStream>;
			},
		});

		const runtime = createRuntime({
			models,
			store,
			settings: {
				progress: { outputIntervalMs: 10, partialIntervalMs: 10, interruptedModelStream: "commit_and_retry" },
			},
		});
		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const [user] = await store.appendEntries(conv.id, [
				{ kind: "tome.user", model: [{ role: "user", content: "Go", timestamp: Date.now() }] },
			]);
			const { activities, close } = createAgentActivities({
				store,
				stream: runtime.stream,
				models: () => models,
				registry: runtime.registry,
				settings: () => ({
					progress: { outputIntervalMs: 10, partialIntervalMs: 10, interruptedModelStream: "commit_and_retry" },
				}),
			});
			try {
				const ctrl = new AbortController();
				assertPresent(user);
				const attempt1 = activities["turn.callModel"](
					{
						conversationId: conv.id,
						cutoffEntryId: user.id,
						modelProvider: model.provider,
						modelId: model.id,
						attempt: 1,
					},
					{
						runId: "run:commit-retry",
						stepKey: "turn:0:model:1",
						attempt: 1,
						signal: ctrl.signal,
						heartbeat() {},
					},
				);
				await streamed.promise;
				ctrl.abort(new Error("Crash"));
				await expect(attempt1).rejects.toThrow("Crash");

				const recovered = await activities["turn.callModel"](
					{
						conversationId: conv.id,
						cutoffEntryId: user.id,
						modelProvider: model.provider,
						modelId: model.id,
						attempt: 1,
					},
					{
						runId: "run:commit-retry",
						stepKey: "turn:0:model:1",
						attempt: 2,
						signal: new AbortController().signal,
						heartbeat() {},
					},
				);
				expect(recovered.kind).toBe("retryable_error");
				const assistants = (await conv.entries({}, 20)).items.filter(AssistantEntry.is);
				expect(assistants).toHaveLength(1);
				expect(expectPresent(assistants[0]).model?.[0]).toMatchObject({
					role: "assistant",
					stopReason: "aborted",
					content: [{ type: "text", text: "Before crash" }],
				});
			} finally {
				await close();
			}
		} finally {
			await runtime.close();
		}
	});
});

it("settles a committed answer once when clearing its draft fails", async () => {
	const store = new MemoryConversationStore();
	const models = createModels();
	const provider = fauxProvider();
	const model = provider.getModel();
	models.setProvider(provider.provider);
	const reports: unknown[] = [];
	const runtime = createRuntime({
		store,
		models,
		onReport: (error, info) => {
			reports.push({ error, info });
		},
	});
	const unavailable = new Error("progress storage unavailable");
	const cleanup = vi.spyOn(store, "deleteProgress").mockRejectedValueOnce(unavailable);
	let calls = 0;
	provider.setResponses([
		() => {
			calls++;
			return fauxAssistantMessage("Final");
		},
	]);
	try {
		const conv = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id } },
		});
		const result = await conv.prompt("Answer");
		expect(result.submission.status).toBe("done");
		expect((await conv.entries({}, 10)).items.filter(AssistantEntry.is)).toHaveLength(1);
		expect(calls).toBe(1);
		expect(reports).toContainEqual({
			error: unavailable,
			info: { kind: "host_error", callback: "store.deleteProgress" },
		});
	} finally {
		cleanup.mockRestore();
		await runtime.close();
		await store.close();
	}
});

it("continues the turn without rerunning a committed tool when draft storage stays offline", async () => {
	const store = new MemoryConversationStore();
	const models = createModels();
	const provider = fauxProvider();
	const model = provider.getModel();
	models.setProvider(provider.provider);
	provider.setResponses([
		fauxAssistantMessage([fauxToolCall("publish", {}, { id: "publish-1" })], { stopReason: "toolUse" }),
		fauxAssistantMessage("Published"),
	]);
	const execute = vi.fn(async () => ({ output: [{ type: "text" as const, text: "sent" }] }));
	const tool = defineTool({ name: "publish", description: "Publish a draft", parameters: Type.Object({}), execute });
	const runtime = createRuntime({ store, models, extensions: [defineExtension({ name: "editor", tools: [tool] })] });
	const cleanup = vi.spyOn(store, "deleteProgress").mockRejectedValue(new Error("progress store offline"));
	try {
		const conv = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id } },
		});
		const result = await conv.prompt("Publish");
		expect(result.submission.status).toBe("done");
		expect(execute).toHaveBeenCalledOnce();
		const results = (await conv.entries({}, 10)).items.filter(ToolResultEntry.is);
		expect(results).toHaveLength(1);
		expect(results[0]?.model?.[0]).toMatchObject({
			role: "toolResult",
			isError: false,
			content: [{ type: "text", text: "sent" }],
		});
	} finally {
		cleanup.mockRestore();
		await runtime.close();
		await store.close();
	}
});
