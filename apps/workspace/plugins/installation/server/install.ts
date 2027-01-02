import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import {
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readlinkSync,
	renameSync,
	rmSync,
	symlinkSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

import { requireSupportedNode } from "./node-version.ts";
import { buildWorkspace, cloneWorkspace } from "./build.ts";
import {
	hostEntry as entry,
	validRelease,
	installPaths,
	readPointer,
	selectedRelease,
	removeWindowsLaunchers,
	windowsLauncherOwned,
	windowsLaunchers,
	writeWindowsLaunchers,
	writeMacApp,
	type InstallPaths,
} from "./platform.ts";
import {
	activateRelease,
	checkRollbackData,
	previousRelease,
	recordRelease,
	recordRollback,
	verifyRelease,
} from "./release-state.ts";
export { installPaths } from "./platform.ts";

function writeDesktopLaunchers(paths: InstallPaths, release: string) {
	if (paths.platform === "win32") return;
	if (paths.platform === "darwin") return writeMacApp(paths, release);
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

export function hasDesktop(paths: InstallPaths, app: string) {
	return existsSync(join(releaseFor(app), paths.platform === "win32" ? "desktop-bin.exe" : "desktop-bin"));
}

export function installedAt(paths: InstallPaths, app: string) {
	const release = releaseFor(app);
	try {
		return (
			dirname(release) === paths.root &&
			validRelease(basename(release)) &&
			resolve(app) === join(release, "apps/workspace") &&
			lstatSync(paths.root).isDirectory() &&
			lstatSync(release).isDirectory() &&
			selectedRelease(paths) === release &&
			lstatSync(join(release, ".tome-install")).isFile() &&
			(paths.platform === "win32"
				? windowsLauncherOwned(paths)
				: readlinkSync(paths.bin) === join(paths.current, entry)) &&
			readFileSync(join(release, ".tome-install"), "utf8") === "managed"
		);
	} catch {
		return false;
	}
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

export function removeInstall(
	paths: InstallPaths,
	app: string,
	action: "remove" | "backup" | "erase",
	unlockWindows?: () => void,
) {
	if (!installedAt(paths, app)) throw new Error("Refusing to remove an unmanaged installation.");
	checkData(paths);
	const previous = readPointer(paths).previous ? previousRelease(paths) : undefined;
	let backup: string | undefined;
	if (action !== "remove") {
		const folder = mkdtempSync(join(paths.root, "saved-"));
		backup = join(folder, "data");
		if (paths.platform === "win32") {
			// Unpublish the entry point before releasing the open SQLite file.
			const pointer = join(folder, "pointer.json");
			renameSync(paths.current, pointer);
			try {
				unlockWindows?.();
				renameSync(paths.data, backup);
			} catch (error) {
				renameSync(pointer, paths.current);
				rmSync(folder, { recursive: true, force: true });
				throw error;
			}
			unlinkSync(pointer);
		} else renameSync(paths.data, backup);
		if (action === "erase") {
			rmSync(folder, { recursive: true });
			backup = undefined;
		} else rmSync(join(backup, "server.lock"), { force: true });
	}
	if (paths.platform === "win32") removeWindowsLaunchers(paths, hasDesktop(paths, app));
	else
		for (const link of [paths.desktop, paths.menu]) {
			if (
				lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink() &&
				readlinkSync(link) ===
					join(paths.current, link === paths.menu && paths.platform === "darwin" ? "tome.app" : basename(link))
			)
				unlinkSync(link);
		}
	if (paths.platform !== "win32") unlinkSync(paths.bin);
	if (paths.platform !== "win32" || action === "remove") unlinkSync(paths.current);
	rmSync(releaseFor(app), { recursive: true });
	if (previous) rmSync(previous, { recursive: true });
	return backup;
}

export function rollbackApp(paths: InstallPaths, app: string) {
	if (!installedAt(paths, app)) throw new Error("Start the current managed version before rolling back.");
	checkData(paths);
	const previous = previousRelease(paths);
	verifyRelease(previous);
	checkRollbackData(previous, paths.data);
	execFileSync(process.execPath, [join(previous, entry), "--help"], {
		cwd: previous,
		stdio: "ignore",
		timeout: 30_000,
	});
	if (!installedAt(paths, app)) throw new Error("The installation changed while checking the previous release.");
	recordRollback(releaseFor(app), paths.data);
	activateRelease(paths, basename(previous), basename(releaseFor(app)));
}

function git(cwd: string, ...args: string[]) {
	return execFileSync("git", args, {
		cwd,
		windowsHide: true,
		encoding: "utf8",
		env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
	}).trim();
}

export class SourceChanged extends Error {}

export async function checkSourceUpdate(paths: InstallPaths, app: string, signal?: AbortSignal) {
	if (!installedAt(paths, app)) throw new Error("Start the current managed version before updating.");
	const source = releaseFor(app);
	const repository = gitHubSource(git(source, "config", "--get", "remote.origin.url"));
	const installed = git(source, "rev-parse", "HEAD");
	const { stdout } = await promisify(execFile)(
		"git",
		["ls-remote", "--exit-code", "--refs", "--", repository, "refs/heads/main"],
		{
			cwd: source,
			windowsHide: true,
			env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
			timeout: 15_000,
			maxBuffer: 4096,
			signal,
		},
	);
	const latest = /^([0-9a-f]{40})\trefs\/heads\/main$/.exec(stdout.trim())?.[1];
	if (!latest || !/^[0-9a-f]{40}$/.test(installed)) throw new Error("Unable to identify the main branch.");
	return { repository, installed, latest };
}

export type SourceUpdate = Awaited<ReturnType<typeof checkSourceUpdate>> & {
	signal?: AbortSignal;
	building?(): void;
	beforeActivate(): Promise<void>;
};

export async function installApp(
	paths: InstallPaths,
	app?: string,
	checkout = process.cwd(),
	desktop = !!app && hasDesktop(paths, app),
	update?: SourceUpdate,
) {
	requireSupportedNode();
	const start = performance.now();
	const source = app ? releaseFor(app) : checkout;
	const repo = gitHubSource(git(source, "config", "--get", "remote.origin.url"));
	if (update && (!app || update.repository !== repo || update.installed !== git(source, "rev-parse", "HEAD")))
		throw new SourceChanged("The installation changed. Check for updates again.");
	if (app && !installedAt(paths, app)) throw new Error("Start the current managed version before updating.");
	if (paths.platform !== "linux" && paths.platform !== "darwin" && paths.platform !== "win32")
		throw new Error("Managed installation supports Linux, macOS and Windows.");
	mkdirSync(paths.root, { recursive: true, mode: 0o700 });
	if (!lstatSync(paths.root).isDirectory()) throw new Error("Use a regular installation folder.");
	mkdirSync(dirname(paths.bin), { recursive: true });
	if (!lstatSync(dirname(paths.bin)).isDirectory()) throw new Error("Use a regular launcher folder.");
	checkData(paths, !app);
	const links: [string, string][] = [[paths.bin, entry]];
	if (desktop)
		for (const link of [paths.desktop, paths.menu])
			links.push([link, link === paths.menu && paths.platform === "darwin" ? "tome.app" : basename(link)]);
	const launchers =
		paths.platform === "win32"
			? [...windowsLaunchers(paths, desktop).map(([path]) => path), ...(desktop ? [paths.menu] : [])]
			: links.map(([path]) => path);
	if (!app && [paths.current, ...launchers].some((p) => lstatSync(p, { throwIfNoEntry: false })))
		throw new Error(
			"An installation or a conflicting tome launcher already exists. Use tome update for a managed installation.",
		);
	const obsolete = app && readPointer(paths).previous ? previousRelease(paths) : undefined;
	const release = mkdtempSync(join(paths.root, "release-"));
	let linked = false;
	try {
		await cloneWorkspace(release, app ? repo : source, update);
		if (!app) git(release, "remote", "set-url", "origin", repo);
		const version = git(release, "rev-parse", "HEAD");
		if (update && version !== update.latest)
			throw new SourceChanged("The main branch changed. Check for updates again.");
		if (app && version === git(source, "rev-parse", "HEAD")) {
			console.log("tome is up to date.");
			return;
		}
		update?.building?.();
		await buildWorkspace({ release, entry, desktop, ...(update?.signal && { signal: update.signal }) });
		checkData(paths, !app);
		if (desktop) writeDesktopLaunchers(paths, release);
		writeFileSync(join(release, ".tome-install"), "managed", { flag: "wx" });
		recordRelease(release, version);
		if (app) {
			await update?.beforeActivate();
			update?.signal?.throwIfAborted();
			checkData(paths);
			if (!installedAt(paths, app)) throw new Error("The installation changed while preparing this update.");
			if (!existsSync(join(source, ".tome-manifest.json"))) recordRelease(source, git(source, "rev-parse", "HEAD"));
			else verifyRelease(source);
			if (obsolete) verifyRelease(obsolete);
			recordRollback(source, paths.data);
			activateRelease(paths, basename(release), basename(source));
		} else {
			if (!existsSync(paths.data)) {
				mkdirSync(paths.data, { mode: 0o700 });
				writeFileSync(join(paths.data, ".tome-data"), "managed", { mode: 0o600, flag: "wx" });
			}
			const created: string[] = [];
			let linkedWindows = false;
			try {
				if (paths.platform === "win32") {
					writeWindowsLaunchers(paths, desktop);
					linkedWindows = true;
				} else
					for (const [path, file] of links) {
						mkdirSync(dirname(path), { recursive: true });
						symlinkSync(join(paths.current, file), path);
						created.push(path);
					}
				activateRelease(paths, basename(release));
			} catch (error) {
				for (const path of created) unlinkSync(path);
				if (linkedWindows) removeWindowsLaunchers(paths, desktop);
				throw error;
			}
		}
		linked = true;
		if (obsolete) {
			try {
				rmSync(obsolete, { recursive: true });
			} catch {
				process.stderr.write(
					`The update is active. Close older processes and remove the unused release at ${obsolete}.\n`,
				);
			}
		}
		const seconds = ((performance.now() - start) / 1000).toFixed(1);
		const launch = desktop ? `Open tome from the app menu or run ${paths.desktop}` : `Start with ${paths.bin} --open`;
		process.stdout.write(`  ✓  Installed tome ${version.slice(0, 12)} in ${seconds}s\n     ${launch}\n`);
	} finally {
		if (!linked) rmSync(release, { recursive: true, force: true });
	}
}
if (import.meta.main) {
	const args = process.argv.slice(2);
	if (args.length && (args.length !== 1 || args[0] !== "--web"))
		throw new Error("Usage: npm run install:app [-- --web]");
	const desktop = !args.length;
	try {
		await installApp(installPaths(), undefined, process.cwd(), desktop);
	} catch (error) {
		process.stderr.write(`tome  •  ${error instanceof Error ? error.message : String(error)}\n`);
		process.exitCode = 1;
	}
}
