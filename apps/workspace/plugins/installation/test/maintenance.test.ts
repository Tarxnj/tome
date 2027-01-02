import { assertPresent } from "../../../../../test/expect-present.ts";
import { execFileSync, spawnSync } from "node:child_process";
import { chmod, lstat, mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import * as build from "../server/build.js";
import { afterEach, it, expect, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import {
	rollbackApp,
	installApp,
	installPaths,
	removeInstall,
	installedAt,
	gitHubSource,
	checkSourceUpdate,
} from "../server/install.js";
import { restartArgs } from "../server/maintenance.js";
import { selectedRelease } from "../server/platform.ts";

const homes: string[] = [];
afterEach(async () => {
	vi.unstubAllEnvs();
	for (const dir of homes.splice(0)) await rm(dir, { force: true, recursive: true });
});
async function fixture() {
	const home = await mkdtemp(join(tmpdir(), "tome-install-"));
	homes.push(home);
	const paths = installPaths(home);
	const release = join(paths.root, "release-123456");
	const app = join(release, "apps/workspace");
	await mkdir(join(app, "bin"), { recursive: true });
	await writeFile(join(app, "bin/tome.mjs"), "");
	await mkdir(join(home, ".local/bin"), { recursive: true });
	await symlink(release, paths.current);
	await symlink(join(paths.current, "apps/workspace/bin/tome.mjs"), paths.bin);
	await mkdir(paths.data);
	await writeFile(join(paths.data, ".tome-data"), "managed");
	await writeFile(join(paths.data, "master.key"), "fixture");
	await writeFile(join(paths.data, "tome.sqlite"), "fixture db");
	await writeFile(join(release, ".tome-install"), "managed");
	return { paths, app, home };
}
it("restarts on the bound port without extra tabs or dropping worker and extension options", () => {
	const flags = ["--session-workers", "--extension", "/tmp/test module.mjs", "--without-apps", "notes"];
	const args = restartArgs(["--port", "0", "--open", ...flags], 4256);
	expect(args).toEqual([...flags, "--port", "4256"]);
	expect(restartArgs(args, 4256)).toEqual(args);
	expect(restartArgs([], 4188)).toEqual(["--port", "4188"]);
});
it("accepts GitHub HTTPS repositories without credentials, arguments or additional paths", () => {
	expect(gitHubSource("https://github.com/sample/tome.git")).toBe("https://github.com/sample/tome.git");
	for (const invalid of [
		"https://key@github.com/sample/tome",
		"https://invalid.local/a/b",
		"file:///tmp/tome",
		"--upload-pack",
		"https://github.com/user/app/more",
	])
		expect(() => gitHubSource(invalid)).toThrow();
});
it.skipIf(process.platform === "win32").each(["remove", "backup", "erase"] as const)(
	"preserves external files on %s",
	async (action) => {
		const { paths, app, home } = await fixture();
		const external = join(home, "my-project");
		await writeFile(external, "preserve");
		await symlink(external, join(paths.data, "pointer"));
		await mkdir(join(paths.data, "desktop-webview"));
		await writeFile(join(paths.data, "desktop-webview", "cookies"), "local");
		await writeFile(join(paths.data, "server.lock"), "host pid");
		expect(installedAt(paths, app)).toBe(true);
		const backup = removeInstall(paths, app, action);
		expect(existsSync(paths.bin)).toBe(false);
		expect(existsSync(app)).toBe(false);
		expect(existsSync(paths.data)).toBe(action === "remove");
		expect(existsSync(join(backup ?? paths.data, "desktop-webview", "cookies"))).toBe(action !== "erase");
		expect(await readFile(external, "utf8")).toBe("preserve");
		if (action === "backup") {
			assertPresent(backup);
			expect(existsSync(join(backup, "server.lock"))).toBe(false);
			expect(await readFile(join(backup, "master.key"), "utf8")).toBe("fixture");
			expect(await readFile(join(backup, "tome.sqlite"), "utf8")).toBe("fixture db");
		}
	},
);
it.skipIf(process.platform === "win32")("refuses an unmanaged directory or a substituted data link", async () => {
	const { paths, app, home } = await fixture();
	expect(() => removeInstall(paths, home, "erase")).toThrow();
	await writeFile(join(paths.data, ".tome-data"), "unrelated");
	expect(() => removeInstall(paths, app, "erase")).toThrow();
	expect(await readFile(join(paths.data, "tome.sqlite"), "utf8")).toBe("fixture db");
	await rm(paths.data, { recursive: true });
	await symlink(home, paths.data);
	expect(() => removeInstall(paths, app, "erase")).toThrow();
	expect(existsSync(app)).toBe(true);
});

it.skipIf(process.platform === "win32")("keeps builds quiet and leaves a private diagnostic on failure", async () => {
	const home = await realpath(await mkdtemp(join(tmpdir(), "tome-output-")));
	homes.push(home);
	const source = join(home, "source");
	const bin = join(source, "apps/workspace/bin");
	await mkdir(bin, { recursive: true });
	const manifest = { name: "fixture", version: "1.0.0", scripts: { build: "node build.mjs" } };
	await writeFile(join(source, "package.json"), JSON.stringify(manifest));
	await writeFile(
		join(source, "package-lock.json"),
		JSON.stringify({ lockfileVersion: 3, packages: { "": { name: manifest.name, version: manifest.version } } }),
	);
	await writeFile(join(bin, "tome.mjs"), "process.exitCode=0");
	await writeFile(
		join(source, "build.mjs"),
		"console.error('compiler detail'); if (process.env.FAIL_BUILD) process.exit(4)",
	);
	const env = {
		...process.env,
		HOME: home,
		TMPDIR: home,
		GIT_CONFIG_GLOBAL: "/dev/null",
		GIT_CONFIG_NOSYSTEM: "1",
		npm_config_offline: "true",
	};
	const git = (...args: string[]) => execFileSync("git", args, { cwd: source, env });
	git("init", "--quiet");
	git("remote", "add", "origin", "https://github.com/example/tome.git");
	git("add", "-A");
	git("-c", "user.name=Test", "-c", "user.email=test@localhost", "commit", "-qm", "Installer");
	const install = (fail: boolean, verbose = false) =>
		spawnSync(process.execPath, [fileURLToPath(new URL("../server/install.ts", import.meta.url)), "--web"], {
			cwd: source,
			encoding: "utf8",
			env: { ...env, FAIL_BUILD: fail ? "1" : "", TOME_INSTALL_VERBOSE: verbose ? "1" : "0" },
		});
	const failed = install(true);
	expect(failed.status).toBe(1);
	expect(failed.stderr).toContain("Building workspace");
	expect(failed.stderr).not.toContain("compiler detail");
	const log = failed.stderr.match(/Build log: (.+)/)?.[1];
	assertPresent(log);
	expect((await lstat(log)).mode & 0o077).toBe(0);
	expect(await readFile(log, "utf8")).toContain("compiler detail");
	expect(existsSync(installPaths(home).current)).toBe(false);
	const verbose = install(true, true);
	expect(verbose.status).toBe(1);
	expect(verbose.stderr).toContain("compiler detail");
	expect(verbose.stderr).not.toContain("Build log:");
	const success = install(false);
	expect(success.status, success.stderr).toBe(0);
	const output = success.stderr + success.stdout;
	expect(output).toContain("Installed tome");
	expect(output).toContain("--open");
	expect(output).not.toMatch(/compiler detail|Build log:/);
	expect(output).not.toContain("\x1b");
	expect(output.trim().split("\n").length).toBeLessThan(12);
});

it.skipIf(process.platform === "win32").each(process.platform === "linux" ? ["desktop", "web"] : ["web"])(
	"publishes the %s launchers together and keeps the working release on build failure",
	async (mode) => {
		const home = await realpath(await mkdtemp(join(tmpdir(), "tome-clone-")));
		homes.push(home);
		const paths = installPaths(home);
		const desktop = mode === "desktop";
		const launcher = join(home, ".local/bin/tome-desktop");
		const menu = join(home, ".local/share/applications/tome.desktop");
		const source = join(home, "checkout");
		const bin = join(source, "apps/workspace/bin");
		await mkdir(bin, { recursive: true });
		vi.stubEnv("GIT_CONFIG_GLOBAL", join(home, "test.gitconfig"));
		vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
		vi.stubEnv("npm_config_offline", "true");
		vi.stubEnv("TMPDIR", home);
		const git = (...argv: string[]) => execFileSync("git", argv, { cwd: source });
		const url = "https://github.com/example/tome.git";
		git("init", "--quiet", "--initial-branch=main");
		git("remote", "add", "origin", url);
		git("config", "--global", `url.file://${source}.insteadOf`, url);
		await writeFile(
			join(source, "package.json"),
			JSON.stringify({
				name: "test-install",
				version: "1.0.0",
				scripts: { build: "node --check apps/workspace/bin/tome.mjs" },
			}),
		);
		await writeFile(
			join(source, "package-lock.json"),
			JSON.stringify({
				name: "test-install",
				version: "1.0.0",
				lockfileVersion: 3,
				packages: { "": { name: "test-install", version: "1.0.0" } },
			}),
		);
		const commit = async (value: string) => {
			await writeFile(join(bin, "tome.mjs"), value);
			git("add", "-A");
			git("-c", "user.name=Test", "-c", "user.email=test@localhost", "commit", "-qm", "Test build");
		};
		await commit('console.log("one")');
		if (!desktop) {
			await expect(installApp(installPaths(home, "freebsd"), undefined, source)).rejects.toThrow(/supports Linux/);
			const windows = installPaths(home, "win32");
			await installApp(windows, undefined, source);
			const installed = join(selectedRelease(windows), "apps/workspace");
			expect(installedAt(windows, installed)).toBe(true);
			expect(await readFile(windows.bin, "utf8")).toContain("tome.mjs");
			removeInstall(windows, installed, "erase");
			expect(existsSync(windows.bin)).toBe(false);
		}
		if (desktop) {
			const tools = join(home, "tools");
			await mkdir(tools);
			vi.stubEnv("PATH", `${tools}:${process.env.PATH}`);
			vi.stubEnv("CARGO_TARGET_DIR", join(home, "target"));
			await writeFile(
				join(tools, "cargo"),
				`#!/bin/sh
set -eu
test ! -e "$CARGO_TARGET_DIR/fail"
mkdir -p "$CARGO_TARGET_DIR/launcher"
printf '#!/bin/sh\necho "$TOME_DESKTOP_WEBVIEW"\n' > "$CARGO_TARGET_DIR/launcher/tome-desktop"
chmod +x "$CARGO_TARGET_DIR/launcher/tome-desktop"
`,
				{ mode: 0o755 },
			);
			await mkdir(join(home, ".local/share/applications"), { recursive: true });
			await writeFile(menu, "user launcher");
			await expect(installApp(paths, undefined, source, true)).rejects.toThrow();
			expect(await readFile(menu, "utf8")).toBe("user launcher");
			await rm(menu);
			const contender = vi
				.spyOn(build, "buildWorkspace")
				.mockImplementationOnce(async () => writeFile(menu, "new launcher"));
			try {
				await expect(installApp(paths, undefined, source, true)).rejects.toMatchObject({ code: "EEXIST" });
				expect(await readFile(menu, "utf8")).toBe("new launcher");
				for (const link of [launcher, paths.bin, paths.current])
					await expect(lstat(link)).rejects.toMatchObject({ code: "ENOENT" });
			} finally {
				contender.mockRestore();
				await rm(menu);
			}
		}
		const lockfile = await readFile(join(source, "package-lock.json"), "utf8");
		const installedLockfile = () => readFile(join(paths.current, "package-lock.json"), "utf8");
		await installApp(paths, undefined, source, desktop);
		expect(await installedLockfile()).toBe(lockfile);
		expect(existsSync(launcher)).toBe(desktop);
		expect(existsSync(menu)).toBe(desktop);
		if (desktop) {
			expect(await readFile(menu, "utf8")).toContain(launcher);
			expect(execFileSync(launcher, [], { encoding: "utf8" }).trim()).toBe(join(paths.data, "desktop-webview"));
		}
		const app = join(await realpath(paths.current), "apps/workspace");
		await writeFile(join(paths.data, "work.txt"), "mine");
		const connection = () => new DatabaseSync(join(paths.data, "tome.sqlite"));
		let db = connection();
		db.exec("CREATE TABLE messages (body TEXT); CREATE TABLE tome_app_migrations(id INTEGER,name TEXT);");
		db.close();
		expect(() => rollbackApp(paths, app)).toThrow(/No previous/);
		await installApp(paths, app);
		const initial = await checkSourceUpdate(paths, app);
		expect(initial).toEqual({
			repository: url,
			installed: initial.latest,
			latest: git("rev-parse", "HEAD").toString().trim(),
		});
		await commit('throw new Error("Startup failed")');
		const offered = await checkSourceUpdate(paths, app);
		expect(offered.latest).not.toBe(initial.installed);
		await expect(installApp(paths, app)).rejects.toThrow();
		expect(installedAt(paths, app)).toBe(true);
		await commit('console.log("two")');
		const beforeActivate = vi.fn(async () => {});
		const buildAttempt = vi.spyOn(build, "buildWorkspace");
		await expect(
			installApp(paths, app, source, desktop, { ...offered, installed: offered.latest, beforeActivate }),
		).rejects.toThrow("The installation changed");
		await expect(installApp(paths, app, source, desktop, { ...offered, beforeActivate })).rejects.toThrow(/changed/);
		expect(buildAttempt).not.toHaveBeenCalled();
		expect(beforeActivate).not.toHaveBeenCalled();
		buildAttempt.mockRestore();
		expect(installedAt(paths, app)).toBe(true);
		const marker = join(paths.data, ".tome-data");
		const changed = vi
			.spyOn(build, "buildWorkspace")
			.mockImplementationOnce(async () => writeFile(marker, "unmanaged"));
		try {
			await expect(installApp(paths, app)).rejects.toThrow("managed data folder");
			expect(installedAt(paths, app)).toBe(true);
			expect(await readFile(marker, "utf8")).toBe("unmanaged");
		} finally {
			changed.mockRestore();
			await writeFile(marker, "managed");
		}
		if (desktop) {
			const fail = join(home, "target/fail");
			await writeFile(fail, "");
			await expect(installApp(paths, app)).rejects.toThrow();
			expect(installedAt(paths, app)).toBe(true);
			await rm(fail);
		}
		const next = await checkSourceUpdate(paths, app);
		await installApp(paths, app, source, desktop, { ...next, beforeActivate });
		expect(beforeActivate).toHaveBeenCalledOnce();
		expect(await installedLockfile()).toBe(lockfile);
		expect(await readFile(paths.bin, "utf8")).toContain("two");
		expect(await readFile(join(paths.data, "work.txt"), "utf8")).toBe("mine");
		const newer = join(await realpath(paths.current), "apps/workspace");
		expect(existsSync(app)).toBe(true);
		const oldEntry = join(app, "bin/tome.mjs");
		const original = await readFile(oldEntry);
		await writeFile(oldEntry, 'throw new Error("unreviewed")');
		expect(() => rollbackApp(paths, newer)).toThrow(/has changed/);
		expect(installedAt(paths, newer)).toBe(true);
		await writeFile(oldEntry, original);
		db = connection();
		db.exec("INSERT INTO messages VALUES('saved'); INSERT INTO tome_app_migrations VALUES (1,'moved');");
		db.close();
		expect(() => rollbackApp(paths, newer)).toThrow(/schema changed/);
		expect(installedAt(paths, newer)).toBe(true);
		db = connection();
		db.exec("DELETE FROM tome_app_migrations");
		db.close();
		rollbackApp(paths, newer);
		expect(installedAt(paths, app)).toBe(true);
		expect(await readFile(paths.bin, "utf8")).toContain("one");
		db = connection();
		expect(db.prepare("SELECT * FROM messages").get()).toEqual({ body: "saved" });
		db.close();
		// Launch a separate runtime so the reverse switch relies only on state saved on disk.
		execFileSync(
			process.execPath,
			[
				"--import",
				"tsx",
				"--input-type=module",
				"-e",
				'import { installPaths, rollbackApp } from "./plugins/installation/server/install.ts"; rollbackApp(installPaths(), process.argv[1]);',
				app,
			],
			{
				cwd: fileURLToPath(new URL("../../../", import.meta.url)),
				env: { ...process.env, HOME: home, USERPROFILE: home },
				timeout: 30000,
			},
		);
		expect(installedAt(paths, newer)).toBe(true);
		expect(await readFile(paths.bin, "utf8")).toContain("two");
		await commit('console.log("three")');
		if (!desktop && process.getuid?.() !== 0) {
			const locked = join(app, "bin");
			const output = vi.spyOn(process.stderr, "write");
			await chmod(locked, 0o555);
			try {
				await installApp(paths, newer);
				expect(output.mock.calls.some(([message]) => String(message).includes("remove the unused release"))).toBe(
					true,
				);
				expect(existsSync(app)).toBe(true);
			} finally {
				output.mockRestore();
				if (existsSync(locked)) await chmod(locked, 0o755);
			}
		} else {
			await installApp(paths, newer);
			expect(existsSync(app)).toBe(false);
		}
		expect(await readFile(paths.bin, "utf8")).toContain("three");
		if (desktop)
			expect(execFileSync(launcher, [], { encoding: "utf8" }).trim()).toBe(join(paths.data, "desktop-webview"));
		removeInstall(paths, join(await realpath(paths.current), "apps/workspace"), "remove");
		expect(existsSync(newer)).toBe(false);
		for (const file of [launcher, menu]) await expect(lstat(file)).rejects.toMatchObject({ code: "ENOENT" });
	},
	60000,
);

it.skipIf(process.platform !== "linux")("rolls back a failed login service and manages only its own unit", async () => {
	const { home, app } = await fixture();
	const file = join(home, "systemd/user/run.tome.host.service");
	const log = join(home, "commands");
	vi.stubEnv("HOME", home);
	vi.stubEnv("XDG_CONFIG_HOME", home);
	vi.stubEnv("PATH", home);
	await writeFile(join(home, "systemctl"), '#!/bin/sh\necho "$*" >> "$HOME/commands"\n[ "$2" != "$FAIL_COMMAND" ]\n', {
		mode: 0o700,
	});
	vi.resetModules();
	vi.doMock("../../../src/app-paths.js", () => ({ appRoot: app }));
	try {
		const { backgroundCommand: run, backgroundEnabled } = await import("../server/background.js");
		vi.stubEnv("FAIL_COMMAND", "start");
		expect(() => run(["enable"])).toThrow(/systemctl/);
		expect(backgroundEnabled()).toBe(false);
		expect(await readFile(log, "utf8")).toContain("--user disable run.tome.host.service");
		vi.stubEnv("FAIL_COMMAND", "");
		await writeFile(log, "");
		run(["enable", "--port", "4678"], process.env);
		expect((await lstat(file)).mode & 0o777).toEqual(0o600);
		expect(await readFile(file, "utf8")).toContain("--port 4678");
		expect(() => run(["enable"])).toThrow(/current service/);
		expect(await readFile(log, "utf8")).not.toContain("--user start");
		for (const action of ["status", "restart", "stop"]) run([action]);
		expect(backgroundEnabled()).toBe(true);
		run(["disable"]);
		expect(backgroundEnabled()).toBe(false);
		expect((await readFile(log, "utf8")).trim().split("\n").slice(-5)).toEqual([
			"--user status --no-pager run.tome.host.service",
			"--user restart run.tome.host.service",
			"--user stop run.tome.host.service",
			"--user disable --now run.tome.host.service",
			"--user daemon-reload",
		]);
		await writeFile(file, "foreign unit");
		expect(() => run(["disable"])).toThrow(/another installation/);
		expect(await readFile(file, "utf8")).toBe("foreign unit");
	} finally {
		vi.doUnmock("../../../src/app-paths.js");
	}
});

it("rejects unexpected installer arguments and missing source metadata before changing launchers", async () => {
	const home = await mkdtemp(join(tmpdir(), "tome-installer-"));
	homes.push(home);
	const entry = fileURLToPath(new URL("../server/install.ts", import.meta.url));
	for (const arg of ["--unknown", "--web"]) {
		const result = spawnSync(process.execPath, ["--import", "tsx", entry, arg], {
			encoding: "utf8",
			timeout: 30_000,
			env: { ...process.env, HOME: home, USERPROFILE: home, GIT_DIR: join(home, "absent") },
		});
		expect(result.status).toBe(1);
		expect(result.stderr).toContain(arg === "--web" ? "tome  •" : "Usage: npm run install:app");
		expect(existsSync(installPaths(home).root)).toBe(false);
	}
});
