import { expectPresent } from "../../../../../test/expect-present.ts";
import { AssistantEntry, ToolResultEntry, UserEntry, conversationId } from "@tome/agent";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@tome/ai";
import { SqliteDurableEngine } from "@tome/engine-sqlite";
import type { ApprovalDecision, UsageReport } from "@tome/shared";
import { afterEach, it, vi, expect } from "vitest";
import { openEventsWs, startServer, waitFor } from "../../../test/host/fixtures/test-server.js";
import { EventHub } from "../../../src/http/websocket-events.js";
import { chatStreamEvent } from "../server/live-reply.js";
import { ChannelStreams } from "../server/channel-streams.js";
import { settledMessage } from "../server/message-receipts.js";

afterEach(() => {
	vi.restoreAllMocks();
});

async function fixture() {
	const {
		server: { db, runtime },
		api,
	} = await startServer();
	const chat = await runtime.createChannel({ agentId: "agent-tome" });
	const id = conversationId(chat.runtimeConversationId);
	return { db, runtime, store: runtime.store, api, chat, id };
}

it("keeps a live reply and rejects old deltas after duplicated start and delayed finish events", async () => {
	const { db, chat, id } = await fixture();
	const events = new EventHub();
	const summary = vi.fn(async () => chat);
	const cancel = vi.fn(async () => {});
	const streams = new ChannelStreams(db, events, summary, cancel);
	const start = { conversationId: id, type: "run_start", runId: "now" } as const;
	const add = (runId: string, delta: string) =>
		streams.enqueue({ conversationId: id, type: "assistant_event", runId, event: { type: "text_delta", delta } });
	try {
		streams.enqueue(start);
		add("now", "one");
		streams.enqueue(start);
		add("old", "discarded");
		streams.enqueue({
			type: "compaction_start",
			conversationId: id,
			runId: "new-summary",
			reason: "overflow",
			blocking: true,
		});
		streams.enqueue({
			type: "run_end",
			runId: "old",
			conversationId: id,
			summary: { runId: "old", status: "done", turns: 1 },
		});
		add("now", " two");
		await streams.drain();
		expect(streams.active.get(chat.id)?.text).toBe("one two");
		expect(cancel).toHaveBeenCalledWith(chat.id, "old");
		expect(streams.compaction(chat.id)).toEqual({ mode: "blocking", runId: "new-summary" });
		streams.enqueue({
			type: "run_end",
			runId: "now",
			conversationId: id,
			summary: { runId: "now", status: "done", turns: 1 },
		});
		await streams.drain();
		expect(streams.compaction(chat.id)).toBeUndefined();
	} finally {
		events.close();
	}
});

it("keeps the user's preview when a tool preamble is followed by an empty answer", async () => {
	const { server, faux } = await startServer();
	await server.db.updateAgent("agent-tome", { enabledTools: ["ls"] });
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
	faux.setResponses([
		fauxAssistantMessage([fauxText("Checking"), fauxToolCall("ls", { path: "." })], { stopReason: "toolUse" }),
		fauxAssistantMessage([]),
	]);
	const { ws, events } = await openEventsWs(server);
	try {
		const { runId } = await server.runtime.sendMessage(chat.id, { content: "List files." });
		await waitFor(() => events.find((event) => event.type === "stream.end" && event.runId === runId));
		const detail = await server.runtime.getChannelDetail(chat.id);
		expect(detail?.messages.at(-2)?.toolCalls).toMatchObject([{ status: "done" }]);
		expect(detail?.messages.at(-1)).toMatchObject({ role: "assistant", content: "" });
		expect(detail?.channel).toMatchObject({ lastMessageRole: "user", lastMessage: "List files." });
	} finally {
		ws.close();
	}
});

it.each(["aborted", "failed"])("never advertises a %s draft as a new answer", async (reason) => {
	const { db, chat, id } = await fixture();
	const events = new EventHub();
	const streams = new ChannelStreams(
		db,
		events,
		async () => chat,
		async () => {},
	);
	const sent = {
		lastMessage: "Pick a time",
		lastMessageRole: "user",
		lastMessageAt: "2026-01-03T12:00:00.000Z",
	} as const;
	await db.updateChannel(chat.id, sent);
	const run = { conversationId: id, runId: "interrupted" };
	try {
		streams.enqueue({ type: "run_start", ...run });
		streams.enqueue({ type: "assistant_event", ...run, event: { type: "text_delta", delta: "A partial draft" } });
		streams.enqueue({
			type: "run_end",
			...run,
			summary: { runId: run.runId, status: "unanswered", reason, turns: 1 },
		});
		await streams.drain();
		expect(await db.getChannel(chat.id)).toMatchObject(sent);
	} finally {
		events.close();
	}
});

it("only the current reply's own committed entry can hide its stream after reconnect", async () => {
	const { db, store, chat, id } = await fixture();
	const events = new EventHub();
	const streams = new ChannelStreams(
		db,
		events,
		async () => chat,
		async () => {},
	);
	const entries = await store.appendEntries(id, [
		{ kind: AssistantEntry.kind, model: [fauxAssistantMessage("saved answer")] },
	]);
	const save = (runId?: string) => {
		const update = chatStreamEvent({ type: "entry_appended", conversationId: id, entries, ...(runId && { runId }) });
		if (update) streams.enqueue(update);
	};
	try {
		streams.enqueue({ type: "run_start", conversationId: id, runId: "current" });
		streams.enqueue({
			type: "assistant_event",
			conversationId: id,
			runId: "current",
			event: { type: "text_delta", delta: "still working" },
		});
		save("earlier");
		save();
		await streams.drain();
		expect(streams.activityByRun().get("current")).toEqual({ phase: "replying" });
		expect(streams.active.get(chat.id)?.savedEntryId).toBeUndefined();
		save("current");
		await streams.drain();
		expect(streams.active.get(chat.id)?.savedEntryId).toBe(entries[0]?.id);
		expect(streams.activityByRun().has("current")).toBe(false);
		streams.enqueue({
			type: "run_end",
			conversationId: id,
			runId: "current",
			summary: { runId: "current", status: "done", turns: 1, answerEntryId: expectPresent(entries[0]).id },
		});
		await streams.drain();
		expect((await db.getChannel(chat.id))?.lastMessage).toBe("saved answer");
	} finally {
		events.close();
	}
});

it("reports a failed lookup once and lets later notifications and worker shutdown drain", async () => {
	const { db, chat, id } = await fixture();
	const events = new EventHub();
	const streams = new ChannelStreams(
		db,
		events,
		async () => chat,
		async () => {},
	);
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const start = { conversationId: id, type: "run_start", runId: "first" } as const;
	try {
		vi.spyOn(db, "getChannelByRuntimeId").mockRejectedValueOnce(new Error("busy")).mockResolvedValueOnce(undefined);
		for (let index = 0; index < 3; index++) streams.enqueue(start);
		await streams.drain();
		expect(streams.active.get(chat.id)?.runId).toBe("first");
		expect(warning).toHaveBeenCalledTimes(1);
		expect(warning).toHaveBeenCalledWith(expect.stringContaining("run_start"));
		await streams.workerExited(id);
		expect(streams.active.size).toBe(0);
	} finally {
		events.close();
	}
});

it("drops the interrupted draft when the worker exits and its saved outcome cannot be read", async () => {
	const { db, chat, id } = await fixture();
	const events = new EventHub();
	const engine = await SqliteDurableEngine.open(db.sqlite, { readOnly: true });
	const streams = new ChannelStreams(
		db,
		events,
		async () => chat,
		async () => {},
	);
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const run = { conversationId: id, runId: "interrupted" };
	try {
		await streams.restoreCompactions(engine, new AbortController().signal);
		streams.enqueue({ type: "run_start", ...run });
		streams.enqueue({ type: "assistant_event", ...run, event: { type: "text_delta", delta: "Incomplete" } });
		await streams.drain();
		expect(streams.active.get(chat.id)?.text).toBe("Incomplete");
		vi.spyOn(engine, "getRun").mockRejectedValueOnce(new Error("private database path"));
		expect(await streams.workerExited(id)).toBe(chat.id);
		expect(streams.active.has(chat.id)).toBe(false);
		expect((await db.getChannel(chat.id))?.lastMessage).toBe(chat.lastMessage);
		expect(warning).toHaveBeenCalledWith("Could not check the reply after the chat worker exited.");
		expect(warning).toHaveBeenCalledTimes(1);
		streams.enqueue({ type: "run_start", conversationId: id, runId: "recovered" });
		await streams.drain();
		expect(streams.active.get(chat.id)?.runId).toBe("recovered");
	} finally {
		events.close();
		await engine.close();
	}
});

it.each(["cancelled", "failed"] as const)("reports %s compaction without erasing history", async (status) => {
	const { runtime, chat, store, id } = await fixture();
	await store.appendEntries(id, [{ kind: UserEntry.kind, data: { displayText: "Original" } }]);
	vi.spyOn(SqliteDurableEngine.prototype, "waitForRun").mockResolvedValueOnce(
		status === "cancelled" ? { status } : { status, error: { message: "Storage fault" } },
	);
	expect(await runtime.compactChannel(chat.id)).toEqual({
		status: "failed",
		...(status === "cancelled" && { cancelled: true }),
		error: status === "failed" ? "Storage fault" : "Compaction cancelled.",
	});
	expect((await runtime.getChannelDetail(chat.id))?.messages[0]?.content).toBe("Original");
});

it("loads a batch of parallel results larger than a page with its original assistant entry", async () => {
	const { runtime, chat, store, id } = await fixture();
	const calls = Array.from({ length: 101 }, (_, i) =>
		fauxToolCall("read", { path: `file-${i}` }, { id: `read-${i}` }),
	);
	const [first] = await store.appendEntries(id, [
		{ kind: UserEntry.kind, data: { displayText: "Earlier" } },
		{ kind: AssistantEntry.kind, model: [fauxAssistantMessage(calls)] },
		...calls.map((c, i) => ({
			kind: ToolResultEntry.kind,
			model: [
				{
					role: "toolResult" as const,
					toolCallId: c.id,
					toolName: c.name,
					timestamp: 2,
					content: [fauxText(`result-${i}`)],
					isError: false,
				},
			],
		})),
	]);
	const detail = await runtime.getChannelDetail(chat.id, "page");
	expect(detail?.earlierThrough).toBe(first?.id);
	expect(detail?.messages).toHaveLength(1);
	expect(detail?.messages[0]?.toolCalls?.map((tc) => tc.result)).toEqual(calls.map((_, i) => `result-${i}`));
});

it("uses text blocks for token accounting and fails closed if a settled answer disappeared", async () => {
	const { id, store, chat, api } = await fixture();
	await store.appendEntries(id, [
		{
			kind: UserEntry.kind,
			model: [
				{ role: "user", content: [fauxText("Review my draft"), fauxText(" and send feedback.")], timestamp: 1 },
			],
		},
	]);
	const { data } = await api<UsageReport>(`/api/channels/${chat.id}/usage`);
	expect(data.context.parts.some((p) => p.label === "User messages and attachments" && p.tokens > 0)).toBe(true);
	await expect(settledMessage(store, id, { status: "done" })).resolves.toEqual({
		status: "error",
		content: "No assistant response.",
	});
});

it("forwards the first recovered token even if the sidebar cannot refresh", async () => {
	const { db, chat, id } = await fixture();
	const events = new EventHub();
	const refresh = vi.fn(async () => chat).mockRejectedValueOnce(Error("busy"));
	const streams = new ChannelStreams(db, events, refresh, async () => {});
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	try {
		streams.enqueue({
			conversationId: id,
			type: "assistant_event",
			runId: "live",
			event: { type: "text_delta", delta: "Hello" },
		});
		await streams.drain();
		expect(warning).toHaveBeenCalledTimes(1);
		expect(streams.active.get(chat.id)?.text).toBe("Hello");
	} finally {
		events.close();
	}
});

it("reports the waiting child when a pending submission requires an approval", async () => {
	const {
		server: { runtime, db },
		faux,
		api,
	} = await startServer();
	const agentId = "agent-tome";
	const parent = await runtime.createChannel({ agentId });
	const child = await runtime.createChannel({ agentId, startedBy: "subagent", parentChannelId: parent.id });
	const { id } = await db.createSubagent({
		parentChannelId: parent.id,
		childChannelId: child.id,
		parentAgentId: agentId,
		targetAgentId: agentId,
		kind: "subagent",
		role: "Review",
		task: "Check",
		readOnly: true,
	});
	await db.updateSubagent(id, { status: "waiting_approval" });
	const finish = Promise.withResolvers<void>();
	faux.setResponses([
		async () => {
			await finish.promise;
			return fauxAssistantMessage("Ready");
		},
	]);
	try {
		const receipt = await runtime.sendMessage(parent.id, { content: "Review" });
		const { data } = await api(`/api/channels/${parent.id}/submissions/${receipt.submissionId}`);
		expect(data).toMatchObject({ status: "approval", waiting: [child.id] });
	} finally {
		finish.resolve();
		await expect.poll(() => runtime.isChannelRunning(parent.id)).toBe(false);
	}
});

function saveDraft(path = "note.txt") {
	return fauxAssistantMessage([fauxToolCall("write", { path, content: "draft" }, { id: "save" })], {
		stopReason: "toolUse",
	});
}

it("refuses to branch a paused assignment with or without its history", async () => {
	const { db, runtime, store, chat, id } = await fixture();
	await store.appendEntries(id, [{ kind: UserEntry.kind, data: { displayText: "Existing note" } }]);
	await db.updateAgent(chat.agentId, { paused: true });
	for (const at of [0, undefined]) {
		await expect(runtime.forkChannel(chat.id, at)).rejects.toThrow("active profile");
	}
	expect(await db.listChannels()).toHaveLength(1);
});

it("keeps each tool decision and duration with its own turn when a provider reuses a call ID", async () => {
	const {
		server: { db, runtime },
		faux,
	} = await startServer();
	const agentId = "agent-tome";
	const chat = await runtime.createChannel({ agentId, approvalMode: "ask_always" });
	faux.setResponses([
		saveDraft("first.txt"),
		fauxAssistantMessage("Skipped."),
		saveDraft("second.txt"),
		fauxAssistantMessage("Done."),
	]);
	const calls = async (id = chat.id) =>
		(await runtime.getChannelDetail(id))?.messages.flatMap((m) => m.toolCalls ?? []);
	const decisions: ApprovalDecision[] = ["deny", "allow_once"];
	for (const decision of decisions) {
		await runtime.sendMessage(chat.id, { content: "Save a note." });
		const pending = await waitFor(
			async () => (await db.approvals.list({ channelId: chat.id, status: "pending" }))[0],
		);
		if (decision === "allow_once")
			expect.soft((await calls())?.map((c) => c.status)).toEqual(["denied", "waiting_approval"]);
		await runtime.decideApproval(pending.id, decision);
		await expect.poll(() => runtime.isChannelRunning(chat.id)).toBe(false);
	}
	const saved = await calls();
	expect.soft(saved?.map((c) => c.status)).toEqual(["denied", "done"]);
	expect(saved?.[1]?.durationMs).toBeTypeOf("number");
	await db.sqlite.run("UPDATE tome_entries SET data_json=NULL WHERE kind=?", ToolResultEntry.kind);
	expect((await calls())?.map((c) => c.status)).toEqual(["denied", "done"]);
	const fork = await runtime.forkChannel(chat.id);
	expect((await calls(fork.id))?.map((c) => c.status)).toEqual(["denied", "done"]);
	expect(await db.approvals.list({ channelId: fork.id })).toEqual([]);
	await db.sqlite.run("UPDATE tome_app_approvals SET response_id=NULL");
	const nested = await runtime.forkChannel(fork.id);
	expect((await calls(nested.id))?.map((c) => c.status)).toEqual(["denied", "done"]);
});

it("never presents an automatic refusal as a saved file even after forking", async () => {
	const {
		server: { db, runtime },
		faux,
	} = await startServer();
	const agentId = "agent-tome";
	const chat = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	await db.approvals.createRule({ agentId, toolName: "write", scopePattern: "*", decision: "deny" });
	faux.setResponses([saveDraft(), fauxAssistantMessage("Skipped.")]);
	await runtime.sendMessage(chat.id, { content: "Save a note." });
	await expect.poll(() => runtime.isChannelRunning(chat.id)).toBe(false);
	for (const { id } of [chat, await runtime.forkChannel(chat.id)]) {
		const tool = (await runtime.getChannelDetail(id))?.messages.flatMap((m) => m.toolCalls ?? [])[0];
		expect(tool?.result).toMatch(/blocked by standing rule/i);
		expect(tool?.status).toBe("denied");
	}
});

it("marks an approval interrupted by stop as cancelled", async () => {
	const {
		server: { db, runtime },
		faux,
	} = await startServer();
	const chat = await runtime.createChannel({ agentId: "agent-tome", approvalMode: "ask_always" });
	faux.setResponses([saveDraft()]);
	await runtime.sendMessage(chat.id, { content: "Save a note." });
	await expect.poll(() => db.approvals.list({ channelId: chat.id, status: "pending" })).toHaveLength(1);
	await runtime.stopChannel(chat.id);
	await expect.poll(() => runtime.isChannelRunning(chat.id)).toBe(false);
	const tool = (await runtime.getChannelDetail(chat.id))?.messages.flatMap((m) => m.toolCalls ?? [])[0];
	expect(tool?.status).toBe("cancelled");
	await db.sqlite.run("UPDATE tome_entries SET data_json=NULL WHERE kind=?", ToolResultEntry.kind);
	const legacy = await runtime.getChannelDetail(chat.id);
	expect(legacy?.messages.flatMap((m) => m.toolCalls ?? [])[0]?.status).toBe("cancelled");
	const fork = await runtime.forkChannel(chat.id);
	const inherited = await runtime.getChannelDetail(fork.id);
	expect(inherited?.messages.flatMap((m) => m.toolCalls ?? [])[0]?.status).toBe("cancelled");
});
