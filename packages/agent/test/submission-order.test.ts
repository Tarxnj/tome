import { createSpanReporter } from "@tome/telemetry";
import { LiveStreamHub } from "../src/stream/index.ts";
import { createModels, fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { expect, it, vi } from "vitest";
import { AssistantEntry, InProcessEngine, MemoryConversationStore, createRuntime } from "../src/index.ts";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";

for (const adapter of ["memory", "sqlite"]) {
	it(`${adapter} keeps the submitted content and retry key while checking the active run`, async () => {
		const store = adapter === "memory" ? new MemoryConversationStore() : await openNodeSqliteStore(":memory:");
		const runtime = createRuntime({ models: createModels(), store, ownsStore: true });
		try {
			const chat = await runtime.createConversation();
			const draft = { type: "write" as const, requestId: "one", entry: { kind: "note", data: { text: "first" } } };
			const pending = chat.submit(draft);
			draft.entry.data.text = "second";
			draft.requestId = "two";
			await pending;
			await chat.submit(draft);
			expect((await chat.entries()).items.map((item) => item.data)).toEqual([{ text: "first" }, { text: "second" }]);
		} finally {
			await runtime.close();
		}
	});

	it(`${adapter} cannot redirect a pending cancellation to another run`, async () => {
		const store = adapter === "memory" ? new MemoryConversationStore() : await openNodeSqliteStore(":memory:");
		const runtime = createRuntime({ models: createModels(), store, ownsStore: true });
		try {
			const chat = await runtime.createConversation();
			await store.admitSubmission(
				chat.id,
				{ type: "input", content: "current" },
				{ now: Date.now(), runIdFactory: () => "current" },
			);
			const target = { runId: "previous" };
			const cancelled = chat.abort(target);
			target.runId = "current";
			await cancelled;
			expect(await store.getActiveRun(chat.id)).toMatchObject({ runId: "current" });
		} finally {
			await runtime.close();
		}
	});

	it.each(["dispatch", "failed start"])(
		`${adapter} delivers queued writes and the input in commit order during %s`,
		async (mode) => {
			const store = adapter === "memory" ? new MemoryConversationStore() : await openNodeSqliteStore(":memory:");
			const engine = Object.assign(new InProcessEngine(), { buffersSignals: false, validatesSignals: false });
			const models = createModels();
			const script = fauxProvider();
			models.setProvider(script.provider);
			script.setResponses([fauxAssistantMessage("Reviewed")]);
			const model = script.getModel();
			const reports: unknown[] = [];
			const runtime = createRuntime({
				models,
				store,
				engine,
				ownsStore: true,
				ownsEngine: true,
				onReport: (error) => {
					reports.push(error);
				},
			});
			try {
				const chat = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id } },
				});
				const opts = { now: 1, runIdFactory: () => "old" };
				await store.admitSubmission(chat.id, { type: "input", content: "previous" }, opts);
				for (const key of ["one", "two"]) {
					await store.admitSubmission(
						chat.id,
						{ type: "write", entry: { kind: `note.${key}`, head: "self" }, notify: { runId: "watcher", key } },
						opts,
					);
				}
				await store.admitSubmission(chat.id, { type: "input", content: "next" }, opts);
				expect(await store.clearActiveRun(chat.id, "old")).toBe(true);
				const sequence: number[] = [];
				const owners: (string | undefined)[] = [];
				const started: string[] = [];
				const settled: string[] = [];
				chat.subscribe((event) => {
					if (event.type === "run_start") started.push(event.runId);
					if (event.type === "entry_appended") {
						sequence.push(...event.entries.map((e) => e.seq));
						if (event.entries.some((e) => AssistantEntry.is(e))) owners.push(event.runId);
					}
					if (event.type === "submission_settled" && event.submission.draft.type === "write")
						settled.push(event.submission.draft.entry.kind);
				});
				const send = vi.spyOn(engine, "sendSignal");
				if (mode === "failed start") {
					const stop = new Error("The worker refused this run");
					const delivery = Object.assign(new Error("Paused delivery"), { name: "EngineShutdownError" });
					vi.spyOn(engine, "startRun").mockRejectedValueOnce(stop);
					send.mockRejectedValueOnce(delivery);
					await expect(chat.submit({ type: "continue" })).rejects.toBe(stop);
					expect(reports).toContain(delivery);
				} else {
					const failure = new Error("Watcher unavailable");
					send.mockRejectedValueOnce(failure);
					const handle = await chat.submit({ type: "continue" });
					await handle.wait();
					expect(reports).toContain(failure);
					expect(started).toHaveLength(1);
					expect(owners).toEqual(started);
				}
				expect(settled).toEqual(["note.one", "note.two"]);
				expect(send.mock.calls.map(([signal]) => signal.key)).toEqual(["one", "two"]);
				for (const [{ signal, key, payload }] of send.mock.calls) {
					expect((await store.consumeSignal("watcher", [{ signal, key }]))?.value).toEqual(payload);
				}
				expect(sequence.length).toBeGreaterThanOrEqual(3);
				expect(sequence).toEqual([...new Set(sequence)].sort((a, b) => a - b));
			} finally {
				await runtime.close();
			}
		},
	);
}

it("reconciles an orphan with the configured policy when the profile cannot be read", async () => {
	const store = new MemoryConversationStore();
	const engine = new InProcessEngine();
	const models = createModels();
	const provider = fauxProvider();
	models.setProvider(provider.provider);
	const model = provider.getModel();
	provider.setResponses([fauxAssistantMessage("Done")]);
	const reports: unknown[] = [];
	const runtime = createRuntime({
		models,
		store,
		engine,
		orphanGraceMs: 0,
		ownsStore: true,
		ownsEngine: true,
		settings: () => ({ afterFailedRun: "drain" }),
		onReport: (error) => {
			reports.push(error);
		},
	});
	try {
		const chat = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id } },
		});
		const opts = { now: 0, runIdFactory: () => "orphan" };
		await store.admitSubmission(chat.id, { type: "input", content: "missing worker" }, opts);
		const note = await store.admitSubmission(chat.id, { type: "write", entry: { kind: "note", head: "self" } }, opts);
		const follow = await store.admitSubmission(chat.id, { type: "input", content: "queued" }, opts);
		const failure = new Error("Missing profile data");
		vi.spyOn(store, "getState").mockRejectedValueOnce(failure);
		await chat.waitForIdle();
		expect(reports).toContain(failure);
		expect((await store.getSubmission(note.submission.id))?.status).toBe("done");
		expect((await store.getSubmission(follow.submission.id))?.status).toBe("done");
		expect(provider.state.callCount).toBe(1);
	} finally {
		await runtime.close();
	}
});

it("reports a second rejected launch without replacing the first error", async () => {
	const store = new MemoryConversationStore();
	const engine = new InProcessEngine();
	const reports: unknown[] = [];
	const runtime = createRuntime({
		models: createModels(),
		store,
		engine,
		ownsStore: true,
		ownsEngine: true,
		onReport: (error) => {
			reports.push(error);
		},
	});
	try {
		const chat = await runtime.createConversation({ agent: { afterFailedRun: "drain" } });
		const failed = new Error("First host unavailable");
		const second = new Error("Second host unavailable");
		vi.spyOn(engine, "startRun")
			.mockImplementationOnce(async () => {
				await chat.followUp("Next");
				throw failed;
			})
			.mockRejectedValueOnce(second);
		await expect(chat.submit({ type: "input", content: "Hi" })).rejects.toBe(failed);
		expect(reports).toContain(second);
	} finally {
		await runtime.close();
	}
});

it("leaves failed dispatches available when the engine stays offline across startup retries", async () => {
	const store = new MemoryConversationStore();
	const engine = Object.assign(new InProcessEngine(), { durableStartIds: true as const });
	const { id } = await store.createConversation();
	await store.admitSubmission(id, { type: "input", content: "recover" }, { runIdFactory: () => "resume", now: 1 });
	const offline = new Error("Host offline");
	const attempt = vi.spyOn(engine, "startRun").mockRejectedValue(offline);
	const reports: unknown[] = [];
	const runtime = createRuntime({
		models: createModels(),
		store,
		engine,
		ownsStore: true,
		ownsEngine: true,
		pollIntervalMs: 10,
		onReport: (error) => {
			reports.push(error);
		},
	});
	try {
		await expect.poll(() => reports.length).toBe(2);
		expect(reports).toEqual([offline, offline]);
		expect(attempt).toHaveBeenCalledTimes(2);
		expect(await store.listPendingRunDispatches()).toMatchObject([{ conversationId: id, runId: "resume" }]);
	} finally {
		await runtime.close();
	}
});

it("reports an acknowledgement failure after a successful handoff without starting the run twice", async () => {
	const store = new MemoryConversationStore();
	const engine = new InProcessEngine();
	const reports: unknown[] = [];
	const runtime = createRuntime({
		models: createModels(),
		engine,
		store,
		ownsEngine: true,
		ownsStore: true,
		onReport: (error, info) => {
			reports.push({ error, info });
		},
	});
	try {
		const chat = await runtime.createConversation();
		const failure = new Error("Dispatch receipt offline");
		vi.spyOn(store, "acknowledgeRunDispatch").mockRejectedValueOnce(failure);
		const start = vi.spyOn(engine, "startRun").mockImplementation(async ({ runId }) => ({ runId, created: true }));
		const submission = await chat.submit({ type: "input", content: "Prepare" });
		expect(start).toHaveBeenCalledTimes(1);
		expect(reports).toContainEqual({
			error: failure,
			info: { kind: "run_error", conversationId: chat.id, runId: submission.runId },
		});
		expect(await store.listPendingRunDispatches()).toEqual([{ conversationId: chat.id, runId: submission.runId }]);
	} finally {
		await runtime.close();
	}
});

it("reports a transient notification read failure and still resolves the idle listener on a later end event", async () => {
	const store = new MemoryConversationStore();
	const engine = new InProcessEngine();
	const stream = new LiveStreamHub();
	const failure = new Error("Read interrupted");
	const notified = Promise.withResolvers<void>();
	const polling = Promise.withResolvers<void>();
	const runtime = createRuntime({
		models: createModels(),
		store,
		engine,
		stream,
		ownsStore: true,
		ownsEngine: true,
		orphanGraceMs: 60000,
		pollIntervalMs: 60000,
		onReport(error, info) {
			if (error === failure && info.kind === "listener_error") notified.resolve();
			if (info.kind === "host_error" && info.callback === "waitForUpdate") polling.resolve();
		},
	});
	try {
		const chat = await runtime.createConversation();
		const runId = "missing";
		await store.admitSubmission(
			chat.id,
			{ type: "input", content: "queued" },
			{ now: Date.now(), runIdFactory: () => runId },
		);
		vi.spyOn(engine, "getRun")
			.mockResolvedValueOnce(undefined)
			.mockResolvedValueOnce(undefined)
			.mockRejectedValueOnce(new Error("Poll unavailable"));
		const idle = chat.waitForIdle();
		await polling.promise;
		vi.spyOn(store, "getActiveRun").mockRejectedValueOnce(failure);
		const end = {
			type: "run_end",
			conversationId: chat.id,
			runId,
			summary: { runId, turns: 0, status: "done" },
		} as const;
		stream.publish(end);
		await notified.promise;
		await store.settleRun(chat.id, {
			runId,
			now: Date.now(),
			settlement: { status: "unanswered", reason: "failed" },
			afterFailedRun: "withdraw",
		});
		stream.publish(end);
		await idle;
	} finally {
		await runtime.close();
		stream.close();
	}
});

it("admits a submission once and reports a broken telemetry carrier independently", async () => {
	const telemetry = createSpanReporter({ epoch: () => 1, report: () => {} });
	const failure = new Error("trace injection failed");
	const errors: unknown[] = [];
	const runtime = createRuntime({
		models: createModels(),
		telemetry: {
			...telemetry,
			propagation: {
				...telemetry.propagation,
				inject() {
					throw failure;
				},
			},
		},
		onReport(error, info) {
			errors.push({ error, info });
		},
	});
	try {
		const chat = await runtime.createConversation();
		await chat.submit({ type: "write", requestId: "note", entry: { kind: "note", data: { text: "recorded" } } });
		expect((await chat.entries()).items.map((item) => item.data)).toEqual([{ text: "recorded" }]);
		expect(errors).toEqual([{ error: failure, info: { kind: "host_error", callback: "telemetry.inject" } }]);
	} finally {
		await runtime.close();
	}
});
