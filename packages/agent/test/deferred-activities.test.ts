import {
	createModels,
	fauxAssistantMessage,
	fauxProvider,
	fauxToolCall,
	Type,
	AssistantMessageEventStream,
} from "@tome/ai";
import { expect, it, vi } from "vitest";
import { expectPresent } from "../../../test/expect-present.ts";
import { createAgentActivities } from "../src/activities/index.ts";
import { type AgentHooks, createRuntime, defineExtension, defineTool, MemoryConversationStore } from "../src/index.ts";

async function deferredRequest(hooks: AgentHooks = {}) {
	const provider = fauxProvider();
	const models = createModels();
	models.setProvider(provider.provider);
	const model = provider.getModel();
	const store = new MemoryConversationStore();
	const tool = defineTool({
		name: "search",
		description: "Look up a record",
		parameters: Type.Object({}),
		execute: async () => ({ output: [] }),
	});
	const runtime = createRuntime({
		store,
		models,
		extensions: [defineExtension({ name: "records", tools: [tool], hooks })],
	});
	const chat = await runtime.createConversation({
		agent: {
			maxTurns: 3,
			compaction: { backgroundTokens: 150000, keepRecentTokens: 1 },
			model: { provider: model.provider, modelId: model.id },
		},
	});
	const [entry] = await store.appendEntries(chat.id, [
		{ kind: "tome.user", model: [{ role: "user", content: "continue", timestamp: 0 }] },
	]);
	const report = vi.fn();
	const { activities, close } = createAgentActivities({
		store,
		stream: runtime.stream,
		models: () => models,
		registry: runtime.registry,
		settings: () => ({ progress: { partialIntervalMs: 1 } }),
		report,
	});
	const handle = { provider: model.provider, modelId: model.id, api: model.api, id: "response", data: { cursor: 4 } };
	const input = {
		conversationId: chat.id,
		cutoffEntryId: expectPresent(entry).id,
		modelProvider: model.provider,
		modelId: model.id,
		attempt: 1,
		handle,
	};
	const context = {
		runId: "pending",
		stepKey: "poll",
		signal: new AbortController().signal,
		attempt: 1,
		heartbeat() {},
	};
	return {
		chat,
		stream: runtime.stream,
		provider,
		models,
		store,
		report,
		activities,
		context,
		input,
		async [Symbol.asyncDispose]() {
			await close();
			await runtime.close();
		},
	};
}

it("stops malformed provider requests before polling or cancelling someone else's result", async () => {
	await using f = await deferredRequest();
	const fetch = vi.spyOn(f.models, "fetchDeferred").mockResolvedValue(fauxAssistantMessage("invalid"));
	const cancel = vi.spyOn(f.models, "cancelDeferred").mockResolvedValue();
	for (const handle of [
		null,
		{},
		{ ...f.input.handle, id: 1 },
		{ ...f.input.handle, provider: "other" },
		{ ...f.input.handle, modelId: "other" },
		{ ...f.input.handle, api: null },
		{ ...f.input.handle, pollAfterMs: "soon" },
		{ ...f.input.handle, expiresAt: false },
	]) {
		const request = { ...f.input, handle };
		await expect(f.activities["turn.pollDeferred"](request, f.context)).rejects.toThrow(/deferred handle/i);
		await expect(f.activities["turn.cancelDeferred"](request, f.context)).resolves.toBeNull();
	}
	expect(fetch).not.toHaveBeenCalled();
	expect(cancel).not.toHaveBeenCalled();
	expect(f.report).toHaveBeenCalledWith(
		expect.any(Error),
		expect.objectContaining({ callback: "models.cancelDeferred" }),
		expect.anything(),
	);
});

it("rejects a deferred provider response without a resumable handle", async () => {
	await using f = await deferredRequest();
	f.provider.setResponses([fauxAssistantMessage("", { stopReason: "deferred" })]);
	await expect(f.activities["turn.callModel"](f.input, f.context)).rejects.toThrow(/deferred handle/i);
	expect((await f.chat.entries({}, 10)).items).toHaveLength(1);
});

it("resumes a stored request without a saved tool list and memoizes its answer", async () => {
	await using f = await deferredRequest();
	const fetch = vi.spyOn(f.models, "fetchDeferred").mockResolvedValue(fauxAssistantMessage("complete"));
	const result = await f.activities["turn.pollDeferred"](f.input, f.context);
	expect(result).toMatchObject({ kind: "ok", toolCalls: [] });
	expect(await f.activities["turn.pollDeferred"](f.input, f.context)).toEqual(result);
	expect(fetch).toHaveBeenCalledTimes(1);
	expect(fetch).toHaveBeenCalledWith(expect.anything(), f.input.handle, expect.anything());
});

it("returns the unavailable model without hitting a provider", async () => {
	await using f = await deferredRequest();
	for (const method of ["turn.callModel", "turn.pollDeferred"] as const) {
		expect(await f.activities[method]({ ...f.input, modelId: "missing" }, f.context)).toMatchObject({
			kind: "error",
			error: expect.stringMatching(/not available/),
		});
	}
});

it("returns the same buffered payload on recovery but cannot consume it for another step", async () => {
	await using f = await deferredRequest();
	const request = { runId: f.context.runId, subscriptions: [{ signal: "release", key: "checkout" }] };
	const value = { release: ["one"] };
	await f.store.saveSignal(request.runId, "release", "checkout", value);
	for (let n = 0; n < 2; n++)
		expect(await f.activities["signal.checkBuffered"](request, f.context)).toEqual({
			kind: "signal",
			signal: "release",
			key: "checkout",
			value,
		});
	expect(await f.activities["signal.checkBuffered"](request, { ...f.context, stepKey: "other" })).toBeNull();
});

it("uses the actual retry turn count and only starts background work with a safe cutoff", async () => {
	await using f = await deferredRequest();
	const prepare = (turnCount: number) =>
		f.activities["turn.prepare"](
			{ conversationId: f.chat.id, turn: 1, turnCount, alreadyCompacted: false },
			f.context,
		);
	await expect(prepare(3)).resolves.toMatchObject({ kind: "stop", reason: "turn_limit" });
	await expect(prepare(1)).resolves.toMatchObject({ kind: "ready", compaction: "none" });
	await f.store.appendEntries(f.chat.id, [{ kind: "tome.assistant", model: [fauxAssistantMessage("First answer")] }]);
	await f.store.appendEntries(f.chat.id, [
		{ kind: "tome.user", model: [{ role: "user", content: "Next question", timestamp: 1 }] },
	]);
	const result = await prepare(2);
	if (result.kind !== "ready") throw new Error("Expected model request");
	expect(result.compaction).toBe("background");
	vi.spyOn(f.models, "fetchDeferred").mockResolvedValue(
		fauxAssistantMessage([fauxToolCall("search", {}, { id: "one" })], { stopReason: "toolUse" }),
	);
	const reply = await f.activities["turn.pollDeferred"](
		{ ...f.input, cutoffEntryId: result.cutoffEntryId },
		f.context,
	);
	if (reply.kind !== "ok") throw new Error("Expected a tool request");
	expect(reply.toolCalls[0]?.name).toBe("search");
	expect(reply.toolCalls[0]?.unoffered).toBeUndefined();
});

it("rejects a stale compaction boundary before calling the model", async () => {
	await using f = await deferredRequest();
	const call = vi.spyOn(f.models, "completeSimple");
	const edge = f.input.cutoffEntryId;
	await expect(
		f.activities["compaction.summarize"](
			{ ...f.input, reason: "manual", tailEntryId: edge, firstKeptEntryId: edge },
			f.context,
		),
	).resolves.toEqual({ kind: "error", error: "Compaction boundary is no longer valid" });
	expect(call).not.toHaveBeenCalled();
});

it("skips a blocking summary if the expected head changed", async () => {
	await using f = await deferredRequest();
	await f.chat.reset("Continue with the new project.");
	const input = {
		conversationId: f.chat.id,
		reason: "threshold" as const,
		blocking: true,
		expectedHead: null,
		firstKeptEntryId: f.input.cutoffEntryId,
		summary: "Stale recap.",
	};
	await expect(f.activities["compaction.commit"](input, f.context)).resolves.toEqual({});
	expect(JSON.stringify(await f.chat.entries({ order: "ascending" }))).not.toContain(input.summary);
});

it("does not commit a failed deferred result after cancellation", async () => {
	await using f = await deferredRequest();
	const controller = new AbortController();
	const before = await f.chat.entries({ order: "ascending" });
	vi.spyOn(f.models, "fetchDeferred").mockImplementation(async () => {
		controller.abort(new Error("user cancelled"));
		return fauxAssistantMessage("", { stopReason: "error", errorMessage: "Provider unavailable" });
	});
	await expect(
		f.activities["turn.pollDeferred"](f.input, { ...f.context, signal: controller.signal }),
	).rejects.toThrow("user cancelled");
	expect(await f.chat.entries({ order: "ascending" })).toEqual(before);
});

it("discards an empty partial and saves streamed text if the provider closes without a result", async () => {
	await using f = await deferredRequest();
	const { runId, stepKey } = f.context;
	const key = `model:${stepKey}`;
	await f.store.putProgress(f.chat.id, runId, key, {
		kind: "model",
		stepKey,
		attempt: 1,
		message: fauxAssistantMessage("", { stopReason: "pending" }),
	});
	const unavailable = new Error("Temporary outage");
	vi.spyOn(f.store, "putProgress").mockRejectedValueOnce(unavailable);
	const stream = new AssistantMessageEventStream();
	const failed = new Error("Lost connection");
	vi.spyOn(stream, "result").mockRejectedValue(failed);
	vi.spyOn(f.models, "streamSimple").mockReturnValue(stream);
	const pending = f.activities["turn.callModel"](f.input, f.context);
	const partial = fauxAssistantMessage("Almost there", { stopReason: "pending" });
	stream.push({ type: "text_delta", contentIndex: 0, delta: "Almost there", partial });
	try {
		await expect.poll(() => f.report.mock.calls.some(([error]) => error === unavailable)).toBe(true);
		expect(await f.store.getProgress(f.chat.id, runId, key)).toBeUndefined();
	} finally {
		stream.end(partial);
	}
	await expect(pending).rejects.toBe(failed);
	expect((await f.store.getProgress(f.chat.id, runId, key))?.payload).toMatchObject({
		kind: "model",
		message: { content: [{ text: "Almost there" }] },
	});
});

it("stops preparing a turn if a model hook resets the conversation", async () => {
	await using f = await deferredRequest({
		selectModel: async () => {
			await f.store.appendEntries(f.chat.id, [{ kind: "reset", head: "self" }]);
			return undefined;
		},
	});
	const result = await f.activities["turn.prepare"](
		{ conversationId: f.chat.id, turn: 1, alreadyCompacted: false },
		f.context,
	);
	expect(result).toMatchObject({ kind: "stop", reason: "nothing_to_answer" });
	const page = await f.store.scanEntries({ conversationId: f.chat.id }, 10);
	expect(page.items).toHaveLength(2);
});

it("publishes a stale queued write when a reset wins the turn boundary", async () => {
	await using f = await deferredRequest();
	const admit = { runIdFactory: () => f.context.runId, now: 1 };
	const id = f.chat.id;
	await f.store.admitSubmission(id, { type: "input", content: "hello" }, admit);
	await f.store.admitSubmission(id, { type: "write", entry: { kind: "cut", head: "self" } }, admit);
	const queued = await f.store.admitSubmission(
		id,
		{ type: "write", entry: { kind: "revision" }, expectedHead: null },
		admit,
	);
	const event = vi.fn();
	const stop = f.stream.subscribe(id, event);
	try {
		await f.activities["turn.drainBoundary"](
			{ conversationId: id, at: "final", steeringMode: "all", followUpMode: "all" },
			f.context,
		);
		await expect
			.poll(() => event.mock.calls.map(([item]) => item))
			.toContainEqual(
				expect.objectContaining({
					type: "submission_settled",
					submission: expect.objectContaining({
						id: queued.submission.id,
						settlement: expect.objectContaining({ reason: "stale" }),
					}),
				}),
			);
	} finally {
		stop();
	}
});

it("keeps interrupted tool output and avoids saying execution never began", async () => {
	await using f = await deferredRequest();
	const id = f.chat.id;
	const runId = f.context.runId;
	await f.store.admitSubmission(id, { type: "input", content: "hello" }, { runIdFactory: () => runId, now: 1 });
	const [assistant] = await f.store.appendEntries(id, [
		{
			kind: "tome.assistant",
			model: [fauxAssistantMessage([fauxToolCall("search", {}, { id: "current" })], { stopReason: "toolUse" })],
		},
	]);
	const stepKey = "turn:0:tool:current:exec:0";
	await f.store.putProgress(id, runId, `tool:${stepKey}`, {
		kind: "tool",
		callId: "current",
		toolName: "search",
		output: "Found 2 matches",
		stepKey,
		droppedLines: 0,
		droppedBytes: 0,
	});
	await f.activities["turn.abortCleanup"](
		{ conversationId: id, assistantEntryId: expectPresent(assistant).id, turns: 1, completedCallIds: [] },
		f.context,
	);
	const results = await f.store.scanEntries({ conversationId: id, order: "descending" }, 1);
	expect(JSON.stringify(results.items[0])).toContain("Found 2 matches");
	expect(JSON.stringify(results.items[0])).not.toContain("before execution");
	expect(await f.store.listProgress(id, { runId })).toHaveLength(0);
});

it("gives a background summary a repeatable identity when a store reserves a run ID during admission", async () => {
	await using f = await deferredRequest();
	const admit = f.store.admitSubmission.bind(f.store);
	const attempts: string[] = [];
	vi.spyOn(f.store, "admitSubmission").mockImplementation((id, draft, opts) => {
		attempts.push(opts.runIdFactory());
		return admit(id, draft, opts);
	});
	const input = {
		conversationId: f.chat.id,
		reason: "threshold" as const,
		blocking: false,
		expectedHead: null,
		firstKeptEntryId: f.input.cutoffEntryId,
		summary: "Background summary",
	};
	const commit = () => f.activities["compaction.commit"](input, f.context);
	const first = await commit();
	expect(first.entryId).toBeDefined();
	expect(await commit()).toEqual(first);
	expect(attempts).toEqual(["pending:bg", "pending:bg"]);
});
