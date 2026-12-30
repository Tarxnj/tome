import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { expect, it, vi } from "vitest";
import { runCli } from "../../cli.js";

it("round trips portable exports, refuses to replace files, and verifies backups", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-cli-"));
	const log = vi.spyOn(console, "log").mockImplementation(() => {});
	const source = relative(process.cwd(), join(dir, "source"));
	const run = (...args: string[]) => runCli([...args, "--data-dir", source]);
	try {
		const existing = join(dir, "private.json");
		await writeFile(existing, "preserve");
		await expect(run("export", "--out", existing)).rejects.toThrow(/file already exists/);
		expect(await readFile(existing, "utf8")).toBe("preserve");
		for (const format of ["json", "jsonl"]) {
			const output = join(dir, `archive.${format}`);
			await run("export", "--format", format, "--out", output);
			if (process.platform !== "win32") expect((await stat(output)).mode & 0o777).toBe(0o600);
			const contents = await readFile(output, "utf8");
			expect(contents).toContain(format === "json" ? "tome-export-v1" : "tome-store-archive-v1");
			const restore = ["import", output, "--data-dir", join(dir, "target")];
			await runCli(restore);
			await runCli(restore);
		}
		const backup = join(dir, "backup.sqlite");
		await run("backup", backup);
		expect(log).toHaveBeenCalledWith(expect.stringContaining("integrity=ok"));
		expect((await readFile(backup)).subarray(0, 15).toString()).toBe("SQLite format 3");
		await expect(run("backup", backup)).rejects.toThrow("already exists");
		await run("backup", backup, "--overwrite", "--no-verify");
		expect(log).toHaveBeenCalledWith(expect.stringContaining("integrity=skipped"));
		await expect(run("import")).rejects.toThrow("Usage");
		await expect(run("copy-workspace")).rejects.toThrow("copy-workspace");
		const target = join(dir, "copy");
		await writeFile(join(dir, "source", "master.key"), Buffer.alloc(32, 7).toString("base64"), { mode: 0o600 });
		await run("copy-workspace", target);
		expect((await stat(join(target, "tome.sqlite"))).size).toBeGreaterThan(0);
		const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
		try {
			await run("export", "--format", "jsonl");
			expect(stdout).toHaveBeenCalledWith(expect.stringContaining("tome-store-archive-v1"));
		} finally {
			stdout.mockRestore();
		}
		await expect(run("export", "--out", join(dir, "missing", "export.json"))).rejects.toMatchObject({
			code: "ENOENT",
		});
	} finally {
		log.mockRestore();
		await rm(dir, { recursive: true, force: true });
	}
});
it("uses the built-in preference schemas for an archive under a managed installation", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-managed-export-"));
	const policy = join(dir, "policy.json");
	const file = join(dir, "workspace.json");
	vi.stubEnv("TOME_POLICY_FILE", policy);
	const write = (rows: number) =>
		writeFile(
			policy,
			JSON.stringify({ version: 1, scopes: { "plugin:approvals": { defaults: { maxAuditRows: rows } } } }),
		);
	const command = ["export", "--out", file, "--data-dir", join(dir, "data")];
	try {
		await write(-1);
		await expect(runCli(command)).rejects.toThrow(/maxAuditRows/);
		await write(100);
		const entry = fileURLToPath(new URL("../../cli.ts", import.meta.url));
		const result = spawnSync(process.execPath, ["--import", "tsx", entry, ...command], {
			encoding: "utf8",
			timeout: 30_000,
		});
		expect(result.status, result.stderr).toBe(0);
		expect(await readFile(file, "utf8")).toContain("tome-export-v1");
	} finally {
		vi.unstubAllEnvs();
		await rm(dir, { recursive: true, force: true });
	}
});

it("keeps the workspace key and owner lock intact even with backup --overwrite", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-cli-preserve-"));
	try {
		for (const name of ["master.key", "owner.sqlite", ".tome-data"]) {
			const path = join(dir, name);
			await writeFile(path, "private");
			await expect.soft(runCli(["backup", path, "--overwrite", "--data-dir", dir])).rejects.toThrow("workspace");
			expect.soft((await readFile(path, "utf8")).slice(0, 7)).toBe("private");
		}
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

it("rejects misplaced options and incomplete requests before touching the workspace", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-cli-options-"));
	const run = (...args: string[]) => runCli([...args, "--data-dir", join(dir, "source")]);
	try {
		await expect.soft(run("backup", "--out", join(dir, "backup.sqlite"))).rejects.toThrow("--out");
		await expect.soft(run("backup", "--open")).rejects.toThrow("--open");
		await expect.soft(run("export", "--out", "--format", "jsonl")).rejects.toThrow('Missing value for "--out"');
		await expect
			.soft(run("export", "--out", join(dir, "archive.json"), "--overwrite"))
			.rejects.toThrow("--overwrite");
		await expect.soft(run("import")).rejects.toThrow("Usage");
		expect(await readdir(dir)).toEqual([]);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
it.each([
	["export", "--format", "csv"],
	["export", "unintended"],
	["status", "unintended"],
	["--port", "NaN"],
	["--port", "70000"],
	["--unknown"],
])("rejects invalid arguments without starting a server %s %s", async (...args: string[]) => {
	await expect(runCli(args)).rejects.toThrow(/format|argument|command|port|option/i);
});

it.each([
	"--data-dir",
	"--extension",
	"--without",
	"--without-apps",
	"--offer-extension",
	"--port",
	"--out",
	"--format",
])("reports which flag is missing a value for %s", async (flag) => {
	await expect(runCli([flag])).rejects.toThrow(`Missing value for "${flag}"`);
});

it.each(["TOME_SHARING", "TOME_REMOTE_TASKS"])("requires an HTTPS origin before starting with %s", async (option) => {
	vi.stubEnv("TOME_PHONE_ORIGIN", undefined);
	vi.stubEnv(option, "1");
	try {
		await expect(
			runCli(["--port", "0", "--no-lock", "--without", "shell,browser", "--watch-extensions"]),
		).rejects.toThrow("TOME_PHONE_ORIGIN");
	} finally {
		vi.unstubAllEnvs();
	}
});

it.each([
	["invalid", "0"],
	["-1", "0"],
	["1.5", "0"],
	["65536", "0"],
	["4189", "4189"],
])("rejects TOME_PHONE_PORT=%s with --port %s before opening the workspace", async (phonePort, hostPort) => {
	const dir = await mkdtemp(join(tmpdir(), "tome-phone-port-"));
	try {
		vi.stubEnv("TOME_PHONE_ORIGIN", "https://phone.example");
		vi.stubEnv("TOME_PHONE_PORT", phonePort);
		await expect.soft(runCli(["--port", hostPort, "--data-dir", dir])).rejects.toThrow("TOME_PHONE_PORT");
		expect(await readdir(dir)).toEqual([]);
	} finally {
		vi.unstubAllEnvs();
		await rm(dir, { recursive: true, force: true });
	}
});

it("lists the server, chat and backup commands without launching a host", async () => {
	const output = vi.spyOn(process.stdout, "write").mockReturnValue(true);
	try {
		await runCli(["help"]);
		expect(output).toHaveBeenCalledWith(expect.stringContaining("tome backup"));
		expect(output).toHaveBeenCalledWith(expect.stringContaining("HTTPS proxy"));
		await runCli(["run", "--help"]);
		expect(output).toHaveBeenLastCalledWith(expect.stringContaining("--read-only"));
		await runCli(["tui", "--help"]);
		expect(output).toHaveBeenLastCalledWith(expect.stringMatching(/--json.*except.*tui/));
		expect(output).toHaveBeenLastCalledWith(expect.stringMatching(/--read-only.*new chats/));
	} finally {
		output.mockRestore();
	}
});

it("rejects management on a source checkout before asking for confirmation", async () => {
	for (const args of [["update"], ["uninstall"], ["uninstall", "--backup"], ["uninstall", "--erase"]]) {
		await expect(runCli(args)).rejects.toThrow("managed installation");
	}
	await expect(runCli(["uninstall", "--all"])).rejects.toThrow("Use tome update");
	await expect(runCli(["update", "--erase"])).rejects.toThrow("Use tome update");
});

it("reports its version and declines conflicting phone routes before starting the host", async () => {
	const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
	try {
		await runCli(["--version"]);
		expect(stdout).toHaveBeenCalledWith(expect.stringMatching(/^\d+\.\d+\.\d+\n$/));
	} finally {
		stdout.mockRestore();
	}
	try {
		for (const key of ["PHONE_EMAIL", "PHONE_ORIGIN", "TUNNEL_TOKEN_FILE", "RELAY_FILE", "PHONE_CERT", "PHONE_KEY"])
			vi.stubEnv(`TOME_${key}`, undefined);
		vi.stubEnv("TOME_MACHINE_GATEWAY", "https://one.example");
		vi.stubEnv("TOME_RELAY_GATEWAY", "https://two.example");
		await expect(runCli(["--open", "--dev", "--isolate-workspaces"])).rejects.toThrow(/one tunnel/);
		vi.stubEnv("TOME_MACHINE_GATEWAY", undefined);
		await expect(runCli([])).rejects.toThrow(/PHONE_ORIGIN/);
		vi.stubEnv("TOME_RELAY_FILE", "example.json");
		await expect(runCli([])).rejects.toThrow(/one tunnel/);
	} finally {
		vi.unstubAllEnvs();
	}
});

it.skipIf(process.platform !== "linux").each(["missing", "failed"])(
	"keeps the local host usable with a %s browser launcher",
	async (launcher) => {
		const dir = await mkdtemp(join(tmpdir(), "tome-headless-"));
		const http = await import("../../src/http/http-server.js");
		const start = vi.spyOn(http, "createTomeServer");
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const signals = (["SIGINT", "SIGTERM"] as const).map((name) => ({ name, before: process.listeners(name) }));
		try {
			if (launcher === "failed") await writeFile(join(dir, "xdg-open"), "#!/bin/sh\nexit 1\n", { mode: 0o700 });
			vi.stubEnv("PATH", dir);
			for (const key of Object.keys(process.env))
				if (key.startsWith("TOME_") && key !== "TOME_TEST_COVERAGE") vi.stubEnv(key, undefined);
			await runCli(["--open", "--data-dir", dir, "--port", "0", "--no-lock"]);
			const server = await start.mock.results[0]?.value;
			expect(server).toBeDefined();
			await expect.poll(() => warn.mock.calls.flat().join(" ")).toContain(`Open ${server.url}`);
			const response = await fetch(`${server.url}/api/bootstrap`);
			expect(response.status).toBe(401);
		} finally {
			for (const { name, before } of signals)
				for (const listener of process.listeners(name)) if (!before.includes(listener)) process.off(name, listener);
			await (await start.mock.results[0]?.value)?.close();
			start.mockRestore();
			warn.mockRestore();
			vi.unstubAllEnvs();
			await rm(dir, { recursive: true, force: true });
		}
	},
);

it("shows framework store help and propagates failure when the CLI is the entry point", async () => {
	const code = process.exitCode;
	const output = vi.spyOn(process.stdout, "write").mockReturnValue(true);
	try {
		await runCli(["store", "--help"]);
		expect(output).toHaveBeenCalledWith(expect.stringContaining("Usage: tome-store"));
		expect(process.exitCode).toBe(0);
	} finally {
		output.mockRestore();
		process.exitCode = code;
	}
	const entry = fileURLToPath(new URL("../../cli.ts", import.meta.url));
	const result = spawnSync(process.execPath, ["--import", "tsx", entry, "--unsupported-flag"], {
		encoding: "utf8",
		timeout: 30_000,
	});
	expect(result.stderr).toContain('Unknown option "--unsupported-flag"');
	expect(result.status).toBe(1);
});
