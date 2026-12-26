import { expectPresent } from "../../../../test/expect-present.ts";
import { Readable } from "node:stream";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { configureAgent, conversationId, defineExtension, defineTool } from "@tome/agent";
import { fauxAssistantMessage, fauxProvider, fauxText, fauxThinking, fauxToolCall, getCurrentTools } from "@tome/ai";
import { Type } from "typebox";
import { it, expect, vi } from "vitest";
import { launchTerminal } from "@tome/spine/terminal";
import { createTomeServer } from "../../src/http/http-server.js";
import { runCli } from "../../cli.js";
import { startServer } from "./fixtures/test-server.js";

it("uses the live host for terminal messages, limited tools, and decisions", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "agent-terminal-"));
	const host = await createTomeServer({ dataDir, port: 0, webDistDir: null });
	const log = vi.spyOn(console, "log").mockImplementation(() => {});
	const before = process.exitCode;
	const run = async (...args: string[]) => {
		log.mockClear();
		await runCli([...args, "--json", "--port", String(host.port)]);
		return JSON.parse(log.mock.calls.at(-1)?.[0]);
	};
	try {
		expect(await run("status")).toMatchObject({ ok: true, service: "tome", port: host.port });
		await expect(run("restart")).rejects.toThrow(/managed/i);
		const fake = fauxProvider();
		host.auth.models.setProvider(fake.provider);
		const m = fake.getModel();
		await host.db.updateSettings({ askFirst: true, defaultProvider: m.provider, defaultModel: m.id });
		let offered: string[] = [];
		fake.setResponses([
			(ctx) => {
				offered = getCurrentTools(ctx.messages).map((tool) => tool.name);
				return fauxAssistantMessage("First reply");
			},
		]);
		const reviewer = await host.db.createProject({ name: "Reviewer" });
		expect(await run("agents")).toContainEqual(expect.objectContaining({ id: reviewer.id }));
		const limited = await run("run", "--agent", reviewer.id, "--read-only", "Inspect the project");
		expect((await host.db.getChannel(limited.channelId))?.agentId).toBe(reviewer.id);
		expect(offered).toContain("read");
		expect(offered).not.toContain("bash");
		expect(offered).not.toContain("write");
		expect(offered).not.toContain("codemode");
		expect(limited.content).toBe("First reply");
		const forked = await run("fork", limited.channelId);
		expect((await run("show", forked.id)).readOnly).toBe(true);
		const later = ["inbox", forked.id, "--id", "review"];
		expect(await run(...later, "--at", "2099-02-03T04:00Z", "--every", "60", "Review changes")).toMatchObject({
			status: "queued",
			everyMinutes: 60,
		});
		expect(await run("inbox", forked.id)).toHaveLength(1);
		expect((await run(...later)).content).toBe("Review changes");
		expect((await run(...later, "--cancel")).status).toBe("cancelled");
		await expect(run(...later, "--at", "bad", "Review changes")).rejects.toThrow(/time/i);
		await expect(run("inbox", forked.id, "--cancel")).rejects.toThrow(/ID/);
		expect(
			(await run("tools")).agents.find((agent: { id: string }) => agent.id === "agent-tome").available,
		).toContain("bash");
		for (const command of ["agents", "chats", "skills"]) expect(Array.isArray(await run(command))).toBe(true);
		expect((await host.runtime.getChannelDetail(limited.channelId))?.readOnly).toBe(true);
		await expect(run("run", "--skill", "nonexistent", "Don't send")).rejects.toThrow(/skill/i);
		fake.setResponses([fauxAssistantMessage("Follow up")]);
		expect((await run("run", "--chat", limited.channelId, "Then what?")).content).toBe("Follow up");
		fake.setResponses([
			fauxAssistantMessage([fauxToolCall("write", { path: "hello.txt", content: "Hi" }, { id: "cli-write" })], {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage("Declined."),
		]);
		const waiting = await run("run", "Write a note");
		expect(process.exitCode).toBe(2);
		expect(waiting.status).toBe("approval");
		expect((await run("wait", waiting.channelId)).status).toBe("approval");
		expect(process.exitCode).toBe(2);
		await expect(run("run", "--chat", waiting.channelId, "Next")).rejects.toThrow(/busy|waiting/i);
		const blocked = await run("show", waiting.channelId);
		expect(blocked.channel.lastMessage).not.toBe("Next");
		expect(blocked.messages.some((message: { content: string }) => message.content === "Next")).toBe(false);
		const pending = await run("approvals");
		expect(pending[0].channelId).toBe(waiting.channelId);
		await run("deny", pending[0].id);
		expect((await run("wait", waiting.channelId)).content).toBe("Declined.");
		expect(process.exitCode).toBe(0);

		const { promise: completed, resolve: finish } = Promise.withResolvers<void>();
		fake.setResponses([
			async () => {
				await completed;
				return fauxAssistantMessage("Still here.");
			},
		]);
		const delayed = await run("run", "--timeout", "0.01", "Long task").finally(finish);
		expect(delayed.status).toBe("running");
		expect(process.exitCode).toBe(3);
		expect((await run("wait", delayed.channelId)).content).toBe("Still here.");
		expect(process.exitCode).toBe(0);
	} finally {
		process.exitCode = before;
		log.mockRestore();
		await host.close();
		await rm(dataDir, { recursive: true, force: true });
	}
});

it("prints the same completed text in chat, run, wait and the saved transcript", async () => {
	const { server: host, faux } = await startServer();
	const before = process.exitCode;
	const log = vi.spyOn(console, "log").mockImplementation(() => {});
	const input = vi.spyOn(process, "stdin", "get");
	const run = async (...args: string[]) => {
		log.mockClear();
		await runCli([...args, "--json", "--port", String(host.port)]);
		expect(process.exitCode).toBe(0);
		return JSON.parse(expectPresent(log.mock.calls.at(-1))[0]);
	};
	try {
		faux.setResponses([
			fauxAssistantMessage([fauxText("  Fri"), fauxThinking("private"), fauxText("day\n at 5.  ")]),
			fauxAssistantMessage(" \n "),
			fauxAssistantMessage([]),
		]);
		const chat = await host.runtime.createChannel({ agentId: "agent-tome" });
		input.mockReturnValue(Readable.from(["/quit\n"]) as typeof process.stdin);
		for (const [command, content] of [
			["chat", "Friday\n at 5."],
			["run", ""],
			["run", ""],
		] as const) {
			const sent = await run(command, "--chat", chat.id, "When?");
			const waited = await run("wait", chat.id);
			const saved = await run("show", chat.id);
			expect.soft(sent).toEqual({ channelId: chat.id, status: "done", content });
			expect.soft(waited).toEqual({ channelId: chat.id, status: "done", content });
			expect.soft(saved.messages.at(-1)).toMatchObject({ role: "assistant", content });
		}
	} finally {
		input.mockRestore();
		log.mockRestore();
		process.exitCode = before;
	}
});

it("wait returns the assistant text when the tool ends the run, but rejects a turn limit", async () => {
	const report = defineTool({
		name: "submit_report",
		description: "Save a report.",
		parameters: Type.Object({ final: Type.Boolean() }),
		async execute({ final }) {
			return { output: [fauxText("Saved")], control: { terminate: final } };
		},
	});
	const { server, faux } = await startServer(false, {
		extensions: [defineExtension({ name: "reports", tools: [report] })],
	});
	await server.db.updateAgent("agent-tome", { enabledTools: [report.name] });
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
	await configureAgent(server.runtime.store, conversationId(chat.runtimeConversationId), { maxTurns: 1 });
	const before = process.exitCode;
	const log = vi.spyOn(console, "log").mockImplementation(() => {});
	const run = async (...args: string[]) => {
		log.mockClear();
		await runCli([...args, "--json", "--port", String(server.port)]);
		return JSON.parse(expectPresent(log.mock.calls.at(-1))[0]);
	};
	try {
		for (const [final, content] of [
			[true, "Submitted."],
			[true, ""],
			[false, "Draft."],
		] as const) {
			faux.setResponses([
				fauxAssistantMessage([fauxText(content), fauxToolCall(report.name, { final })], { stopReason: "toolUse" }),
			]);
			const sent = await run("run", "--chat", chat.id, "Save a report.");
			const saved = await server.runtime.getChannelDetail(chat.id);
			expect(saved?.messages.at(-1)?.toolCalls).toMatchObject([{ status: "done", result: "Saved" }]);
			expect(sent).toMatchObject(
				final ? { status: "done", content } : { status: "error", content: expect.stringMatching(/turn limit/) },
			);
			const waited = await run("wait", chat.id);
			expect.soft(waited).toMatchObject(final ? sent : { status: "error" });
			expect.soft(process.exitCode).toBe(final ? 0 : 1);
		}
	} finally {
		log.mockRestore();
		process.exitCode = before;
	}
});

it.each(["between polls", "during a poll"] as const)(
	"honors the reply deadline %s and leaves the host running",
	async (phase) => {
		const before = process.exitCode;
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		const poll = vi.fn();
		const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, options) => {
			const path = new URL(String(input)).pathname;
			if (path === "/") return new Response(null, { headers: { "Set-Cookie": "tome_app_session=cli-test" } });
			if (path === "/api/channels" && options?.method === "POST")
				return Response.json({ channel: { id: "timed" }, submissionId: 42 });
			if (path !== "/api/channels/timed/submissions/42" || options?.method !== "GET")
				throw new Error(`Unexpected request to ${path}`);
			poll();
			if (phase === "during a poll") {
				const signal = options.signal;
				await new Promise<void>((resolve, reject) => {
					const timer = setTimeout(resolve, 400);
					signal?.addEventListener(
						"abort",
						() => {
							clearTimeout(timer);
							reject(signal.reason);
						},
						{ once: true },
					);
				});
			} else if (poll.mock.calls.length === 1) {
				return Response.json({ status: "running" });
			}
			return Response.json({ status: "done", content: "After the deadline." });
		});
		try {
			await runCli(["run", "--json", "--timeout", "0.05", "Read this"]);
			expect(process.exitCode).toBe(3);
			expect(JSON.parse(expectPresent(log.mock.calls.at(-1))[0])).toEqual({ channelId: "timed", status: "running" });
			expect(poll).toHaveBeenCalledTimes(1);
		} finally {
			process.exitCode = before;
			transport.mockRestore();
			log.mockRestore();
		}
	},
);

it("uses the same conversation from a real terminal and keeps local actions away from the provider", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "agent-pipe-"));
	const host = await createTomeServer({ dataDir, port: 0, webDistDir: null, disabledExtensions: ["shell"] });
	try {
		const fake = fauxProvider();
		host.auth.models.setProvider(fake.provider);
		const m = fake.getModel();
		await host.db.updateSettings({ defaultProvider: m.provider, defaultModel: m.id });
		await host.db.skills.upsert({
			slug: "outline",
			title: "Outline",
			summary: "",
			agentIds: [],
			instructions: "Use bullets",
		});
		const calls: string[] = [];
		fake.setResponses(
			["First", "Second"].map((reply) => (ctx) => {
				calls.push(JSON.stringify(ctx.messages));
				return fauxAssistantMessage(reply);
			}),
		);
		const cli = fileURLToPath(new URL("../../cli.ts", import.meta.url));
		const interactive = await new Promise<string>((resolve, reject) => {
			const terminal = execFile(
				process.execPath,
				["--import", "tsx", cli, "tui", "--port", String(host.port)],
				{ timeout: 20000 },
				(error, _output, stderr) =>
					error ? resolve(stderr) : reject(new Error("The full-screen interface accepted piped input.")),
			);
			terminal.stdin?.end("Do not send to a model\n");
		});
		expect(interactive).toMatch(/interactive terminal/);
		expect(calls).toEqual([]);
		const stdout = await new Promise<string>((resolve, reject) => {
			const child = execFile(
				process.execPath,
				["--import", "tsx", cli, "chat", "--port", String(host.port), "--json"],
				{ timeout: 20_000 },
				(err, out) => (err ? reject(err) : resolve(out)),
			);
			child.stdin?.end("/help\n/tools\nHello\n/status\n/outline release notes\n/QUIT\n");
		});
		const lines = stdout
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line));
		expect(lines).toHaveLength(5);
		expect(lines[0].commands).toContain("/status");
		expect(lines[1].disabledExtensions).toEqual(["shell"]);
		expect(lines[1].agents[0].available).not.toContain("bash");
		expect(lines[2].content).toBe("First");
		expect(lines[3].channelId).toBe(lines[2].channelId);
		expect(lines[4]).toMatchObject({ channelId: lines[2].channelId, content: "Second" });
		expect(calls).toHaveLength(2);
		expect(calls[1]).toContain("Use bullets");
		expect(calls[1]).toContain("release notes");
	} finally {
		await host.close();
		await rm(dataDir, { recursive: true, force: true });
	}
});

it.each([
	["run", "", "--skill", "  "],
	["run", "--chat", "one", "--read-only", "message"],
	["show", "--agent", "id", "one"],
	["run", "--agent", "agent-one", "--agent", "agent-two", "hello"],
	["run", "--agent", "agent-one", "--chat", "chat-one", "hello"],
	["run", "--timeout", "-1", "question"],
	["run", "--port", "0", "question"],
	["run", "--at", "2099-03-03", "question"],
	["fork", ""],
	["approve", "first", "second"],
	["chats", "unexpected"],
	["run"],
])("rejects ambiguous terminal arguments before contacting a host (%s)", async (...args: string[]) => {
	await expect(runCli(args)).rejects.toThrow(/supply|unexpected|only|require|timeout|port/i);
});

it("inspects and forks an existing read-only conversation through interactive commands", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "agent-console-"));
	const host = await createTomeServer({ dataDir, port: 0, webDistDir: null });
	const log = vi.spyOn(console, "log").mockImplementation(() => {});
	const input = vi.spyOn(process, "stdin", "get");
	const before = process.exitCode;
	try {
		const fake = fauxProvider();
		host.auth.models.setProvider(fake.provider);
		const m = fake.getModel();
		await host.db.updateSettings({ defaultProvider: m.provider, defaultModel: m.id });
		const chat = await host.runtime.createChannel({ agentId: "agent-tome", readOnly: true });
		const cli = (...args: string[]) => runCli(["chat", "--json", "--port", String(host.port), ...args]);
		await cli("/quit");
		await expect(cli("/status extra")).rejects.toThrow("/status takes no arguments");
		input.mockReturnValue(Readable.from(["/status\n/help\n/tools\n/quit\n"]) as typeof process.stdin);
		await cli();
		expect(JSON.parse(expectPresent(log.mock.calls[0])[0])).toMatchObject({ status: "No conversation yet." });
		expect(JSON.parse(expectPresent(log.mock.calls[1])[0]).commands).toContain("/fork");
		log.mockClear();
		fake.setResponses([fauxAssistantMessage("Summary"), fauxAssistantMessage("Follow-up")]);
		input.mockReturnValue(Readable.from(["/status\n/fork\n/status\nNext\n/quit\n"]) as typeof process.stdin);
		await cli("--chat", chat.id, "Read");
		const [first, original, branch, status, last] = log.mock.calls.map(([text]) => JSON.parse(text));
		expect(first.content).toBe("Summary");
		expect(original).toMatchObject({ channelId: chat.id, readOnly: true });
		expect(branch.channelId).not.toBe(chat.id);
		expect(status).toMatchObject({ channelId: branch.channelId, readOnly: true });
		expect(last).toMatchObject({ channelId: branch.channelId, content: "Follow-up" });
		input.mockReturnValue(
			Readable.from(["/compact\n/compact Preserve launch dates.\n/quit\n"]) as typeof process.stdin,
		);
		await cli("--chat", branch.channelId);
		expect(JSON.parse(expectPresent(log.mock.calls.at(-2))[0]).status).toBe("skipped");
		expect(JSON.parse(expectPresent(log.mock.calls.at(-1))[0]).status).toBe("skipped");
		const compact = vi.spyOn(host.runtime, "compactChannel").mockImplementationOnce(async () => {
			await new Promise((resolve) => setTimeout(resolve, 450));
			return { status: "skipped" };
		});
		try {
			input.mockReturnValue(Readable.from(["/quit\n"]) as typeof process.stdin);
			await cli("--chat", branch.channelId, "--timeout", "0.15", "/compact Keep dates");
			expect(compact).toHaveBeenCalledWith(branch.channelId, "Keep dates");
			expect(process.exitCode).toBe(3);
			expect(JSON.parse(expectPresent(log.mock.calls.at(-1))[0])).toMatchObject({ status: "timeout" });
			const failed = { status: "failed", error: "Summary unavailable" } as const;
			compact.mockResolvedValue(failed);
			for (const args of [
				["compact", branch.channelId],
				["chat", "--chat", branch.channelId, "/compact"],
			]) {
				input.mockReturnValue(Readable.from(["/status\n/quit\n"]) as typeof process.stdin);
				await runCli([...args, "--port", String(host.port), "--json"]);
				expect.soft(process.exitCode).toBe(1);
				expect.soft(JSON.parse(expectPresent(log.mock.calls.at(-1))[0])).toEqual(failed);
			}
		} finally {
			compact.mockRestore();
		}
	} finally {
		input.mockRestore();
		log.mockRestore();
		process.exitCode = before;
		await host.close();
		await rm(dataDir, { recursive: true, force: true });
	}
});

vi.mock("@tome/spine/terminal", async (original) => ({
	...(await original<typeof import("@tome/spine/terminal")>()),
	launchTerminal: vi.fn(),
}));

it("uses the host for interactive approval status and stops the selected chat without approving the write", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "agent-tui-"));
	const host = await createTomeServer({ dataDir, port: 0, webDistDir: null });
	const before = process.exitCode;
	try {
		const fake = fauxProvider();
		host.auth.models.setProvider(fake.provider);
		const m = fake.getModel();
		await host.db.updateSettings({ askFirst: true, defaultProvider: m.provider, defaultModel: m.id });
		fake.setResponses([
			fauxAssistantMessage(
				[fauxToolCall("write", { path: "pending.txt", content: "unsaved" }, { id: "tui-write" })],
				{ stopReason: "toolUse" },
			),
		]);
		vi.mocked(launchTerminal).mockImplementationOnce(async (app) => {
			const signal = new AbortController().signal;
			await app.submit("Create pending.txt", signal);
			await vi.waitFor(async () => expect((await app.read(signal)).status).toContain("Approval needed"), {
				timeout: 5000,
			});
			await app.submit("/chats", signal);
			const item = expectPresent((await app.read(signal)).picker?.items[0]);
			expect.soft(item.label).toBe("Create pending.txt");
			await app.submit("/tasks", signal);
			const tasks = await app.read(signal, { columns: 88, rows: 20 });
			expect(tasks.lines.join("\n")).toContain("approval");
			expect.soft(tasks.lines.join("\n")).toContain("Create pending.txt");
			await app.submit("/help", signal);
			expect((await app.read(signal, { columns: 80, rows: 24 })).lines.join("\n")).toContain("/tasks");
			await app.submit("/back", signal);
			const initial = expectPresent(await host.runtime.currentRunId(item.id));
			await host.runtime.stopChannel(item.id);
			await vi.waitFor(async () => expect(await host.runtime.currentRunId(item.id)).toBeUndefined(), {
				timeout: 5000,
			});
			fake.setResponses([
				fauxAssistantMessage([fauxToolCall("write", { path: "next.txt", content: "pending" }, { id: "second" })], {
					stopReason: "toolUse",
				}),
			]);
			await host.runtime.sendMessage(item.id, { content: "Create next.txt" });
			await vi.waitFor(
				async () => expect((await host.runtime.getChannelDetail(item.id))?.pendingApprovals.length).toBe(1),
				{ timeout: 5000 },
			);
			const next = expectPresent(await host.runtime.currentRunId(item.id));
			expect(next).not.toBe(initial);
			await app.submit("/stop", signal);
			expect.soft(await host.runtime.currentRunId(item.id)).toBe(next);
			expect.soft((await app.read(signal)).status).toContain("Approval needed");
			await app.submit("/stop", signal);
			await vi.waitFor(async () => expect((await app.read(signal)).status).toContain("/new"), { timeout: 5000 });
		});
		await runCli(["tui", "--port", String(host.port)]);
		expect(launchTerminal).toHaveBeenCalledOnce();
		const owner = expectPresent(await host.db.getAgent("agent-tome"));
		await expect(stat(join(owner.workspaceDir, "pending.txt"))).rejects.toMatchObject({ code: "ENOENT" });
	} finally {
		process.exitCode = before;
		await host.close();
		await rm(dataDir, { recursive: true, force: true });
	}
});

it("reports the exact child waiting for approval and prints a plain reply after it finishes", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "agent-child-"));
	const host = await createTomeServer({ dataDir, port: 0, webDistDir: null });
	const log = vi.spyOn(console, "log").mockImplementation(() => {});
	const before = process.exitCode;
	try {
		const fake = fauxProvider();
		host.auth.models.setProvider(fake.provider);
		const m = fake.getModel();
		await host.db.updateSettings({ defaultProvider: m.provider, defaultModel: m.id });
		const agentId = "agent-tome";
		const parent = await host.runtime.createChannel({ agentId });
		const child = await host.runtime.createChannel({ agentId });
		const run = await host.db.createSubagent({
			parentChannelId: parent.id,
			childChannelId: child.id,
			parentAgentId: agentId,
			targetAgentId: agentId,
			kind: "subagent",
			role: "review",
			task: "Review output",
			readOnly: true,
		});
		await host.db.updateSubagent(run.id, { status: "waiting_approval" });
		const port = ["--port", String(host.port)];
		await runCli(["wait", parent.id, "--json", ...port]);
		expect(process.exitCode).toBe(2);
		expect(JSON.parse(expectPresent(log.mock.calls.at(-1))[0])).toMatchObject({
			channelId: parent.id,
			status: "approval",
			waiting: [child.id],
			approvals: [],
		});
		await host.db.updateSubagent(run.id, { status: "completed" });
		fake.setResponses([fauxAssistantMessage("Review complete.")]);
		await runCli(["run", "--chat", parent.id, "Confirm", ...port]);
		expect(log).toHaveBeenLastCalledWith("Review complete.");
		expect(process.exitCode).toBe(0);
		await host.close();
		await expect(runCli(["status", ...port])).rejects.toThrow(/Start the tome host/);
	} finally {
		log.mockRestore();
		process.exitCode = before;
		await host.close();
		await rm(dataDir, { recursive: true, force: true });
	}
});
