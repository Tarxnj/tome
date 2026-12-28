import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { BACKGROUND_CONTEXT } from "@tome/spine/context";
import { describe, expect, it } from "vitest";
import { createRuntime, defineExtension, defineTool, type ConversationView } from "../src/index.ts";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
async function until(predicate: () => boolean): Promise<void> {
	for (let count = 0; count < 1000; count++) {
		if (predicate()) return;
		await settle();
	}
	throw new Error("View did not reach the expected state");
}

describe("conversation views", () => {
	it("discards a previous worker's local progress before the next run saves its first checkpoint", async () => {
		const store = await openNodeSqliteStore(":memory:");
		const runtime = createRuntime({ models: createModels(), store, ownsStore: true });
		try {
			const chat = await runtime.createConversation();
			const conversationId = chat.id;
			const old = { conversationId, runId: "previous" };
			runtime.stream.publish({ type: "run_start", ...old });
			runtime.stream.publish({ type: "tool_start", ...old, callId: "stale", name: "read" });
			await store.admitSubmission(
				conversationId,
				{ type: "input", content: "follow-up" },
				{ now: 1, runIdFactory: () => "current" },
			);
			const watch = await chat.watchView({ pollIntervalMs: 0, limit: 1 });
			expect(watch.value.activeRun?.runId).toBe("current");
			expect(watch.value.live).toEqual({ runId: "current", tools: [] });
			await watch.stop();
		} finally {
			await runtime.close();
		}
	});

	it("distinguishes nested progress when different parents reuse a local call ID", async () => {
		const store = await openNodeSqliteStore(":memory:");
		const runtime = createRuntime({ models: createModels(), store, ownsStore: true });
		try {
			const chat = await runtime.createConversation();
			const conversationId = chat.id;
			const runId = "review";
			await store.admitSubmission(
				conversationId,
				{ type: "input", content: "review" },
				{ now: 1, runIdFactory: () => runId },
			);
			const callId = "read";
			const counts = { droppedBytes: 0, droppedLines: 0 };
			const draft = { kind: "tool" as const, stepKey: "main", callId, toolName: "read", output: "main", ...counts };
			await store.putProgress(conversationId, runId, "main", draft);
			await store.putProgress(conversationId, runId, "child", {
				...draft,
				stepKey: "child",
				parentCallId: "saved",
				output: "saved",
			});
			runtime.stream.publish({ type: "run_start", conversationId, runId });
			for (const parentCallId of ["first", "second"]) {
				const child = { conversationId, runId: `child-${parentCallId}`, callId, parentCallId, parentRunId: runId };
				runtime.stream.publish({ type: "tool_start", ...child, name: "read" });
				runtime.stream.publish({ type: "tool_progress", ...child, output: parentCallId, ...counts });
				if (parentCallId === "first")
					runtime.stream.publish({ type: "tool_end", ...child, name: "read", isError: false });
			}
			const watch = await chat.watchView();
			try {
				expect(watch.value.live.tools).toHaveLength(4);
				expect(watch.value.live.tools).toEqual(
					expect.arrayContaining([
						expect.objectContaining({ output: "main", status: "running" }),
						expect.objectContaining({ parentCallId: "saved", output: "saved", status: "running" }),
						expect.objectContaining({
							parentCallId: "first",
							parentRunId: runId,
							output: "first",
							status: "done",
						}),
						expect.objectContaining({
							parentCallId: "second",
							parentRunId: runId,
							output: "second",
							status: "running",
						}),
					]),
				);
			} finally {
				await watch.stop();
			}
		} finally {
			await runtime.close();
		}
	});

	it("acquires chosen state and folds slow consumers without overlapping callbacks", async () => {
		const runtime = createRuntime({ models: createModels() });
		const chat = await runtime.createConversation();
		await chat.putState("notes", { text: "first" });
		const watch = await chat.watchView({ namespaces: ["notes"] });
		expect(watch.value.state).toEqual({ notes: { text: "first" } });
		const busy = Promise.withResolvers<void>();
		const entered = Promise.withResolvers<void>();
		const values: unknown[] = [];
		let active = 0;
		watch.start(async (call) => {
			if (call.kind !== "value") return;
			expect(active++).toBe(0);
			values.push(call.value.state.notes);
			if (values.length === 1) {
				entered.resolve();
				await busy.promise;
			}
			active--;
		});
		await chat.putState("notes", { text: "second" });
		await entered.promise;
		for (const text of ["third", "fourth", "fifth"]) await chat.putState("notes", { text });
		await settle();
		busy.resolve();
		await until(() => values.length === 2);
		expect(values).toEqual([{ text: "second" }, { text: "fifth" }]);
		await watch.stop();
		await chat.putState("notes", { text: "stopped" });
		await settle();
		expect(values).toHaveLength(2);
		await runtime.close();
	});

	it("reads one coherent native SQLite commit and ignores a rolled back transaction", async () => {
		const store = await openNodeSqliteStore(":memory:");
		const runtime = createRuntime({ models: createModels(), store, ownsStore: true });
		const chat = await runtime.createConversation();
		const views: ConversationView[] = [];
		const watch = await chat.watchView({ namespaces: ["counter"] });
		watch.start(async (call) => {
			if (call.kind === "value") views.push(call.value);
		});
		await store.transaction(async ({ store: bound }) => {
			await bound.appendEntries(chat.id, [{ kind: "one" }]);
			await bound.putState(chat.id, "counter", { count: 1 });
		});
		await until(() => views.length === 1);
		expect(views[0]?.entries.map((entry) => entry.kind)).toEqual(["one"]);
		expect(views[0]?.state.counter).toEqual({ count: 1 });
		await expect(
			store.transaction(async ({ store: bound }) => {
				await bound.appendEntries(chat.id, [{ kind: "rolled-back" }]);
				await bound.putState(chat.id, "counter", { count: 2 });
				throw new Error("rollback");
			}),
		).rejects.toThrow("rollback");
		await settle();
		expect(views).toHaveLength(1);
		expect((await chat.snapshot()).entries).toHaveLength(1);
		await watch.stop();
		await runtime.close();
	});

	it("late joins an executing tool with retained output and receives later output", async () => {
		const entered = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const finish = Promise.withResolvers<void>();
		const progress = Promise.withResolvers<void>();
		const tool = defineTool({
			name: "count",
			description: "Count",
			parameters: Type.Object({}),
			async execute(_args, api) {
				api.output("first\n");
				entered.resolve();
				await release.promise;
				api.output("second\n");
				await finish.promise;
				return {};
			},
		});
		const faux = fauxProvider();
		faux.setResponses([
			fauxAssistantMessage([fauxToolCall("count", {}, { id: "count" })], { stopReason: "toolUse" }),
			fauxAssistantMessage("done"),
		]);
		const models = createModels();
		models.setProvider(faux.provider);
		const runtime = createRuntime({
			models,
			extensions: [defineExtension({ name: "counter", tools: [tool] })],
			settings: { progress: { outputIntervalMs: 0 } },
		});
		const chat = await runtime.createConversation({ agent: { model: { provider: "faux", modelId: "faux-1" } } });
		chat.subscribe((event) => {
			if (event.type === "tool_progress" && event.output === "first\n") progress.resolve();
		});
		const submission = await chat.submit({ type: "input", content: "count" });
		await entered.promise;
		await progress.promise;
		const watch = await chat.watchView();
		expect(watch.value.live.tools).toEqual([
			{ callId: "count", name: "count", status: "running", output: "first\n" },
		]);
		expect(watch.value.activeRun).toBeDefined();
		const updates: ConversationView[] = [];
		watch.start(async (call) => {
			if (call.kind === "value") updates.push(call.value);
		});
		release.resolve();
		await until(() => updates.some((view) => view.live.tools[0]?.output.includes("second")));
		finish.resolve();
		expect((await submission.wait()).status).toBe("done");
		await chat.waitForIdle();
		await until(() => updates.some((view) => view.activeRun === undefined));
		await watch.stop();
		await runtime.close();
	});

	it("detaches observers and reports abort, listener failure and runtime closure", async () => {
		const runtime = createRuntime({ models: createModels() });
		const chat = await runtime.createConversation();
		const controller = new AbortController();
		const aborted = await chat.watchView({}, { ...BACKGROUND_CONTEXT, abortSignal: controller.signal });
		controller.abort();
		expect(await aborted.closed).toEqual({ kind: "aborted" });
		const failed = await chat.watchView();
		failed.start(async () => {
			throw new Error("bad renderer");
		});
		await chat.submit({ type: "write", entry: { kind: "one" } });
		expect((await failed.closed).kind).toBe("listener_error");
		let calls = 0;
		const observation = await chat.observeView({
			advance() {
				calls++;
			},
			end() {},
		});
		observation.detach();
		await chat.submit({ type: "write", entry: { kind: "two" } });
		await settle();
		expect(calls).toBe(0);
		const ended = await chat.watchView();
		await runtime.close();
		expect(await ended.closed).toEqual({ kind: "ended" });
		await expect(chat.watchView()).rejects.toThrow("closed");
	});
});

it("preserves live thinking, compaction and the next retry when a client returns mid-run", async () => {
	const store = await openNodeSqliteStore(":memory:");
	const runtime = createRuntime({ models: createModels(), store, ownsStore: true });
	try {
		const chat = await runtime.createConversation();
		const conversationId = chat.id;
		const runId = "run";
		const meta = { conversationId, runId };
		await chat.submit({ type: "write", entry: { kind: "first" } });
		const [row] = (await chat.snapshot()).entries;
		if (!row) throw Error("expected initial entry");
		await store.admitSubmission(
			conversationId,
			{ type: "input", content: "go" },
			{ now: 1, runIdFactory: () => runId },
		);
		await store.putProgress(conversationId, runId, "model", {
			kind: "model",
			stepKey: "model",
			attempt: 1,
			message: fauxAssistantMessage("older response"),
		});
		runtime.stream.publish({ type: "run_start", ...meta });
		runtime.stream.publish({
			type: "compaction_start",
			conversationId,
			runId: "summary",
			reason: "threshold",
			blocking: false,
		});
		runtime.stream.publish({
			type: "assistant_event",
			...meta,
			seq: 1,
			event: { type: "thinking_start", contentIndex: 0, partial: fauxAssistantMessage("new draft") },
		});
		runtime.stream.publish({ type: "run_start", ...meta });
		const live = await chat.watchView({ after: row.id });
		expect(live.value.activeRun?.runId).toBe(runId);
		expect(live.value.live).toMatchObject({
			thinkingActive: true,
			compaction: { runId: "summary", mode: "background" },
		});
		expect(live.value.live.generation?.content).toMatchObject([{ text: "new draft" }]);
		await live.stop();
		runtime.stream.publish({ type: "retry_scheduled", ...meta, attempt: 1, retryAt: 300, error: "private details" });
		const retry = await chat.watchView();
		expect(retry.value.live).toEqual({
			runId,
			tools: [],
			compaction: { runId: "summary", mode: "background" },
			retry: { attempt: 1, retryAt: 300 },
		});
		await retry.stop();
	} finally {
		await runtime.close();
	}
});
