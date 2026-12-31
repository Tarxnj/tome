import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import * as ssh from "../src/node/ssh-access.ts";
import { SshMachine, TerminalSessions } from "../src/node/index.ts";

const native =
	["linux", "darwin"].includes(process.platform) &&
	existsSync(new URL("../dist/native/manifest.json", import.meta.url));

async function project(worker: "native" | "node", signal?: AbortSignal) {
	const cwd = await mkdtemp(join(tmpdir(), "remote-shell-"));
	await writeFile(join(cwd, "ssh"), '#!/bin/sh\nfor cmd do :; done\nexport SHELL=/bin/sh\nexec /bin/sh -c "$cmd"\n', {
		mode: 0o700,
	});
	vi.stubEnv("HOME", cwd);
	vi.stubEnv("PATH", `${cwd}:${process.env.PATH}`);
	const machine = new SshMachine({ host: "lab", worker, ...(signal && { signal }) });
	const remote = machine.environment(cwd);
	const session = (scope = "project") => new TerminalSessions({ remote, scope, cwd });
	onTestFinished(async () => {
		await remote.cleanup();
		vi.unstubAllEnvs();
		await rm(cwd, { recursive: true, force: true });
	});
	return { session, remote };
}

it.skipIf(!native)(
	"resumes a worker PTY by identity and exact byte offset after the SSH worker exits",
	async () => {
		const { session, remote } = await project("native");
		const shells = session();
		const beforeFolder = remote.cwd;
		expect(await shells.backend()).toBe("worker");
		await shells.open("build");
		try {
			await expect(shells.open("build")).rejects.toThrow(/already/);
			expect(await session("other").list()).toEqual([]);
			const view = await shells.connect("build");
			view.resize(82, 27);
			await view.write(
				Buffer.from(
					"stty -echo; echo PID_$$; stty size; printf '\\360\\237'; read x; printf '\\231\\202DONE_%s\\n' \"$x\"\r",
				),
			);
			await expect.poll(() => shells.read("build")).toContain("27 82");
			const before = await shells.observe("build", undefined, AbortSignal.timeout(10000));
			expect(before.text).not.toContain("�");
			expect(before.cursor.instance).toBe(view.instance);
			const first = { instance: view.instance, offset: before.cursor.offset + 2 };
			view.detach();
			await expect(view.write(Buffer.from("late"))).rejects.toThrow(/disconnected/);
			await remote.cleanup();
			await session().send("build", "once", "Enter");
			await expect.poll(() => session().read("build")).toContain("DONE_once");
			const after = await session().observe("build", before.cursor);
			expect(after.text).toContain("🙂DONE_once");
			expect((await shells.observe("build", after.cursor)).text).toBe("");
			const replay = await shells.connect("build", first);
			try {
				expect(replay).toMatchObject({ ...first, columns: 82, rows: 27, skipped: 0 });
				for await (const bytes of replay.output) {
					expect(Buffer.from(bytes).subarray(0, 2)).toEqual(Buffer.from([0x99, 0x82]));
					break;
				}
			} finally {
				replay.detach();
			}
			await expect(shells.connect("build", { ...first, offset: 999999 })).rejects.toThrow(/cursor/);
			await shells.send("build", "head -c 150000 /dev/zero | tr '\\000' x; echo OVER_$$", "Enter");
			await expect.poll(() => shells.read("build")).toContain("OVER_");
			const overflow = await shells.connect("build", first);
			overflow.detach();
			expect(overflow.skipped).toBeGreaterThan(0);
			expect(overflow.end - overflow.offset).toBe(128 * 1024);
			expect((await shells.read("build")).match(/OVER_(\d+)/)?.[1]).toBe(before.text.match(/PID_(\d+)/)?.[1]);
			await shells.close("build");
			await shells.open("build");
			await expect(shells.connect("build", first)).rejects.toThrow(/ended/);
			await expect(shells.close("build", first.instance)).rejects.toThrow(/ended/);
			remote.cwd = "/changed";
			await expect(shells.list()).rejects.toThrow(/folder changed/);
			remote.cwd = beforeFolder;
			expect((await shells.observe("build", first)).reset).toBe(true);
			const last = await shells.connect("build");
			await last.write(Buffer.from("echo LAST_$$; exit\r"));
			const output: Uint8Array[] = [];
			for await (const bytes of last.output) output.push(bytes);
			expect(Buffer.concat(output).toString()).toMatch(/LAST_\d+/);
			expect(await shells.list()).toEqual([]);
			expect((await shells.observe("build")).closed).toBe(true);
		} finally {
			await shells.close("build").catch(() => {});
		}
	},
	18000,
);

it.skipIf(process.platform === "win32")(
	"reports tmux fallback on an SSH worker without native PTY support",
	async () => {
		const { session } = await project("node");
		expect(await session().backend()).toBe("tmux");
		await expect(session().connect("build")).rejects.toThrow(/directory/);
	},
);

it.skipIf(!native)(
	"releases a pending terminal launch if the machine is revoked before attach",
	async () => {
		const owner = new AbortController();
		const { session } = await project("native", owner.signal);
		const shell = session();
		expect(await shell.backend()).toBe("worker");
		const close = vi.fn(async () => {});
		const prepare = vi.spyOn(ssh, "prepareSsh").mockImplementationOnce(async () => {
			owner.abort(new Error("Detached during attach"));
			return { argv: ["ssh"], environment: {}, close };
		});
		try {
			await expect(shell.connect("build")).rejects.toThrow("Detached during attach");
			expect(close).toHaveBeenCalledOnce();
		} finally {
			prepare.mockRestore();
		}
	},
	15000,
);
