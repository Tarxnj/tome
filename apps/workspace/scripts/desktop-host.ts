import { execFileSync, spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";
import {
	chmodSync,
	copyFileSync,
	cpSync,
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { npmInvocation, nodeLicense } from "../plugins/installation/server/node-toolchain.ts";
import { requireSupportedNode } from "../plugins/installation/server/node-version.ts";
import { hostEntry } from "../plugins/installation/server/platform.ts";

function workspaceDirectories(root: string) {
	const raw: unknown = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
	if (
		!raw ||
		typeof raw !== "object" ||
		!("workspaces" in raw) ||
		!Array.isArray(raw.workspaces) ||
		!raw.workspaces.every(
			(value): value is string =>
				typeof value === "string" && /^(packages\/[a-z-]+|apps\/workspace(?:\/[a-z-]+)?)$/.test(value),
		)
	)
		throw new Error("Invalid workspace directories.");
	return raw.workspaces;
}

function materializeLinks(root: string, directory: string) {
	for (const file of readdirSync(directory)) {
		const path = join(directory, file);
		const stat = lstatSync(path);
		if (stat.isSymbolicLink()) {
			const target = realpathSync(path);
			const rel = relative(root, target);
			if (!rel || isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`))
				throw new Error("A runtime dependency leaves the staged folder.");
			rmSync(path, { force: true });
			cpSync(target, path, { recursive: true, dereference: true, errorOnExist: true });
		} else if (stat.isDirectory()) materializeLinks(root, path);
	}
}

/** Creates a relocatable host with native production dependencies and no source checkout dependency. */
export async function bundleHost({
	root,
	destination,
	version,
	commit,
}: {
	root: string;
	destination: string;
	version: string;
	commit: string;
}) {
	requireSupportedNode();
	if (!/^\d+\.\d+\.\d+$/.test(version) || !/^[0-9a-f]{40}$/.test(commit))
		throw new Error("Invalid desktop build identity.");
	mkdirSync(dirname(destination), { recursive: true });
	mkdirSync(destination, { mode: 0o755 });
	try {
		for (const file of ["package.json", "package-lock.json", "LICENSE"])
			copyFileSync(join(root, file), join(destination, file));
		for (const directory of workspaceDirectories(root)) {
			const source = join(root, directory);
			const target = join(destination, directory);
			mkdirSync(target, { recursive: true });
			copyFileSync(join(source, "package.json"), join(target, "package.json"));
			for (const folder of ["dist", "bin"]) {
				if (existsSync(join(source, folder)))
					cpSync(join(source, folder), join(target, folder), { recursive: true, dereference: true });
			}
		}
		if (
			!existsSync(join(destination, hostEntry)) ||
			!existsSync(join(destination, "apps/workspace/web/dist/index.html"))
		)
			throw new Error("Build the workspace before creating a desktop runtime.");
		const [npm, args] = npmInvocation([
			"ci",
			"--workspace=@tome/server",
			"--workspace=@tome/tunnel",
			"--omit=dev",
			"--ignore-scripts",
			"--prefer-offline",
			"--no-fund",
			"--no-audit",
		]);
		const env = Object.fromEntries(
			Object.entries(process.env).filter(
				([key]) => !/^(?:TAURI_SIGNING_|APPLE_|WINDOWS_|AZURE_|TOME_UPDATE_)/.test(key),
			),
		);
		execFileSync(npm, args, { cwd: destination, stdio: "inherit", windowsHide: true, env });
		// Production dependencies are resolved from node_modules after packaging.
		materializeLinks(destination, destination);
		rmSync(join(destination, "packages"), { recursive: true });
		for (const directory of ["workspace", "web", "tokens"])
			rmSync(join(destination, "node_modules/@tome", directory), { recursive: true, force: true });
		const appManifest = join(destination, "apps/workspace/package.json");
		const body: unknown = JSON.parse(readFileSync(appManifest, "utf8"));
		if (!body || typeof body !== "object" || !("name" in body) || body.name !== "@tome/workspace")
			throw new Error("Invalid workspace manifest.");
		const app = { ...body, version };
		writeFileSync(appManifest, `${JSON.stringify(app, null, 2)}\n`);
		mkdirSync(join(destination, "runtime"));
		const node = join(destination, `runtime/node${process.platform === "win32" ? ".exe" : ""}`);
		copyFileSync(process.execPath, node);
		chmodSync(node, 0o755);
		writeFileSync(join(destination, "runtime/NODE_LICENSE"), nodeLicense());
		writeFileSync(
			join(destination, "runtime.json"),
			`${JSON.stringify({ format: 1, version, commit, platform: process.platform, arch: process.arch })}\n`,
		);
		// Build checkouts can be private. Resources must remain readable by the installed app.
		function permissions(directory: string) {
			chmodSync(directory, 0o755);
			for (const name of readdirSync(directory)) {
				const path = join(directory, name);
				const info = lstatSync(path);
				if (info.isDirectory()) permissions(path);
				else if (info.isFile()) chmodSync(path, (info.mode & 0o111) !== 0 ? 0o755 : 0o644);
				else throw new Error("A desktop runtime contains a non-regular file.");
			}
		}
		permissions(destination);
		const runtime = { node, entry: join(destination, hostEntry) };
		await checkDesktopHost(runtime);
		return runtime;
	} catch (error) {
		rmSync(destination, { recursive: true, force: true });
		throw error;
	}
}

export async function checkDesktopHost({ node, entry }: { node: string; entry: string }) {
	const scratch = mkdtempSync(join(tmpdir(), "tome-desktop-check-"));
	const data = join(scratch, "data");
	const signal = AbortSignal.timeout(30000);
	const child = spawn(node, [entry, "--port", "0", "--data-dir", data], {
		cwd: scratch,
		windowsHide: true,
		signal,
		killSignal: "SIGKILL",
		env: {
			PATH: process.env.PATH,
			SystemRoot: process.env.SystemRoot,
			USERPROFILE: scratch,
			HOME: scratch,
			TMPDIR: scratch,
			TEMP: scratch,
			TMP: scratch,
			APPDATA: join(scratch, "roaming"),
			LOCALAPPDATA: join(scratch, "local"),
			TOME_HOST_LAUNCH: "desktop",
			TOME_DESKTOP_PIPE: "1",
		},
	});
	const closed = new Promise<number | null>((resolve) => child.once("close", resolve));
	let output = "";
	child.once("error", (error) => {
		output += error.message;
	});
	child.stderr.on("data", (chunk) => {
		output = (output + String(chunk)).slice(-2000);
	});
	try {
		const lines = createInterface({ input: child.stdout });
		let ready = false;
		for await (const line of lines) {
			const origin = /^tome ready at (http:\/\/127\.0\.0\.1:\d+)$/.exec(line)?.[1];
			if (!origin) continue;
			const status = await fetch(`${origin}/api/health`, { signal });
			const health: unknown = await status.json();
			if (!status.ok || !health || typeof health !== "object" || !("service" in health) || health.service !== "tome")
				throw new Error("Host did not report health.");
			const ui = await fetch(origin, { signal });
			if (!ui.ok || !(await ui.text()).includes("<script")) throw new Error("Host did not serve the workspace.");
			ready = true;
			child.stdin.end();
		}
		const status = await closed;
		if (!ready || status !== 0 || existsSync(join(data, "server.lock")))
			throw new Error(`Desktop startup or shutdown failed. ${output}`);
	} finally {
		if (child.exitCode === null && child.signalCode === null) child.kill();
		await closed;
		rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
	}
}

if (import.meta.main) {
	const [destination, version] = process.argv.slice(2);
	if (!destination || !version || process.argv.length !== 4)
		throw new Error("Usage: node desktop-host.ts <empty-directory> <version>");
	const root = resolve(import.meta.dirname, "../../..");
	const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
	await bundleHost({ root, destination: resolve(destination), version, commit });
}
