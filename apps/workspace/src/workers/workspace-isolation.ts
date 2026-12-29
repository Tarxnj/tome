import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, lstatSync, mkdirSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { appRoot as root } from "../app-paths.js";
import { NodeExecutionEnv } from "@tome/environments";
import { isPathInside, resolveCanonicalPath } from "../security.js";

const bwrap = "/usr/bin/bwrap";
const code = import.meta.url.endsWith(".ts") ? root : join(root, "server/dist");
const repo = resolve(root, "../..");
const runtimeFolders = [
	join(repo, "node_modules"),
	// Standalone hosts ship the runtime packages under node_modules.
	...(existsSync(join(repo, "packages")) ? readdirSync(join(repo, "packages")) : []).flatMap((name) => {
		const pkg = join(repo, "packages", name);
		return ["dist", "package.json", "node_modules", "bin"].map((path) => join(pkg, path)).filter(existsSync);
	}),
	join(code, "src"),
	join(code, "plugins"),
	join(root, "shared/dist"),
	join(root, "tokens/dist"),
];
const systemPaths = [
	"/usr",
	"/bin",
	"/lib",
	"/lib64",
	"/sbin",
	"/etc/ssl",
	"/etc/ca-certificates",
	"/etc/resolv.conf",
	"/etc/hosts",
	"/etc/nsswitch.conf",
	"/etc/localtime",
	"/etc/ld.so.cache",
];

function checkedFolder(parent: string, name: string) {
	const path = join(parent, name);
	if (!existsSync(path)) mkdirSync(path, { mode: 0o700, recursive: true });
	if (!lstatSync(path).isDirectory() || realpathSync(path) !== path)
		throw new Error("The private workspace must be a real directory.");
	return path;
}

export function chatFolder(root: string, id: number) {
	if (!Number.isSafeInteger(id) || id < 1) throw new Error("Invalid conversation ID.");
	return checkedFolder(checkedFolder(root, ".sessions"), String(id));
}

function base() {
	const args = [
		"--die-with-parent",
		"--new-session",
		"--unshare-all",
		"--share-net",
		"--dev",
		"/dev",
		"--proc",
		"/proc",
		"--tmpfs",
		"/tmp",
		"--dir",
		"/tmp/home",
		"--setenv",
		"HOME",
		"/tmp/home",
		"--setenv",
		"SHELL",
		"/bin/bash",
		"--setenv",
		"PATH",
		"/usr/bin:/bin",
	];
	for (const path of systemPaths) {
		if (existsSync(path)) args.push("--ro-bind", path, path);
	}
	return args;
}

export function requireIsolation(dataDir: string) {
	if (process.platform !== "linux" || !existsSync(bwrap))
		throw new Error("Isolated workspaces need Linux and /usr/bin/bwrap (Bubblewrap).");
	if ([...systemPaths, ...runtimeFolders].some((path) => isPathInside(dataDir, path)))
		throw new Error("Keep private data outside system and application mounts.");
	for (const folder of ["workspaces", "attachments"]) {
		const path = join(dataDir, folder, ".sessions");
		if (resolveCanonicalPath(path) !== path) throw new Error("The private workspace must be a real directory.");
	}
	const check = spawnSync(
		bwrap,
		[...base(), "--chdir", "/tmp", bwrap, ...base(), "--chdir", "/tmp", "/usr/bin/true"],
		{ timeout: 5000, encoding: "utf8" },
	);
	if (check.status !== 0)
		throw new Error(
			`Cannot start isolated workspaces. Check Bubblewrap and user namespaces. ${check.stderr?.trim() || check.error?.message || ""}`,
		);
}

export function isolatedCommand(cwd: string, command: readonly string[]) {
	return [bwrap, ...base(), "--bind", cwd, cwd, "--chdir", cwd, ...command];
}

export class IsolatedEnvironment extends NodeExecutionEnv {
	override exec(...[command, options, context]: Parameters<NodeExecutionEnv["exec"]>) {
		const args = typeof command === "string" ? ["/bin/bash", "-c", command] : command;
		return super.exec(isolatedCommand(this.cwd, args), options, context);
	}
}

export function privateWorker(dataDir: string, id: number | undefined, files: readonly string[], source: boolean) {
	const flags = base();
	// The trusted runtime needs shared SQLite state. Model shell commands run in a second namespace.
	// Mount only explicitly selected bundles. Never mount an arbitrary entry file's parent.
	const extensions = join(dataDir, "extensions");
	const modules = files.map((file) => {
		const folder = dirname(file);
		return dirname(folder) === extensions && realpathSync(folder) === folder ? folder : file;
	});
	const readOnly = [
		...runtimeFolders,
		join(root, "package.json"),
		join(root, "server/package.json"),
		join(root, "shared/package.json"),
		join(root, "tokens/package.json"),
		...["manuals.json", "manuals-api.json"].map((file) => join(root, "server/dist", file)).filter(existsSync),
		...new Set(modules),
	];
	if (!process.execPath.startsWith("/usr/")) readOnly.push(process.execPath);
	for (const path of readOnly) flags.push("--ro-bind", path, path);
	if (id !== undefined) {
		const workspace = chatFolder(join(dataDir, "workspaces"), id);
		const uploads = chatFolder(join(dataDir, "attachments"), id);
		for (const path of [
			workspace,
			uploads,
			...["", "-wal", "-shm"].map((suffix) => join(dataDir, `tome.sqlite${suffix}`)),
		]) {
			flags.push("--bind", path, path);
		}
		flags.push("--chdir", workspace);
	} else flags.push("--chdir", "/tmp/home");
	flags.push(process.execPath);
	if (source) flags.push("--import", join(repo, "node_modules/tsx/dist/loader.mjs"));
	return {
		execPath: bwrap,
		execArgv: flags,
		env: {
			LANG: "C.UTF-8",
			PATH: "/usr/bin:/bin",
			TOME_SQLITE_SYNCHRONOUS: process.env.TOME_SQLITE_SYNCHRONOUS,
		},
	};
}
