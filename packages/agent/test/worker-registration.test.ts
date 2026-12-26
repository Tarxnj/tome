import { createModels } from "@tome/ai";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import {
	resolveActivity,
	type ActivityContext,
	type ActivityHandler,
	type EngineJsonValue,
	type WorkflowContext,
} from "@tome/core/engine";
import { createAgentActivities } from "../src/activities/index.ts";
import {
	createRegistry,
	createRuntime,
	defineExtension,
	InProcessEngine,
	MemoryConversationStore,
	requireConversation,
	SUBMISSION_SETTLED_SIGNAL,
} from "../src/index.ts";
import { LiveStreamHub } from "../src/stream/index.ts";
import { AGENT_LOOP_ID, BUILTIN_WORKFLOWS } from "../src/workflows/index.ts";

describe("Worker registration and execution", () => {
	it("preserves named step types and only dispatches registered activities", async () => {
		const activities = { size: async (input: { text: string }) => input.text.length, save: async (_: string) => {} };
		const measure = (wf: WorkflowContext<typeof activities>) => wf.step("measure", "size", { text: "abc" });
		const save = (wf: WorkflowContext<typeof activities>) => wf.step("record", "save", "hello");
		expectTypeOf(measure).returns.toEqualTypeOf<Promise<number>>();
		expectTypeOf(save).returns.toEqualTypeOf<Promise<null>>();
		expectTypeOf<ActivityHandler>().parameter(0).toEqualTypeOf<EngineJsonValue>();
		expectTypeOf<ActivityHandler>().returns.toEqualTypeOf<Promise<EngineJsonValue>>();
		expect(resolveActivity(activities, "toString")).toBeUndefined();
		expect(resolveActivity(activities, "missing")).toBeUndefined();
		const handler = resolveActivity(activities, "size");
		if (!handler) throw new Error("Missing size activity");
		const context: ActivityContext = {
			runId: "r",
			stepKey: "measure",
			attempt: 1,
			signal: new AbortController().signal,
		};
		expect(await handler({ text: "abc" }, context)).toBe(3);
	});

	it("registers conversation, compaction and nested tool workflows together", () => {
		expect(BUILTIN_WORKFLOWS.map((workflow) => workflow.name)).toEqual([
			"tome.agentLoop",
			"tome.contextCompaction",
			"tome.agent.nested-tool",
		]);
	});

	function basicEngine(buffersSignals = false) {
		const base = new InProcessEngine();
		return {
			buffersSignals,
			register: base.register.bind(base),
			startRun: base.startRun.bind(base),
			sendSignal: base.sendSignal.bind(base),
			getRun: base.getRun.bind(base),
			waitForRun: base.waitForRun.bind(base),
			cancelRun: base.cancelRun.bind(base),
			close: base.close.bind(base),
		};
	}

	it("reports gate and registration failures and accepts the next registry change", async () => {
		const engine = basicEngine(true);
		const store = new MemoryConversationStore();
		const registry = createRegistry();
		const scan = vi.spyOn(store, "listConversations").mockRejectedValueOnce(Error("scan unavailable"));
		const report = vi.fn();
		const runtime = createRuntime({
			models: createModels(),
			registry,
			engine,
			store,
			ownsStore: true,
			ownsEngine: true,
			onReport: report,
		});
		try {
			await vi.waitFor(() =>
				expect(report).toHaveBeenCalledWith(
					expect.objectContaining({ message: "scan unavailable" }),
					{ kind: "host_error", callback: "recheckPendingGates" },
					undefined,
				),
			);
			const register = vi.spyOn(engine, "register").mockImplementationOnce(() => {
				throw new Error("worker unavailable");
			});
			registry.install(defineExtension({ name: "first" }));
			expect(report).toHaveBeenCalledWith(
				expect.objectContaining({ message: "worker unavailable" }),
				{ kind: "host_error", callback: "syncRegisteredJobs" },
				undefined,
			);
			registry.install(defineExtension({ name: "second" }));
			await vi.waitFor(() => expect(scan).toHaveBeenCalledTimes(3));
			expect(register).toHaveBeenCalledTimes(2);
			expect(report).toHaveBeenCalledTimes(2);
		} finally {
			await runtime.close();
		}
	});

	it.each([false, true])(
		"validates and normalizes signals for a custom engine with buffering set to %s",
		async (buffersSignals) => {
			const engine = basicEngine(buffersSignals);
			const job = {
				name: "choose",
				async run(ctx: WorkflowContext) {
					const next = await ctx.waitForSignal("input", [{ signal: "answer", key: "choice" }]);
					return next.kind === "signal" ? next.value : null;
				},
			};
			const runtime = createRuntime({ models: createModels(), engine, workflows: [job], ownsEngine: true });
			const answer = {
				name: "answer",
				parse(value: unknown) {
					if (typeof value !== "string" || !value.trim()) throw new Error("Choose a value");
					return value.trim();
				},
			};
			try {
				const run = await runtime.startWorkflow(job, {});
				await expect(run.signal(answer, "choice", " ")).rejects.toMatchObject({
					name: "SignalValidationError",
					runId: run.runId,
					key: "choice",
					signal: "answer",
				});
				expect(await run.status()).toEqual({ status: "running" });
				expect(await run.signal(answer, "choice", " yes ")).toBe("delivered");
				expect(await run.result()).toEqual({ status: "completed", value: "yes" });
				const buffered = await runtime.store.consumeSignal(run.runId, [{ signal: "answer", key: "choice" }]);
				expect(buffered?.value).toBe(buffersSignals ? undefined : "yes");
				expect(await run.signal(answer, "choice", "no")).toBe("closed");
				expect(await runtime.sendSignal("missing", answer, "choice", "yes")).toBe("not_found");
			} finally {
				await runtime.close();
			}
		},
	);

	it("retries only the original settlement after a basic engine failed to receive it", async () => {
		const engine = basicEngine();
		const store = new MemoryConversationStore();
		const target = { signal: SUBMISSION_SETTLED_SIGNAL, key: "decision" };
		const job = {
			name: "watch",
			run: (wf: WorkflowContext) => wf.waitForSignal("settled", [target]),
		};
		const failure = new Error("Watcher unavailable");
		const send = vi.spyOn(engine, "sendSignal").mockRejectedValueOnce(failure);
		const report = vi.fn();
		const open = () => createRuntime({ models: createModels(), engine, store, workflows: [job], onReport: report });
		let runtime = open();
		try {
			const { runId } = await runtime.startWorkflow(job, null);
			const chat = await runtime.createConversation();
			const draft = {
				type: "write" as const,
				requestId: "a",
				entry: { kind: "note" },
				notify: { runId, key: target.key },
			};
			const first = await chat.submit(draft);
			expect(report.mock.calls[0]?.[0]).toBe(failure);
			await runtime.close();
			runtime = open();
			const reopened = await requireConversation(runtime, chat.id);
			await reopened.submit({ ...draft, requestId: "b" });
			expect(send).toHaveBeenCalledTimes(1);
			await reopened.submit(draft);
			await reopened.submit(draft);
			expect(send).toHaveBeenCalledTimes(2);
			expect(await runtime.workflow(runId).result()).toMatchObject({
				status: "completed",
				value: { kind: "signal", value: { id: first.id, requestId: "a" } },
			});
			expect(await store.consumeSignal(runId, [target])).toMatchObject({ value: { id: first.id } });
		} finally {
			await runtime.close();
			await engine.close();
			await store.close();
		}
	});

	it("runs ordinary jobs on a basic engine and checks supervision when a job requests it", async () => {
		const engine = basicEngine();
		const job = { name: "report", run: async () => "ready" };
		const models = createModels();
		const runtime = createRuntime({ models, engine, workflows: [job], ownsEngine: true });
		try {
			const run = await runtime.startWorkflow(job, {});
			expect(await run.result()).toEqual({ status: "completed", value: "ready" });
			expect(() => createRuntime({ models, engine, workflows: [{ ...job, supervision: "drain" }] })).toThrow(
				/report.*requires an engine with supervised children/,
			);
		} finally {
			await runtime.close();
		}
	});

	it("registers the nested workflow and all its activities in the runtime", async () => {
		const engine = new InProcessEngine();
		let registered: Parameters<InProcessEngine["register"]>[0] | undefined;
		const register = engine.register.bind(engine);
		engine.register = (definitions) => {
			registered = definitions;
			register(definitions);
		};
		const runtime = createRuntime({ models: createModels(), engine, ownsEngine: true });
		try {
			expect(registered?.workflows).toEqual(BUILTIN_WORKFLOWS);
			expect(registered?.workflows.map((workflow) => workflow.name)).toEqual([
				"tome.agentLoop",
				"tome.contextCompaction",
				"tome.agent.nested-tool",
			]);
			expect(typeof registered?.activities["tool.nestedExec"]).toBe("function");
			expect(typeof registered?.activities["turn.finishRun"]).toBe("function");
			await expect(runtime.startWorkflow("tome.agent.nested-tool", null)).rejects.toThrow(/managed by Conversation/);
		} finally {
			await runtime.close();
		}
	});

	it.each([true, false])(
		"keeps the post-compaction step key and settles only the current owner (superseded=%s)",
		async (superseded) => {
			const engine = new InProcessEngine();
			const steps: string[] = [];
			try {
				engine.register({
					workflows: [
						BUILTIN_WORKFLOWS[0],
						{ name: BUILTIN_WORKFLOWS[1].name, run: async () => ({ status: "compacted" }) },
					],
					activities: {
						"turn.prepare": async (input, context) => {
							steps.push(context.stepKey);
							if (steps.length === 1) return { kind: "ready", compaction: "blocking", afterFailedRun: "keep" };
							expect(input).toMatchObject({ conversationId: 1, turn: 0, turnCount: 0, alreadyCompacted: true });
							return {
								kind: "stop",
								reason: "nothing_to_answer",
								error: "empty",
								superseded,
								afterFailedRun: "withdraw",
							};
						},
						"turn.settleRun": async (input, context) => {
							steps.push(context.stepKey);
							expect(input).toMatchObject({ afterFailedRun: "withdraw" });
							return {};
						},
					},
				});
				await engine.startRun({ runId: "test", workflow: AGENT_LOOP_ID, input: { conversationId: 1 } });
				expect(await engine.waitForRun("test", AbortSignal.timeout(3000))).toMatchObject({
					status: "completed",
					value: { status: "unanswered", reason: superseded ? "interrupted" : "nothing_to_answer", turns: 0 },
				});
				expect(steps).toEqual(["turn:0:prepare", "turn:0:prepare-post-compact", ...(superseded ? [] : ["settle"])]);
			} finally {
				await engine.close();
			}
		},
	);

	it("represents a superseded prepare as a stop without touching the current owner", async () => {
		const store = new MemoryConversationStore();
		const conversation = await store.createConversation();
		await store.admitSubmission(
			conversation.id,
			{ type: "input", content: "owner" },
			{
				now: Date.now(),
				runIdFactory: () => "owner",
			},
		);
		const stream = new LiveStreamHub();
		const events: unknown[] = [];
		stream.subscribeAll((event) => events.push(event));
		let resolutions = 0;
		const { activities, close } = createAgentActivities({
			store,
			stream,
			registry: createRegistry(),
			models: () => {
				resolutions++;
				return createModels();
			},
			settings: () => {
				resolutions++;
				return {};
			},
		});
		const engine = new InProcessEngine();
		try {
			const acknowledge = vi.spyOn(store, "acknowledgeRunDispatch");
			const prepare = () =>
				activities["turn.prepare"](
					{ conversationId: conversation.id, turn: 0, alreadyCompacted: false },
					{
						runId: "stale",
						stepKey: "prepare",
						attempt: 1,
						signal: new AbortController().signal,
					},
				);
			const lost = Object.assign(new Error("Lease expired"), { name: "LeaseLostError" });
			acknowledge.mockRejectedValueOnce(lost);
			await expect(prepare()).rejects.toBe(lost);
			expect(acknowledge).toHaveBeenCalledTimes(1);

			const offline = new Error("Storage is unavailable");
			acknowledge.mockClear().mockRejectedValueOnce(offline).mockRejectedValueOnce(offline);
			await expect(prepare()).rejects.toBe(offline);
			expect(acknowledge).toHaveBeenCalledTimes(2);

			acknowledge.mockClear().mockRejectedValueOnce(offline);
			await expect(prepare()).resolves.toMatchObject({
				kind: "stop",
				reason: "nothing_to_answer",
				superseded: true,
			});
			expect(acknowledge).toHaveBeenCalledTimes(2);
			engine.register({ workflows: [...BUILTIN_WORKFLOWS], activities });
			await engine.startRun({
				runId: "stale",
				workflow: AGENT_LOOP_ID,
				input: { conversationId: conversation.id },
			});
			expect(await engine.waitForRun("stale")).toMatchObject({
				status: "completed",
				value: { status: "unanswered", reason: "interrupted", turns: 0 },
			});
			expect((await store.getActiveRun(conversation.id))?.runId).toBe("owner");
			expect(events).toEqual([]);
			expect(resolutions).toBe(0);
		} finally {
			await engine.close();
			await close();
			stream.close();
			await store.close();
		}
	});
});

it("forwards validators to engines that cannot share their validated payload", async () => {
	const engine = Object.assign(new InProcessEngine(), { buffersSignals: false });
	const registered = { name: "answer", version: 2, parse: (raw: unknown) => `received:${raw}` };
	const job = {
		name: "survey",
		signals: [registered],
		async run(ctx: WorkflowContext) {
			return ctx.waitForSignal("choose", [{ signal: "answer", key: "next" }]);
		},
	};
	const runtime = createRuntime({ models: createModels(), engine, ownsEngine: true, workflows: [job] });
	try {
		const run = await runtime.startWorkflow(job, null);
		await expect(run.signal({ ...registered, version: 1 }, "next", "old")).rejects.toMatchObject({
			name: "SignalValidationError",
		});
		expect(await run.signal(registered, "next", "new")).toBe("delivered");
		expect(await run.result()).toMatchObject({ value: { value: "received:new" } });
		expect(await runtime.store.consumeSignal(run.runId, [{ signal: "answer", key: "next" }])).toBeUndefined();
	} finally {
		await runtime.close();
	}
});
