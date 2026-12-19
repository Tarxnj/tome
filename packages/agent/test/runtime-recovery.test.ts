import { expectPresent } from "../../../test/expect-present.ts";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@tome/core/context";
import { describe, expect, it, vi } from "vitest";
import {
	AssistantEntry,
	InProcessEngine,
	MemoryConversationStore,
	createRuntime,
	defineExtension,
	defineTool,
	ReplayTestEngine,
	ToolResultEntry,
} from "../src/index.ts";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";

describe("Runtime failure recovery", () => {
	it("settles a cancelled run after a failed status read without dispatching a new turn", async () => {
		const store = new MemoryConversationStore();
		const engine = new InProcessEngine();
		const reports = vi.fn();
		const runtime = createRuntime({
			models: createModels(),
			store,
			engine,
			ownsStore: true,
			ownsEngine: true,
			onReport: reports,
			pollIntervalMs: 5,
		});
		try {
			const chat = await runtime.createConversation();
			const { submission } = await store.admitSubmission(
				chat.id,
				{ type: "input", content: "Queued" },
				{ now: Date.now(), runIdFactory: () => "cancelled" },
			);
			const failed = new Error("Could not read status");
			vi.spyOn(engine, "getRun")
				.mockRejectedValueOnce(failed)
				.mockResolvedValue({ status: "cancelled", reason: "Stopped" });
			const start = vi.spyOn(engine, "startRun");
			const handle = expectPresent(await runtime.submission(submission.id));
			const result = await handle.wait();
			expect(result.settlement).toEqual({ status: "unanswered", reason: "aborted" });
			expect(reports).toHaveBeenCalledWith(
				failed,
				{ kind: "host_error", callback: "reconcileOrphanedRun" },
				expect.anything(),
			);
			expect(start).not.toHaveBeenCalled();
			expect(await store.getActiveRun(chat.id)).toBeUndefined();
		} finally {
			await runtime.close();
		}
	});

	it("reports a failed idle check and releases the waiter when the runtime closes", async () => {
		const store = new MemoryConversationStore();
		const engine = new InProcessEngine();
		const failure = new Error("Status service unavailable");
		const reported = Promise.withResolvers<void>();
		const runtime = createRuntime({
			models: createModels(),
			store,
			engine,
			ownsEngine: true,
			ownsStore: true,
			orphanGraceMs: 60000,
			onReport(error, info) {
				if (error === failure && info.kind === "host_error" && info.callback === "waitForUpdate")
					reported.resolve();
			},
		});
		try {
			const chat = await runtime.createConversation();
			await store.admitSubmission(
				chat.id,
				{ type: "input", content: "Waiting" },
				{ now: Date.now(), runIdFactory: () => "missing" },
			);
			vi.spyOn(engine, "getRun")
				.mockResolvedValueOnce(undefined)
				.mockResolvedValueOnce(undefined)
				.mockRejectedValue(failure);
			const idle = expect(chat.waitForIdle()).rejects.toMatchObject({ name: "RuntimeClosedError" });
			await reported.promise;
			await runtime.close();
			await idle;
		} finally {
			await runtime.close();
		}
	});

	it.each(["drain", "keep", "withdraw"] as const)(
		"applies %s to a follow-up queued during a rejected start",
		async (policy) => {
			for (const store of [new MemoryConversationStore(), await openNodeSqliteStore(":memory:")]) {
				const engine = new InProcessEngine();
				const models = createModels();
				const script = fauxProvider();
				models.setProvider(script.provider);
				script.setResponses([fauxAssistantMessage("Handled exactly once")]);
				const model = script.getModel();
				const waiting = Promise.withResolvers<void>();
				const start = Promise.withResolvers<void>();
				const failure = new Error("Start rejected");
				vi.spyOn(engine, "startRun").mockImplementationOnce(async () => {
					waiting.resolve();
					await start.promise;
					throw failure;
				});
				const runtime = createRuntime({ models, engine, store, ownsEngine: true, ownsStore: true });
				try {
					const chat = await runtime.createConversation({
						agent: { model: { provider: model.provider, modelId: model.id }, afterFailedRun: policy },
					});
					const initial = chat.submit({ type: "input", content: "Start" });
					await waiting.promise;
					const follow = await chat.followUp("Check the report");
					expect((await follow.status()).status).toBe("queued");
					const stopped = AbortSignal.abort(new Error("Stop watching"));
					await expect(follow.wait(withAbortSignal(stopped, BACKGROUND_CONTEXT))).rejects.toThrow("Stop watching");
					const failed = expect(initial).rejects.toBe(failure);
					start.resolve();
					await failed;
					if (policy === "keep") {
						expect((await follow.status()).status).toBe("queued");
						const retry = await chat.submit({ type: "continue" });
						expect((await retry.wait()).status).toBe("done");
					}
					const result = await follow.wait();
					if (policy === "withdraw") expect(result.settlement).toEqual({ status: "unanswered", reason: "failed" });
					else expect(result.status).toBe("done");
					await chat.waitForIdle();
					expect(await store.getActiveRun(chat.id)).toBeUndefined();
					expect(engine.startRun).toHaveBeenCalledTimes(policy === "withdraw" ? 1 : 2);
				} finally {
					start.resolve();
					await runtime.close();
				}
			}
		},
	);
	it.each(["enumerate", "read", "start"])(
		"recovers an admitted input after a transient %s failure without a prompt",
		async (stage) => {
			const store = await openNodeSqliteStore(":memory:");
			const models = createModels();
			const scripted = fauxProvider();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();
			scripted.setResponses([fauxAssistantMessage("Recovered")]);
			const first = createRuntime({ models, store });
			const { id } = await first.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			await first.close();
			const admitted = await store.admitSubmission(
				id,
				{ type: "input", content: "Continue after restart" },
				{ now: Date.now(), runIdFactory: () => "pending" },
			);
			const engine = Object.assign(new ReplayTestEngine(), { durableStartIds: true as const });
			const failure = new Error("Temporarily unavailable");
			if (stage === "enumerate") vi.spyOn(store, "listPendingRunDispatches").mockRejectedValueOnce(failure);
			if (stage === "read") vi.spyOn(store, "getActiveRun").mockRejectedValueOnce(failure);
			if (stage === "start") vi.spyOn(engine, "startRun").mockRejectedValueOnce(failure);
			const errors: unknown[] = [];
			const runtime = createRuntime({
				models,
				store,
				engine,
				ownsStore: true,
				ownsEngine: true,
				pollIntervalMs: 10,
				onReport: (e) => {
					errors.push(e);
				},
			});
			try {
				await expect
					.poll(async () => (await store.getSubmission(admitted.submission.id))?.status, { timeout: 2000 })
					.toBe("done");
				expect(errors).toContain(failure);
				expect(await store.listPendingRunDispatches()).toEqual([]);
				expect(scripted.state.callCount).toBe(1);
			} finally {
				await runtime.close();
			}
		},
	);

	it("bounds startup retries and cancels a pending retry at shutdown", async () => {
		for (const cancel of [false, true]) {
			const store = await openNodeSqliteStore(":memory:");
			const engine = Object.assign(new ReplayTestEngine(), { durableStartIds: true as const });
			const scan = vi.spyOn(store, "listPendingRunDispatches").mockRejectedValue(new Error("Offline"));
			const reports: unknown[] = [];
			const runtime = createRuntime({
				models: createModels(),
				store,
				engine,
				ownsStore: true,
				ownsEngine: true,
				pollIntervalMs: cancel ? 60000 : 10,
				onReport: (e) => {
					reports.push(e);
				},
			});
			try {
				await expect.poll(() => reports.length).toBe(cancel ? 1 : 2);
			} finally {
				await runtime.close();
			}
			expect(scan).toHaveBeenCalledTimes(cancel ? 1 : 2);
		}
	});
	it("settles conversation on non-abort fatal step error so follow-up prompts do not hang", async () => {
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();
		scripted.setResponses([fauxAssistantMessage("Recovered cleanly after env failure.")]);

		let failEnv = true;
		const runtime = createRuntime({
			models,
			env: () => {
				if (failEnv) throw new Error("Transient environment mount failure");
				return undefined;
			},
		});

		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const failed = await conv.prompt("First prompt fails inside env()");
			expect(failed.submission.status).toBe("unanswered");
			expect(failed.submission.settlement).toMatchObject({ status: "unanswered", reason: "failed" });
			expect(await runtime.store.getActiveRun(conv.id)).toBeUndefined();

			failEnv = false;
			const ok = await conv.prompt("Second prompt succeeds");
			expect(ok.submission.status).toBe("done");
			expect(ok.answer?.content).toEqual([{ type: "text", text: "Recovered cleanly after env failure." }]);
		} finally {
			await runtime.close();
		}
	});

	it("reconciles orphaned SQLite active runs so later prompts can complete", async () => {
		const store = await openNodeSqliteStore(":memory:");
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();
		scripted.setResponses([fauxAssistantMessage("Fresh worker took over.")]);

		const runtime = createRuntime({ models, store, ownsStore: true });
		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const admitted = await store.admitSubmission(
				conv.id,
				{ type: "input", content: "Crashed worker prompt" },
				{ now: Date.now(), runIdFactory: () => "run:dead-process-1" },
			);
			expect(admitted.action).toBe("start_run");

			await conv.waitForIdle();
			expect(await store.getActiveRun(conv.id)).toBeUndefined();

			const next = await conv.prompt("Resume after restart");
			expect(next.submission.status).toBe("done");
			expect(next.answer?.content).toEqual([{ type: "text", text: "Fresh worker took over." }]);
		} finally {
			await runtime.close();
		}
	});

	it("crash after AssistantEntry commit and before journal ack does not call the model twice", async () => {
		const replayEngine = new ReplayTestEngine({ replayOnEveryStep: true });
		const store = await openNodeSqliteStore(":memory:");
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		let pingRuns = 0;
		const pingTool = defineTool({
			name: "ping",
			description: "Ping",
			parameters: Type.Object({}),
			replay: "safe",
			async execute() {
				pingRuns++;
				return { output: [{ type: "text", text: "pong" }] };
			},
		});

		scripted.setResponses([
			fauxAssistantMessage([fauxToolCall("ping", {}, { id: "c-ping" })], { stopReason: "toolUse" }),
			fauxAssistantMessage("Done after crash."),
		]);

		const runtime = createRuntime({
			models,
			engine: replayEngine,
			store,
			extensions: [defineExtension({ name: "net", tools: [pingTool] })],
			ownsEngine: true,
			ownsStore: true,
		});

		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const handle = await conv.submit({ type: "input", content: "Ping" });
			replayEngine.injectCrashAfterActivityOnce(expectPresent(handle.runId), "turn:0:model:1");

			const settled = await handle.wait();
			expect(settled.status).toBe("done");
			expect(scripted.state.callCount).toBe(2);
			expect(pingRuns).toBe(1);
			const assistants = (await conv.entries({}, 50)).items.filter(AssistantEntry.is);
			expect(assistants).toHaveLength(2);
		} finally {
			await runtime.close();
		}
	});

	it("preserves expectedHead checks and tool termination across replay", async () => {
		const store = await openNodeSqliteStore(":memory:");
		try {
			const conv = await store.createConversation();
			const [e1] = await store.appendEntries(conv.id, [{ kind: "tome.reset", head: "self" }]);
			const skipped = await store.appendEntries(conv.id, [{ kind: "tome.compaction", head: expectPresent(e1).id }], {
				expectedHead: null,
			});
			expect(skipped).toEqual([]);
		} finally {
			await store.close();
		}

		const replayEngine = new ReplayTestEngine({ replayOnEveryStep: true });
		const store2 = await openNodeSqliteStore(":memory:");
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		let stopRuns = 0;
		const stopTool = defineTool({
			name: "finish_now",
			description: "Terminates loop with control",
			parameters: Type.Object({}),
			replay: "unsafe",
			async execute() {
				stopRuns++;
				return { output: [{ type: "text", text: "stopped" }], control: { terminate: true } };
			},
		});

		scripted.setResponses([
			fauxAssistantMessage([fauxToolCall("finish_now", {}, { id: "c-stop" })], { stopReason: "toolUse" }),
			fauxAssistantMessage("Should never run because terminate=true"),
		]);

		const runtime = createRuntime({
			models,
			engine: replayEngine,
			store: store2,
			extensions: [defineExtension({ name: "ctrl", tools: [stopTool] })],
			ownsEngine: true,
			ownsStore: true,
		});

		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const handle = await conv.submit({ type: "input", content: "Stop cleanly" });
			replayEngine.injectCrashAfterActivityOnce(expectPresent(handle.runId), "turn:0:tool:c-stop:exec:0");

			const settled = await handle.wait();
			expect(settled.status).toBe("done");
			expect(stopRuns).toBe(1);
			expect(scripted.state.callCount).toBe(1);
		} finally {
			await runtime.close();
		}
	});

	it("fills missing ToolResultEntry after a fatal mid-round tool failure", async () => {
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		let c1Ran = false;
		let failBeforeC2 = true;
		const goodTool = defineTool({
			name: "first_ok",
			description: "Succeeds",
			parameters: Type.Object({}),
			async execute() {
				c1Ran = true;
				return { output: [{ type: "text", text: "ok-1" }] };
			},
		});
		const secondTool = defineTool({
			name: "second_skipped",
			description: "Skipped if env fails",
			parameters: Type.Object({}),
			async execute() {
				return { output: [{ type: "text", text: "ok-2" }] };
			},
		});

		const runtime = createRuntime({
			models,
			extensions: [defineExtension({ name: "midfail", tools: [goodTool, secondTool] })],
			env: () => {
				if (c1Ran && failBeforeC2) {
					failBeforeC2 = false;
					throw new Error("Fatal env mount crash before second tool");
				}
				return undefined;
			},
		});

		scripted.setResponses([
			fauxAssistantMessage(
				[fauxToolCall("first_ok", {}, { id: "c1" }), fauxToolCall("second_skipped", {}, { id: "c2" })],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Recovered on follow-up turn without orphaned tool calls."),
		]);

		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id }, toolExecution: "sequential" },
			});
			const failed = await conv.prompt("Run two sequential tools");
			expect(failed.submission.status).toBe("unanswered");

			const toolMsgs = (await conv.entries({}, 50)).items
				.filter(ToolResultEntry.is)
				.flatMap((entry) => entry.model ?? [])
				.filter((m) => m.role === "toolResult");
			expect(toolMsgs.map((m) => m.toolCallId).sort()).toEqual(["c1", "c2"]);

			const recovered = await conv.prompt("Continue cleanly after failure");
			expect(recovered.submission.status).toBe("done");
		} finally {
			await runtime.close();
		}
	});
});
