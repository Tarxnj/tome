import { setImmediate as nextTurn } from "node:timers/promises";
import { expectPresent } from "../../../test/expect-present.ts";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@tome/spine/context";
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
	it.each(["starting", "cancelling", "checking"])(
		"allows the caller to stop waiting while the host is %s a run",
		async (phase) => {
			const engine = new InProcessEngine();
			const store = new MemoryConversationStore();
			const runtime = createRuntime({ models: createModels(), engine, store, ownsEngine: true, ownsStore: true });
			const stop = new AbortController();
			const pending = Promise.withResolvers<void>();
			const entered = Promise.withResolvers<void>();
			const release = Promise.withResolvers<void>();
			let submitted: Promise<unknown> | undefined;
			try {
				const chat = await runtime.createConversation();
				if (phase === "starting") {
					vi.spyOn(engine, "startRun").mockImplementationOnce(async () => {
						pending.resolve();
						await release.promise;
						throw new Error("Host retired");
					});
					submitted = chat.submit({ type: "input", content: "Wait for the host" }).catch((error) => error);
					await pending.promise;
					const read = store.getActiveRun.bind(store);
					vi.spyOn(store, "getActiveRun").mockImplementationOnce(async (...args) => {
						const value = await read(...args);
						entered.resolve();
						return value;
					});
				} else {
					await store.admitSubmission(
						chat.id,
						{ type: "input", content: "In flight" },
						{ now: Date.now(), runIdFactory: () => "in-flight" },
					);
					const stall = async () => {
						entered.resolve();
						await release.promise;
					};
					vi.spyOn(engine, "cancelRun").mockImplementationOnce(async () => {
						if (phase === "cancelling") await stall();
						return "cancelled";
					});
					if (phase === "checking")
						vi.spyOn(engine, "getRun").mockImplementationOnce(async () => {
							await stall();
							return { status: "running" };
						});
				}
				const result = chat.abort("Stop", withAbortSignal(stop.signal, BACKGROUND_CONTEXT)).then(
					() => null,
					(error) => error,
				);
				await entered.promise;
				const reason = new Error("Stopped waiting");
				await new Promise((resolve) => setTimeout(resolve, 0));
				stop.abort(reason);
				const stalled = Symbol("caller blocked");
				const fallback = new Promise<symbol>((resolve) => setImmediate(() => resolve(stalled)));
				expect(await Promise.race([result, fallback])).toBe(reason);
				expect(await store.getActiveRun(chat.id)).toBeDefined();
			} finally {
				release.resolve();
				await submitted;
				await runtime.close();
			}
		},
	);

	it.each(["first store read", "child cleanup", "second store read", "final status", "status reply"])(
		"stops waiting at the %s after the engine reports a settled run",
		async (phase) => {
			const runtime = createRuntime({ models: createModels() });
			const { store, engine } = runtime;
			const entered = Promise.withResolvers<() => void>();
			const stall = <T>(read: Promise<T>) => {
				const held = Promise.withResolvers<T>();
				void read.then((value) => entered.resolve(() => held.resolve(value)), held.reject);
				return held.promise;
			};
			try {
				const chat = await runtime.createConversation();
				const runId = "finished";
				await store.admitSubmission(
					chat.id,
					{ type: "input", content: "In flight" },
					{ now: Date.now(), runIdFactory: () => runId },
				);
				engine.register({ workflows: [{ name: "finish", run: async () => null }], activities: {} });
				await engine.startRun({ runId, workflow: "finish", input: null });
				await engine.waitForRun(runId);
				if (phase === "final status" || phase === "status reply") {
					const read = engine.getRun.bind(engine);
					vi.spyOn(engine, "getRun").mockImplementationOnce((id) => stall(read(id)));
				} else if (phase === "child cleanup") {
					const read = chat.readState.bind(chat);
					vi.spyOn(chat, "readState")
						.mockImplementationOnce(read)
						.mockImplementationOnce((...args) => stall(read(...args)));
				} else {
					const read = store.getActiveRun.bind(store);
					const lookup = vi.spyOn(store, "getActiveRun").mockImplementationOnce(read);
					if (phase === "second store read") lookup.mockImplementationOnce(read);
					lookup.mockImplementationOnce((...args) => stall(read(...args)));
				}
				const caller = new AbortController();
				const result = chat
					.abort({ runId }, withAbortSignal(caller.signal, BACKGROUND_CONTEXT))
					.catch((e: unknown) => e);
				const release = await entered.promise;
				const reason = new Error("Stopped waiting");
				if (phase === "status reply") {
					release();
					queueMicrotask(() => caller.abort(reason));
				} else caller.abort(reason);
				const observed = await Promise.race([result, nextTurn("blocked")]);
				release();
				await nextTurn();
				expect(observed).toBe(reason);
				expect((await store.getActiveRun(chat.id))?.runId).toBe(runId);
				await chat.abort({ runId });
				expect(await store.getActiveRun(chat.id)).toBeUndefined();
			} finally {
				await runtime.close();
			}
		},
	);

	it("lets a caller stop waiting for engine cancellation without settling a still-running task", async () => {
		const store = new MemoryConversationStore();
		const engine = new InProcessEngine();
		const runtime = createRuntime({ models: createModels(), store, engine, ownsStore: true, ownsEngine: true });
		try {
			const chat = await runtime.createConversation();
			await store.admitSubmission(
				chat.id,
				{ type: "input", content: "In progress" },
				{ now: Date.now(), runIdFactory: () => "slow-stop" },
			);
			const stop = new AbortController();
			const context = withAbortSignal(stop.signal, BACKGROUND_CONTEXT);
			const watch = chat.watch(context);
			vi.spyOn(engine, "cancelRun").mockResolvedValue("cancelled");
			const state = vi.spyOn(engine, "getRun").mockResolvedValue({ status: "running" });
			vi.spyOn(engine, "waitForRun").mockImplementationOnce(async () => {
				stop.abort(new Error("Caller left"));
				throw new Error("Transport stopped");
			});
			await expect(chat.abort("Stop", context)).rejects.toThrow("Caller left");
			expect(await watch.closed).toEqual({ kind: "aborted" });
			expect((await store.getActiveRun(chat.id))?.runId).toBe("slow-stop");
			state.mockResolvedValue({ status: "cancelled", reason: "Stopped" });
			await chat.abort("Stop");
			expect(await store.getActiveRun(chat.id)).toBeUndefined();
		} finally {
			await runtime.close();
		}
	});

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

	it("releases an idle waiter on close without stopping a borrowed engine's active run", async () => {
		const engine = new InProcessEngine();
		const runtime = createRuntime({ models: createModels(), engine });
		try {
			const chat = await runtime.createConversation();
			const runId = "external";
			engine.register({
				workflows: [{ name: "hold", run: (wf) => wf.waitForSignal("resume", [{ signal: "go", key: runId }]) }],
				activities: {},
			});
			await runtime.store.admitSubmission(
				chat.id,
				{ type: "input", content: "Waiting" },
				{ now: Date.now(), runIdFactory: () => runId },
			);
			await engine.startRun({ workflow: "hold", runId, input: null });
			const idle = chat.waitForIdle().catch((error: unknown) => error);
			await nextTurn();
			await runtime.close();
			expect(await Promise.race([idle, nextTurn("pending")])).toMatchObject({
				name: "RuntimeClosedError",
			});
			expect(await engine.getRun(runId)).toEqual({ status: "running" });
			await engine.sendSignal({ runId, signal: "go", key: runId, payload: null });
			expect((await engine.waitForRun(runId, AbortSignal.timeout(2000))).status).toBe("completed");
		} finally {
			await runtime.close();
			await engine.close();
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
	it.each(["enumerate", "read", "start", "acknowledge"])(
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
			if (stage === "acknowledge") vi.spyOn(store, "acknowledgeRunDispatch").mockRejectedValueOnce(failure);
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

describe.each([InProcessEngine, ReplayTestEngine])("%s failures", (Engine) => {
	it.each(["message", "code"])("settles a failed run even when the thrown %s getter also throws", async (field) => {
		const engine = new Engine();
		const failure = new Error("Original");
		Object.defineProperty(failure, field, {
			get() {
				throw new Error("Accessor failed");
			},
		});
		engine.register({
			workflows: [
				{
					name: "throw",
					async run() {
						throw failure;
					},
				},
			],
			activities: {},
		});
		try {
			await engine.startRun({ runId: "throw", workflow: "throw", input: null });
			await expect(engine.waitForRun("throw", AbortSignal.timeout(1000))).resolves.toEqual({
				status: "failed",
				error: { message: field === "code" ? "Original" : "Unprintable workflow error" },
			});
		} finally {
			await engine.close();
		}
	});
});

it("preserves the application error name and code across activity replay", async () => {
	const engine = new ReplayTestEngine({ replayOnEveryStep: true });
	const fail = vi.fn(async () => {
		throw Object.assign(new Error("busy"), { name: "Busy", code: "BACKOFF" });
	});
	engine.register({
		workflows: [
			{
				name: "read-error",
				async run(wf) {
					let info = "";
					try {
						await wf.step("fail", "fail", null, { retry: { maxAttempts: 1 } });
					} catch (error) {
						if (error instanceof Error && "code" in error) info = `${error.name}:${error.code}:${error.message}`;
					}
					await wf.step("advance", "advance", null);
					return info;
				},
			},
		],
		activities: { fail, advance: async () => null },
	});
	try {
		await engine.startRun({ runId: "failure", workflow: "read-error", input: null });
		expect(await engine.waitForRun("failure", AbortSignal.timeout(1000))).toEqual({
			status: "completed",
			value: "Busy:BACKOFF:busy",
		});
		expect(fail).toHaveBeenCalledTimes(1);
	} finally {
		await engine.close();
	}
});
