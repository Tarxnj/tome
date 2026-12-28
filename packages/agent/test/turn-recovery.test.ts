import { fauxAssistantMessage, fauxThinking, fauxToolCall } from "@tome/ai";
import { BACKGROUND_CONTEXT } from "@tome/spine/context";
import { expect, it, vi } from "vitest";
import { expectPresent } from "../../../test/expect-present.ts";
import { InProcessEngine, type AgentStreamEvent } from "../src/index.ts";
import { confirmTurnDispatch, settleConversationTurn, tryContinuation } from "../src/turns/turn-admission.ts";
import { SUBAGENT_STATE_NS, type SubagentState } from "../src/subagents/subagent-lifecycle.ts";
import { turnWorker } from "./turn-worker.ts";

it.each(["absent", "missing model", "missing memo entry", "missing memo model"])(
	"does not offer a tool that the store failed to persist (%s)",
	async (mode) => {
		await using f = await turnWorker();
		vi.spyOn(f.models, "fetchDeferred").mockResolvedValue(
			fauxAssistantMessage([fauxToolCall("search", {})], { stopReason: "toolUse" }),
		);
		const entry = expectPresent((await f.chat.snapshot()).entries[0]);
		vi.spyOn(f.store, "appendEntries").mockImplementationOnce(async (_id, _entries, options) => {
			const saved = mode === "absent" || mode === "missing memo entry" ? [] : [entry];
			if (mode.startsWith("missing memo")) expectPresent(options?.memo).makeValue(saved);
			return saved;
		});
		await expect(f.activities["turn.pollDeferred"](f.input, f.context)).rejects.toThrow(/assistant (entry|message)/i);
	},
);

it("never runs a previous turn's afterRun action against a replacement conversation run", async () => {
	const publish = vi.fn();
	await using f = await turnWorker({ afterRun: publish });
	const id = f.chat.id;
	await f.store.admitSubmission(
		id,
		{ type: "input", content: "next" },
		{ runIdFactory: () => "replacement", now: 10 },
	);
	await f.activities["turn.afterRun"](
		{ conversationId: id, status: "done", afterFailedRun: "withdraw", turns: 1 },
		f.context,
	);
	expect(publish).not.toHaveBeenCalled();
});

it("does not place a cancelled worker's draft after the new run began", async () => {
	await using f = await turnWorker();
	const id = f.chat.id;
	const { stepKey, runId } = f.context;
	await f.store.admitSubmission(
		id,
		{ type: "input", content: "next" },
		{ runIdFactory: () => "replacement", now: 10 },
	);
	await f.store.putProgress(id, runId, "model:poll", {
		kind: "model",
		stepKey,
		attempt: 1,
		message: fauxAssistantMessage("old draft"),
	});
	const before = await f.chat.snapshot();
	const end = vi.fn();
	f.chat.subscribe((e) => {
		if (e.type === "run_end") end(e);
	});
	await f.activities["turn.abortCleanup"]({ conversationId: id, completedCallIds: [], turns: 0 }, f.context);
	expect((await f.chat.snapshot()).entries).toEqual(before.entries);
	expect(await f.store.listProgress(id, { runId })).toEqual([]);
	expect(end).not.toHaveBeenCalled();
});

it("keeps partial work for recovery when a store fails to return the interrupted entry", async () => {
	await using f = await turnWorker();
	const id = f.chat.id;
	const { stepKey, runId } = f.context;
	await f.store.admitSubmission(id, { type: "input", content: "test" }, { runIdFactory: () => runId, now: 10 });
	await f.store.putProgress(id, runId, "model:poll", {
		kind: "model",
		stepKey,
		attempt: 1,
		message: fauxAssistantMessage([fauxThinking("saving")]),
	});
	vi.spyOn(f.store, "appendEntries").mockResolvedValueOnce([]);
	await expect(
		f.activities["turn.abortCleanup"]({ conversationId: id, completedCallIds: [], turns: 0 }, f.context),
	).rejects.toThrow(/missing.*entry/i);
	expect(await f.store.listProgress(id, { runId })).toHaveLength(1);
});

it("checks stored ownership before handing a follow-up to a worker with reduced capabilities", async () => {
	await using f = await turnWorker();
	const { id } = await f.store.createConversation({ ownerRunId: "task" });
	const { runId } = f.context;
	await f.store.admitSubmission(id, { type: "input", content: "test" }, { runIdFactory: () => runId, now: 10 });
	Object.defineProperty(f.store, "listOwnedConversations", { value: undefined });
	await expect(
		settleConversationTurn(
			f.host,
			id,
			{ runId, settlement: { status: "done" }, afterFailedRun: "withdraw", now: 11 },
			BACKGROUND_CONTEXT,
		),
	).rejects.toThrow(/task-owned/);
	expect((await f.store.getActiveRun(id))?.runId).toBe(runId);
});

it.each(["cancelled", "superseded", "already settled"])("does not acknowledge a %s child as running", async (mode) => {
	const engine = new InProcessEngine();
	Object.defineProperty(engine, "getRunRecord", { value: undefined });
	vi.spyOn(engine, "getRun").mockResolvedValue({ status: "cancelled", reason: "child stopped" });
	await using f = await turnWorker({}, { engine });
	const { runId } = f.context;
	const id = f.chat.id;
	const events: AgentStreamEvent[] = [];
	f.chat.subscribe((event) => events.push(event));
	try {
		const job = mode === "superseded" ? "different" : runId;
		await f.store.admitSubmission(id, { type: "continue" }, { runIdFactory: () => job, now: 10 });
		if (mode === "already settled") vi.spyOn(f.store, "settleRun").mockResolvedValueOnce({ settled: [] });
		const ack = vi.spyOn(f.store, "acknowledgeRunDispatch");
		await confirmTurnDispatch(f.host, id, runId, BACKGROUND_CONTEXT);
		expect(ack).not.toHaveBeenCalled();
		if (mode === "cancelled") {
			expect(events.at(-1)).toMatchObject({ type: "run_end", summary: { status: "unanswered", reason: "aborted" } });
			expect(events.at(-1)).not.toHaveProperty("summary.firstEntryId");
		} else {
			expect(events).toEqual([]);
			expect((await f.store.getActiveRun(id))?.runId).toBe(job);
		}
	} finally {
		await engine.close();
	}
});

it("preserves a failed continuation transaction and propagates the original store error", async () => {
	await using f = await turnWorker();
	const failure = new Error("interrupted commit");
	vi.spyOn(f.store, "transaction").mockRejectedValueOnce(failure);
	await expect(
		tryContinuation(
			f.store,
			f.chat.id,
			{
				runId: f.context.runId,
				settlement: { status: "done" },
				afterFailedRun: "withdraw",
				now: 10,
				continuation: "again",
			},
			BACKGROUND_CONTEXT,
		),
	).rejects.toBe(failure);
});

it("leaves a dispatched next turn recoverable when acknowledgement loses the worker lease", async () => {
	const engine = new InProcessEngine();
	Object.defineProperty(engine, "startRunForOwnerInTransaction", { value: undefined });
	const start = vi
		.spyOn(engine, "startRunForOwner")
		.mockImplementation(async (_owner, { runId }) => ({ runId, created: true }));
	const lost = Object.assign(new Error("lease changed"), { name: "LeaseLostError" });
	await using f = await turnWorker({}, { engine });
	try {
		const { id } = await f.store.createConversation({ ownerRunId: "task" });
		const { runId } = f.context;
		const options = { runIdFactory: () => runId, now: 10 };
		await f.store.admitSubmission(id, { type: "input", content: "test" }, options);
		await f.store.admitSubmission(id, { type: "input", content: "next" }, options);
		vi.spyOn(f.store, "acknowledgeRunDispatch").mockRejectedValueOnce(lost);
		await expect(
			settleConversationTurn(
				f.host,
				id,
				{ runId, settlement: { status: "done" }, afterFailedRun: "withdraw", now: 11 },
				BACKGROUND_CONTEXT,
			),
		).rejects.toBe(lost);
		expect(start).toHaveBeenCalledOnce();
		expect(await f.store.listPendingRunDispatches()).toMatchObject([{ runId: start.mock.calls[0]?.[1].runId }]);
	} finally {
		await engine.close();
	}
});

it("clears the cached transcript before publishing a queued replacement head", async () => {
	await using f = await turnWorker();
	const id = f.chat.id;
	const { runId } = f.context;
	const options = { runIdFactory: () => runId, now: 10 };
	await f.store.admitSubmission(id, { type: "input", content: "current" }, options);
	const queued = await f.store.admitSubmission(id, { type: "input", content: "next" }, options);
	const [entry] = await f.store.appendEntries(id, [{ kind: "note", head: "self" }]);
	const discard = vi.spyOn(f.host.contextCache, "delete");
	const calls: AgentStreamEvent[] = [];
	f.chat.subscribe((event) => {
		expect(discard).toHaveBeenCalledWith(id);
		calls.push(event);
	});
	const replacement = expectPresent(entry);
	vi.spyOn(f.store, "settleRun").mockResolvedValueOnce({
		settled: [],
		nextRun: { runId: "next", submission: queued.submission, entry: replacement },
	});
	const result = await settleConversationTurn(
		f.host,
		id,
		{ runId, settlement: { status: "done" }, afterFailedRun: "withdraw", now: 11 },
		BACKGROUND_CONTEXT,
	);
	expect(result.nextRunId).toEqual("next");
	expect(calls).toMatchObject([{ type: "entry_appended", entries: [replacement] }]);
});

it.each(["absent", "done", "retry"])("skips duplicate model output on cancellation for %s progress", async (mode) => {
	await using f = await turnWorker(
		{},
		{ settings: () => ({ progress: { interruptedModelStream: mode === "retry" ? "retry" : "commit_partial" } }) },
	);
	const id = f.chat.id;
	const { stepKey, runId } = f.context;
	await f.store.admitSubmission(id, { type: "continue" }, { runIdFactory: () => runId, now: 10 });
	if (mode === "absent") Object.defineProperty(f.store, "listProgress", { value: undefined });
	else
		await f.store.putProgress(id, runId, "model:poll", {
			kind: "model",
			stepKey,
			attempt: 1,
			message: fauxAssistantMessage("not published"),
		});
	if (mode === "done") await f.store.putMemo("model-result:pending:poll", { kind: "ok" });
	const before = await f.chat.entries();
	await f.activities["turn.abortCleanup"]({ conversationId: id, completedCallIds: [], turns: 0 }, f.context);
	expect(await f.chat.entries()).toEqual(before);
	expect(await f.store.getActiveRun(id)).toBeUndefined();
});

it.each(["no call", "not a request", "recovered"])(
	"reconstructs only missing tool results on failed turns with %s",
	async (mode) => {
		await using f = await turnWorker();
		const id = f.chat.id;
		const { runId } = f.context;
		await f.store.admitSubmission(id, { type: "continue" }, { runIdFactory: () => runId, now: 10 });
		const [request] = await f.store.appendEntries(id, [
			mode === "not a request"
				? { kind: "note" }
				: {
						kind: "tome.assistant",
						model: [
							fauxAssistantMessage([fauxToolCall("search", {}, { id: "tool" })], {
								stopReason: mode === "no call" ? "length" : "toolUse",
							}),
						],
					},
			{ kind: "note" },
			{ kind: "tome.tool-result" },
			{ kind: "tome.tool-result", model: [{ role: "user", content: "other", timestamp: 12 }] },
		]);
		Object.defineProperty(f.store, "listProgress", { value: undefined });
		const events: AgentStreamEvent[] = [];
		f.chat.subscribe((event) => events.push(event));
		await f.activities["turn.settleRun"](
			{
				conversationId: id,
				status: "unanswered",
				turns: 1,
				afterFailedRun: "withdraw",
				completedCallIds: [],
				assistantEntryId: expectPresent(request).id,
			},
			f.context,
		);
		const added = events.filter((e) => e.type === "entry_appended");
		expect(added).toHaveLength(mode === "recovered" ? 1 : 0);
		expect(events.find((e) => e.type === "submission_settled")).toMatchObject({
			submission: { settlement: { reason: "failed" } },
		});
	},
);

it.each(["not found", "separate chat", "still queued"])(
	"never cancels an unrelated job after looking up a child that is %s",
	async (mode) => {
		const engine = new InProcessEngine();
		const cancel = vi.spyOn(engine, "cancelRun");
		await using f = await turnWorker({}, { engine });
		try {
			const parent = f.chat.id;
			const { runId } = f.context;
			const owner = await f.store.admitSubmission(
				parent,
				{ type: "input", content: "owner" },
				{ runIdFactory: () => runId, now: 1 },
			);
			const { id } = await f.store.createConversation();
			const options = { runIdFactory: () => "unrelated", now: 2 };
			await f.store.admitSubmission(id, { type: "input", content: "unrelated" }, options);
			const queued = await f.store.admitSubmission(id, { type: "input", content: "pending" }, options);
			await f.store.putState<SubagentState>(parent, SUBAGENT_STATE_NS, {
				depth: 0,
				children: [
					{
						id: "job",
						parentRunId: runId,
						conversationId: id,
						status: "running",
						createdAt: 1,
						depth: 1,
						submissionId: queued.submission.id,
					},
				],
			});
			const abort = vi
				.spyOn(f.store, "abortSubmission")
				.mockResolvedValueOnce(mode === "not found" ? "not_found" : "already_placed");
			if (mode === "separate chat") vi.spyOn(f.store, "getSubmission").mockResolvedValueOnce(owner.submission);
			await f.activities["turn.abortCleanup"]({ conversationId: parent, completedCallIds: [], turns: 0 }, f.context);
			expect(abort).toHaveBeenCalledWith(queued.submission.id, { conversationId: id }, expect.anything());
			expect(cancel).not.toHaveBeenCalled();
			expect((await f.store.getActiveRun(id))?.runId).toEqual("unrelated");
		} finally {
			await engine.close();
		}
	},
);
