import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { AssistantEntry, ToolResultEntry, UserEntry, conversationId } from "@tome/agent";
import { fauxAssistantMessage, fauxText, fauxThinking, fauxToolCall } from "@tome/ai";
import { expect, it, vi } from "vitest";
import { startServer } from "../../../test/host/fixtures/test-server.js";

it("branches at a tool call outside recent history with its matching results only", async () => {
	const { server } = await startServer();
	const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
	const store = server.runtime.store;
	const call = fauxToolCall("read", { path: "file" }, { id: "first" });
	const [request, result] = await store.appendEntries(conversationId(chat.runtimeConversationId), [
		{ kind: AssistantEntry.kind, model: [fauxAssistantMessage([call])] },
		{
			kind: ToolResultEntry.kind,
			model: [
				{
					role: "toolResult",
					toolCallId: call.id,
					toolName: call.name,
					timestamp: 2,
					content: [fauxText("saved result")],
					isError: false,
				},
			],
		},
		...Array.from({ length: 501 }, () => ({ kind: UserEntry.kind, data: { displayText: "later" } })),
	]);
	if (!request || !result) throw new Error("Missing source entries");
	const fork = await server.runtime.forkChannel(chat.id, request.id);
	const record = await store.getConversation(conversationId(fork.runtimeConversationId));
	expect(record?.forkAtEntryId).toBe(result.id);
	const detail = await server.runtime.getChannelDetail(fork.id);
	expect(detail?.messages).toHaveLength(1);
	expect(detail?.messages[0]?.toolCalls?.[0]?.result).toBe("saved result");
});

it.each([1, 3])(
	"restores only active progress regardless of checkpoint order (tool timestamp %i)",
	async (toolTime) => {
		const { server } = await startServer();
		const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
		const id = conversationId(chat.runtimeConversationId);
		const store = server.runtime.store;
		await store.putProgress(id, "old", "old", {
			kind: "model",
			stepKey: "old",
			attempt: 1,
			message: fauxAssistantMessage("stale reply"),
		});
		const idle = await server.runtime.getChannelDetail(chat.id);
		expect(idle?.streaming).toMatchObject({ active: false, text: "", runId: null });
		expect(idle?.channel.busy).toBe(false);
		const runId = "resuming";
		await store.admitSubmission(
			id,
			{ type: "input", content: "check" },
			{ now: Date.now(), runIdFactory: () => runId },
		);
		await store.putProgress(
			id,
			runId,
			"model",
			{
				kind: "model",
				stepKey: "model",
				attempt: 1,
				message: fauxAssistantMessage([
					fauxThinking("checking"),
					fauxText("current reply"),
					fauxToolCall("read", { path: "notes" }, { id: "call" }),
				]),
			},
			{ now: 2 },
		);
		await store.putProgress(
			id,
			runId,
			"tool",
			{
				kind: "tool",
				stepKey: "tool",
				callId: "call",
				toolName: "read",
				output: "line 1",
				droppedBytes: 15,
				droppedLines: 2,
			},
			{ now: toolTime },
		);
		const active = await server.runtime.getChannelDetail(chat.id);
		expect(active?.streaming).toMatchObject({
			active: true,
			runId,
			thinking: "checking",
			text: "current reply",
			toolCalls: [{ id: "call", arguments: { path: "notes" }, result: "line 1", omitted: { bytes: 15, lines: 2 } }],
		});
	},
);

it("forks a new conversation and skips compaction where there is no history", async () => {
	const { server, api } = await startServer();
	const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
	const missing = await api(`/api/channels/${chat.id}/fork`, {
		method: "POST",
		body: JSON.stringify({ atEntryId: 8999 }),
	});
	expect(missing.status).toBe(400);
	const fork = await server.runtime.forkChannel(chat.id);
	expect(fork.parentChannelId).toBe(chat.id);
	expect((await server.runtime.getChannelDetail(fork.id))?.messages).toEqual([]);
	expect(await server.runtime.compactChannel(fork.id)).toMatchObject({ status: "skipped" });
});

it("keeps the chat available and reports a progress read failure without exposing its content", async () => {
	const { server } = await startServer();
	const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
	const id = conversationId(chat.runtimeConversationId);
	const store = server.runtime.store;
	await store.admitSubmission(
		id,
		{ type: "input", content: "check" },
		{ now: Date.now(), runIdFactory: () => "running" },
	);
	const read = vi.spyOn(store, "listProgress").mockRejectedValueOnce(new Error("private data"));
	const warnings = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	try {
		const detail = await server.runtime.getChannelDetail(chat.id);
		expect(detail?.channel.busy).toBe(true);
		expect(detail?.streaming).toMatchObject({ active: false, runId: "running", text: "", toolCalls: [] });
		expect(warnings).toHaveBeenCalledWith(`Could not load saved progress for conversation ${chat.id}`);
		expect(JSON.stringify(warnings.mock.calls)).not.toContain("private data");
	} finally {
		read.mockRestore();
		warnings.mockRestore();
	}
});

it("keeps committed messages readable when progress or usage fails, and rejects new work after disconnect", async () => {
	const { server, faux } = await startServer();
	const { runtime } = server;
	const { id } = await runtime.createChannel({ agentId: "agent-tome" });
	const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const cleanup = vi.spyOn(runtime.store, "deleteProgress").mockRejectedValue(new Error("delete failed"));
	try {
		faux.setResponses([fauxAssistantMessage("Saved answer")]);
		await runtime.sendMessage(id, { content: "Hello" });
		await expect.poll(() => runtime.isChannelRunning(id)).toBe(false);
		const usage = vi.spyOn(runtime.store, "getUsage").mockRejectedValueOnce(new Error("usage missing"));
		try {
			const detail = await runtime.getChannelDetail(id);
			expect(detail?.messages.map((m) => m.content)).toContain("Saved answer");
			expect(warn).toHaveBeenCalledWith(expect.stringContaining("Usage unavailable"));
			expect(warn).toHaveBeenCalledWith(expect.stringContaining("progress could not be cleared"));
		} finally {
			usage.mockRestore();
		}
	} finally {
		cleanup.mockRestore();
		warn.mockRestore();
	}
	server.auth.models.deleteProvider("faux-a2a");
	await expect(runtime.sendMessage(id, { content: "Hello again" })).rejects.toThrow(/No AI provider/);
	await expect(runtime.compactChannel(id)).rejects.toThrow(/No AI provider/);
	expect((await runtime.getChannelDetail(id))?.messages.map((m) => m.content)).toEqual(["Hello", "Saved answer"]);
});

it("keeps a completed answer and accepts the next turn when approval cleanup fails", async () => {
	const { server, faux } = await startServer();
	const { runtime } = server;
	const { id } = await runtime.createChannel({ agentId: "agent-tome" });
	const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const pending = server.db.pendingApprovalIds.bind(server.db);
	const approvals = vi.spyOn(server.db, "pendingApprovalIds").mockImplementation(async (by, channelId) => {
		if (by === "run") throw new Error("private decision");
		return pending(by, channelId);
	});
	try {
		faux.setResponses([fauxAssistantMessage("First"), fauxAssistantMessage("Second")]);
		await runtime.sendMessage(id, { content: "Begin" });
		await expect.poll(() => warn.mock.calls.flat().join(" ")).toContain("Could not clear completed approvals");
		expect(JSON.stringify(warn.mock.calls)).not.toContain("private");
	} finally {
		approvals.mockRestore();
		warn.mockRestore();
	}
	await runtime.sendMessage(id, { content: "Continue" });
	await expect.poll(() => runtime.isChannelRunning(id)).toBe(false);
	expect((await runtime.getChannelDetail(id))?.messages.map((m) => m.content)).toEqual([
		"Begin",
		"First",
		"Continue",
		"Second",
	]);
});

it.each(["save", "read"])("returns an accepted message even when the sidebar %s fails", async (operation) => {
	const { server, faux } = await startServer();
	const { runtime } = server;
	const { id } = await runtime.createChannel({ agentId: "agent-tome" });
	const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const failure = new Error("private metadata");
	const sidebar =
		operation === "save"
			? vi.spyOn(server.db, "updateChannel").mockRejectedValueOnce(failure)
			: vi.spyOn(server.db, "pendingApprovalIds").mockRejectedValueOnce(failure);
	try {
		faux.setResponses([fauxAssistantMessage("Only once")]);
		const receipt = await runtime.sendMessage(id, { content: "Start" });
		expect(receipt.runId).toBeTruthy();
		expect(receipt.channel.id).toBe(id);
		expect(warn).toHaveBeenCalledWith(expect.stringContaining("conversation summary"));
		expect(JSON.stringify(warn.mock.calls)).not.toContain("private metadata");
		await expect.poll(() => runtime.isChannelRunning(id)).toBe(false);
		expect((await runtime.getChannelDetail(id))?.messages.map((m) => m.content)).toEqual(["Start", "Only once"]);
	} finally {
		sidebar.mockRestore();
		warn.mockRestore();
	}
});

it("does not ask for a duplicate send when an upload cannot be listed in Files", async () => {
	const { server, faux } = await startServer();
	const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
	const diskPath = join(server.db.attachmentsDir, "notes");
	await writeFile(diskPath, "notes");
	const file = await server.db.createAttachment({
		channelId: null,
		filename: "notes.txt",
		diskPath,
		origin: "upload",
		modality: "document",
		mimeType: "text/plain",
		sizeBytes: 5,
	});
	const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const link = vi.spyOn(server.db, "linkUpload").mockRejectedValueOnce(new Error("private filename"));
	try {
		faux.setResponses([fauxAssistantMessage("Received")]);
		const receipt = await server.runtime.sendMessage(chat.id, { content: "Check", attachmentIds: [file.id] });
		expect(receipt.runId).toBeTruthy();
		expect(warn).toHaveBeenCalledWith(expect.stringContaining("upload"));
		expect(JSON.stringify(warn.mock.calls)).not.toContain("private filename");
		await expect.poll(() => server.runtime.isChannelRunning(chat.id)).toBe(false);
		const history = (await server.runtime.getChannelDetail(chat.id))?.messages;
		expect(history?.[0]?.attachments?.[0]?.id).toBe(file.id);
		expect(history?.[1]?.content).toBe("Received");
	} finally {
		link.mockRestore();
		warn.mockRestore();
	}
});

it("loads older history across a tool boundary without losing its result or including new arrivals", async () => {
	const { server, api } = await startServer();
	const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
	const id = conversationId(chat.runtimeConversationId);
	const call = fauxToolCall("read", { path: "intro.md" }, { id: "older" });
	const rows = await server.runtime.store.appendEntries(id, [
		{ kind: UserEntry.kind, data: { displayText: "Opening" } },
		{ kind: AssistantEntry.kind, model: [fauxAssistantMessage([call])] },
		{
			kind: ToolResultEntry.kind,
			model: [
				{
					role: "toolResult",
					toolCallId: call.id,
					toolName: call.name,
					timestamp: 2,
					content: [fauxText("older answer")],
					isError: false,
				},
			],
		},
		...Array.from({ length: 499 }, (_, i) => ({ kind: UserEntry.kind, data: { displayText: `Later ${i}` } })),
	]);
	const base = `/api/channels/${chat.id}`;
	const { data } = await api<{ earlierThrough?: number; messages: { content: string }[] }>(base);
	expect(data.earlierThrough).toBe(rows[2]?.id);
	expect(data.messages).toHaveLength(499);
	const window = await api<{ earlierThrough?: number; messages: { content: string }[] }>(`${base}?history=page`);
	expect(window.data.messages).toEqual(data.messages.slice(-80));
	expect(window.data.earlierThrough).toBe(rows.at(-81)?.id);
	await server.runtime.store.appendEntries(id, [{ kind: UserEntry.kind, data: { displayText: "New arrival" } }]);
	const path = `${base}/history?through=${data.earlierThrough}`;
	expect(await api(path)).toMatchObject({
		status: 200,
		data: {
			messages: [
				{ content: "Opening" },
				{ toolCalls: [{ status: "done", result: "older answer" }], forkEntryId: rows[2]?.id },
			],
		},
	});
	for (const value of ["0", "-1", "1.5", "abc", "9007199254740992", ""]) {
		expect((await api(`${base}/history?through=${value}`)).status).toBe(400);
	}
	expect((await api(path, { headers: { "x-tome-token": "wrong" } })).status).toBe(401);
});
