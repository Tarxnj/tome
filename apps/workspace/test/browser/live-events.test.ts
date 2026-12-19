import { expectPresent } from "../../../../test/expect-present.ts";
import { mergeLiveReply } from "../../plugins/chat/web/live-reply.js";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import {
	startEventSocket,
	subscribeStreamErrors,
	subscribeToolStarts,
	updateToolRows,
} from "../../web/src/lib/server-events.js";
import type { ChannelDetail, ServerEvent, TranscriptToolCall } from "@tome/shared";
import { conversationId } from "@tome/agent";
import { fauxAssistantMessage, fauxThinking, fauxText, type AssistantMessageEvent } from "@tome/ai";
import { EventHub } from "../../src/http/websocket-events.js";
import { chatStreamEvent, forwardTurnEvent, type LiveRunBuffer } from "../../plugins/chat/server/live-reply.js";

class LocalSocket {
	static instances: LocalSocket[] = [];
	onmessage?: (event: { data: string }) => void;
	onopen?: () => void;
	onclose?: () => void;
	constructor() {
		LocalSocket.instances.push(this);
	}
	close() {
		this.onclose?.();
	}
	sendEvent(event: ServerEvent) {
		this.onmessage?.({ data: JSON.stringify(event) });
	}
}

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	LocalSocket.instances = [];
});

async function open() {
	vi.useFakeTimers();
	vi.stubGlobal("WebSocket", LocalSocket);
	vi.stubGlobal("document", {
		querySelector: (selector: string) => (selector.includes("tome-device") ? {} : null),
	});
	vi.stubGlobal(
		"window",
		Object.assign(new EventTarget(), { location: { protocol: "https:", host: "workspace.test" } }),
	);
	const client = new QueryClient();
	const key = ["channel", "thread"];
	client.setQueryData(key, {
		channel: { busy: false },
		streaming: { active: false, runId: null, text: "", thinking: "", toolCalls: [] },
	});
	const connecting = vi.fn();
	const close = startEventSocket(client, connecting);
	await vi.advanceTimersByTimeAsync(0);
	const socket = expectPresent(LocalSocket.instances[0]);
	socket.onopen?.();
	return { client, socket, close, connecting, detail: () => expectPresent(client.getQueryData<ChannelDetail>(key)) };
}
const run = { channelId: "thread", runId: "current" };
const tool = { id: "call", name: "computer_read", arguments: {}, status: "running" as const };
it("shows thinking before the first summary token and reconciles completed blocks before the answer ends", async () => {
	const { socket, close, detail } = await open();
	const events = new EventHub();
	const buffer: LiveRunBuffer = { ...run, text: "", thinking: "", lastCompletedText: "", toolCalls: new Map() };
	events.observe((event) => socket.sendEvent(event));
	let seq = 0;
	const send = (event: AssistantMessageEvent) => {
		const update = chatStreamEvent({
			type: "assistant_event",
			runId: run.runId,
			conversationId: conversationId(1),
			seq: ++seq,
			event,
		});
		if (update?.type === "assistant_event") forwardTurnEvent(update, run.channelId, buffer, events);
	};
	try {
		socket.sendEvent({ ...run, type: "stream.start" });
		const partial = fauxAssistantMessage([fauxThinking("")]);
		send({ type: "thinking_start", contentIndex: 0, partial });
		expect(detail().streaming).toMatchObject({ thinkingActive: true, thinking: "" });
		send({ type: "thinking_delta", contentIndex: 0, delta: "Check", partial });
		expect(detail().streaming.thinking).toBe("Check");
		partial.content[0] = fauxThinking("Checking totals");
		send({ type: "thinking_end", contentIndex: 0, content: "Checking totals", partial });
		expect(detail().streaming).toMatchObject({ thinkingActive: false, thinking: "Checking totals" });
		partial.content.push(fauxThinking(""));
		send({ type: "thinking_start", contentIndex: 1, partial });
		send({ type: "thinking_delta", contentIndex: 1, delta: "Checking", partial });
		expect(detail().streaming.thinking).toBe("Checking totals\nChecking");
		partial.content[1] = fauxThinking("Checking dates");
		send({ type: "thinking_end", contentIndex: 1, content: "Checking dates", partial });
		expect(detail().streaming.thinking).toBe("Checking totals\nChecking dates");
		partial.content.push(fauxText("Complete"));
		send({ type: "text_end", contentIndex: 2, content: "Complete", partial });
		expect(detail().streaming.text).toBe("Complete");
		partial.content.push({ ...fauxThinking("private"), redacted: true });
		send({ type: "thinking_start", contentIndex: 3, partial });
		send({ type: "thinking_delta", contentIndex: 3, delta: "private", partial });
		expect(detail().streaming.thinking).toBe("Checking totals\nChecking dates");
		send({ type: "thinking_end", contentIndex: 3, content: "private", partial });
		expect(detail().streaming).toMatchObject({ thinkingActive: false, thinking: "Checking totals\nChecking dates" });
		expect(buffer).toMatchObject({ text: "Complete", thinking: detail().streaming.thinking });
		forwardTurnEvent(
			{
				type: "assistant_event",
				runId: "older",
				conversationId: conversationId(1),
				event: { type: "text_delta", delta: "stale" },
			},
			run.channelId,
			buffer,
			events,
		);
		expect(buffer.text).toBe("Complete");
	} finally {
		events.close();
		close();
	}
});

it("shows the saved reply when a run finishes during the first chat load", async () => {
	const { client, socket, close } = await open();
	const key = ["channel", "opening"];
	const first = Promise.withResolvers<string[]>();
	const load = vi.fn(async () => ["desk.html"]).mockReturnValueOnce(first.promise);
	const chat = new QueryObserver(client, { queryKey: key, queryFn: load, staleTime: 10_000 });
	const unsubscribe = chat.subscribe(() => {});
	try {
		socket.sendEvent({ ...run, channelId: "opening", type: "stream.end" });
		first.resolve([]);
		await vi.advanceTimersByTimeAsync(0);
		expect(chat.getCurrentResult().data).toEqual(["desk.html"]);
		expect(load).toHaveBeenCalledTimes(2);
	} finally {
		unsubscribe();
		close();
		client.clear();
	}
});

it.each(["pending", "decided"] as const)("keeps an approval %s across a late startup snapshot", async (phase) => {
	const { client, socket, close } = await open();
	const approval = {
		id: "action",
		agentId: "a",
		agentName: "tome",
		channelId: "opening",
		runId: "run",
		toolCallId: "tool",
		toolName: "write",
		args: {},
		scope: "file",
		reason: "new file",
		createdAt: "2026-01-01T00:00:00Z",
		decidedAt: null,
		status: "pending" as const,
	};
	const pending = { pendingApprovals: [approval] };
	const empty = { pendingApprovals: [] };
	const current = phase === "pending" ? pending : empty;
	const stale = phase === "pending" ? empty : pending;
	const initial = Promise.withResolvers<typeof pending>();
	const queryFn = vi.fn(async () => current).mockReturnValueOnce(initial.promise);
	const home = new QueryObserver(client, { queryKey: ["bootstrap"], queryFn, staleTime: 10_000 });
	const unsubscribe = home.subscribe(() => {});
	try {
		socket.sendEvent(
			phase === "pending"
				? { type: "approval.pending", approval }
				: {
						type: "approval.decided",
						approval: { ...approval, status: "deny", decidedAt: "2026-01-01T00:01:00Z" },
					},
		);
		initial.resolve(stale);
		await vi.advanceTimersByTimeAsync(0);
		expect(home.getCurrentResult().data).toEqual(current);
		const settled = queryFn.mock.calls.length;
		socket.sendEvent(
			phase === "pending"
				? {
						type: "approval.decided",
						approval: { ...approval, status: "allow_once", decidedAt: "2026-01-01T00:02:00Z" },
					}
				: { type: "approval.pending", approval },
		);
		expect(home.getCurrentResult().data).toEqual(stale);
		expect(queryFn).toHaveBeenCalledTimes(settled);
	} finally {
		unsubscribe();
		close();
		client.clear();
	}
});

it("keeps the live browser and its current owner when a startup status request finishes late", async () => {
	const { client, socket, close } = await open();
	try {
		const key = ["computer-status", "agent"];
		const initial = {
			agentId: "agent",
			holder: "agent",
			browserRunning: false,
			browserAvailable: false,
			browserStatus: "unverified",
			currentUrl: null,
			currentTitle: null,
			terminalRunning: false,
			workspaceDir: "/project",
		} as const;
		const delayed = Promise.withResolvers<typeof initial>();
		const load = Promise.allSettled([client.fetchQuery({ queryKey: key, queryFn: () => delayed.promise })]);
		const ready = {
			...initial,
			browserStatus: "ready",
			browserAvailable: true,
			browserRunning: true,
			currentUrl: "about:blank",
			holder: "human",
		} as const;
		socket.sendEvent({ type: "computer.control", state: ready });
		expect(client.getQueryData(key)).toEqual(ready);
		delayed.resolve(initial);
		await load;
		expect(client.getQueryData(key)).toEqual(ready);
	} finally {
		close();
		client.clear();
	}
});

it("drops delayed tools and errors from a previous run before they can open a panel or show an error", async () => {
	const { socket, close, detail } = await open();
	const starts = vi.fn(),
		errors = vi.fn();
	const unsubscribe = [subscribeToolStarts(starts), subscribeStreamErrors(errors)];
	try {
		socket.sendEvent({ ...run, type: "stream.start" });
		socket.sendEvent({ ...run, type: "stream.text_delta", delta: "Current reply" });
		socket.sendEvent({ ...run, runId: "old", type: "stream.tool_start", toolCall: tool });
		socket.sendEvent({ ...run, runId: "old", type: "stream.end", error: "Previous failure" });
		expect(detail().streaming).toMatchObject({ active: true, text: "Current reply", toolCalls: [] });
		expect(starts).not.toHaveBeenCalled();
		expect(errors).not.toHaveBeenCalled();
		socket.sendEvent({ ...run, type: "stream.tool_start", toolCall: tool });
		socket.sendEvent({ ...run, type: "stream.end", error: "Current failure" });
		expect(starts).toHaveBeenCalledTimes(1);
		expect(errors).toHaveBeenCalledWith("thread", "Current failure");
	} finally {
		close();
		for (const end of unsubscribe) end();
	}
});
it("keeps live tool progress in one row and clears it between turns", async () => {
	const { socket, close, detail } = await open();
	try {
		socket.sendEvent({ ...run, type: "stream.start" });
		socket.sendEvent({ ...run, type: "stream.thinking_delta", delta: "Checking" });
		socket.sendEvent({ ...run, type: "stream.tool_preparing", toolCall: { ...tool, status: "preparing" } });
		socket.sendEvent({ ...run, type: "stream.tool_start", toolCall: tool });
		const progress = { ...run, type: "stream.tool_progress" as const, callId: tool.id, name: tool.name };
		const omitted = { bytes: 3, lines: 0 };
		socket.sendEvent({ ...progress, output: "age", omitted });
		expect(detail().streaming.toolCalls).toEqual([{ ...tool, result: "age", omitted }]);
		socket.sendEvent({ ...progress, output: "1 page" });
		expect(detail().streaming.toolCalls).toEqual([{ ...tool, result: "1 page" }]);
		const done = { ...tool, status: "done" as const, result: "2 pages" };
		socket.sendEvent({ ...run, type: "stream.tool_end", toolCall: done });
		expect(detail().streaming.toolCalls).toEqual([done]);
		socket.sendEvent({ ...run, type: "stream.turn_start" });
		expect(detail().streaming).toMatchObject({ active: true, thinking: "", toolCalls: [] });
		socket.sendEvent({ ...run, type: "stream.end" });
		expect(detail().channel.busy).toBe(false);
		expect(detail().streaming.active).toBe(false);
		socket.sendEvent({ ...run, type: "stream.thinking_start" });
		socket.sendEvent({ ...run, type: "stream.text_delta", delta: "late" });
		expect(detail().streaming).toMatchObject({ active: false, text: "" });
	} finally {
		close();
	}
});
it("refreshes data after a paired device reconnects and stops retries on unmount", async () => {
	const { socket, client, close, connecting } = await open();
	const refreshed = vi.spyOn(client, "invalidateQueries");
	const reconnected = vi.fn();
	window.addEventListener("tome:reconnected", reconnected);
	socket.close();
	expect(connecting).toHaveBeenLastCalledWith(true);
	expect(reconnected).not.toHaveBeenCalled();
	await vi.advanceTimersByTimeAsync(400);
	const second = expectPresent(LocalSocket.instances[1]);
	second.onopen?.();
	expect(connecting).toHaveBeenLastCalledWith(false);
	expect(refreshed).toHaveBeenCalledOnce();
	expect(reconnected).toHaveBeenCalledOnce();
	second.close();
	close();
	await vi.advanceTimersByTimeAsync(15000);
	expect(LocalSocket.instances).toHaveLength(2);
});

it("reconciles a saved answer with socket deltas received during a refresh", () => {
	const user = { id: "1", role: "user", createdAt: "now", content: "Hi" } as const;
	const answer = { id: "2", role: "assistant", createdAt: "now", content: "Hello" } as const;
	const writing = { active: true, runId: "r1", text: "Hello", thinking: "", toolCalls: [] };
	const saved = { ...writing, text: "", active: false };
	const early = { ...writing, text: "He" };
	const summary = { ...answer, content: "", thinking: "Checking totals" };
	expect(
		mergeLiveReply(
			{ messages: [user, summary], streaming: saved },
			{ messages: [user], streaming: early },
			{ ...writing, text: "", thinking: summary.thinking },
		),
	).toBe(saved);
	expect(
		mergeLiveReply({ messages: [user, answer], streaming: saved }, { messages: [user], streaming: early }, writing),
	).toBe(saved);
	expect(mergeLiveReply({ messages: [user], streaming: early }, { messages: [user], streaming: early }, writing)).toBe(
		writing,
	);
	expect(
		mergeLiveReply(
			{ messages: [user, answer], streaming: saved },
			{ messages: [user, answer], streaming: early },
			writing,
		),
	).toBe(writing);
	expect(
		mergeLiveReply(
			{ messages: [user, answer], streaming: saved },
			{ messages: [user], streaming: early },
			{ ...writing, runId: "r2" },
		).runId,
	).toBe("r2");
});

it("keeps live progress and other panels working when a tool listener fails", async () => {
	const { socket, close, detail } = await open();
	const report = vi.spyOn(console, "error").mockImplementation(() => {});
	const failing = subscribeToolStarts(() => {
		throw new Error("Panel unavailable");
	});
	const observe = vi.fn();
	const unsubscribe = subscribeToolStarts(observe);
	try {
		socket.onmessage?.({ data: "incomplete" });
		socket.sendEvent({ ...run, type: "stream.start" });
		socket.sendEvent({ ...run, type: "stream.tool_start", toolCall: tool });
		expect(detail().streaming.toolCalls).toEqual([tool]);
		expect(observe).toHaveBeenCalledTimes(1);
		expect(report).toHaveBeenCalledTimes(1);
	} finally {
		close();
		failing();
		unsubscribe();
		report.mockRestore();
	}
});
it.each(["write", "edit", "bash"])(
	"shows the %s target before starting and keeps completed output final",
	async (name) => {
		const { socket, detail, close } = await open();
		const events = new EventHub();
		const buffer: LiveRunBuffer = { ...run, text: "", thinking: "", lastCompletedText: "", toolCalls: new Map() };
		let updates = 0;
		events.observe((event) => {
			if (event.type === "stream.tool_preparing") updates++;
			socket.sendEvent(event);
		});
		let seq = 0;
		const send = (event: AssistantMessageEvent) => {
			const msg = chatStreamEvent({
				type: "assistant_event",
				conversationId: conversationId(1),
				runId: run.runId,
				seq: ++seq,
				event,
			});
			if (msg?.type === "assistant_event") forwardTurnEvent(msg, run.channelId, buffer, events);
		};
		try {
			socket.sendEvent({ ...run, type: "stream.start" });
			const target = name === "bash" ? { command: "node verify.mjs" } : { path: "src/index.ts" };
			const id = "tool-1";
			const block = { type: "toolCall" as const, id, name, arguments: {} };
			const partial = fauxAssistantMessage([block]);
			send({ type: "toolcall_start", contentIndex: 0, partial });
			expect(detail().streaming.toolCalls).toMatchObject([{ id, status: "preparing", arguments: {} }]);
			const call = { ...block, arguments: { ...target, content: "draft" } };
			partial.content[0] = call;
			for (let i = 0; i < 100; i++) send({ type: "toolcall_delta", contentIndex: 0, delta: "a", partial });
			if (name !== "bash") expect(detail().streaming.toolCalls[0]?.arguments).toEqual(target);
			send({ type: "toolcall_end", contentIndex: 0, toolCall: call, partial });
			expect(detail().streaming.toolCalls[0]?.arguments).toEqual(target);
			expect(updates).toBe(2);
			expect(buffer.toolCalls.get(id)?.arguments).toEqual(call.arguments);
			const started = { id, name, arguments: {}, status: "running" as const };
			const other = { ...started, id: "parallel" };
			socket.sendEvent({ ...run, type: "stream.tool_start", toolCall: other });
			socket.sendEvent({ ...run, type: "stream.tool_start", toolCall: started });
			expect(detail().streaming.toolCalls.map((row) => row.id)).toEqual([id, other.id]);
			const done = { ...started, status: "done" as const, result: "saved" };
			socket.sendEvent({ ...run, type: "stream.tool_end", toolCall: done });
			socket.sendEvent({ ...run, type: "stream.tool_progress", callId: id, name, output: "late" });
			socket.sendEvent({
				...run,
				type: "stream.tool_preparing",
				toolCall: { id, name, arguments: {}, status: "preparing" },
			});
			expect(detail().streaming.toolCalls).toEqual([done, other]);
		} finally {
			events.close();
			close();
		}
	},
);

it("streams bounded file drafts and command text before execution, without exposing other arguments", () => {
	const events = new EventHub();
	const buffer: LiveRunBuffer = { ...run, text: "", thinking: "", lastCompletedText: "", toolCalls: new Map() };
	const received: TranscriptEvent[] = [];
	type TranscriptEvent = Extract<ServerEvent, { type: "stream.tool_preparing" }>["toolCall"];
	events.observe((event) => {
		if (event.type === "stream.tool_preparing") received.push(event.toolCall);
	});
	const emit = (
		name: string,
		args: Record<string, string | number | { oldText: string; newText: string }[]>,
		end = false,
	) => {
		const toolCall = { type: "toolCall" as const, id: name, name, arguments: args };
		const partial = fauxAssistantMessage([toolCall]);
		const msg = chatStreamEvent({
			type: "assistant_event",
			conversationId: conversationId(1),
			runId: run.runId,
			seq: 1,
			event: end
				? { type: "toolcall_end", contentIndex: 0, partial, toolCall }
				: { type: "toolcall_delta", contentIndex: 0, partial, delta: "a" },
		});
		if (msg?.type === "assistant_event") forwardTurnEvent(msg, run.channelId, buffer, events);
	};
	emit("write", { path: "new.ts", content: "first lines" });
	expect(received.at(-1)?.draft?.after).toBe("first lines");
	emit("write", { path: "new.ts", content: `${"x".repeat(20000)}last line` }, true);
	expect(received.at(-1)?.draft?.after).toMatch(/last line$/);
	expect(JSON.stringify(received.at(-1)).length).toBeLessThan(3000);
	emit("edit", {
		path: "old.ts",
		edits: [
			{ oldText: "first", newText: "second" },
			{ oldText: "A", newText: "B" },
		],
	});
	expect(received.at(-1)?.draft).toEqual({ before: "A", after: "B", change: 2 });
	emit("bash", { command: "npm test", env: "do-not-show" });
	expect(received.at(-1)?.arguments).toEqual({ command: "npm test" });
	emit("read", { path: "notes.txt", offset: 10, limit: 5 });
	expect(received.at(-1)?.arguments).toEqual({ path: "notes.txt", offset: 10, limit: 5 });
	emit("plugin", { token: "do-not-show" }, true);
	expect(received.at(-1)?.arguments).toEqual({});
	expect(JSON.stringify(received)).not.toContain("do-not-show");
	expect(received).toHaveLength(6);
});

it("retains order and terminal results for every reachable pair of tool statuses", () => {
	type Call = TranscriptToolCall;
	const pending: Call["status"][] = ["preparing", "running", "waiting_approval"];
	const terminal: Call["status"][] = ["done", "error", "denied", "cancelled"];
	const queue: Call[][] = [[]];
	const visited = new Set<string>();
	for (const rows of queue) {
		const key = rows.map((row) => `${row.id}:${row.status}`).join(",");
		if (visited.has(key)) continue;
		visited.add(key);
		for (const id of ["a", "b"]) {
			const call = (status: Call["status"]): Call => ({ id, name: "bash", status, arguments: {} });
			const old = rows.find((row) => row.id === id);
			const events: Parameters<typeof updateToolRows>[1][] = [
				{ ...run, type: "stream.tool_preparing", toolCall: call("preparing") },
				{ ...run, type: "stream.tool_start", toolCall: call("running") },
				{ ...run, type: "stream.tool_progress", callId: id, name: "bash", output: "progress" },
				...terminal.map((status) => ({ ...run, type: "stream.tool_end" as const, toolCall: call(status) })),
			];
			if (old?.status === "preparing") {
				// A refresh during an approval can supply a waiting snapshot.
				queue.push(rows.map((row) => (row.id === id ? call("waiting_approval") : row)));
			}
			for (const event of events) {
				const next = updateToolRows(rows, event);
				expect(next.map((row) => row.id)).toEqual([...new Set([...rows.map((row) => row.id), id])]);
				for (const row of rows) {
					if (row.id !== id || terminal.includes(row.status)) {
						expect(next.find((value) => value.id === row.id)).toBe(row);
					}
				}
				const current = next.find((row) => row.id === id);
				if (old?.status === "waiting_approval" && event.type === "stream.tool_progress") {
					expect(current?.status).toBe("waiting_approval");
				}
				if (old && old.status !== "preparing" && event.type === "stream.tool_preparing") {
					expect(current).toBe(old);
				}
				if (event.type === "stream.tool_end" && (!old || pending.includes(old.status))) {
					expect(current).toEqual(event.toolCall);
				}
				queue.push(next);
			}
		}
	}
	const count = pending.length + terminal.length;
	expect(visited.size).toBe(1 + 2 * count + 2 * count * count);
});

it("keeps the first terminal event in host snapshots despite late output and duplicate completion", () => {
	const events = new EventHub();
	const buffer: LiveRunBuffer = { ...run, text: "", thinking: "", lastCompletedText: "", toolCalls: new Map() };
	const seen: string[] = [];
	events.observe((event) => seen.push(event.type));
	const call = { conversationId: conversationId(1), runId: run.runId, callId: "compile", name: "bash" };
	try {
		forwardTurnEvent({ ...call, type: "tool_start" }, run.channelId, buffer, events);
		forwardTurnEvent({ ...call, type: "tool_end", isError: true }, run.channelId, buffer, events);
		forwardTurnEvent(
			{ ...call, type: "tool_progress", output: "late", droppedBytes: 0, droppedLines: 0 },
			run.channelId,
			buffer,
			events,
		);
		forwardTurnEvent({ ...call, type: "tool_start" }, run.channelId, buffer, events);
		forwardTurnEvent({ ...call, type: "tool_end", isError: false }, run.channelId, buffer, events);
		expect(seen).toEqual(["stream.tool_start", "stream.tool_end"]);
		const row = buffer.toolCalls.get(call.callId);
		expect(row?.status).toBe("error");
		expect(row?.result).toBeUndefined();
	} finally {
		events.close();
	}
});
