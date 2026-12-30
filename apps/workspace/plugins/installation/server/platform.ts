import { execFileSync } from "node:child_process";
import {
	constants,
	copyFileSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	readFileSync,
	readlinkSync,
	realpathSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

export function installPaths(directory = homedir(), platform: NodeJS.Platform = process.platform) {
	const home = realpathSync(directory);
	const local = directory === homedir() && process.env.LOCALAPPDATA;
	const roaming = directory === homedir() && process.env.APPDATA;
	const root =
		platform === "win32" ? join(local || join(home, "AppData/Local"), "tome") : join(home, ".local/share/tome");
	const share = (directory === homedir() && process.env.XDG_DATA_HOME) || join(home, ".local/share");
	return {
		platform,
		root,
		current: join(root, platform === "win32" ? "current.json" : "current"),
		bin: platform === "win32" ? join(root, "bin/tome.cmd") : join(home, ".local/bin/tome"),
		data: join(root, "data"),
		desktop: platform === "win32" ? join(root, "bin/tome-desktop.cmd") : join(home, ".local/bin/tome-desktop"),
		menu:
			platform === "win32"
				? join(roaming || join(home, "AppData/Roaming"), "Microsoft/Windows/Start Menu/Programs/tome.lnk")
				: platform === "darwin"
					? join(home, "Applications/tome.app")
					: join(share, "applications/tome.desktop"),
	};
}

export type InstallPaths = ReturnType<typeof installPaths>;
export const hostEntry = "apps/workspace/bin/tome.mjs";
type Pointer = { format: 1; release: string; previous?: string };
export function validRelease(name: unknown): name is string {
	return typeof name === "string" && /^release-[A-Za-z0-9]+$/.test(name);
}
function isPointer(raw: unknown): raw is Pointer {
	return (
		!!raw &&
		typeof raw === "object" &&
		"format" in raw &&
		raw.format === 1 &&
		"release" in raw &&
		validRelease(raw.release) &&
		(!("previous" in raw) || (raw.previous !== raw.release && validRelease(raw.previous))) &&
		Object.keys(raw).every((key) => ["format", "release", "previous"].includes(key))
	);
}

export function readPointer(paths: InstallPaths): Pointer {
	if (paths.platform !== "win32") {
		const release = readlinkSync(paths.current);
		if (dirname(release) !== paths.root || !validRelease(basename(release)) || !lstatSync(release).isDirectory())
			throw new Error("The managed release pointer was replaced.");
		const file = join(release, ".tome-previous");
		const previous = lstatSync(file, { throwIfNoEntry: false });
		const result = {
			format: 1,
			release: basename(release),
			...(previous && { previous: previous.isFile() ? readFileSync(file, "utf8") : "" }),
		};
		if (!isPointer(result)) throw new Error("The previous release pointer was replaced.");
		return result;
	}
	if (!lstatSync(paths.current).isFile()) throw new Error("The managed release pointer was replaced.");
	const raw: unknown = JSON.parse(readFileSync(paths.current, "utf8"));
	if (!isPointer(raw)) throw new Error("Invalid managed release pointer.");
	return raw;
}

export function selectedRelease(paths: InstallPaths) {
	return join(paths.root, readPointer(paths).release);
}

function powershell() {
	return join(process.env.SystemRoot || "C:\\Windows", "System32/WindowsPowerShell/v1.0/powershell.exe");
}

const windowsApp = `// Managed by tome.
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { spawn } from "node:child_process";
const root = fileURLToPath(new URL("../", import.meta.url));
function select() {
const pointer = JSON.parse(readFileSync(resolve(root, "current.json"), "utf8"));
if (pointer.format !== 1 || typeof pointer.release !== "string" || !/^release-[A-Za-z0-9]+$/.test(pointer.release)) throw new Error("Invalid managed release pointer.");
return resolve(root, pointer.release);
}
const entry = release => resolve(release,"${hostEntry}");
if (process.argv[2] === "--desktop-window") {
  const release = select();
	const data = resolve(root,"data");
	const child = spawn(resolve(release, "desktop-bin.exe"), [], {
		cwd: release, stdio: "ignore", detached: true, windowsHide: true,
		env: { ...process.env, TOME_NODE: process.execPath, TOME_SERVER_ENTRY: entry(release), TOME_DATA_DIR: data, TOME_DESKTOP_WEBVIEW: resolve(data, "desktop-webview") }
	});
	child.unref();
} else if (process.stdin.isTTY) {
  // Keep ownership of the console across a host restart. Windows has no execve.
  let args = process.argv.slice(2);
  while (args) {
    const child = spawn(process.execPath, [entry(select()), ...args], { stdio: ["inherit", "inherit", "inherit", "ipc"] });
    args = undefined;
    child.once("message", message => {
      if (message?.type === "tome-restart" && Array.isArray(message.args) && message.args.every(item => typeof item === "string")) args = message.args;
    });
    process.exitCode = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", code => resolve(code ?? 1));
    });
    if (process.exitCode) break;
  }
} else await import(pathToFileURL(entry(select())).href);
`;
const windowsCommand = '@rem Managed by tome.\r\n@echo off\r\nsetlocal DisableDelayedExpansion\r\nnode "%~dp0tome.mjs"';

export function windowsLaunchers(paths: InstallPaths, desktop: boolean) {
	const files: [string, string][] = [
		[join(paths.root, "bin/tome.mjs"), windowsApp],
		[paths.bin, `${windowsCommand} %*\r\n`],
	];
	if (desktop) files.push([paths.desktop, `${windowsCommand} --desktop-window\r\n`]);
	return files;
}

function launcherMatches([path, content]: [string, string]) {
	return lstatSync(path, { throwIfNoEntry: false })?.isFile() && readFileSync(path, "utf8") === content;
}

export function windowsLauncherOwned(paths: InstallPaths) {
	return windowsLaunchers(paths, false).every(launcherMatches);
}

export function writeWindowsLaunchers(paths: InstallPaths, desktop: boolean) {
	const created: string[] = [];
	try {
		for (const [path, content] of windowsLaunchers(paths, desktop)) {
			mkdirSync(dirname(path), { recursive: true });
			writeFileSync(path, content, { flag: "wx", mode: 0o700 });
			created.push(path);
		}
		if (desktop) {
			mkdirSync(dirname(paths.menu), { recursive: true });
			const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
			const shortcut = join(paths.root, "shortcut.lnk");
			if (lstatSync(shortcut, { throwIfNoEntry: false })) throw new Error("A Start menu shortcut already exists.");
			const staging = mkdtempSync(join(paths.root, "shortcut-"));
			try {
				const draft = join(staging, "tome.lnk");
				const script = `$ErrorActionPreference = 'Stop'; $s = (New-Object -ComObject WScript.Shell).CreateShortcut(${quote(draft)}); $s.TargetPath = ${quote(paths.desktop)}; $s.WindowStyle = 7; $s.Description = 'Managed by tome'; $s.Save()`;
				execFileSync(powershell(), ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true });
				copyFileSync(draft, shortcut, constants.COPYFILE_EXCL);
				created.push(shortcut);
			} finally {
				rmSync(staging, { recursive: true, force: true });
			}
			copyFileSync(shortcut, paths.menu, constants.COPYFILE_EXCL);
			created.push(paths.menu);
		}
	} catch (error) {
		for (const path of created) unlinkSync(path);
		throw error;
	}
}

export function removeWindowsLaunchers(paths: InstallPaths, desktop: boolean) {
	const owned = windowsLaunchers(paths, true).filter(launcherMatches);
	const shortcut = join(paths.root, "shortcut.lnk");
	if (
		(desktop || owned.some(([path]) => path === paths.desktop)) &&
		lstatSync(shortcut, { throwIfNoEntry: false })?.isFile()
	) {
		if (
			lstatSync(paths.menu, { throwIfNoEntry: false })?.isFile() &&
			readFileSync(paths.menu).equals(readFileSync(shortcut))
		)
			unlinkSync(paths.menu);
		unlinkSync(shortcut);
	}
	for (const [path] of owned) unlinkSync(path);
}

export function writeMacApp(paths: InstallPaths, release: string) {
	const app = join(release, "tome.app/Contents");
	mkdirSync(join(app, "MacOS"), { recursive: true });
	mkdirSync(join(app, "Resources"));
	copyFileSync(join(release, "desktop-bin"), join(app, "MacOS/tome"));
	copyFileSync(process.execPath, join(app, "Resources/node-runtime"));
	writeFileSync(
		join(app, "Info.plist"),
		`<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>run.tome.desktop</string><key>CFBundleName</key><string>tome</string><key>CFBundleExecutable</key><string>tome</string><key>CFBundlePackageType</key><string>APPL</string><key>NSMicrophoneUsageDescription</key><string>Use the microphone when you start dictation or a voice call in tome.</string></dict></plist>\n`,
		{ flag: "wx" },
	);
	const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
	writeFileSync(
		join(release, "tome-desktop"),
		`#!/bin/sh\nexport TOME_SERVER_ENTRY=${quote(join(paths.current, hostEntry))}\nexport TOME_NODE=${quote(join(paths.current, "tome.app/Contents/Resources/node-runtime"))}\nexport TOME_DATA_DIR=${quote(paths.data)}\nexec ${quote(join(paths.current, "tome.app/Contents/MacOS/tome"))} "$@"\n`,
		{ flag: "wx", mode: 0o755 },
	);
}
