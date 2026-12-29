import { expectPresent } from "../../../test/expect-present.ts";
import { createModels } from "@tome/ai";
import { withAbortSignal, BACKGROUND_CONTEXT } from "@tome/kit/context";
import { expect, it, vi } from "vitest";
import {
	createRuntime,
	createRegistry,
	InProcessEngine,
	MemoryConversationStore,
	RuntimeClosedError,
	type AgentStreamEvent,
} from "../src/index.ts";
import { LiveStreamHub } from "../src/stream/index.ts";
import { PENDING_GATES_STATE } from "../src/execution/workflow-steps.ts";

const runId = "outstanding";
async function existing() {
	const store = new MemoryConversationStore();
	const engine = new InProcessEngine();
	const { id } = await store.createConversation();
	const { submission } = await store.admitSubmission(
		id,
		{ type: "input", content: "pending" },
		{ now: Date.now(), runIdFactory: () => runId },
	);
	const errors: unknown[] = [];
	return {
		store,
		engine,
		id,
		submission,
		errors,
		open: (grace = 60_000, stream = new LiveStreamHub()) =>
			createRuntime({
				models: createModels(),
				engine,
				store,
				orphanGraceMs: grace,
				pollIntervalMs: 15,
				stream,
				onReport: (error) => {
					errors.push(error);
				},
			}),
		async dispose() {
			await engine.close();
			await store.close();
		},
	};
}

it("ends a pending poll when a worker prunes the receipt", async () => {
	const fixture = await existing();
	const { store, submission } = fixture;
	const runtime = fixture.open();
	try {
		const handle = expectPresent(await runtime.submission(submission.id));
		vi.spyOn(store, "getSubmission").mockResolvedValueOnce(submission).mockResolvedValue(undefined);
		const limit = AbortSignal.timeout(750);
		await expect(handle.wait(withAbortSignal(limit, BACKGROUND_CONTEXT))).rejects.toThrow(/does not exist/);
		await expect(handle.status()).rejects.toThrow(/does not exist/);
		await expect(handle.wait()).rejects.toThrow(/does not exist/);
		vi.spyOn(store, "abortSubmission").mockResolvedValueOnce("settled");
		expect(await handle.abort()).toBe("settled");
	} finally {
		await runtime.close();
		await fixture.dispose();
	}
});

it.each(["shutdown", "caller abort"])("ends a submission wait during its initial store read on %s", async (stop) => {
	const fixture = await existing();
	const { store, submission } = fixture;
	const runtime = fixture.open();
	const read = Promise.withResolvers<never>();
	try {
		const handle = expectPresent(await runtime.submission(submission.id));
		vi.spyOn(store, "getSubmission").mockReturnValueOnce(read.promise);
		const controller = new AbortController();
		const pending = handle.wait(withAbortSignal(controller.signal, BACKGROUND_CONTEXT)).catch((error) => error);
		const reason = new Error("client closed");
		if (stop === "shutdown") await runtime.close();
		else controller.abort(reason);
		const result = await Promise.race([pending, new Promise((resolve) => setImmediate(() => resolve("waiting")))]);
		if (stop === "shutdown") expect(result).toBeInstanceOf(RuntimeClosedError);
		else expect(result).toBe(reason);
	} finally {
		read.reject(new Error("late reply"));
		await runtime.close();
		await fixture.dispose();
	}
});

it("leaves a pending run alone when a new submission arrived cancelled", async () => {
	const fixture = await existing();
	const runtime = fixture.open(0);
	try {
		const chat = expectPresent(await runtime.openConversation(fixture.id));
		const reason = new Error("client closed");
		const context = withAbortSignal(AbortSignal.abort(reason), BACKGROUND_CONTEXT);
		await expect(chat.submit({ type: "input", content: "late" }, context)).rejects.toBe(reason);
		expect(await fixture.store.getSubmission(fixture.submission.id)).toEqual(fixture.submission);
	} finally {
		await runtime.close();
		await fixture.dispose();
	}
});

it("does not withdraw a queued input when the cancellation request was already aborted", async () => {
	const fixture = await existing();
	const runtime = fixture.open();
	try {
		const chat = expectPresent(await runtime.openConversation(fixture.id));
		const queued = await chat.followUp("next");
		const reason = new Error("request cancelled");
		await expect(queued.abort(withAbortSignal(AbortSignal.abort(reason), BACKGROUND_CONTEXT))).rejects.toBe(reason);
		expect((await queued.status()).status).toBe("queued");
		expect(await queued.abort()).toBe("aborted");
	} finally {
		await runtime.close();
		await fixture.dispose();
	}
});

it("does not leave a receipt waiter blocked behind an unrelated startup read at shutdown", async () => {
	const fixture = await existing();
	const { store, submission } = fixture;
	const gate = Promise.withResolvers<never[]>();
	const reading = Promise.withResolvers<void>();
	vi.spyOn(store, "getState").mockImplementationOnce(() => {
		reading.resolve();
		return gate.promise;
	});
	const runtime = fixture.open();
	try {
		await reading.promise;
		const handle = expectPresent(await runtime.submission(submission.id));
		const waiting = Promise.withResolvers<void>();
		vi.spyOn(store, "getActiveRun").mockImplementationOnce(async () => {
			waiting.resolve();
			return undefined;
		});
		const result = handle.wait().catch((error) => error);
		await waiting.promise;
		const closing = runtime.close();
		const winner = await Promise.race([
			result,
			new Promise((resolve) => setImmediate(() => resolve("still pending"))),
		]);
		gate.resolve([]);
		await closing;
		expect(winner).toBeInstanceOf(RuntimeClosedError);
	} finally {
		gate.resolve([]);
		await runtime.close();
		await fixture.dispose();
	}
});

it("declines a stale saved gate when its child completed while the parent remained active", async () => {
	const fixture = await existing();
	const { store, engine, id } = fixture;
	const send = vi.spyOn(engine, "sendSignal");
	await store.putState(id, PENDING_GATES_STATE, [
		{ runId: "expired", key: "skip", callId: "old" },
		{ runId, key: "resume", callId: "new" },
	]);
	const runtime = fixture.open();
	try {
		await expect.poll(() => send.mock.calls.length).toBe(1);
		expect(send.mock.calls[0]?.[0]).toMatchObject({ runId, key: "resume" });
	} finally {
		await runtime.close();
		await fixture.dispose();
	}
});

it("skips gate wakeups if a read completes during shutdown", async () => {
	const fixture = await existing();
	const { store, engine } = fixture;
	const waiting = Promise.withResolvers<void>();
	const gate = Promise.withResolvers<unknown>();
	vi.spyOn(store, "getState").mockImplementationOnce(() => {
		waiting.resolve();
		return gate.promise;
	});
	const send = vi.spyOn(engine, "sendSignal");
	const runtime = fixture.open();
	try {
		await waiting.promise;
		const closing = runtime.close();
		gate.resolve([{ runId, key: "ready", callId: "call" }]);
		await closing;
		expect(send).not.toHaveBeenCalled();
	} finally {
		gate.resolve([]);
		await runtime.close();
		await fixture.dispose();
	}
});

it.each(["gate", "workflow", "closing gate", "closing workflow"])(
	"does not schedule late callbacks from a failed %s recheck",
	async (mode) => {
		const registry = createRegistry();
		const engine = new InProcessEngine();
		const store = new MemoryConversationStore();
		const failure = new Error("cannot read work");
		const issues: unknown[] = [];
		const runtime = createRuntime({
			store,
			engine,
			models: createModels(),
			registry,
			ownsStore: true,
			ownsEngine: true,
			onReport: (error, info) => issues.push({ error, info }),
		});
		const closing = mode.startsWith("closing");
		const wake = Promise.withResolvers<void>();
		try {
			if (mode.endsWith("workflow")) {
				vi.spyOn(engine, "register").mockImplementationOnce(() => {
					if (closing) void runtime.close();
					wake.resolve();
					throw failure;
				});
				registry.install({ name: "fresh" });
			} else {
				vi.spyOn(store, "listConversations").mockImplementationOnce(async () => {
					if (closing) void runtime.close();
					wake.resolve();
					throw failure;
				});
			}
			await wake.promise;
			if (!closing) await expect.poll(() => issues.length).toBe(1);
			await runtime.close();
			expect(issues).toEqual(
				closing
					? []
					: [
							{
								error: failure,
								info: {
									kind: "host_error",
									callback: mode === "gate" ? "recheckPendingGates" : "syncRegisteredJobs",
								},
							},
						],
			);
		} finally {
			await runtime.close();
		}
	},
);

it("emits an interrupted summary without inventing an entry for a continuation", async () => {
	const store = new MemoryConversationStore();
	const runtime = createRuntime({ store, ownsStore: true, models: createModels() });
	try {
		const chat = await runtime.createConversation();
		const ended: AgentStreamEvent[] = [];
		chat.subscribe((event) => {
			if (event.type === "run_end") ended.push(event);
		});
		await store.admitSubmission(chat.id, { type: "continue" }, { runIdFactory: () => runId, now: 0 });
		await chat.waitForIdle();
		expect(ended).toEqual([
			{
				type: "run_end",
				runId,
				conversationId: chat.id,
				summary: { runId, turns: 0, status: "unanswered", reason: "interrupted", error: expect.any(String) },
			},
		]);
	} finally {
		await runtime.close();
	}
});

it("preserves a durable dispatch for retry after the worker refuses the first start", async () => {
	const store = new MemoryConversationStore();
	const engine = Object.assign(new InProcessEngine(), { durableStartIds: true as const });
	const runtime = createRuntime({ store, engine, models: createModels(), ownsStore: true, ownsEngine: true });
	try {
		const chat = await runtime.createConversation();
		const refused = new Error("worker unavailable");
		const starts = vi.spyOn(engine, "startRun").mockRejectedValueOnce(refused);
		await expect(chat.submit({ type: "input", requestId: "recover-on-retry", content: "retry" })).rejects.toBe(
			refused,
		);
		const [saved] = await store.listPendingRunDispatches();
		if (!saved) throw new Error("dispatch was not retained");
		await chat.waitForIdle();
		expect(starts.mock.calls.map(([call]) => call.runId)).toEqual([saved.runId, saved.runId]);
		expect(await store.listPendingRunDispatches()).toEqual([]);
	} finally {
		await runtime.close();
	}
});

it("coalesces parallel recovery of the same stored request before asking the engine to start", async () => {
	const fixture = await existing();
	const { store, engine, id } = fixture;
	const starts = vi.spyOn(engine, "startRun");
	Object.assign(engine, { durableStartIds: true });
	const original = store.listPendingRunDispatches.bind(store);
	const pending = vi.spyOn(store, "listPendingRunDispatches").mockResolvedValueOnce([]);
	const recovery = fixture.open();
	try {
		const open = expectPresent(await recovery.openConversation(id));
		const inspected = Promise.withResolvers<void>();
		const reads = vi.spyOn(engine, "getRun");
		reads
			.mockImplementationOnce(() => inspected.promise.then(() => undefined))
			.mockImplementationOnce(async () => {
				inspected.resolve();
				return undefined;
			});
		await Promise.all([open.waitForIdle(), open.waitForIdle()]);
		expect(starts).toHaveBeenCalledOnce();
		expect(await original()).toEqual([]);
		expect(pending).toHaveBeenCalledOnce();
	} finally {
		await recovery.close();
		await fixture.dispose();
	}
});

it.each(["status", "policy", "before settlement", "parent"])(
	"cancels orphan recovery during %s lookup without changing the saved work",
	async (phase) => {
		const fixture = await existing();
		const { store, engine, id, submission } = fixture;
		Object.assign(engine, { buffersSignals: false });
		if (phase === "parent") {
			Object.assign(engine, { durableStartIds: true });
			vi.spyOn(store, "listPendingRunDispatches").mockResolvedValueOnce([]);
		}
		const runtime = fixture.open(0);
		try {
			const chat = expectPresent(await runtime.openConversation(id));
			const arrived = Promise.withResolvers<void>();
			const proceed = Promise.withResolvers<void>();
			const intercept = async <T>(value: T) => {
				arrived.resolve();
				await proceed.promise;
				return value;
			};
			const active = expectPresent(await store.getActiveRun(id));
			if (phase === "policy") {
				vi.spyOn(store, "getState").mockImplementationOnce(() => intercept(undefined));
			} else if (phase === "before settlement") {
				const read = store.getActiveRun.bind(store);
				vi.spyOn(store, "getActiveRun")
					.mockImplementationOnce(read)
					.mockImplementationOnce(read)
					.mockImplementationOnce(() => intercept(active));
			} else if (phase === "parent") {
				vi.spyOn(store, "getActiveRun").mockResolvedValueOnce({
					...active,
					pendingDispatch: { parentRunId: "prior" },
				});
				vi.spyOn(engine, "getRun")
					.mockResolvedValueOnce(undefined)
					.mockImplementationOnce(() => intercept(undefined));
			} else vi.spyOn(engine, "getRun").mockImplementationOnce(() => intercept(undefined));
			const wait = chat.waitForIdle().catch((error) => error);
			await arrived.promise;
			const closing = runtime.close();
			proceed.resolve();
			expect(await wait).toBeInstanceOf(RuntimeClosedError);
			await closing;
			expect((await store.getSubmission(submission.id))?.status).toBe("placed");
		} finally {
			await runtime.close();
			await fixture.dispose();
		}
	},
);

it("waits for a replacement run and detects its end even without a second notification", async () => {
	const fixture = await existing();
	const { store, id } = fixture;
	const stream = new LiveStreamHub();
	const runtime = fixture.open(60_000, stream);
	try {
		const chat = expectPresent(await runtime.openConversation(id));
		const polling = Promise.withResolvers<void>();
		const read = store.getActiveRun.bind(store);
		const observed = vi.spyOn(store, "getActiveRun");
		observed.mockImplementation(async (key) => {
			const active = await read(key);
			if (observed.mock.calls.length >= 5) polling.resolve();
			return active;
		});
		const idle = chat.waitForIdle();
		await polling.promise;
		await store.clearActiveRun(id, runId);
		await store.admitSubmission(
			id,
			{ type: "input", content: "replacement" },
			{ now: Date.now(), runIdFactory: () => "next" },
		);
		stream.publish({ type: "run_end", runId, summary: { runId, status: "done", turns: 0 }, conversationId: id });
		expect(
			await Promise.race([
				idle.then(() => "early"),
				new Promise((resolve) => setImmediate(() => resolve("active"))),
			]),
		).toBe("active");
		await store.clearActiveRun(id, "next");
		await idle;
	} finally {
		await runtime.close();
		await fixture.dispose();
	}
});

it.each(["closed", "aborted"])("drops stale read errors after a %s receipt wait", async (stop) => {
	const fixture = await existing();
	const { store, engine, errors, submission } = fixture;
	const runtime = fixture.open();
	try {
		const handle = expectPresent(await runtime.submission(submission.id));
		const blocked = Promise.withResolvers<void>();
		const reply = Promise.withResolvers<undefined>();
		vi.spyOn(engine, "getRun").mockImplementationOnce(() => {
			blocked.resolve();
			return reply.promise;
		});
		const caller = new AbortController();
		const pending = handle.wait(withAbortSignal(caller.signal, BACKGROUND_CONTEXT)).catch((error) => error);
		await blocked.promise;
		if (stop === "closed") await runtime.close();
		else caller.abort(null);
		const result = await pending;
		if (stop === "closed") expect(result).toBeInstanceOf(RuntimeClosedError);
		else expect(result).toBeInstanceOf(Error);
		vi.spyOn(store, "getSubmission").mockRejectedValueOnce(new Error("too late"));
		if (stop === "closed") reply.reject(new Error("lost host"));
		else reply.resolve(undefined);
		await new Promise((resolve) => setImmediate(resolve));
		expect(errors).toEqual([]);
	} finally {
		await runtime.close();
		await fixture.dispose();
	}
});

it("ignores a failing idle notification read during shutdown", async () => {
	const fixture = await existing();
	const { store, engine, id, errors } = fixture;
	const stream = new LiveStreamHub();
	const runtime = fixture.open(60_000, stream);
	try {
		const chat = expectPresent(await runtime.openConversation(id));
		const polling = Promise.withResolvers<void>();
		const status = Promise.withResolvers<undefined>();
		vi.spyOn(engine, "getRun")
			.mockResolvedValueOnce(undefined)
			.mockResolvedValueOnce(undefined)
			.mockImplementationOnce(() => {
				polling.resolve();
				return status.promise;
			});
		const pending = chat.waitForIdle().catch((error) => error);
		await polling.promise;
		const read = Promise.withResolvers<undefined>();
		vi.spyOn(store, "getActiveRun").mockImplementationOnce(() => read.promise);
		stream.publish({ type: "run_end", runId, summary: { runId, status: "done", turns: 0 }, conversationId: id });
		const closing = runtime.close();
		read.reject(new Error("unavailable"));
		status.resolve(undefined);
		await closing;
		expect(await pending).toBeInstanceOf(RuntimeClosedError);
		expect(errors).toEqual([]);
	} finally {
		await runtime.close();
		await fixture.dispose();
	}
});

it("keeps a new run alive while cancellation of a prior run finishes", async () => {
	const fixture = await existing();
	const { store, engine, id } = fixture;
	const runtime = fixture.open();
	try {
		const chat = expectPresent(await runtime.openConversation(id));
		vi.spyOn(engine, "cancelRun").mockImplementationOnce(async () => {
			await store.clearActiveRun(id, runId);
			await store.admitSubmission(
				id,
				{ type: "input", content: "replacement" },
				{ now: Date.now(), runIdFactory: () => "next" },
			);
			return "cancelled";
		});
		await chat.abort("stop");
		expect((await store.getActiveRun(id))?.runId).toBe("next");
	} finally {
		await runtime.close();
		await fixture.dispose();
	}
});

it("surfaces a lost worker connection when the engine cannot confirm cancellation", async () => {
	const fixture = await existing();
	const { engine, id, store } = fixture;
	const runtime = fixture.open();
	try {
		const chat = expectPresent(await runtime.openConversation(id));
		const lost = new Error("monitor lost");
		vi.spyOn(engine, "cancelRun").mockResolvedValueOnce("cancelled");
		vi.spyOn(engine, "getRun").mockResolvedValue({ status: "running" });
		vi.spyOn(engine, "waitForRun").mockRejectedValueOnce(lost);
		await expect(chat.abort("stop")).rejects.toBe(lost);
		expect((await store.getActiveRun(id))?.runId).toBe(runId);
	} finally {
		await runtime.close();
		await fixture.dispose();
	}
});

it("ignores a startup failure after the host closes", async () => {
	const fixture = await existing();
	const { engine, store, errors } = fixture;
	Object.assign(engine, { durableStartIds: true });
	const index = Promise.withResolvers<never>();
	vi.spyOn(store, "listPendingRunDispatches").mockReturnValueOnce(index.promise);
	const runtime = fixture.open();
	const closing = runtime.close();
	index.reject(new Error("too late"));
	await closing;
	expect(errors).toEqual([]);
	await fixture.dispose();
});

it.each(["closed", "expired", "sleeping"])(
	"leaves pending launch records untouched when startup is %s",
	async (mode) => {
		const fixture = await existing();
		const { engine, store, errors, id } = fixture;
		Object.assign(engine, { durableStartIds: true, buffersSignals: false });
		const first = Promise.withResolvers<void>();
		const hold = Promise.withResolvers<undefined>();
		const paused = new Error("disconnected");
		const start = vi.spyOn(engine, "startRun");
		vi.spyOn(store, "listPendingRunDispatches").mockResolvedValueOnce([
			{ conversationId: id, runId },
			{ conversationId: id, runId: "second" },
		]);
		const active = vi.spyOn(store, "getActiveRun");
		if (mode === "sleeping") active.mockRejectedValueOnce(paused);
		active.mockImplementationOnce(() => {
			first.resolve();
			return hold.promise;
		});
		const runtime = fixture.open();
		try {
			await first.promise;
			if (mode === "closed") {
				const closing = runtime.close();
				hold.resolve(undefined);
				await closing;
			} else if (mode === "sleeping") {
				const closing = runtime.close();
				hold.reject(new Error("gone"));
				await closing;
			} else {
				hold.resolve(undefined);
				await expect.poll(() => active.mock.calls.length).toBe(2);
			}
			expect(errors).toEqual(mode === "sleeping" ? [paused] : []);
			expect(start).not.toHaveBeenCalled();
		} finally {
			await runtime.close();
			await fixture.dispose();
		}
	},
);

it("keeps the initial refusal when the next queued run fails on shutdown", async () => {
	const store = new MemoryConversationStore();
	const engine = new InProcessEngine();
	const errors: unknown[] = [];
	const runtime = createRuntime({
		store,
		engine,
		ownsStore: true,
		ownsEngine: true,
		models: createModels(),
		onReport: (error) => errors.push(error),
	});
	try {
		const chat = await runtime.createConversation({ agent: { afterFailedRun: "drain" } });
		const first = new Error("offline");
		vi.spyOn(engine, "startRun")
			.mockImplementationOnce(async () => {
				await chat.followUp("later");
				throw first;
			})
			.mockImplementationOnce(async () => {
				void runtime.close();
				throw new Error("closed");
			});
		await expect(chat.submit({ type: "input", content: "start" })).rejects.toBe(first);
		expect(errors).toEqual([]);
	} finally {
		await runtime.close();
	}
});

it("retains ownership when a cancellation sees no run but the worker is still running", async () => {
	const fixture = await existing();
	const { engine, id, store } = fixture;
	const runtime = fixture.open();
	try {
		const chat = expectPresent(await runtime.openConversation(id));
		vi.spyOn(engine, "cancelRun").mockResolvedValueOnce("not_found");
		vi.spyOn(engine, "getRun").mockResolvedValueOnce({ status: "running" });
		await chat.abort("stop");
		expect((await store.getActiveRun(id))?.runId).toBe(runId);
	} finally {
		await runtime.close();
		await fixture.dispose();
	}
});
