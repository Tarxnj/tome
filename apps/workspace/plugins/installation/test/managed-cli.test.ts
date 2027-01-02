import * as fs from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { expect, it, onTestFinished, vi } from "vitest";
import { runCli } from "../../../cli.js";
import * as host from "../../../src/http/http-server.js";
import * as install from "../server/install.js";
import * as maintenance from "../server/maintenance.js";
import * as updates from "../server/source-updates.js";
import { backgroundEnabled } from "../server/background.js";
import { expectPresent } from "../../../../../test/expect-present.ts";

vi.mock("node:fs", async (importOriginal) => ({ ...(await importOriginal<typeof fs>()) }));

async function managedHome() {
	const dir = await mkdtemp(join(tmpdir(), "tome-launch-"));
	const paths = install.installPaths(dir);
	const start = vi.spyOn(host, "createTomeServer");
	const signals = (["SIGTERM", "SIGINT"] as const).map((name) => ({ name, before: process.listeners(name) }));
	const exitCode = process.exitCode;
	onTestFinished(async () => {
		for (const { name, before } of signals)
			for (const listener of process.listeners(name)) if (!before.includes(listener)) process.off(name, listener);
		for (const result of start.mock.results) if (result.type === "return") await (await result.value).close();
		process.exitCode = exitCode;
		vi.restoreAllMocks();
		vi.unstubAllEnvs();
		await rm(dir, { force: true, recursive: true });
	});
	for (const key of Object.keys(process.env))
		if (key.startsWith("TOME_") && key !== "TOME_TEST_COVERAGE") vi.stubEnv(key, undefined);
	vi.stubEnv("PATH", dir);
	vi.stubEnv("XDG_CONFIG_HOME", dir);
	vi.spyOn(install, "installPaths").mockReturnValue(paths);
	vi.spyOn(install, "installedAt").mockImplementation((value) => value.root === paths.root);
	const log = vi.spyOn(console, "log").mockImplementation(() => {});
	const commands = join(dir, "commands");
	vi.stubEnv("TOME_TEST_COMMANDS", commands);
	const systemctl = async (exitCode = 0) =>
		writeFile(
			join(dir, "systemctl"),
			`#!/bin/sh
echo "$@" >> "$TOME_TEST_COMMANDS"
exit ${exitCode}
`,
			{ mode: 0o700 },
		);
	await systemctl();
	return { start, paths, log, systemctl, history: () => readFile(commands, "utf8") };
}

it.skipIf(process.platform !== "linux" || !process.execve).each(["desktop", "service"])(
	"hands off a completed update only after closing the %s host",
	async (launch) => {
		const { start, paths } = await managedHome();
		vi.stubEnv("TOME_HOST_LAUNCH", launch);
		vi.stubEnv("TOME_DESKTOP_PIPE", "1");
		vi.spyOn(install, "hasDesktop").mockReturnValue(true);
		const register = vi.spyOn(updates, "sourceUpdates");
		const pipe = new Readable({ read() {} });
		vi.spyOn(process, "stdin", "get").mockReturnValue(pipe as typeof process.stdin);
		const handoff = new Error("Process replaced");
		const stop = () => {
			throw handoff;
		};
		const exit = vi.spyOn(process, "exit").mockImplementation(stop);
		const replace = vi.spyOn(process, "execve").mockImplementation(stop);
		await runCli(["--port", "0"]);
		const server = await expectPresent(start.mock.results[0]?.value);
		const [ready, restart] = expectPresent(register.mock.calls[0]);
		expect(await ready()).toBe(true);
		await expect(restart()).rejects.toBe(handoff);
		expect(await ready()).toBe(false);
		await expect(fetch(`${server.url}/api/health`)).rejects.toThrow();
		await restart();
		if (launch === "desktop") {
			expect(exit).toHaveBeenCalledExactlyOnceWith(75);
			expect(replace).not.toHaveBeenCalled();
			expect(pipe.listenerCount("end")).toBe(0);
		} else {
			expect(replace).toHaveBeenCalledExactlyOnceWith(
				process.execPath,
				[process.execPath, paths.bin, "--port", String(server.port)],
				expect.objectContaining({ TOME_HOST_LAUNCH: "service" }),
			);
			expect(exit).not.toHaveBeenCalled();
		}
	},
);

it.skipIf(process.platform !== "linux")(
	"hands the chosen port and managed settings to the login service and avoids starting a second host",
	async () => {
		const { start, history } = await managedHome();
		const dir = expectPresent(process.env.XDG_CONFIG_HOME);
		const policy = join(dir, "team policy.json");
		const shortcuts = join(dir, "shortcuts.json");
		await writeFile(policy, JSON.stringify({ version: 1, scopes: { workspace: { locks: { askFirst: true } } } }));
		await writeFile(shortcuts, JSON.stringify({ version: 1, bindings: { home: "Alt+B" } }));
		vi.stubEnv("TOME_HOST_LAUNCH", "desktop");
		vi.stubEnv("TOME_POLICY_FILE", join(dir, "unused.json"));
		await runCli(["--port", "0", "--policy-file", policy, "--shortcuts-file", shortcuts]);
		const server = await expectPresent(start.mock.results[0]?.value);
		const response = await fetch(`${server.url}/api/installation/background`, {
			method: "POST",
			headers: { "x-tome-token": server.token, "content-type": "application/json" },
			body: JSON.stringify({ action: "enable" }),
		});
		expect(response.status).toBe(202);
		expect(await response.json()).toMatchObject({ restarting: true });
		await expect.poll(history).toContain("--user start run.tome.host.service");
		expect(backgroundEnabled()).toBe(true);
		const unit = await readFile(join(dir, "systemd/user/run.tome.host.service"), "utf8");
		expect(unit).toContain(`--port ${server.port}`);
		expect(unit).toContain(`TOME_POLICY_FILE=${policy}`);
		expect(unit).toContain(`TOME_SHORTCUTS_FILE=${shortcuts}`);
		expect(unit).not.toContain("unused.json");
		vi.stubEnv("TOME_HOST_LAUNCH", "desktop");
		await runCli(["--port", "0"]);
		expect(start).toHaveBeenCalledOnce();
		expect((await history()).match(/--user start/g)).toHaveLength(2);
		await runCli(["background", "status"]);
		await runCli(["background", "disable"]);
		expect(await history()).toContain("disable --now run.tome.host.service");
		expect(backgroundEnabled()).toBe(false);
	},
);

it.skipIf(process.platform !== "linux")(
	"reports service activation and cleanup failures without leaving a broken configuration",
	async () => {
		const { history, systemctl } = await managedHome();
		await systemctl(1);
		const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
		await expect(runCli(["background", "enable"])).rejects.toThrow("daemon-reload");
		expect(warning).toHaveBeenCalledWith(expect.stringContaining("Could not remove the login link"));
		expect(await history()).toContain("--user disable run.tome.host.service");
		expect(backgroundEnabled()).toBe(false);
	},
);

it.skipIf(process.platform !== "linux")(
	"shows maintenance only in a foreground terminal and reports a cancelled update",
	async () => {
		const { start, log } = await managedHome();
		const manage = vi.spyOn(maintenance, "manage").mockResolvedValue("Cancelled. No changes made.");
		await runCli(["update"]);
		expect(manage).toHaveBeenCalledWith("update");
		expect(log).toHaveBeenCalledWith("Cancelled. No changes made.");
		const installation = vi.spyOn(maintenance, "installationApp");
		const exists = fs.existsSync;
		vi.spyOn(fs, "existsSync").mockImplementation((file) => !String(file).endsWith("index.html") && exists(file));
		const property = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
		try {
			Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
			await runCli(["--port", "0"]);
			expect(start.mock.calls[0]?.[0]?.appExtensions?.map((extension) => extension.name)).toEqual(["installation"]);
			const server = await expectPresent(start.mock.results[0]?.value);
			const [stop, , listenPort] = expectPresent(installation.mock.calls[0]);
			expect(listenPort()).toBe(server.port);
			const html = await fetch(`${server.url}/`);
			expect(await html.text()).toContain("Build web");
			const missing = await fetch(`${server.url}/assets/app.js`);
			expect(missing.status).toBe(404);
			expect(missing.headers.get("content-type")).toContain("text/plain");
			await stop();
			await expect(fetch(`${server.url}/api/health`)).rejects.toThrow();
		} finally {
			if (property) Object.defineProperty(process.stdin, "isTTY", property);
			else Reflect.deleteProperty(process.stdin, "isTTY");
		}
	},
);

it.skipIf(process.platform !== "linux")("reports a service which cannot start after the desktop closes", async () => {
	const { start } = await managedHome();
	const dir = expectPresent(process.env.XDG_CONFIG_HOME);
	await writeFile(join(dir, "systemctl"), '#!/bin/sh\n[ "$2" != "start" ]\n', { mode: 0o700 });
	const errors = vi.spyOn(console, "error").mockImplementation(() => {});
	vi.stubEnv("TOME_HOST_LAUNCH", "desktop");
	await runCli(["--port", "0"]);
	const server = await expectPresent(start.mock.results[0]?.value);
	const response = await fetch(`${server.url}/api/installation/background`, {
		method: "POST",
		headers: { "x-tome-token": server.token, "content-type": "application/json" },
		body: JSON.stringify({ action: "enable" }),
	});
	expect(response.status).toBe(202);
	await response.text();
	await expect
		.poll(() => errors.mock.calls.some(([message]) => message === "Could not finish the host change"))
		.toBe(true);
	expect(process.exitCode).toBe(1);
});
