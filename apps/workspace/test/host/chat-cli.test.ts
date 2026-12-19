import { expectPresent } from "../../../../test/expect-present.ts";
import { Readable } from "node:stream";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage, fauxProvider, fauxToolCall, getCurrentTools } from "@tome/ai";
import { it, expect, vi } from "vitest";
import { createTomeServer } from "../../src/http/http-server.js";
import { runCli } from "../../cli.js";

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
	} finally {
		input.mockRestore();
		log.mockRestore();
		process.exitCode = before;
		await host.close();
		await rm(dataDir, { recursive: true, force: true });
	}
});
