import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { AssistantEntry, ToolResultEntry, UserEntry, conversationId } from "@tome/agent";
import { fauxProvider, fauxAssistantMessage, fauxText, fauxThinking, fauxToolCall } from "@tome/ai";
import { expect, it, vi } from "vitest";
import { AgentContextState } from "../../../src/agent-context.js";
import { startServer } from "../../../test/host/fixtures/test-server.js";

it("preserves a tool that finished a reply across another run and a fork, without promoting its preamble", async () => {
	const {
		server: { runtime },
	} = await startServer();
	const chat = await runtime.createChannel({ agentId: "agent-tome" });
	const store = runtime.store;
	const id = conversationId(chat.runtimeConversationId);
	const request = (runId: string) =>
		store.admitSubmission(id, { type: "input", content: runId }, { now: Date.now(), runIdFactory: () => runId });
	const call = async (name: string) => {
		const action = fauxToolCall("read", { path: name }, { id: "reused" });
		const [answer] = await store.appendEntries(id, [
			{
				kind: AssistantEntry.kind,
				model: [fauxAssistantMessage([fauxText(name), action], { stopReason: "toolUse" })],
			},
			{
				kind: ToolResultEntry.kind,
				model: [
					{
						role: "toolResult",
						toolCallId: action.id,
						toolName: action.name,
						timestamp: Date.now(),
						content: [fauxText("saved")],
						isError: false,
					},
				],
			},
		]);
		if (!answer) throw new Error("Missing tool request");
		return answer.id;
	};
	await request("first");
	await call("Preamble");
	const last = await call("Summary");
	await store.settleRun(id, {
		runId: "first",
		settlement: { status: "done", answerEntryId: last },
		afterFailedRun: "drain",
		now: Date.now(),
	});
	async function answers(channel: string) {
		const detail = await runtime.getChannelDetail(channel);
		return detail?.messages.filter((m) => m.isToolAnswer).map((m) => m.content);
	}
	expect(await answers(chat.id)).toEqual(["Summary"]);
	const fork = await runtime.forkChannel(chat.id);
	await request("second");
	await call("More");
	expect(await answers(chat.id)).toEqual(["Summary"]);
	expect(await answers(fork.id)).toEqual(["Summary"]);
});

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

it("recovers nested output only for the current run, even when the run changes during a read", async () => {
	const { server } = await startServer();
	const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
	const id = conversationId(chat.runtimeConversationId);
	const store = server.runtime.store;
	const start = (runId: string) =>
		store.admitSubmission(id, { type: "input", content: runId }, { now: Date.now(), runIdFactory: () => runId });
	await start("current");
	for (const conversationRunId of ["current", "previous"]) {
		await store.putProgress(id, `leaf-${conversationRunId}`, "tool", {
			kind: "tool",
			stepKey: "exec:0",
			callId: "part",
			toolName: "read",
			parentCallId: "root/branch",
			parentRunId: `branch-${conversationRunId}`,
			conversationRunId,
			output: conversationRunId,
			droppedBytes: 0,
			droppedLines: 0,
		});
	}
	const detail = () => server.runtime.getChannelDetail(chat.id);
	expect.soft((await detail())?.streaming).toMatchObject({
		runId: "current",
		toolCalls: [{ id: "root/branch/part", parentCallId: "root/branch", result: "current" }],
	});
	const list = store.listProgress.bind(store);
	const read = vi.spyOn(store, "listProgress").mockImplementationOnce(async (...args) => {
		const records = await list(...args);
		await store.clearActiveRun(id, "current");
		await start("next");
		return records;
	});
	try {
		expect((await detail())?.streaming).toMatchObject({ runId: "next", toolCalls: [] });
	} finally {
		read.mockRestore();
	}
});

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

it("asks for a new model instead of sending to an unintended fallback", async () => {
	const { server, api } = await startServer();
	const { runtime } = server;
	const { id, modelId } = await runtime.createChannel({ agentId: "agent-tome" });
	const body = JSON.stringify({ modelId: "removed" });
	const error = { status: 400, data: { error: expect.stringMatching(/choose another model/i) } };
	expect(
		await api(`/api/channels/${id}/messages`, {
			method: "POST",
			body: JSON.stringify({ content: "Hello", modelId: "removed" }),
		}),
	).toMatchObject(error);
	expect(await api(`/api/channels/${id}`, { method: "PATCH", body })).toMatchObject(error);
	expect((await server.db.getChannel(id))?.modelId).toBe(modelId);
	expect((await runtime.getChannelDetail(id))?.messages).toHaveLength(0);
	await expect(runtime.createChannel({ agentId: "agent-tome", modelId: "removed" })).rejects.toThrow(
		/choose another model/i,
	);
	const local = fauxProvider({ provider: "local", models: [{ id: "local-model" }] });
	server.auth.models.setProvider(local.provider);
	expect(
		await api(`/api/channels/${id}`, { method: "PATCH", body: JSON.stringify({ modelProvider: "local" }) }),
	).toMatchObject({
		status: 200,
		data: { modelProvider: "local", modelId: "local-model" },
	});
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
	const pending = server.db.approvals.pendingIds.bind(server.db.approvals);
	const approvals = vi.spyOn(server.db.approvals, "pendingIds").mockImplementation(async (by, channelId) => {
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
			: vi.spyOn(server.db.approvals, "pendingIds").mockRejectedValueOnce(failure);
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

it("keeps readable history when an import or optional user metadata is damaged", async () => {
	const { server } = await startServer();
	const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
	const rows = await server.runtime.store.appendEntries(conversationId(chat.runtimeConversationId), [
		{ kind: "workspace.user", data: { displayText: "Use the original text", turns: "missing" } },
		{ kind: UserEntry.kind, data: { displayText: "Readable", guest: 12, skillSlug: ["no"], attachments: false } },
		{
			kind: "workspace.user",
			data: {
				turns: [
					{
						role: "assistant",
						content: "Transferred",
						createdAt: "2025-01-01",
						isCompaction: true,
						forkEntryId: 1234,
						toolCalls: "bad",
					},
				],
			},
		},
		{ kind: AssistantEntry.kind, model: [{ role: "user", timestamp: 2, content: "wrong role" }] },
		{ kind: ToolResultEntry.kind, model: [fauxAssistantMessage("wrong result")] },
	]);
	const messages = (await server.runtime.getChannelDetail(chat.id))?.messages;
	expect(messages?.map((m) => m.content)).toEqual(["Use the original text", "Readable", "Transferred"]);
	expect(messages?.[1]).not.toHaveProperty("guest");
	expect(messages?.[1]).not.toHaveProperty("skillSlug");
	expect(messages?.[2]).toEqual({
		id: expect.stringMatching(/^import-/),
		isImported: true,
		forkEntryId: rows[2]?.id,
		role: "assistant",
		content: "Transferred",
		createdAt: "2025-01-01",
	});
});

it("reports a failed final draft checkpoint after the user stops an active stream", async () => {
	const { server } = await startServer();
	const slow = fauxProvider({ provider: "faux-a2a", tokensPerSecond: 8, tokenSize: { min: 1, max: 1 } });
	server.auth.models.setProvider(slow.provider);
	slow.setResponses([fauxAssistantMessage("Draft ".repeat(150))]);
	const { runtime } = server;
	const { id } = await runtime.createChannel({ agentId: "agent-tome" });
	const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const save = vi.spyOn(runtime.store, "putProgress");
	try {
		await runtime.sendMessage(id, { content: "Write the introduction." });
		await expect.poll(() => save.mock.calls.length, { timeout: 6000 }).toBeGreaterThan(0);
		save.mockRejectedValue(new Error("Disk full"));
		await runtime.stopChannel(id);
		await expect.poll(() => warn.mock.calls.flat().join(" ")).toContain("Final progress could not be saved");
		await expect.poll(() => runtime.isChannelRunning(id)).toBe(false);
	} finally {
		save.mockRestore();
		warn.mockRestore();
	}
});

it("branches before the opening message without copying previous tool results or losing its assignment", async () => {
	const {
		server: { runtime },
		api,
	} = await startServer();
	const chat = await runtime.createChannel({
		agentId: "agent-tome",
		allowedTools: ["read"],
		readOnly: true,
		machine: "studio",
		approvalMode: "ask_always",
		opening: "Private notes",
	});
	const call = fauxToolCall("read", { path: "private.txt" }, { id: "private" });
	await runtime.store.appendEntries(conversationId(chat.runtimeConversationId), [
		{ kind: UserEntry.kind, data: { displayText: "Private notes" } },
		{ kind: AssistantEntry.kind, model: [fauxAssistantMessage([call])] },
		{
			kind: ToolResultEntry.kind,
			model: [
				{
					role: "toolResult",
					toolCallId: call.id,
					toolName: call.name,
					timestamp: 2,
					content: [fauxText("Private file contents")],
					isError: false,
				},
			],
		},
	]);
	const fork = (atEntryId: number) =>
		api<{ id: string; runtimeConversationId: number }>(`/api/channels/${chat.id}/fork`, {
			method: "POST",
			body: JSON.stringify({ atEntryId }),
		});
	expect((await fork(-1)).status).toBe(400);
	const { status, data } = await fork(0);
	expect(status).toBe(201);
	const id = conversationId(data.runtimeConversationId);
	expect(await runtime.store.latestEntryId(id)).toBeUndefined();
	expect(await runtime.store.getState(id, AgentContextState.namespace)).toMatchObject({
		channelId: data.id,
		allowedTools: ["read"],
		machine: "studio",
		readOnly: true,
	});
	const detail = await runtime.getChannelDetail(data.id);
	expect(detail).toMatchObject({
		agent: { projectMachine: "studio" },
		channel: { parentChannelId: chat.id, approvalMode: "ask_always", profileId: chat.profileId },
		messages: [],
		readOnly: true,
	});
	expect(JSON.stringify(detail)).not.toMatch(/Private notes|private\.txt|Private file contents/);
	expect((await runtime.getChannelDetail(chat.id))?.messages.at(-1)?.toolCalls?.[0]?.result).toBe(
		"Private file contents",
	);
});
