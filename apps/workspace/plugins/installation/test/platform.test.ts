import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, readlink, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import {
	hostEntry,
	installPaths,
	readPointer,
	writeMacApp,
	writeWindowsLaunchers,
	windowsLauncherOwned,
} from "../server/platform.js";
import {
	activateRelease,
	checkRollbackData,
	previousRelease,
	recordRelease,
	recordRollback,
	verifyRelease,
} from "../server/release-state.js";
import { installedAt, removeInstall, rollbackApp } from "../server/install.js";

async function fixture(platform: "darwin" | "win32") {
	const home = await realpath(await mkdtemp(join(tmpdir(), "tome launcher with spaces ")));
	onTestFinished(() => rm(home, { recursive: true, force: true }));
	const paths = installPaths(home, platform);
	await mkdir(paths.data, { recursive: true });
	await writeFile(join(paths.data, ".tome-data"), "managed");
	for (const release of ["release-1", "release-2"]) {
		const target = join(paths.root, release);
		await mkdir(join(target, "apps/workspace/bin"), { recursive: true });
		await writeFile(
			join(target, hostEntry),
			`console.log(JSON.stringify([${JSON.stringify(release)},...process.argv.slice(2)]))`,
		);
		await writeFile(join(target, ".tome-install"), "managed");
		recordRelease(target, "b".repeat(40));
	}
	return paths;
}

it("uses a per-user Windows pointer without symbolic links and keeps launcher ownership across upgrades", async () => {
	const paths = await fixture("win32");
	const app = (id: number) => join(paths.root, `release-${id}`, "apps/workspace");
	const invoke = () =>
		execFileSync(process.execPath, [join(paths.root, "bin/tome.mjs"), "show", "a b"], {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "pipe"],
		}).trim();
	writeWindowsLaunchers(paths, false);
	expect(windowsLauncherOwned(paths)).toBe(true);
	activateRelease(paths, "release-1");
	expect(invoke()).toBe('["release-1","show","a b"]');
	recordRollback(join(paths.root, "release-1"), paths.data);
	activateRelease(paths, "release-2", "release-1");
	expect(invoke()).toBe('["release-2","show","a b"]');
	expect(installedAt(paths, app(1))).toBe(false);
	expect(installedAt(paths, app(2))).toBe(true);
	rollbackApp(paths, app(2));
	expect(invoke()).toBe('["release-1","show","a b"]');
	expect(readPointer(paths).previous).toBe("release-2");
	const payload = await readFile(paths.current);
	await writeFile(paths.current, JSON.stringify({ format: 1, release: "../release-1" }));
	expect(() => invoke()).toThrow();
	expect(() => removeInstall(paths, app(1), "erase")).toThrow("unmanaged");
	expect(existsSync(paths.data)).toBe(true);
	await writeFile(paths.current, payload);
	const launcher = join(paths.root, "bin/tome.mjs");
	const original = await readFile(launcher);
	await writeFile(launcher, Buffer.concat([original, Buffer.from(" ")]));
	expect(windowsLauncherOwned(paths)).toBe(false);
	expect(() => removeInstall(paths, app(1), "erase")).toThrow("unmanaged");
	expect(existsSync(paths.data)).toBe(true);
	await writeFile(launcher, original);
	await writeFile(paths.desktop, "user file");
	const backup = removeInstall(paths, app(1), "backup");
	expect(backup).toBeTruthy();
	expect(existsSync(paths.current)).toBe(false);
	expect(existsSync(paths.bin)).toBe(false);
	expect(await readFile(paths.desktop, "utf8")).toBe("user file");
});

it.skipIf(process.platform === "win32")(
	"writes a macOS app with a real Node executable, a managed CLI path and its own data folder",
	async () => {
		const paths = await fixture("darwin");
		const root = join(paths.root, "release-1");
		await writeFile(
			join(root, "desktop-bin"),
			'#!/bin/sh\n"$TOME_NODE" "$TOME_SERVER_ENTRY" "$TOME_DATA_DIR" "$@"\n',
			{ mode: 0o755 },
		);
		writeMacApp(paths, root);
		activateRelease(paths, "release-1");
		expect(paths.menu).toMatch(/Applications\/tome\.app$/);
		expect(await readFile(join(root, "tome.app/Contents/Info.plist"), "utf8")).toContain("run.tome.desktop");
		expect(execFileSync(join(root, "tome-desktop"), ["a b"], { encoding: "utf8" }).trim()).toBe(
			JSON.stringify(["release-1", paths.data, "a b"]),
		);
	},
);

it.skipIf(process.platform === "win32")(
	"publishes the first link exclusively and replaces it only during a managed update",
	async () => {
		const paths = await fixture("darwin");
		const missing = join(paths.root, "gone");
		await symlink(missing, paths.current);
		expect(() => activateRelease(paths, "release-1")).toThrow(/EEXIST/);
		expect(await readlink(paths.current)).toBe(missing);
		await rm(paths.current);
		activateRelease(paths, "release-1");
		expect(() => activateRelease(paths, "release-2")).toThrow(/EEXIST/);
		expect(await readlink(paths.current)).toBe(join(paths.root, "release-1"));
		activateRelease(paths, "release-2", "release-1");
		expect(await readlink(paths.current)).toBe(join(paths.root, "release-2"));
		expect(previousRelease(paths)).toBe(join(paths.root, "release-1"));
	},
);

it("refuses to adopt another directory, duplicate release pointer or unlisted file", async () => {
	const paths = await fixture("win32");
	const dir = join(paths.root, "release-1");
	expect(() => activateRelease(paths, "release-1", "release-1")).toThrow("Invalid release name");
	expect(() => activateRelease(paths, "release-1", "..")).toThrow("Invalid release name");
	activateRelease(paths, "release-1");
	expect(() => activateRelease(paths, "release-2")).toThrow();
	expect(readPointer(paths).release).toBe("release-1");
	expect(verifyRelease(dir).commit).toBe("b".repeat(40));
	await writeFile(join(dir, "unexpected"), "new file");
	expect(() => verifyRelease(dir)).toThrow("changed");
});

it("restarts the selected Windows host in the same terminal on the bound port", async () => {
	const paths = await fixture("win32");
	const tty = join(paths.root, "tty.mjs");
	await writeFile(tty, 'Object.defineProperty(process.stdin, "isTTY", {value:true});');
	await writeFile(
		join(paths.root, "release-1", hostEntry),
		`
 import {writeFileSync} from "node:fs";
 writeFileSync(${JSON.stringify(paths.current)},JSON.stringify({format:1,release:"release-2",previous:"release-1"}));
 process.send({type:"tome-restart",args:["--port","4282","--session-workers"]});`,
	);
	writeWindowsLaunchers(paths, false);
	activateRelease(paths, "release-1");
	const output = execFileSync(
		process.execPath,
		[
			"--import",
			pathToFileURL(tty).href,
			join(paths.root, "bin/tome.mjs"),
			"--port",
			"0",
			"--open",
			"--session-workers",
		],
		{ encoding: "utf8", timeout: 10000 },
	);
	expect(JSON.parse(output)).toEqual(["release-2", "--port", "4282", "--session-workers"]);
});

it("restores the Windows release pointer and leaves the original data in place on a failed unlock", async () => {
	const paths = await fixture("win32");
	writeWindowsLaunchers(paths, false);
	activateRelease(paths, "release-1");
	const app = join(paths.root, "release-1/apps/workspace");
	const prior = await readdir(paths.root);
	expect(() =>
		removeInstall(paths, app, "backup", () => {
			expect(existsSync(paths.current)).toBe(false);
			throw new Error("Database busy");
		}),
	).toThrow("Database busy");
	expect(await readdir(paths.root)).toEqual(prior);
	expect(installedAt(paths, app)).toBe(true);
	expect(await readFile(join(paths.data, ".tome-data"), "utf8")).toBe("managed");
});

it("refuses a changed rollback target, a repeated manifest entry and a missing release marker", async () => {
	const paths = await fixture("win32");
	const previous = join(paths.root, "release-1");
	activateRelease(paths, "release-1");
	activateRelease(paths, "release-2", "release-1");
	expect(previousRelease(paths)).toBe(previous);
	const manifest = join(previous, ".tome-manifest.json");
	const original = verifyRelease(previous);
	await writeFile(manifest, JSON.stringify({ ...original, files: [...original.files, ...original.files] }));
	expect(() => verifyRelease(previous)).toThrow("Invalid path");
	await rm(manifest);
	await mkdir(manifest);
	expect(() => verifyRelease(previous)).toThrow("saved release was replaced");
	await rm(join(previous, ".tome-install"));
	expect(() => previousRelease(paths)).toThrow("previous release was replaced");
});

it("checks schemas for every workspace owner, allowing document edits and stopping on a new migration", async () => {
	const paths = await fixture("win32");
	const current = join(paths.root, "release-1");
	const spaces = join(paths.data, "workspace-owners");
	for (const owner of ["sage", "ivy"]) {
		const folder = join(spaces, owner, "space");
		await mkdir(folder, { recursive: true });
		const db = new DatabaseSync(join(folder, "state.sqlite"));
		try {
			db.exec("CREATE TABLE notes(body TEXT); CREATE TABLE tome_app_migrations(id INTEGER,name TEXT);");
		} finally {
			db.close();
		}
	}
	recordRollback(current, paths.data);
	const db = new DatabaseSync(join(spaces, "sage/space/state.sqlite"));
	try {
		db.exec("INSERT INTO notes VALUES('new text')");
		checkRollbackData(current, paths.data);
		db.exec("INSERT INTO tome_app_migrations VALUES(1,'migration')");
		expect(() => checkRollbackData(current, paths.data)).toThrow(/schema changed/);
	} finally {
		db.close();
	}
});

it.skipIf(process.platform === "win32")(
	"allows internal release links and refuses changed or external targets before touching data",
	async () => {
		const paths = await fixture("darwin");
		const bundle = join(paths.root, "release-3");
		await mkdir(bundle);
		const link = join(bundle, "library");
		await writeFile(join(bundle, "tool"), "app");
		await symlink("tool", link);
		recordRelease(bundle, "d".repeat(40));
		expect(verifyRelease(bundle).files).toContainEqual({ path: "library", target: "tool" });
		await rm(link);
		await symlink(paths.data, link);
		expect(() => verifyRelease(bundle)).toThrow("leaves its folder");
		await rm(link);
		await symlink(paths.data, paths.current);
		expect(() => readPointer(paths)).toThrow("managed release pointer was replaced");
		const owners = join(paths.data, "workspace-owners");
		await symlink(bundle, owners);
		expect(() => recordRollback(bundle, paths.data)).toThrow("workspace owner folder was replaced");
		await rm(owners);
		await mkdir(owners);
		await symlink(bundle, join(owners, "someone"));
		expect(() => recordRollback(bundle, paths.data)).toThrow("workspace owner folder was replaced");
		execFileSync("mkfifo", [join(bundle, "fifo")]);
		expect(() => verifyRelease(bundle)).toThrow("Unsupported release file");
	},
);
