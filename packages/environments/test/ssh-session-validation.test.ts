import { BACKGROUND_CONTEXT as context } from "@tome/kit/context";
import { expectPresent } from "../../../test/expect-present.ts";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createConnection, Server } from "node:net";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test, expect, vi } from "vitest";
import { TerminalSessions, SshMachine } from "../src/node/index.ts";

test.skipIf(spawnSync("tmux", ["-V"]).status !== 0 || spawnSync("/bin/bash", ["--version"]).status !== 0)(
	"sends terminal editing keys as keys through tmux",
	async () => {
		const cwd = await mkdtemp(join(tmpdir(), "tome-terminal-input-"));
		const sessions = new TerminalSessions({
			scope: randomUUID(),
			cwd,
			env: { PATH: process.env.PATH, HOME: cwd, SHELL: "/bin/bash", INPUTRC: "/dev/null" },
		});
		try {
			await sessions.open("edit");
			await sessions.send("edit", "printf 'ready_%s\\n' now", "Enter");
			await expect.poll(() => sessions.read("edit")).toContain("ready_now");
			await sessions.send("edit", "printf 'reply_%s\\n' abcX", "Left");
			await sessions.send("edit", "", "Delete");
			await sessions.send("edit", "", "Enter");
			await expect.poll(() => sessions.read("edit")).toMatch(/reply_abc(?:\n|$)/);
		} finally {
			await sessions.close("edit");
			await rm(cwd, { recursive: true, force: true });
		}
	},
);

test.skipIf(spawnSync("tmux", ["-V"]).status !== 0)(
	"reopens a running terminal without sharing it with another workspace",
	async () => {
		const key = randomUUID();
		const connect = (id = key) =>
			new TerminalSessions({ scope: id, cwd: tmpdir(), env: { ...process.env, SHELL: "/bin/sh", ENV: "" } });
		const terminal = connect();
		expect(await terminal.list()).toEqual([]);
		await terminal.open("build");
		try {
			await terminal.send("build", "export KEEP=test; printf '%s%s\\n' ready now", "Enter");
			await expect.poll(() => connect().read("build")).toContain("readynow");
			expect(await connect().list()).toEqual(["build"]);
			expect(await connect(randomUUID()).list()).toEqual([]);
			await expect(connect().open("build")).rejects.toThrow();
			await expect(connect().read("-t")).rejects.toThrow();
			await terminal.send("build", "printf '%s%s\\n' state \"$KEEP\"");
			await terminal.send("build", "", "Enter");
			await expect.poll(() => connect().read("build")).toContain("statetest");
		} finally {
			await terminal.close("build");
		}
		expect(await connect().list()).toEqual([]);
	},
);
test("rejects machine names that could select SSH options and invalid forward ports", async () => {
	expect(() => new SshMachine({ host: "-v" })).toThrow();
	await expect(new SshMachine({ host: "build" }).forward(99999)).rejects.toThrow(/port/i);
});

test("starts a Windows terminal only after entering the requested folder", () => {
	const target = new SshMachine({ host: "station" });
	const command = expectPresent(target.terminal("C:/work/dev's app").at(-1));
	expect(command).toContain("powershell.exe");
	const script = Buffer.from(expectPresent(command.split(" ").at(-1)), "base64").toString("utf16le");
	expect(script).toContain("Set-Location -LiteralPath 'C:\\work\\dev''s app'");
	expect(script).toMatch(/catch\s*\{[^}]*exit 1/);
	expect(() => target.terminal("C:/work", { tmuxSession: "test" })).toThrow(/tmux/);
});

test.skipIf(process.platform === "win32")(
	"attaches a terminal in the selected folder without interpreting its name",
	() => {
		const target = new SshMachine({ host: "studio" });
		expect(() => target.terminal("local")).toThrow(/absolute/);
		const cwd = `${tmpdir()}/user's folder`;
		expect(() => target.terminal(cwd, { tmuxSession: "-server" })).toThrow(/session/);
		expect(() => target.terminal(cwd, { tmuxSession: "chat;echo" })).toThrow(/session/);
		expect(target.terminal(cwd, { tmuxSession: "chat_1" }).at(-1)).toContain(
			'exec tmux -L tome-chat_1 new-session -A -c "$PWD" -s chat_1',
		);
		const command = target.terminal(cwd);
		expect(command.slice(0, 3)).toEqual(["ssh", "-tt", "-e"]);
		expect(command.slice(-3, -1)).toEqual(["--", "studio"]);
		const script = expectPresent(command.at(-1));
		const probe = spawnSync("/bin/sh", ["-c", `cd() { printf "%s" "$1"; return 1; }; ${script}`], {
			encoding: "utf8",
		});
		expect(probe.stdout).toBe(cwd);
	},
);

test.skipIf(process.platform === "win32")(
	"forwards local traffic through the selected SSH alias and closes open connections",
	async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-ssh-"));
		try {
			await writeFile(
				join(dir, "ssh"),
				`#!/bin/sh
case "$1" in
  -T) printf '%s\\n' "$@"; printf 'notice' >&2 ;;
  -W) [ "$2" = "127.0.0.1:3000" ] && exec /bin/cat ;;
  *) exit 1 ;;
esac
`,
				{ mode: 0o700 },
			);
			vi.stubEnv("PATH", dir);
			const machine = new SshMachine({ host: "studio", config: "config with spaces" });
			const { stdout, stderr } = await machine.exec("npm test");
			expect(stdout.split("\n").slice(0, 3)).toEqual(["-T", "-F", "config with spaces"]);
			expect(stdout.trim().split("\n").slice(-2)).toEqual(["studio", "npm test"]);
			expect(stderr).toBe("notice");
			await expect(machine.exec("npm test", AbortSignal.abort())).rejects.toMatchObject({ name: "AbortError" });
			const listener = await machine.forward(3000);
			const client = createConnection(listener.port, "127.0.0.1");
			const closed = once(client, "close");
			try {
				const echo = once(client, "data");
				client.write("hello");
				const [data] = await echo;
				expect(data.toString()).toBe("hello");
			} finally {
				listener.close();
				await closed;
			}
		} finally {
			vi.unstubAllEnvs();
			await rm(dir, { force: true, recursive: true });
		}
	},
);

test("a listener without a usable address closes before reporting failure", async () => {
	const address = vi.spyOn(Server.prototype, "address").mockReturnValue(null);
	try {
		await expect(new SshMachine({ host: "station" }).forward(3123)).rejects.toThrow("No local TCP address");
	} finally {
		address.mockRestore();
	}
});
test.skipIf(process.platform === "win32")(
	"the machine can open its packaged environment, including paths with spaces",
	async () => {
		const folder = await mkdtemp(join(tmpdir(), "tome-worker-"));
		const lifetime = new AbortController();
		const host = new SshMachine({ host: "local-only", signal: lifetime.signal });
		expect(host.signal).toBe(lifetime.signal);
		const env = host.environment(folder);
		const vault = host.backupStore(await realpath(folder));
		try {
			await writeFile(join(folder, "ssh"), `#!/bin/sh\nfor cmd do :; done\nexec /bin/sh -c "$cmd"\n`, {
				mode: 0o700,
			});
			await writeFile(join(folder, "my file"), "fixture");
			vi.stubEnv("PATH", folder);
			// The fake client runs the worker locally with no network or agent.
			await writeFile(join(folder, "node"), `#!/bin/sh\nexec "${process.execPath}" "$@"\n`, { mode: 0o700 });
			expect(await env.exists("my file", context)).toEqual({ ok: true, value: true });
			expect(await env.readTextLines("my file", { maxLines: Infinity }, context)).toEqual({
				ok: true,
				value: ["fixture"],
			});
			expect(await vault.create("snapshot", Buffer.from("saved"))).toBe(true);
			lifetime.abort(new Error("Machine detached"));
			await expect(vault.list()).rejects.toThrow("Machine detached");
			await expect(host.exec("stopped")).rejects.toThrow("Machine detached");
		} finally {
			vi.unstubAllEnvs();
			await vault.close();
			await env.cleanup();
			await rm(folder, { recursive: true, force: true });
		}
	},
);

test("tmux attach uses the scoped server and a missing executable fails visibly", async () => {
	expect(() => new TerminalSessions({ scope: "", cwd: tmpdir() })).toThrow(/scope/);
	const inherited = new TerminalSessions({ scope: "for-test", cwd: tmpdir() });
	await expect(inherited.read("session", 1001)).rejects.toThrow(/1000/);
	const terminal = new TerminalSessions({
		scope: "for-test",
		cwd: process.cwd(),
		env: { PATH: join(tmpdir(), randomUUID()) },
	});
	expect(terminal.attach("session")).toEqual([
		"tmux",
		"-L",
		expect.stringMatching(/^tome-[a-f0-9]{32}$/),
		"-f",
		"/dev/null",
		"attach-session",
		"-t",
		"=session",
	]);
	await expect(terminal.list()).rejects.toMatchObject({ code: "ENOENT" });
});

test.skipIf(process.platform === "win32")(
	"rechecks a disappearing tmux server once and surfaces persistent failures",
	async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-term-"));
		const fake = join(dir, "tmux");
		const terminal = new TerminalSessions({
			scope: randomUUID(),
			cwd: dir,
			env: { PATH: dir, MARK: join(dir, "first") },
		});
		const reset = 'echo "server exited unexpectedly" >&2\nexit 1\n';
		try {
			await writeFile(fake, `#!/bin/sh\nif [ -f "$MARK" ];then echo remaining;exit 0;fi\n: > "$MARK"\n${reset}`, {
				mode: 0o700,
			});
			expect(await terminal.list()).toEqual(["remaining"]);
			await writeFile(fake, `#!/bin/sh\n${reset}`);
			await expect(terminal.list()).rejects.toThrow("server exited unexpectedly");
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	},
);

test("closes a forwarded connection if the SSH executable disappears", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "tome-ssh-absent-"));
	const machine = new SshMachine({ host: "local-only" });
	const listener = await machine.forward(3000);
	try {
		vi.stubEnv("PATH", cwd);
		const client = createConnection(listener.port, "127.0.0.1");
		await once(client, "close");
		expect(client.destroyed).toBe(true);
	} finally {
		vi.unstubAllEnvs();
		listener.close();
		await rm(cwd, { recursive: true, force: true });
	}
});
