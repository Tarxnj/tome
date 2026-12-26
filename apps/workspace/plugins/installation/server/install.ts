import { execFileSync } from "node:child_process";
import {
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readlinkSync,
	realpathSync,
	renameSync,
	rmSync,
	symlinkSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import { requireSupportedNode } from "./node-version.ts";
import { buildWorkspace, cloneWorkspace } from "./build.ts";

export function installPaths(directory = homedir()) {
	const home = realpathSync(directory);
	const root = join(home, ".local/share/tome");
	const share = (directory === homedir() && process.env.XDG_DATA_HOME) || join(home, ".local/share");
	return {
		root,
		current: join(root, "current"),
		bin: join(home, ".local/bin/tome"),
		data: join(root, "data"),
		desktop: join(home, ".local/bin/tome-desktop"),
		menu: join(share, "applications/tome.desktop"),
	};
}
type InstallPaths = ReturnType<typeof installPaths>;
const entry = "apps/workspace/bin/tome.mjs";

function writeDesktopLaunchers(paths: InstallPaths, release: string) {
	const project = "apps/workspace/desktop/src-tauri";
	const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
	writeFileSync(
		join(release, "tome-desktop"),
		[
			"#!/bin/sh",
			`export PATH=${quote(dirname(process.execPath))}:"$PATH"`,
			`export TOME_DESKTOP_WEBVIEW=${quote(join(paths.data, "desktop-webview"))}`,
			`exec ${quote(join(paths.current, "desktop-bin"))} "$@"`,
			"",
		].join("\n"),
		{ flag: "wx", mode: 0o755 },
	);
	const command = paths.desktop
		.replaceAll("%", "%%")
		.replace(/["$\\\x60]/g, "\\$&")
		.replaceAll("\\", "\\\\");
	writeFileSync(
		join(release, "tome.desktop"),
		[
			"[Desktop Entry]",
			"Type=Application",
			"Name=tome",
			`Exec="${command}"`,
			`Icon=${join(paths.current, project, "icons/icon.png").replaceAll("\\", "\\\\")}`,
			"Terminal=false",
			"Categories=Development;",
			"",
		].join("\n"),
		{ flag: "wx" },
	);
}

export function gitHubSource(url: string) {
	if (!/^https:\/\/github\.com\/[\w-]+\/[\w.-]+$/.test(url) || [".", ".."].includes(basename(url)))
		throw new Error("Use a GitHub HTTPS checkout without credentials in its URL.");
	return url;
}

function releaseFor(app: string) {
	return resolve(app, "../..");
}

export function installedAt(paths: InstallPaths, app: string) {
	const release = releaseFor(app);
	return (
		dirname(release) === paths.root &&
		/^release-[A-Za-z0-9]+$/.test(basename(release)) &&
		resolve(app) === join(release, "apps/workspace") &&
		lstatSync(paths.root).isDirectory() &&
		lstatSync(release).isDirectory() &&
		readlinkSync(paths.current) === release &&
		readlinkSync(paths.bin) === join(paths.current, entry) &&
		readFileSync(join(release, ".tome-install"), "utf8") === "managed"
	);
}

export function checkData(paths: InstallPaths, allowMissing = false) {
	const data = lstatSync(paths.data, { throwIfNoEntry: false });
	if (!data && allowMissing) return;
	const marker = join(paths.data, ".tome-data");
	if (
		!data?.isDirectory() ||
		!lstatSync(marker, { throwIfNoEntry: false })?.isFile() ||
		readFileSync(marker, "utf8") !== "managed"
	)
		throw new Error("The managed data folder was replaced. No files were removed.");
}

export function removeInstall(paths: InstallPaths, app: string, action: "remove" | "backup" | "erase") {
	if (!installedAt(paths, app)) throw new Error("Refusing to remove an unmanaged installation.");
	checkData(paths);
	let backup: string | undefined;
	if (action !== "remove") {
		const folder = mkdtempSync(join(paths.root, "saved-"));
		backup = join(folder, "data");
		renameSync(paths.data, backup);
		if (action === "erase") {
			rmSync(folder, { recursive: true });
			backup = undefined;
		} else rmSync(join(backup, "server.lock"), { force: true });
	}
	for (const link of [paths.desktop, paths.menu]) {
		if (
			lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink() &&
			readlinkSync(link) === join(paths.current, basename(link))
		)
			unlinkSync(link);
	}
	unlinkSync(paths.bin);
	unlinkSync(paths.current);
	rmSync(releaseFor(app), { recursive: true });
	return backup;
}

function git(cwd: string, ...args: string[]) {
	return execFileSync("git", args, {
		cwd,
		encoding: "utf8",
		env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
	}).trim();
}
export async function installApp(
	paths: InstallPaths,
	app?: string,
	checkout = process.cwd(),
	desktop = !!app && existsSync(join(releaseFor(app), "desktop-bin")),
) {
	requireSupportedNode();
	if (process.platform === "win32") throw new Error("Use the source checkout on Windows.");
	const start = performance.now();
	const source = app ? releaseFor(app) : checkout;
	const repo = gitHubSource(git(source, "config", "--get", "remote.origin.url"));
	if (app && !installedAt(paths, app)) throw new Error("Start the current managed version before updating.");
	mkdirSync(dirname(paths.bin), { recursive: true });
	mkdirSync(paths.root, { recursive: true, mode: 0o700 });
	if (!lstatSync(paths.root).isDirectory()) throw new Error("Use a regular installation folder.");
	checkData(paths, !app);
	const links: [string, string][] = [[paths.bin, entry]];
	if (desktop) {
		if (process.platform !== "linux") throw new Error("The managed desktop launcher requires Linux.");
		for (const link of [paths.desktop, paths.menu]) links.push([link, basename(link)]);
	}
	if (!app && [paths.current, ...links.map(([path]) => path)].some((p) => lstatSync(p, { throwIfNoEntry: false })))
		throw new Error(
			"An installation or a conflicting tome launcher already exists. Use tome update for a managed installation.",
		);
	const release = mkdtempSync(join(paths.root, "release-"));
	const next = `${release}.link`;
	let linked = false;
	try {
		await cloneWorkspace(release, app ? repo : source);
		if (!app) git(release, "remote", "set-url", "origin", repo);
		const version = git(release, "rev-parse", "HEAD");
		if (app && version === git(source, "rev-parse", "HEAD")) {
			console.log("tome is up to date.");
			return;
		}
		await buildWorkspace({ release, entry, desktop });
		checkData(paths, !app);
		if (desktop) writeDesktopLaunchers(paths, release);
		writeFileSync(join(release, ".tome-install"), "managed", { flag: "wx" });
		if (app) {
			symlinkSync(release, next);
			if (!installedAt(paths, app)) throw new Error("The installation changed while preparing this update.");
			renameSync(next, paths.current);
		} else {
			if (!existsSync(paths.data)) {
				mkdirSync(paths.data, { mode: 0o700 });
				writeFileSync(join(paths.data, ".tome-data"), "managed", { mode: 0o600, flag: "wx" });
			}
			const created: string[] = [];
			try {
				for (const [path, file] of links) {
					mkdirSync(dirname(path), { recursive: true });
					symlinkSync(join(paths.current, file), path);
					created.push(path);
				}
				symlinkSync(release, paths.current);
			} catch (error) {
				for (const path of created) unlinkSync(path);
				throw error;
			}
		}
		linked = true;
		if (app) rmSync(source, { recursive: true });
		const seconds = ((performance.now() - start) / 1000).toFixed(1);
		const launch = desktop ? `Open tome from the app menu or run ${paths.desktop}` : `Start with ${paths.bin} --open`;
		process.stdout.write(`  ✓  Installed tome ${version.slice(0, 12)} in ${seconds}s\n     ${launch}\n`);
	} finally {
		rmSync(next, { force: true });
		if (!linked) rmSync(release, { recursive: true, force: true });
	}
}
if (import.meta.main) {
	const args = process.argv.slice(2);
	if (args.length && (args.length !== 1 || args[0] !== "--web"))
		throw new Error("Usage: npm run install:app [-- --web]");
	const desktop = process.platform === "linux" && !args.length;
	try {
		await installApp(installPaths(), undefined, process.cwd(), desktop);
	} catch (error) {
		process.stderr.write(`tome  •  ${error instanceof Error ? error.message : String(error)}\n`);
		process.exitCode = 1;
	}
}
