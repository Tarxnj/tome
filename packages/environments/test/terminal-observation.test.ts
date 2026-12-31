import { spawnSync } from "node:child_process";
import { randomUUID, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { NodeExecutionEnv, TerminalSessions } from "../src/node/index.ts";
import { publish, socketLocation } from "../src/node/terminal-ipc.ts";

const supported = process.platform !== "win32" && spawnSync("/bin/bash", ["--version"]).status === 0;
const tmux = supported && spawnSync("tmux", ["-V"]).status === 0;

it("cancels a pending observation even when the service stops responding", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tome-observe-timeout-"));
	const token = randomBytes(32).toString("hex");
	const controller = new AbortController();
	const server = createServer((socket) => {
		socket.once("data", () => controller.abort(new Error("Stopped waiting.")));
	});
	try {
		server.listen(socketLocation(token));
		await once(server, "listening");
		publish(directory, token);
		const session = new TerminalSessions({ scope: "test", directory, cwd: directory });
		await expect(session.observe("build", undefined, controller.signal)).rejects.toThrow("Stopped waiting.");
	} finally {
		server.close();
		await rm(directory, { recursive: true, force: true });
	}
});

it("rejects a mismatched remote folder before creating a terminal service", async () => {
	const remote = new NodeExecutionEnv({ cwd: tmpdir() });
	try {
		const options = { scope: "remote", cwd: tmpdir(), remote };
		expect(() => new TerminalSessions({ ...options, cwd: join(tmpdir(), "other") })).toThrow("selected Unix");
		expect(() => new TerminalSessions({ ...options, directory: tmpdir() })).toThrow("selected Unix");
		expect(() => new TerminalSessions({ ...options, cwd: "C:/project" })).toThrow("selected Unix");
	} finally {
		await remote.cleanup();
	}
});

async function terminal(mode: "service" | "tmux" | "remote") {
	const cwd = await mkdtemp(join(tmpdir(), "tome-observe-"));
	const scope = randomUUID();
	const env = { PATH: process.env.PATH, HOME: cwd, SHELL: "/bin/bash", INPUTRC: "/dev/null" };
	const worker = new NodeExecutionEnv({ cwd });
	const sessions = new TerminalSessions({
		scope,
		cwd,
		env,
		...(mode === "service" ? { directory: join(cwd, "sessions") } : mode === "remote" ? { remote: worker } : {}),
	});
	onTestFinished(async () => {
		try {
			for (const name of await sessions.list()) await sessions.close(name);
		} finally {
			await worker.cleanup();
			await rm(cwd, { recursive: true, force: true, maxRetries: 3 });
		}
	});
	await sessions.open("build");
	return sessions;
}

describe.each(["service", "tmux", "remote"] as const)("%s terminal observation", (mode) => {
	it.skipIf(mode === "service" ? !supported : !tmux)(
		"reports a foreground job and returns only unread output after reconnecting",
		async () => {
			const shell = await terminal(mode);
			const stop = AbortSignal.abort(new Error("Cancelled terminal read."));
			await expect(shell.observe("build", undefined, stop)).rejects.toThrow("Cancelled terminal read.");
			await expect(shell.observe("build", { instance: "none", offset: -1 })).rejects.toThrow("cursor");
			if (mode === "remote") expect(() => shell.attach("build")).toThrow(/SSH/);
			// Hold the shell in a builtin so a late prompt cannot arrive between the two reads.
			await shell.send(
				"build",
				"printf 'START_%s\\n' now; read -r gate; printf 'WORK_%s\\n' now; sleep 30",
				"Enter",
			);
			await expect.poll(() => shell.read("build")).toContain("START_now");
			const first = await shell.observe("build", undefined, AbortSignal.timeout(5000));
			expect(first.text).toContain("START_now");
			expect(first.foreground).toBe("shell");
			expect(first.columns).toBeGreaterThan(0);
			expect(first.rows).toBeGreaterThan(0);
			expect((await shell.observe("build", first.cursor)).text.trim()).toBe("");
			await shell.send("build", "", "Enter");
			await expect.poll(async () => (await shell.observe("build", first.cursor)).foreground).toBe("program");
			const running = await shell.observe("build", first.cursor);
			expect(running.text).toContain("WORK_now");
			expect(running.text).not.toContain("START_now");
			expect(running.reset).toBe(false);
			const capture = await shell.capture("build");
			if (mode === "service") expect(capture).toBeUndefined();
			else expect(capture).toContain("START_now");
			await shell.send("build", "", "C-c");
			await expect.poll(async () => (await shell.observe("build", running.cursor)).foreground).toBe("shell");
			await shell.close("build");
			await shell.open("build");
			const reopened = await shell.observe("build", running.cursor);
			expect(reopened.reset).toBe(true);
			expect(reopened.cursor.instance).not.toBe(first.cursor.instance);
			expect(reopened.text).not.toContain("WORK_now");
		},
	);
});

it.skipIf(!tmux)("reports a tmux history overrun instead of confusing it with appended text", async () => {
	const shell = await terminal("tmux");
	await shell.send("build", "printf 'BEFORE_%s\\n' screen", "Enter");
	await expect.poll(() => shell.read("build")).toContain("BEFORE_screen");
	const before = await shell.observe("build");
	await shell.send("build", "seq 1 1200; printf 'NEW_%s\\n' screen", "Enter");
	await expect.poll(() => shell.read("build")).toContain("NEW_screen");
	const changed = await shell.observe("build", before.cursor);
	expect(changed.reset).toBe(true);
	expect(changed.text).toContain("NEW_screen");
	expect(changed.text).not.toContain("BEFORE_screen");
});

it.skipIf(!supported)("holds an incomplete UTF-8 sequence until the next text read", async () => {
	const shell = await terminal("service");
	await shell.send("build", "printf 'WAIT_%s\\360\\237' utf; read -rs; printf '\\231\\202DONE_%s\\n' utf", "Enter");
	await expect.poll(() => shell.read("build")).toContain("WAIT_utf");
	const first = await shell.observe("build");
	expect.soft(first.text).not.toContain("�");
	await shell.send("build", "", "Enter");
	await expect.poll(() => shell.read("build")).toContain("DONE_utf");
	const next = await shell.observe("build", first.cursor);
	expect(next.text).toContain("🙂DONE_utf");
});

it.skipIf(!supported)("uses stream positions for text reads and reports bytes lost from a full buffer", async () => {
	const shell = await terminal("service");
	const first = await shell.observe("build");
	await shell.send("build", 'python3 -c \'print("!"*140000); print("AFTER_"+"WRAP")\'', "Enter");
	await expect.poll(() => shell.read("build")).toContain("AFTER_WRAP");
	const next = await shell.observe("build", first.cursor);
	expect(next.skipped).toBeGreaterThan(0);
	expect(next.text).toContain("AFTER_WRAP");
	const stream = await shell.connect("build", next.cursor);
	try {
		expect(stream.instance).toBe(first.cursor.instance);
		expect(stream.offset).toBe(next.cursor.offset);
	} finally {
		stream.detach();
	}
});

function remoteTmux() {
	const remote = new NodeExecutionEnv({ cwd: tmpdir() });
	const exec = vi.spyOn(remote, "exec");
	onTestFinished(async () => {
		exec.mockRestore();
		await remote.cleanup();
	});
	const sessions = new TerminalSessions({ scope: "job", cwd: remote.cwd, remote });
	function reply(exitCode: number, text: string) {
		exec.mockImplementationOnce(async (_, options, context) => {
			options?.onOutput?.(text, context, { stream: exitCode ? "stderr" : "stdout" });
			return { ok: true, value: { exitCode } };
		});
	}
	return { sessions, reply, exec };
}

it.skipIf(process.platform === "win32")("only treats an absent tmux server as an empty remote listing", async () => {
	const { sessions, reply } = remoteTmux();
	for (const message of [
		"no sessions",
		"no server running on /tmp/tmux-1000/tome-23",
		"error connecting to /tmp/tmux-1000/tome-23 (No such file or directory)",
	]) {
		reply(1, message);
		expect(await sessions.list()).toEqual([]);
	}
	reply(127, "/bin/sh: tmux: No such file or directory");
	await expect(sessions.list()).rejects.toThrow("tmux: No such file");
	reply(1, "");
	await expect(sessions.list()).rejects.toThrow("Remote tmux command failed.");
});

it.skipIf(process.platform === "win32")(
	"validates pane metadata and rejects oversized remote transcripts",
	async () => {
		const { sessions, reply, exec } = remoteTmux();
		await expect(sessions.connect("build")).rejects.toThrow("directory");
		// @ts-expect-error Unchecked callers can supply a key outside the vocabulary.
		await expect(sessions.send("build", "text", "Ctrl-M")).rejects.toThrow("Unknown terminal key");
		expect(exec).not.toHaveBeenCalled();
		reply(0, "1:2:%0 132 48 \nTest text");
		expect(await sessions.observe("build", undefined, new AbortController().signal)).toMatchObject({
			columns: 132,
			rows: 48,
			foreground: "unknown",
			text: "Test text",
		});
		for (const malformed of [
			"not a header",
			"information\nbad",
			"1:2:%0 0 24 sh\nno width",
			"1:2:%0 132 999999999999999999999 sh\nno height",
		]) {
			reply(0, malformed);
			await expect(sessions.observe("build")).rejects.toThrow(/pane information|terminal dimensions/);
		}
		reply(0, "💻".repeat(600000));
		await expect(sessions.observe("build")).rejects.toThrow("Terminal output too large");
	},
);
