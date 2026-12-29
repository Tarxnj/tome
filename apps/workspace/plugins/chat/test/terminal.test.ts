import { ActiveWorkSchema, ChannelDetailSchema, SubagentRunSummarySchema } from "@tome/shared";
import { renderTerminal, TerminalEditor, type TerminalScreen } from "@tome/kit/terminal";
import { Create } from "typebox/value";
import { it, expect, vi } from "vitest";
import { chatTerminal } from "../server/terminal.js";
import { chatCli } from "../../../src/chat-cli.js";

it("uses the same receipt after a lost reply and a new one after acknowledgement", async () => {
	const ids: string[] = [];
	const signal = new AbortController().signal;
	const app = chatTerminal({
		initial: "",
		readOnly: true,
		async recent() {
			return [];
		},
		async load() {
			throw Error("Not found");
		},
		async stop() {
			throw Error("No chat");
		},
		async send(_id, _text, requestId) {
			ids.push(requestId);
			if (ids.length === 1) throw Error("Lost reply");
			return "chat";
		},
	});
	const small = { columns: 32, rows: 15 };
	expect((await app.read(signal)).title).toContain("Read only");
	expect((await app.read(signal, small)).status.slice(0, small.columns - 1)).toContain("/quit");
	await expect(app.submit("A", signal)).rejects.toThrow("Lost reply");
	await app.submit("A", signal);
	await app.submit("A", signal);
	expect(ids[0]).toEqual(ids[1]);
	expect(ids[2]).not.toEqual(ids[1]);
	await app.submit("/chats", signal);
	expect((await app.read(signal)).title).toContain("Recent chats");
	expect((await app.read(signal, small)).status.slice(0, small.columns - 1)).toContain("Esc");
	await expect(app.submit("Hello", signal)).rejects.toThrow("/back");
	await app.submit("/new", signal);
	await expect(app.submit("/stop", signal)).rejects.toThrow("Open a chat");
	await app.submit("/help", signal);
	expect((await app.read(signal)).lines.join(" ")).toContain("/quit");
	expect(ids).toHaveLength(3);
});

it("rejects batch options before connecting the interactive terminal", async () => {
	for (const args of [["--json"], ["--skill", "x"], ["prompt"]])
		await expect(chatCli("tui", args)).rejects.toThrow(/Use tui/);
});

it("offers only supported slash commands and leaves room for a chat ID on Tab", async () => {
	const host = { initial: "", readOnly: false, recent: vi.fn(), load: vi.fn(), send: vi.fn(), stop: vi.fn() };
	const app = chatTerminal(host);
	const signal = new AbortController().signal;
	const choices = async (prefix: string, target = app) => {
		const source = target.completions;
		return typeof source === "function" ? source(prefix, signal) : (source ?? []);
	};
	const editor = new TerminalEditor();
	editor.insert("/op");
	editor.complete(await choices(editor.text));
	expect(editor.text).toBe("/open ");
	expect(await choices("/")).not.toContain("/tasks");
	expect(await choices("/")).toContain("/help");
	expect(await choices("/", chatTerminal({ ...host, active: async () => [] }))).toContain("/tasks");
	expect(host.recent).not.toHaveBeenCalled();
	host.recent.mockResolvedValue([{ id: "chat-123" }, { id: "chat-456" }, { id: "other" }]);
	editor.insert("chat-12");
	editor.complete(await choices(editor.text));
	expect(host.recent).toHaveBeenCalledWith(signal);
	expect(editor.text).toBe("/open chat-123");
	editor.reset();
	editor.insert("/open chat-");
	host.recent.mockResolvedValue([...Array.from({ length: 100 }, (_, i) => ({ id: `chat-f${i}` })), { id: "chat-b" }]);
	editor.complete(await choices(editor.text));
	expect(editor.text).toBe("/open chat-");
	expect(host.send).not.toHaveBeenCalled();
	expect(host.load).not.toHaveBeenCalled();
	await app.submit("/help", signal);
	expect((await app.read(signal)).lines.join(" ")).toContain("Tab");
});

it("keeps a read-only terminal on its selected chat when a switch fails", async () => {
	const signal = new AbortController().signal;
	const stop = vi.fn(async () => {});
	const detail = Create(ChannelDetailSchema);
	detail.channel.id = "review";
	detail.channel.name = "Review";
	detail.channel.busy = true;
	detail.streaming.runId = "review-run";
	const app = chatTerminal({
		initial: "",
		readOnly: true,
		async recent() {
			return [detail.channel];
		},
		async load(id) {
			return { ...detail, readOnly: id === "review" };
		},
		async send() {
			throw new Error("Unexpected message");
		},
		stop,
	});
	await app.submit("/chats", signal);
	const recent = await app.read(signal);
	expect(recent.picker?.items).toEqual([{ id: "review", label: "Review", hint: "Running · review" }]);
	await recent.picker?.choose(null, signal);
	expect((await app.read(signal)).title).toContain("Read only");
	await app.submit("/chats", signal);
	await expect((await app.read(signal)).picker?.choose("writable", signal)).rejects.toThrow("read-only chat");
	await recent.picker?.choose("review", signal);
	expect((await app.read(signal)).title).toContain("Review");
	await expect(app.submit("/open   ", signal)).rejects.toThrow("Choose a chat ID");
	await app.submit("/open review", signal);
	await expect(app.submit("/stop", signal)).rejects.toThrow(/active turn/i);
	expect(stop).not.toHaveBeenCalled();
	await expect(app.submit("/open writable", signal)).rejects.toThrow("read-only chat");
	expect((await app.read(signal)).title).toContain("Review   Read only");
	detail.streaming.runId = "replacement";
	await expect(app.read(AbortSignal.abort())).rejects.toThrow();
	await app.submit("/stop", signal);
	expect(stop).toHaveBeenCalledWith("review", "review-run", signal);
	detail.streaming.runId = null;
	detail.channel.busy = false;
	await app.read(signal);
	await expect(app.submit("/stop", signal)).rejects.toThrow(/active turn/i);
	expect(stop).toHaveBeenCalledOnce();
});

it("filters same-agent chats by title and shows the selected title in the heading", async () => {
	const signal = new AbortController().signal;
	const detail = Create(ChannelDetailSchema);
	detail.channel = { ...detail.channel, id: "a", name: "tome", summary: "Budget", opening: "Draft a budget" };
	const terminal = chatTerminal({
		initial: "a",
		readOnly: false,
		async load() {
			return detail;
		},
		async recent() {
			return [detail.channel, { ...detail.channel, id: "b", summary: null, opening: "Schedule" }];
		},
		async send(id) {
			return id;
		},
		async stop() {},
	});
	expect.soft((await terminal.read(signal)).title).toContain("Budget");
	await terminal.submit("/chats", signal);
	const screen = await terminal.read(signal);
	const rows = renderTerminal(screen, { columns: 80, rows: 8 }, 0, { filter: "budget" }).join("\n");
	expect.soft(rows).toContain("Budget");
	expect(rows).not.toContain("Schedule");
	expect(screen.picker?.items.map((item) => item.label)).toEqual(["Budget", "Schedule"]);
});

it("shows complete IDs for opening active chats with the same title", async () => {
	const signal = new AbortController().signal;
	const detail = Create(ChannelDetailSchema);
	const ids = ["ch-12345678-a", "ch-12345678-b"];
	const terminal = chatTerminal({
		initial: "",
		readOnly: false,
		async active() {
			return ids.map((channelId) => ({ ...Create(ActiveWorkSchema), channelId }));
		},
		async recent() {
			return ids.map((id) => ({ ...detail.channel, id, summary: "Review" }));
		},
		async load(id) {
			return { ...detail, channel: { ...detail.channel, id, name: id } };
		},
		async send(id) {
			return id;
		},
		async stop() {},
	});
	await terminal.submit("/tasks", signal);
	for (const columns of [80, 32]) {
		const size = { columns, rows: 16 };
		const output = renderTerminal(await terminal.read(signal, size), size).join("\n");
		expect(output).toContain("Review");
		for (const id of ids) expect.soft(output).toContain(id);
	}
	await terminal.submit("/open ch-12345678-b", signal);
	expect((await terminal.read(signal)).title).toContain("ch-12345678-b");
});

it("keeps assistant blocks separate from the speaker label and formats streamed lists", async () => {
	const detail = Create(ChannelDetailSchema);
	detail.messages.push({
		id: "reply",
		role: "assistant",
		createdAt: "",
		content:
			"---\n\n~~~ts\nconst ready = true;\n~~~\n\nName | Score\n--- | ---:\nAda | 42\n\n[Guide](https://example.test/)",
	});
	detail.streaming.text = "- [x] Build\n  - [ ] Publish";
	const app = chatTerminal({
		initial: "demo",
		readOnly: false,
		load: async () => detail,
		recent: vi.fn(),
		send: vi.fn(),
		stop: vi.fn(),
	});
	const size = { columns: 50, rows: 30 };
	const screen = await app.read(new AbortController().signal, size);
	const text = renderTerminal(screen, size).join("\n");
	expect(text).toContain("tome\n────────");
	expect(text).toContain("  const ready = true;");
	expect(text).toMatch(/Ada +42/);
	expect(text).toContain("Guide (https://example.test/)");
	expect(text).toContain("• [x] Build\n  • [ ] Publish");
	expect(text).not.toContain("\x1b");
});

it("shows tool progress and gives waiting subagents priority over active streaming", async () => {
	const signal = new AbortController().signal;
	const detail = Create(ChannelDetailSchema);
	detail.messages.push(
		{ id: "ask", role: "user", content: "Review", createdAt: "" },
		{
			id: "reply",
			role: "assistant",
			content: "**Checking**",
			createdAt: "",
			toolCalls: [{ id: "r", name: "read", arguments: { path: "app.ts" }, status: "done" }],
		},
	);
	detail.streaming = {
		active: true,
		runId: "one",
		text: "Testing",
		thinking: "",
		thinkingActive: true,
		toolCalls: [{ id: "b", name: "bash", arguments: { command: "npm test" }, status: "running" }],
	};
	const terminal = chatTerminal({
		initial: "review",
		readOnly: false,
		async load() {
			return detail;
		},
		async recent() {
			return [];
		},
		async send(id) {
			return id;
		},
		async stop() {
			throw new Error("Unexpected stop");
		},
	});
	const rendered = (screen: TerminalScreen) =>
		renderTerminal(screen, { columns: 100, rows: 50 }).slice(1, -1).filter(Boolean);
	const working = await terminal.read(signal);
	expect(rendered(working)).toEqual([
		"You   Review",
		"tome   Checking",
		"  read  done  app.ts",
		"tome   Testing",
		"  bash  running  npm test",
	]);
	expect(working.status).toContain("Thinking");
	detail.streaming.toolCalls.push({ id: "r", name: "read", arguments: { path: "new.ts" }, status: "preparing" });
	expect(rendered(await terminal.read(signal)).filter((line) => line.startsWith("  "))).toEqual([
		"  read  done  app.ts",
		"  bash  running  npm test",
		"  read  preparing  new.ts",
	]);
	detail.messages.push(
		{ id: "again", role: "user", content: "Repeat", createdAt: "" },
		{
			id: "later",
			role: "assistant",
			content: "",
			createdAt: "",
			toolCalls: [
				{ id: "r", name: "read", arguments: { path: "new.ts" }, status: "running" },
				{ id: "b", name: "bash", arguments: { command: "npm test" }, status: "error" },
			],
		},
	);
	detail.streaming.text = "";
	detail.streaming.thinkingActive = false;
	detail.streaming.toolCalls[1] = {
		id: "r",
		name: "read",
		arguments: { path: "new.ts" },
		status: "running",
		parked: "wait",
	};
	expect(rendered(await terminal.read(signal)).filter((line) => line.startsWith("  "))).toEqual([
		"  read  done  app.ts",
		"  bash  error  npm test",
		"  read  waiting  new.ts",
	]);
	expect((await terminal.read(signal)).status).toContain("Working");
	detail.subagents.push({ ...Create(SubagentRunSummarySchema), role: "Reviewer", status: "waiting_approval" });
	const waiting = await terminal.read(signal);
	expect(rendered(waiting).at(-1)).toContain("Reviewer   waiting_approval");
	expect(waiting.status).toContain("Approval needed");
});
