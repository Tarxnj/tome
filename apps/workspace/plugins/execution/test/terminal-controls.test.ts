import { expectPresent } from "../../../../../test/expect-present.ts";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { TerminalSessions } from "@tome/environments/node";
import { expect, it, vi } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";
import { startServer, waitFor } from "../../../test/host/fixtures/test-server.js";
import { chatTerminals, hasNamedTerminals } from "../server/terminals.js";

const supported = process.platform !== "win32" && hasNamedTerminals();
const tmux = spawnSync("tmux", ["-V"]).status === 0;
const call = (id: string, args: Parameters<typeof fauxToolCall>[1]) =>
	fauxAssistantMessage([fauxToolCall("terminal", args, { id })]);

async function fixture(forceService = false) {
	const { server, dataDir, faux } = await startServer();
	const agentId = "agent-tome";
	await server.db.updateAgent(agentId, { enabledTools: ["terminal"] });
	const chat = await server.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const { defaultWorkspaceDir } = await server.db.getSettings();
	const service = forceService
		? new TerminalSessions({ scope: "fixture", cwd: dataDir, directory: join(dataDir, "terminal-service") })
		: undefined;
	await service?.open("keepalive");
	const session = chatTerminals(dataDir, chat.id, defaultWorkspaceDir);
	let active = server;
	const restart = async () => {
		await active.close();
		active = await createTomeServer({ dataDir, port: 0, webDistDir: null });
		active.auth.models.setProvider(faux.provider);
	};
	const exchange = async (...calls: ReturnType<typeof call>[]) => {
		faux.setResponses([...calls, fauxAssistantMessage("Finished")]);
		await active.runtime.sendMessage(chat.id, { content: "Check this terminal." });
		await waitFor(async () => !(await active.runtime.isChannelRunning(chat.id)) || undefined);
		const detail = await active.runtime.getChannelDetail(chat.id);
		return new Map(
			detail?.messages.flatMap((message) => message.toolCalls ?? []).map((call) => [call.id, call.result]),
		);
	};
	const close = async () => {
		try {
			for (const name of await session.list()) await session.close(name);
		} finally {
			if (active !== server) await active.close();
			await service?.close("keepalive");
		}
	};
	return { server, chat, session, exchange, close, restart };
}

it.skipIf(!supported)(
	"reads only new output across turns and waits for text without consuming a screen capture",
	async () => {
		const { exchange, close, restart } = await fixture();
		try {
			const initial = await exchange(
				call("opened", { action: "open", command: "printf 'ONE_%s\\n' now", pattern: "ONE_now" }),
				call("again", { action: "read" }),
			);
			expect(initial.get("opened")).toContain("ONE_now");
			expect(initial.get("again")).not.toContain("ONE_now");
			await restart();
			const later = await exchange(
				call("start", { action: "send", command: "printf 'TWO_%s\\n' now" }),
				call("capture", { action: "capture" }),
				call("wait-text", { action: "wait", pattern: "TWO_now", timeoutMs: 2000 }),
				call("timeout", { action: "wait", pattern: "not arriving", timeoutMs: 50 }),
			);
			expect(later.get("capture")).toContain("ONE_now");
			expect(later.get("wait-text")).toContain("TWO_now");
			expect(later.get("wait-text")).not.toContain("ONE_now");
			expect(later.get("timeout")).toMatch(/timed out/i);
		} finally {
			await close();
		}
	},
);

it.skipIf(!supported).each(tmux ? [true, false] : [true])(
	"waits for fresh command output and ignores an earlier match and input echo (service %s)",
	async (forceService) => {
		const { session, exchange, close } = await fixture(forceService);
		try {
			await session.open("main");
			await session.send("main", "printf 'CHECK_%s\\n' ok", "Enter");
			await expect.poll(() => session.read("main")).toContain("CHECK_ok");
			const results = await exchange(
				call("command", {
					action: "send",
					command: "sleep 0.5; echo CHECK_ok",
					pattern: "CHECK_ok",
					timeoutMs: 120,
				}),
				call("fresh", { action: "wait", pattern: "CHECK_ok", timeoutMs: 2000 }),
			);
			expect(results.get("command")).toMatch(/timed out/i);
			expect(results.get("fresh")).toContain("CHECK_ok");
			expect(results.get("fresh")).not.toMatch(/timed out/i);
		} finally {
			await close();
		}
	},
);

it.skipIf(!supported).each(tmux ? [true, false] : [true])(
	"matches a program response that includes the interactive input after its echo (service %s)",
	async (forceService) => {
		const { exchange, close } = await fixture(forceService);
		try {
			const results = await exchange(
				call("prompt", {
					action: "open",
					command: `printf 'ASK_%s\\n' ready; read -r answer; printf 'COLOR_%s\\n' "$answer"`,
					pattern: "ASK_ready",
				}),
				call("answer", { action: "send", text: "blue", key: "Enter", pattern: "COLOR_blue", timeoutMs: 2000 }),
			);
			expect(results.get("answer")).toContain("COLOR_blue");
			expect(results.get("answer")).not.toMatch(/timed out/i);
		} finally {
			await close();
		}
	},
);

it("rejects a terminal action if the owner disables it while loading approval rules", async () => {
	const { server, faux } = await startServer();
	const agentId = "agent-tome";
	await server.db.updateAgent(agentId, { enabledTools: ["terminal"] });
	const chat = await server.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const rules = server.db.approvals.listRules.bind(server.db.approvals);
	vi.spyOn(server.db.approvals, "listRules").mockImplementationOnce(async () => {
		await server.db.changeTools(agentId, { terminal: false });
		return rules();
	});
	faux.setResponses([call("disabled", { action: "list" }), fauxAssistantMessage("Finished")]);
	await server.runtime.sendMessage(chat.id, { content: "List terminals" });
	await waitFor(async () => !(await server.runtime.isChannelRunning(chat.id)) || undefined);
	const { messages } = expectPresent(await server.runtime.getChannelDetail(chat.id));
	expect(messages.flatMap((m) => m.toolCalls ?? []).find((c) => c.id === "disabled")?.result).toMatch(/disabled/);
});

it("directs Windows users to close a job when line input cannot interrupt it", async () => {
	const { exchange, close } = await fixture();
	const platform = expectPresent(Object.getOwnPropertyDescriptor(process, "platform"));
	try {
		Object.defineProperty(process, "platform", { ...platform, value: "win32" });
		const outputs = await exchange(call("interrupt", { action: "interrupt" }));
		expect(outputs.get("interrupt")).toContain("Use close");
	} finally {
		Object.defineProperty(process, "platform", platform);
		await close();
	}
});

it.skipIf(!supported).each(tmux ? [true, false] : [true])(
	"reports a foreground job, interrupts it and waits for the shell (service %s)",
	async (forceService) => {
		const { exchange, close } = await fixture(forceService);
		try {
			const results = await exchange(
				call("start", {
					action: "open",
					// The job itself must announce readiness after taking the foreground.
					command: `python3 -c 'import time; print("JOB_%s" % "started", flush=True); time.sleep(30)'`,
					pattern: "JOB_started",
				}),
				call("busy", { action: "status" }),
				call("stop", { action: "interrupt" }),
				call("shell", { action: "wait", waitFor: "shell", timeoutMs: 2000 }),
				call("ready", { action: "status" }),
				call("run", {
					action: "send",
					command: "sleep 0.3; printf 'AFTER_%s\\n' job",
					waitFor: "shell",
					timeoutMs: 2000,
				}),
				call("close", { action: "close" }),
				call("done", { action: "status" }),
			);
			expect(results.get("start")).toContain("JOB_started");
			expect(results.get("busy")).toMatch(/foreground program/i);
			expect(results.get("shell")).toMatch(/shell/i);
			expect(results.get("ready")).toMatch(/shell/i);
			expect(results.get("run")).toContain("AFTER_job");
			expect(results.get("run")).not.toMatch(/timed out/i);
			expect(results.get("done")).toMatch(/stopped|not running/i);
		} finally {
			await close();
		}
	},
);

function screen(text: string, foreground: "shell" | "program" = "shell") {
	return {
		cursor: { instance: "shell", offset: text.length, digest: text },
		skipped: 0,
		reset: false,
		foreground,
		columns: 110,
		rows: 32,
		text,
	};
}

const command = "sleep 1; echo ready";
const echo = screen(command);
const running = screen(command, "program");
const barePrompt = screen("$");
const promptEcho = screen(`$ ${command}`);
const result = screen(`${command}\nready\n$`);

it.skipIf(!supported).each([
	["an input echo before the program starts", [echo, echo, echo, running], result],
	["a prompt before the input echo", [barePrompt, barePrompt, promptEcho, promptEcho, running], result],
	["a partly echoed command", [screen("sleep"), screen("sleep"), echo, running], result],
	["a shell status before the last output arrives", [running, echo], result],
	["a prompt with input echo disabled", [barePrompt, barePrompt], screen("\nready\n$")],
] as const)("waits past %s", async (_, samples, settled) => {
	const { exchange, close } = await fixture();
	const send = vi.spyOn(TerminalSessions.prototype, "send").mockResolvedValue(undefined);
	const observe = vi.spyOn(TerminalSessions.prototype, "observe").mockResolvedValueOnce(screen(""));
	for (const sample of samples) observe.mockResolvedValueOnce(sample);
	observe.mockResolvedValue(settled);
	try {
		const results = await exchange(call("run", { action: "send", command, waitFor: "shell" }));
		expect(results.get("run")).toContain("\nready\n");
		expect(send).toHaveBeenCalledOnce();
		expect(results.get("run")).not.toMatch(/timed out/i);
	} finally {
		observe.mockRestore();
		send.mockRestore();
		await close();
	}
});

it.skipIf(!supported)("matches text before a repeated input when the program disables echo", async () => {
	const { exchange, close } = await fixture();
	const send = vi.spyOn(TerminalSessions.prototype, "send").mockResolvedValue(undefined);
	const observe = vi
		.spyOn(TerminalSessions.prototype, "observe")
		.mockResolvedValueOnce(screen("", "program"))
		.mockResolvedValue(screen("Received: blue", "program"));
	try {
		const results = await exchange(
			call("answer", { action: "send", text: "blue", key: "Enter", pattern: "Received:", timeoutMs: 500 }),
		);
		expect(results.get("answer")).toBe("Received: blue");
	} finally {
		observe.mockRestore();
		send.mockRestore();
		await close();
	}
});

it.skipIf(!supported)("waits for stable output when the shell rewrites a line at the same offset", async () => {
	const { exchange, close } = await fixture();
	const observe = vi
		.spyOn(TerminalSessions.prototype, "observe")
		.mockResolvedValueOnce(screen("25%"))
		.mockResolvedValueOnce(screen("50%"))
		.mockResolvedValue(screen("OK!"));
	try {
		const results = await exchange(call("stable", { action: "wait", waitFor: "shell", timeoutMs: 5000 }));
		expect(results.get("stable")).toContain("OK!");
		expect(results.get("stable")).not.toMatch(/timed out/i);
		expect(observe).toHaveBeenCalledTimes(4);
	} finally {
		observe.mockRestore();
		await close();
	}
});

it.skipIf(!supported)("rejects invalid waits before opening or typing into a shell", async () => {
	const { session, exchange, close } = await fixture();
	try {
		const results = await exchange(
			call("time", { action: "open", command: "pwd", waitFor: "output", timeoutMs: 30001 }),
			call("conflict", { action: "open", key: "Enter", command: "pwd" }),
			call("wait", { action: "open", pattern: "done", waitFor: "output" }),
			call("invalid-wait", { action: "interrupt", pattern: "done" }),
		);
		expect(results.get("time")).toMatch(/timeoutMs|30000/);
		expect(results.get("conflict")).toMatch(/command or interactive input/);
		expect(results.get("wait")).toMatch(/pattern or waitFor/);
		expect(results.get("invalid-wait")).toMatch(/open, send, read or wait/);
		expect(await session.list()).toEqual([]);
	} finally {
		await close();
	}
});

it.skipIf(!supported)(
	"cancels a pending terminal wait without stopping the program",
	async () => {
		const { server, chat, session, exchange, close } = await fixture();
		const observe = vi.spyOn(TerminalSessions.prototype, "observe");
		try {
			await session.open("main");
			const result = exchange(call("pending", { action: "wait", pattern: "no such output", timeoutMs: 30000 }));
			await waitFor(() => observe.mock.calls.length > 1 || undefined);
			await server.runtime.stopChannel(chat.id);
			await result;
			expect(await session.list()).toEqual(["main"]);
			await session.send("main", "printf 'CHECK_%s\\n' alive", "Enter");
			await expect.poll(() => session.read("main")).toContain("CHECK_alive");
		} finally {
			observe.mockRestore();
			await close();
		}
	},
	10000,
);

it.skipIf(!supported || !tmux)("captures only the visible tmux screen", async () => {
	const { session, close } = await fixture();
	try {
		await session.open("main");
		await session.send("main", "printf 'OLD_%s\\n' line; seq 1 60; printf 'NEW_%s\\n' line", "Enter");
		await expect.poll(() => session.read("main")).toContain("NEW_line");
		const screen = await session.capture("main");
		expect(screen).toContain("NEW_line");
		expect(screen?.split("\n").length).toBe((await session.observe("main")).rows);
		expect(screen).not.toContain("OLD_line");
		expect(await session.read("main", 100)).toContain("OLD_line");
	} finally {
		await close();
	}
});
