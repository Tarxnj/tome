import { AssistantMessageEventStream, fauxAssistantMessage, fauxThinking, fauxToolCall } from "@tome/ai";
import { expect, it, vi } from "vitest";
import { expectPresent } from "../../../test/expect-present.ts";
import { turnWorker } from "./turn-worker.ts";

it.each(["error", "aborted"] as const)(
	"reports a provider's %s result even if no reason was supplied",
	async (stopReason) => {
		await using f = await turnWorker();
		vi.spyOn(f.models, "fetchDeferred").mockResolvedValue(fauxAssistantMessage("", { stopReason }));
		const response = await f.activities["turn.pollDeferred"](f.input, f.context);
		expect(response).toMatchObject({
			kind: stopReason,
			error: stopReason === "error" ? "Model stopped with reason: error" : "Model response canceled",
		});
	},
);

it("supplies the default delay when the provider has no valid poll date", async () => {
	await using f = await turnWorker();
	const deferred = { ...f.input.handle, pollAfterMs: -1 };
	vi.spyOn(f.models, "fetchDeferred").mockResolvedValue(
		fauxAssistantMessage("", { stopReason: "deferred", deferred }),
	);
	expect(await f.activities["turn.pollDeferred"](f.input, f.context)).toMatchObject({
		kind: "deferred",
		handle: deferred,
		pollAfterMs: 5000,
	});
	const cancel = vi.spyOn(f.models, "cancelDeferred");
	await f.activities["turn.cancelDeferred"]({ ...f.input, modelId: "gone" }, f.context);
	expect(cancel).not.toHaveBeenCalled();
});

it("repairs collisions with generated tool call IDs without changing the first call", async () => {
	await using f = await turnWorker();
	const call = fauxToolCall("search", {}, { id: "poll#1" });
	vi.spyOn(f.models, "fetchDeferred").mockResolvedValue(fauxAssistantMessage([call, call], { stopReason: "toolUse" }));
	vi.spyOn(f.store, "getMemo").mockResolvedValue(undefined);
	const result = await f.activities["turn.pollDeferred"](f.input, f.context);
	expect(result).toMatchObject({ kind: "ok", toolCalls: [{ callId: "poll#1" }, { callId: "poll#1_" }] });
	expect((await f.chat.snapshot()).entries.at(-1)?.model).toMatchObject([
		{ content: [{ id: "poll#1" }, { id: "poll#1_" }] },
	]);
});

it("marks incomplete calls as failed without losing the original stop reason", async () => {
	await using f = await turnWorker();
	const response = fauxAssistantMessage([fauxToolCall("search", {})], { stopReason: "length" });
	vi.spyOn(f.models, "fetchDeferred").mockResolvedValue(response);
	const result = await f.activities["turn.pollDeferred"](f.input, f.context);
	expect(result).toMatchObject({ kind: "error", error: expect.stringMatching(/output limit/) });
	expect((await f.chat.snapshot()).entries.at(-1)?.model).toMatchObject([
		{ content: [], rawStopReason: "length", stopReason: "error" },
	]);
});

it("captures request hook edits and keeps the payload intact when a hook has no replacement", async () => {
	const track = vi.fn();
	await using f = await turnWorker({
		beforeRequest: ({ messages }) => ({ messages: [...messages, { role: "user", content: "review", timestamp: 3 }] }),
		beforeProviderRequest: () => undefined,
	});
	f.provider.setResponses([
		async (ctx, options, _, model) => {
			const payload = { mode: "test" };
			track(ctx.messages.at(-1), await options?.onPayload?.(payload, model));
			return fauxAssistantMessage("complete");
		},
	]);
	await f.activities["turn.callModel"](f.input, f.context);
	expect(track).toHaveBeenCalledWith(expect.objectContaining({ content: "review" }), { mode: "test" });
	expect((await f.chat.snapshot()).entries).toHaveLength(2);
});

it("never mistakes a stale user entry for a model answer when yielding", async () => {
	await using f = await turnWorker();
	expect(
		await f.activities["turn.onYield"](
			{ conversationId: f.chat.id, assistantEntryId: f.input.cutoffEntryId },
			f.context,
		),
	).toEqual({ continueTurn: false });
});

it("stops at the first continuation and checks the store applied it", async () => {
	const follow = vi.fn();
	await using f = await turnWorker({ onYield: () => ({ continue: "next" }) });
	const agent = await f.host.resolveAgent(f.chat.id);
	vi.spyOn(f.host, "resolveAgent").mockResolvedValue({
		...agent,
		extensions: [...agent.extensions, { name: "later", hooks: { onYield: follow } }],
	});
	const [entry] = await f.store.appendEntries(f.chat.id, [
		{ kind: "tome.assistant", model: [fauxAssistantMessage("done")] },
	]);
	vi.spyOn(f.store, "appendEntries").mockResolvedValueOnce([]);
	await expect(
		f.activities["turn.onYield"]({ conversationId: f.chat.id, assistantEntryId: expectPresent(entry).id }, f.context),
	).rejects.toThrow(/Missing continuation/);
	expect(follow).not.toHaveBeenCalled();
});

it("propagates lease loss while reading the configured environment", async () => {
	const lost = Object.assign(new Error("connection lost"), { name: "LeaseLostError" });
	await using f = await turnWorker(
		{},
		{
			env: () => {
				throw lost;
			},
		},
	);
	Object.defineProperty(f.store, "acknowledgeRunDispatch", { value: undefined });
	await expect(
		f.activities["turn.prepare"]({ conversationId: f.chat.id, turn: 0, alreadyCompacted: false }, f.context),
	).rejects.toBe(lost);
});

it("reports an unavailable prompt section from an agent resolved outside the registry", async () => {
	await using f = await turnWorker();
	const agent = await f.host.resolveAgent(f.chat.id);
	const failure = new Error("workspace unavailable");
	vi.spyOn(f.host, "resolveAgent").mockResolvedValue({
		...agent,
		sections: [
			{
				key: "workspace",
				render: () => {
					throw failure;
				},
			},
		],
	});
	await f.activities["turn.prepare"]({ conversationId: f.chat.id, turn: 1, alreadyCompacted: false }, f.context);
	expect(f.report).toHaveBeenCalledWith(failure, { kind: "extension_error" }, expect.anything());
});

it.each(["commit_and_retry", "commit_partial"] as const)(
	"recovers streamed thinking without executing a partial tool (%s)",
	async (policy) => {
		await using f = await turnWorker({}, { settings: () => ({ progress: { interruptedModelStream: policy } }) });
		const { stepKey, runId } = f.context;
		const key = `model:${stepKey}`;
		await f.store.putProgress(f.chat.id, runId, key, {
			kind: "model",
			stepKey,
			attempt: 1,
			message: fauxAssistantMessage([fauxThinking("incomplete"), fauxToolCall("search", {})], {
				stopReason: "pending",
			}),
		});
		const result = await f.activities["turn.callModel"](f.input, f.context);
		expect(result).toMatchObject({ kind: policy === "commit_partial" ? "error" : "retryable_error" });
		expect((await f.chat.snapshot()).entries.at(-1)?.model).toMatchObject([
			{ stopReason: "aborted", content: [fauxThinking("incomplete")] },
		]);
		expect(f.provider.state.callCount).toBe(0);
		expect(await f.store.getProgress(f.chat.id, runId, key)).toBeUndefined();
	},
);

it("does not replace a saved draft when a tool-only placeholder arrives before the next progress flush", async () => {
	await using f = await turnWorker();
	vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
	const stream = new AssistantMessageEventStream();
	vi.spyOn(f.models, "streamSimple").mockReturnValueOnce(stream);
	const changed = Promise.withResolvers<void>();
	const unlock = Promise.withResolvers<void>();
	const store = f.store;
	const write = store.putProgress.bind(store);
	const save = vi.spyOn(store, "putProgress").mockImplementationOnce(async (...args) => {
		changed.resolve();
		await unlock.promise;
		return write(...args);
	});
	const reply = f.activities["turn.callModel"](f.input, f.context);
	const text = fauxAssistantMessage("part", { stopReason: "pending" });
	const placeholder = fauxAssistantMessage(fauxToolCall("search", {}), { stopReason: "pending" });
	stream.push({ type: "text_delta", contentIndex: 0, delta: "part", partial: text });
	await changed.promise;
	stream.push({
		type: "text_delta",
		contentIndex: 0,
		delta: " 2",
		partial: fauxAssistantMessage("part 2", { stopReason: "pending" }),
	});
	stream.push({ type: "toolcall_start", contentIndex: 0, partial: placeholder });
	await new Promise((resolve) => setImmediate(resolve));
	unlock.resolve();
	try {
		await vi.advanceTimersByTimeAsync(1000);
		expect(await store.getProgress(f.chat.id, f.context.runId, "model:poll")).toMatchObject({
			payload: { message: { content: [{ text: "part" }] } },
		});
		expect(save).toHaveBeenCalledOnce();
	} finally {
		vi.useRealTimers();
		stream.end(fauxAssistantMessage("complete"));
		await reply;
	}
});
