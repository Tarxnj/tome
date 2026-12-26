import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, onTestFinished, vi } from "vitest";
import { buildWorkspace } from "../server/build.js";

async function setup() {
	const dir = await mkdtemp(join(tmpdir(), "tome-interrupt-"));
	onTestFinished(async () => {
		vi.restoreAllMocks();
		vi.unstubAllEnvs();
		await rm(dir, { recursive: true, force: true });
	});
	vi.stubEnv("TMPDIR", dir);
	vi.stubEnv("PATH", dir);
	vi.stubEnv("TERM", "xterm");
	vi.stubEnv("NO_COLOR", undefined);
	vi.stubEnv("TOME_INSTALL_VERBOSE", undefined);
	return dir;
}

it.skipIf(process.platform === "win32")("interrupts a stuck install once and clears its progress line", async () => {
	const dir = await setup();
	const output = vi.fn(() => true);
	const tty = Object.create(process.stderr);
	Object.defineProperties(tty, { isTTY: { value: true }, write: { value: output }, columns: { value: 24 } });
	vi.spyOn(process, "stderr", "get").mockReturnValue(tty);
	const ready = join(dir, "ready");
	await writeFile(join(dir, "npm"), '#!/bin/sh\ntrap "" TERM\nprintf "%s" "$$" > ready\nexec /bin/sleep 4\n', {
		mode: 0o700,
	});
	const signals = vi.spyOn(process, "kill");
	const before = process.listeners("SIGINT");
	const build = buildWorkspace({ release: dir, entry: "unused", desktop: false });
	const finished = expect(build).rejects.toThrow("Installation interrupted");
	try {
		const pid = await vi.waitFor(
			async () => {
				const value = Number(await readFile(ready, "utf8"));
				expect(value).toBeGreaterThan(1);
				return value;
			},
			{ timeout: 3000 },
		);
		const handlers = process.listeners("SIGINT").filter((handler) => !before.includes(handler));
		expect(handlers).toHaveLength(1);
		for (const handler of handlers) {
			handler("SIGINT");
			handler("SIGINT");
		}
		await finished;
		expect(
			signals.mock.calls.filter(([p, signal]) => p === -pid && signal !== 0).map(([, signal]) => signal),
		).toEqual(["SIGTERM", "SIGKILL"]);
		expect(process.listeners("SIGINT")).toEqual(before);
		expect(output).toHaveBeenCalledWith(expect.stringContaining("Installi"));
		expect(output).toHaveBeenLastCalledWith("\r\x1b[2K");
	} finally {
		await Promise.allSettled([build, finished]);
	}
});

it("reports a spawn rejected synchronously and detaches interrupt handlers", async () => {
	const dir = await setup();
	const previous = process.listeners("SIGTERM");
	await expect(buildWorkspace({ release: `${dir}\0`, entry: "unavailable", desktop: false })).rejects.toThrow(
		"Installing dependencies failed",
	);
	expect(process.listeners("SIGTERM")).toEqual(previous);
});

it.skipIf(process.platform === "win32")(
	"an interrupted installer cannot leave a resistant build helper running",
	async () => {
		const dir = await setup();
		const ready = join(dir, "helper");
		const stuck = ["#!/bin/sh", "(trap '' TERM HUP; echo > helper; /bin/sleep 2; echo > survived) &", "wait"];
		await writeFile(join(dir, "npm"), `${stuck.join("\n")}\n`, { mode: 0o700 });
		const source = new URL("../server/build.ts", import.meta.url);
		const program = `import {buildWorkspace} from "${source.href}";
			await buildWorkspace({release:process.argv[1],entry:"unused",desktop:false}).catch(error=>{
				if (!error.message.startsWith("Installation interrupted")) throw error;
			});`;
		const installer = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", program, dir], {
			stdio: "ignore",
			timeout: 10000,
		});
		const closed = once(installer, "close");
		try {
			await expect.poll(() => existsSync(ready), { timeout: 6000 }).toBe(true);
			expect(installer.kill("SIGTERM")).toBe(true);
			const [exit] = await Promise.all([closed, new Promise((resolve) => setTimeout(resolve, 2300))]);
			expect(exit).toEqual([0, null]);
			expect(existsSync(join(dir, "survived"))).toBe(false);
		} finally {
			if (installer.exitCode === null && installer.signalCode === null) installer.kill("SIGTERM");
			await closed;
		}
	},
);

it.skipIf(process.platform === "win32")("stops helpers left behind by a failed build stage", async () => {
	const dir = await setup();
	await writeFile(
		join(dir, "npm"),
		[
			"#!/bin/sh",
			"(trap '' TERM; echo > ready; /bin/sleep 2; echo > survived) &",
			"while [ ! -f ready ]; do /bin/sleep 0.01; done",
			"exit 1",
		].join("\n"),
		{ mode: 0o700 },
	);
	await Promise.all([
		expect(buildWorkspace({ release: dir, entry: "unused", desktop: false })).rejects.toThrow(
			"Installing dependencies failed",
		),
		new Promise((resolve) => setTimeout(resolve, 2300)),
	]);
	expect(existsSync(join(dir, "survived"))).toBe(false);
});

it.skipIf(process.platform === "win32").each(["shell", "node"])(
	"cancels the release checkout when only the %s installer receives SIGTERM",
	async (entry) => {
		const path = process.env.PATH;
		const dir = await setup();
		vi.stubEnv("PATH", `${dir}:${path}`);
		vi.stubEnv("HOME", dir);
		const install = fileURLToPath(new URL("../server/install.ts", import.meta.url));
		const shell = fileURLToPath(new URL("../../../../../scripts/install.sh", import.meta.url));
		vi.stubEnv("TEST_INSTALLER", install);
		await writeFile(
			join(dir, "git"),
			`#!/bin/sh
set -eu
case "$1" in
	config) echo https://github.com/example/tome.git ;;
	clone)
		for arg do dest=$arg; done
		if [ ! -d "$dest" ]; then
			mkdir -p "$dest/apps/workspace/plugins/installation/server"
			ln -s "$TEST_INSTALLER" "$dest/apps/workspace/plugins/installation/server/install.ts"
			exit 0
		fi
		trap 'echo stopped > "$HOME/result"; exit 1' TERM
		# Start the child before signalling readiness. A shell can handle TERM during wait.
		/bin/sleep 2 &
		pid=$!
		echo > "$HOME/ready"
		wait "$pid"
		echo finished > "$HOME/result"
		exit 1 ;;
	*) exit 1 ;;
esac
`,
			{ mode: 0o700 },
		);
		const [command, script]: [string, string] = entry === "shell" ? ["sh", shell] : [process.execPath, install];
		const installer = spawn(command, [script, "--web"], { stdio: "ignore", timeout: 10000 });
		const closed = once(installer, "close");
		try {
			await expect.poll(() => existsSync(join(dir, "ready")), { timeout: 6000 }).toBe(true);
			expect(installer.kill("SIGTERM")).toBe(true);
			expect(await closed).toEqual([1, null]);
			expect(await readFile(join(dir, "result"), "utf8")).toBe("stopped\n");
			expect(await readdir(join(dir, ".local/share/tome"))).toEqual([]);
		} finally {
			if (installer.exitCode === null && installer.signalCode === null) installer.kill("SIGTERM");
			await closed;
		}
	},
);
