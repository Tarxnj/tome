import { existsSync } from "node:fs";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { decodeSshResponse } from "../src/node/ssh-protocol.ts";
import { expectPresent } from "../../../test/expect-present.ts";
import { mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { BACKGROUND_CONTEXT as context, withAbortSignal } from "@tome/kit/context";
import { basename, dirname, join } from "node:path";
import { homedir, tmpdir } from "node:os";
import { buildSync } from "esbuild";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { describe, expect, it, onTestFinished } from "vitest";
import { registerEnvConformance } from "../src/conformance/index.ts";
import { connectBackup, connectEnvironment, startWorker } from "../src/node/ssh-environment.ts";
import { TerminalSessions } from "../src/node/terminals.ts";
import { getOrThrow } from "../src/execution-env.ts";

const [worker] = buildSync({
	entryPoints: [fileURLToPath(new URL("../src/node/ssh-worker.ts", import.meta.url))],
	bundle: true,
	conditions: ["source"],
	write: false,
	platform: "node",
	minify: true,
}).outputFiles;
const platform = process.platform === "win32" ? "windows" : process.platform;
const arch = process.arch === "x64" ? "amd64" : process.arch;
const native = fileURLToPath(
	new URL(`../dist/native/tome-worker-${platform}-${arch}${platform === "windows" ? ".exe" : ""}`, import.meta.url),
);
const nativeWorkers = existsSync(native) ? [{ kind: "native", start: () => spawn(native, []) }] : [];
const workers = [
	{
		kind: "Node",
		start: () => startWorker(expectPresent(worker).contents, (loader) => spawn(process.execPath, ["-e", loader])),
	},
	...nativeWorkers,
];
for (const { kind, start } of workers)
	registerEnvConformance(
		{ describe, expect, it },
		`${kind} remote environment over a local pipe`,
		async (use) => {
			const cwd = await mkdtemp(join(tmpdir(), "tome-remote-"));
			const env = connectEnvironment({
				cwd,
				id: "test",
				start,
			});
			try {
				await use(env);
			} finally {
				await env.cleanup();
				await rm(cwd, { force: true, recursive: true, maxRetries: 5 });
			}
		},
		{
			createFile: true,
			listFiles: true,
			symlinks: platform !== "windows",
			commandShell: kind === "native" && platform === "windows" ? "powershell" : "posix",
		},
	);

it("keeps a large worker off the command line and preserves its first request", async () => {
	const body = Buffer.concat([Buffer.alloc(256 * 1024, 32), expectPresent(worker).contents]);
	const env = connectEnvironment({
		cwd: process.cwd(),
		id: "large",
		start: () => startWorker(body, (loader) => spawn(process.execPath, ["-e", loader])),
	});
	onTestFinished(() => env.cleanup());
	expect(getOrThrow(await env.exists("package.json", context))).toBe(true);
});

async function remoteWorker(start?: Parameters<typeof connectEnvironment>[0]["start"]) {
	const cwd = await mkdtemp(join(tmpdir(), "tome-remote-worker-"));
	const entry = fileURLToPath(new URL("../src/node/ssh-worker.ts", import.meta.url));
	const env = connectEnvironment({
		cwd,
		id: "reader",
		start: start ?? (() => spawn(process.execPath, ["--conditions=source", entry])),
	});
	onTestFinished(async () => {
		await env.cleanup();
		await rm(cwd, { force: true, recursive: true, maxRetries: 5 });
	});
	return env;
}

describe.each(workers)("$kind worker file operations", ({ start }) => {
	it("keeps each request in its original folder during worker startup", async () => {
		const env = await remoteWorker(async () => start());
		const root = env.cwd;
		const first = env.writeFile("note", "first", context);
		env.cwd = join(root, "other");
		const second = env.writeFile("note", "second", context);
		getOrThrow(await first);
		getOrThrow(await second);
		expect(getOrThrow(await env.readTextFile(join(root, "note"), context))).toBe("first");
		expect(getOrThrow(await env.readTextFile("note", context))).toBe("second");
	});

	it.skipIf(process.platform === "win32" || spawnSync("tmux", ["-V"]).status !== 0)(
		"keeps a named remote terminal and its cursor across a worker disconnect",
		async () => {
			const remote = await remoteWorker(start);
			const scope = `${remote.cwd}-build`;
			const sessions = new TerminalSessions({ scope, cwd: remote.cwd, remote });
			// tmux can echo the input before the login shell is ready. Allow one remote command timeout.
			const paneOutput = { timeout: 5000 };
			try {
				await sessions.open("build");
				await sessions.send("build", "printf 'WORK_%s\\n' started", "Enter");
				await expect.poll(() => sessions.read("build"), paneOutput).toContain("WORK_started");
				const first = await sessions.observe("build");
				await remote.cleanup();
				const restored = new TerminalSessions({ scope, cwd: remote.cwd, remote });
				expect(await restored.list()).toEqual(["build"]);
				await restored.send("build", "printf 'BUILD_%s\\n' done", "Enter");
				await expect.poll(() => restored.capture("build"), paneOutput).toContain("BUILD_done");
				const after = await restored.observe("build", first.cursor);
				expect(after.text).toContain("BUILD_done");
				expect(after.text).not.toContain("WORK_started");
				expect(after.reset).toBe(false);
			} finally {
				for (const name of await sessions.list()) await sessions.close(name);
			}
		},
	);

	it("uses nested ignore rules and filename ranges in portable listings", async () => {
		const env = await remoteWorker(start);
		if (!env.listFiles) throw new Error("Missing listing");
		getOrThrow(await env.writeFile(".git/HEAD", "ref: refs/heads/main\n", context));
		getOrThrow(await env.writeFile(".gitignore", "*.py[cod]\n*.tmp\n", context));
		getOrThrow(await env.writeFile("src/.gitignore", "!keep.tmp\nlog[0-9].txt\n", context));
		for (const name of ["log8.txt", "logX.txt", "keep.tmp", "other.tmp", "file.py", "file.pyc"])
			getOrThrow(await env.writeFile(`src/${name}`, "", context));
		const listing = getOrThrow(await env.listFiles("src", { hidden: false }, context));
		expect.soft(listing.entries.map(({ path }) => path)).toEqual(["file.py", "keep.tmp", "logX.txt"]);
		const extended = getOrThrow(
			await env.listFiles("src", { hidden: false, timeoutMs: Number.MAX_SAFE_INTEGER }, context),
		);
		expect(extended).toEqual(listing);
	});

	it("inherits work tree exclusions when completing paths inside a subdirectory", async () => {
		const env = await remoteWorker(start);
		getOrThrow(await env.writeFile(".git/HEAD", "ref: refs/heads/main\n", context));
		getOrThrow(await env.writeFile(".git/info/exclude", "/src/local.txt\n", context));
		getOrThrow(await env.writeFile(".gitignore", "/src/*.tmp\n", context));
		getOrThrow(await env.writeFile("src/.gitignore", "!keep.tmp\n", context));
		for (const name of ["keep.tmp", "build.tmp", "local.txt", "main.ts"])
			getOrThrow(await env.writeFile(`src/${name}`, "", context));
		async function complete(gitignore: boolean) {
			if (!env.openFileSearch) throw new Error("Missing search");
			const search = getOrThrow(await env.openFileSearch("src", { gitignore }, context));
			try {
				const query = async () => getOrThrow(await search.query("", undefined, context));
				await expect.poll(async () => (await query()).complete).toBe(true);
				return (await query()).matches.map(({ path }) => path).sort();
			} finally {
				await search.close(context);
			}
		}
		expect(await complete(true)).toEqual([".gitignore", "keep.tmp", "main.ts"]);
		expect(await complete(false)).toEqual([".gitignore", "build.tmp", "keep.tmp", "local.txt", "main.ts"]);
	});

	it("refuses nonfinite byte ranges and list bounds instead of reading with defaults", async () => {
		const env = await remoteWorker(start);
		if (!env.listFiles) throw new Error("Missing listing");
		getOrThrow(await env.writeFile("data", "abcd", context));
		const reader = getOrThrow(await env.openBinaryReader("data", undefined, context));
		try {
			const invalid = { ok: false, error: { code: "invalid" } };
			for (const n of [NaN, Infinity]) {
				expect.soft(await reader.read(n, 1, context)).toMatchObject(invalid);
				expect.soft(await reader.read(0, n, context)).toMatchObject(invalid);
				expect.soft(await reader.scanLines({ startLine: n }, context)).toMatchObject(invalid);
				expect.soft(await env.listFiles(".", { maxEntries: n }, context)).toMatchObject(invalid);
			}
			expect(getOrThrow(await reader.scanLines({ startLine: 0, endLine: Infinity }, context)).end).toBe(4);
		} finally {
			await reader.close(context);
		}
	});

	it("recognizes a BOM-only file as empty and honors line limits before opening a missing file", async () => {
		const env = await remoteWorker(start);
		getOrThrow(await env.writeFile("only", "\ufeff", context));
		expect.soft(getOrThrow(await env.readTextLines("only", undefined, context))).toEqual([]);
		const reader = getOrThrow(await env.openTextLineReader("only", context));
		try {
			expect.soft(getOrThrow(await reader.readLine(context))).toBeUndefined();
		} finally {
			await reader.close(context);
		}
		expect
			.soft(await env.readTextLines("only", { maxLines: NaN }, context))
			.toMatchObject({ ok: false, error: { code: "invalid" } });
		expect.soft(await env.readTextLines("absent", { maxLines: 0 }, context)).toEqual({ ok: true, value: [] });
		expect.soft(await env.readTextLines("absent", { maxLines: -1 }, context)).toEqual({ ok: true, value: [] });
		getOrThrow(await env.writeFile("lines", "\ufeff\nsecond\nthird", context));
		expect(await env.readTextLines("lines", { maxLines: 1.5 }, context)).toEqual({ ok: true, value: ["", "second"] });
	});

	it("keeps spill logs in private worker-owned folders until cleanup", async () => {
		const env = await remoteWorker(start);
		const result = getOrThrow(
			await env.exec(
				[process.execPath, "-e", "process.stdout.write('retained output')"],
				{ spill: { afterBytes: 4, afterLines: 1 } },
				context,
			),
		);
		const spill = expectPresent(result.spillPath);
		expect.soft(dirname(spill)).not.toBe(tmpdir());
		expect.soft(getOrThrow(await env.readTextFile(spill, context))).toBe("retained output");
		const suffix = process.platform === "win32" ? ".log" : ".literal*.log";
		const file = getOrThrow(await env.createTempFile({ prefix: "tool-", suffix }, context));
		expect.soft(basename(file).endsWith(suffix)).toBe(true);
		await env.cleanup();
		expect.soft(existsSync(dirname(file))).toBe(false);
		expect.soft(existsSync(dirname(spill))).toBe(false);
	});

	it("reads lines in request order and closes after the pending reads", async () => {
		const env = await remoteWorker(start);
		const lines = Array.from({ length: 32 }, (_, i) => String(i));
		getOrThrow(await env.writeFile("lines.txt", lines.join("\n"), context));
		const reader = getOrThrow(await env.openTextLineReader("lines.txt", context));
		const reads = lines.map(() => reader.readLine(context));
		await reader.close(context);
		expect((await Promise.all(reads)).map((line) => getOrThrow(line)?.text)).toEqual(lines);
		expect(await reader.readLine(context)).toMatchObject({ ok: false, error: { code: "invalid" } });
	});

	it("rejects invalid sizes and timeouts before they can change files", async () => {
		const env = await remoteWorker(start);
		getOrThrow(await env.writeFile("draft", "keep", context));
		for (const size of [NaN, Infinity, -1, 0.5]) {
			expect
				.soft(await env.truncateFile("draft", size, context))
				.toMatchObject({ ok: false, error: { code: "invalid" } });
		}
		expect.soft(getOrThrow(await env.readTextFile("draft", context))).toBe("keep");
		const result = await env.exec(
			[process.execPath, "-e", "require('fs').writeFileSync('ran', '')"],
			{ timeout: NaN },
			context,
		);
		expect.soft(result).toMatchObject({ ok: false, error: { code: "timeout" } });
		expect(getOrThrow(await env.exists("ran", context))).toBe(false);
	});

	it("distinguishes a full text read from a line read and resolves paths on the worker", async () => {
		const env = await remoteWorker(start);
		const target = join(env.cwd, "has space #é.txt");
		getOrThrow(await env.writeFile(target, "\ufeffhello\n", context));
		expect.soft(getOrThrow(await env.readTextFile(target, context))).toBe("\ufeffhello\n");
		expect.soft(getOrThrow(await env.readTextLines(target, undefined, context))).toEqual(["hello"]);
		expect.soft(getOrThrow(await env.absolutePath(pathToFileURL(target).href, context))).toBe(target);
		expect.soft(getOrThrow(await env.absolutePath("~/sub", context))).toBe(join(homedir(), "sub"));
		expect(getOrThrow(await env.joinPath([], context))).toBe(".");
	});

	it("requires explicit directory removal and keeps caller-owned temporary folders on disconnect", async () => {
		const env = await remoteWorker(start);
		const directory = getOrThrow(await env.createTempDir("tome-caller-", context));
		onTestFinished(() => rm(directory, { recursive: true, force: true }));
		const file = getOrThrow(await env.createTempFile(undefined, context));
		expect.soft(await env.createDir("dir/nested", undefined, context)).toMatchObject({ ok: true });
		getOrThrow(await env.createDir("dir", { recursive: true }, context));
		expect.soft(await env.remove("dir", undefined, context)).toMatchObject({ ok: false });
		expect
			.soft(await env.remove("missing", { recursive: true }, context))
			.toMatchObject({ ok: false, error: { code: "not_found" } });
		expect.soft(await env.remove("missing", { recursive: true, force: true }, context)).toMatchObject({ ok: true });
		expect.soft(await env.flushDir(file, context)).toMatchObject({ ok: false, error: { code: "not_directory" } });
		await env.cleanup();
		expect.soft(existsSync(file)).toBe(false);
		expect(existsSync(directory)).toBe(true);
	});

	it.skipIf(process.platform === "win32")(
		"skips special files in directory pages and refuses pipe operations without waiting",
		async () => {
			const env = await remoteWorker(start);
			expect(spawnSync("mkfifo", [join(env.cwd, "fifo"), join(env.cwd, "sink")]).status).toBe(0);
			await symlink("missing", join(env.cwd, "link"));
			getOrThrow(await env.writeFile("normal", "text", context));
			expect.soft(await env.exists("link", context)).toMatchObject({ ok: true, value: true });
			const entries = await env.listDir(".", context);
			expect.soft(entries.ok && entries.value.map((e) => e.name).sort()).toEqual(["link", "normal"]);
			const reader = getOrThrow(await env.openDirReader(".", context));
			const page = await reader.next(4, context);
			await reader.close(context);
			expect.soft(page.ok && page.value.entries.map((e) => e.name).sort()).toEqual(["link", "normal"]);
			const signal = withAbortSignal(AbortSignal.timeout(1500), context);
			const results = await Promise.all([
				env.openBinaryReader("fifo", undefined, signal),
				env.readTextFile("fifo", signal),
				env.readBinaryFile("fifo", signal),
				env.openTextLineReader("fifo", signal),
				env.flushFile("fifo", signal),
				env.flushDir("fifo", signal),
				env.appendFile("sink", "data", signal),
				env.writeFile("sink", "data", signal),
			]);
			expect
				.soft(results.map((r) => (r.ok ? "unexpected success" : r.error.code)))
				.toEqual(["invalid", "invalid", "invalid", "invalid", "invalid", "not_directory", "invalid", "invalid"]);
		},
		12000,
	);

	it("finds ranked files using deferred folders, ignore rules and Unicode positions", async () => {
		const env = await remoteWorker(start);
		if (!env.openFileSearch) throw new Error("Missing search");
		for (const file of ["src/🦉.ts", "src/test.ts", "src/build.log", "cache.tmp/test.ts", "skip/test.ts"]) {
			getOrThrow(await env.writeFile(file, "", context));
		}
		getOrThrow(await env.writeFile(".gitignore", "*.log\n", context));
		expect
			.soft(await env.openFileSearch(".", { maxEntries: 0 }, context))
			.toMatchObject({ ok: false, error: { code: "invalid" } });
		const search = getOrThrow(await env.openFileSearch(".", { defer: ["*.tmp"], exclude: ["skip"] }, context));
		const query = async (q: string) => getOrThrow(await search.query(q, undefined, context));
		try {
			await expect.poll(async () => (await query("")).complete).toBe(true);
			expect.soft((await query("")).matches.map(({ path }) => path)).toEqual(["src", "cache.tmp", ".gitignore"]);
			expect.soft((await query("log")).matches).toEqual([]);
			expect.soft((await query("src/🦉t")).matches).toEqual([{ path: "src/🦉.ts", dir: false, marks: [4, 7] }]);
			expect.soft((await query("test")).matches.map(({ path }) => path)).toEqual(["src/test.ts"]);
			await expect.poll(async () => (await query("cache.tmp/")).complete).toBe(true);
			expect
				.soft((await query("test")).matches.map(({ path }) => path))
				.toEqual(["src/test.ts", "cache.tmp/test.ts"]);
			expect.soft((await query("test !src")).matches.map(({ path }) => path)).toEqual(["cache.tmp/test.ts"]);
			expect.soft((await query("src/^test.ts$")).matches.map(({ path }) => path)).toEqual(["src/test.ts"]);
			expect
				.soft(await search.query("", { limit: 0 }, context))
				.toMatchObject({ ok: false, error: { code: "invalid" } });
			const limited = getOrThrow(await search.query("test", { limit: 1 }, context));
			expect(limited).toMatchObject({ truncated: false, matches: [{ path: "src/test.ts" }] });
		} finally {
			await search.close(context);
		}
	});

	it.skipIf(process.platform === "win32")(
		"uses the command's PATH, strips only the stream BOM and reports signal exits",
		async () => {
			const env = await remoteWorker(start);
			const command = "from-local-bin";
			await writeFile(join(env.cwd, command), "#!/bin/sh\nprintf '%s' '\ufeffK\ufeff'\n", { mode: 0o700 });
			let text = "";
			const result = await env.exec(
				[command],
				{
					env: { PATH: "." },
					inheritEnv: false,
					onOutput: (chunk) => {
						text += chunk;
					},
				},
				context,
			);
			expect.soft(result).toMatchObject({ ok: true, value: { exitCode: 0 } });
			expect.soft(text).toBe("K\ufeff");
			expect
				.soft(await env.exec(["sh", "-c", "echo wrong"], { env: { PATH: "." } }, context))
				.toMatchObject({ ok: false, error: { code: "spawn_error" } });
			const killed = getOrThrow(await env.exec(["/bin/sh", "-c", "kill -TERM $$"], undefined, context));
			expect(killed.exitCode).toBe(143);
		},
	);
});

describe.each([{ kind: "Node", start: undefined }, ...nativeWorkers])("$kind SSH resource lifetime", ({ start }) => {
	it("releases remote readers and watchers even when the caller has already cancelled", async () => {
		const env = await remoteWorker(start);
		await writeFile(join(env.cwd, "data"), "first\nsecond");
		const reader = getOrThrow(await env.openTextLineReader("data", context));
		const watcher = getOrThrow(await env.watch([{ path: "." }], () => {}, context));
		const cancelled = withAbortSignal(AbortSignal.abort(), context);
		expect(await reader.readLine(cancelled)).toMatchObject({ ok: false, error: { code: "aborted" } });
		await reader.close(cancelled);
		await watcher.stop(cancelled);
		await reader.close(context);
		expect(await reader.readLine(context)).toMatchObject({ ok: false, error: { code: "invalid" } });
		expect(getOrThrow(await env.readTextFile("data", context))).toBe("first\nsecond");
	});

	it("searches for files on a remote worker and releases the search on close", async () => {
		const env = await remoteWorker(start);
		getOrThrow(await env.writeFile("remote.ts", "export {};", context));
		if (!env.openFileSearch) throw new Error("Remote file search missing");
		const search = getOrThrow(await env.openFileSearch(".", undefined, context));
		const query = () => search.query("remote", { limit: 1 }, context);
		await expect.poll(async () => getOrThrow(await query()).complete).toBe(true);
		expect(getOrThrow(await query()).matches).toMatchObject([{ path: "remote.ts", dir: false }]);
		await search.close(context);
		expect(await query()).toMatchObject({ ok: false, error: { code: "invalid" } });
	});

	it("limits remote text reads and releases worker-owned files on disconnect", async () => {
		const env = await remoteWorker(start);
		const path = getOrThrow(await env.createTempFile({ prefix: "draft-", suffix: ".txt" }, context));
		getOrThrow(await env.writeFile(path, "one\ntwo\n", context));
		expect(getOrThrow(await env.readTextLines(path, { maxLines: 1 }, context))).toEqual(["one"]);
		await env.cleanup();
		await expect(realpath(path)).rejects.toMatchObject({ code: "ENOENT" });
	});

	it("preserves remote bytes, file boundaries and callback failures", async () => {
		const env = await remoteWorker(start);
		const dir = getOrThrow(await env.createTempDir("tome-remote-", context));
		try {
			const path = getOrThrow(await env.joinPath([dir, "sample"], context));
			getOrThrow(await env.writeFile(path, Uint8Array.of(0, 255, 10), context));
			getOrThrow(await env.appendFile(path, "end!", context));
			getOrThrow(await env.truncateFile(path, 6, context));
			getOrThrow(await env.flushFile(path, context));
			if (process.platform !== "win32") getOrThrow(await env.flushDir(dir, context));
			expect(getOrThrow(await env.fileInfo(path, context))).toMatchObject({ name: "sample", kind: "file", size: 6 });
			expect(getOrThrow(await env.canonicalPath(path, context))).toBe(await realpath(path));
			expect(getOrThrow(await env.readBinaryFile(path, context))).toEqual(Uint8Array.of(0, 255, 10, 101, 110, 100));
			const binary = getOrThrow(await env.openBinaryReader(path, undefined, context));
			expect(getOrThrow(await binary.info(context))).toMatchObject({ size: 6 });
			expect(getOrThrow(await binary.read(1, 2, context))).toEqual(Uint8Array.of(255, 10));
			expect(getOrThrow(await binary.scanLines({ startLine: 1 }, context))).toMatchObject({ newlines: 1 });
			await binary.close(context);
			expect(getOrThrow(await env.listDir(dir, context))).toMatchObject([{ name: "sample" }]);
			const result = await env.exec(
				"echo started",
				{
					onOutput() {
						throw new Error("stream closed");
					},
				},
				context,
			);
			expect(result).toMatchObject({ ok: false, error: { code: "callback_error", message: "stream closed" } });
			expect(getOrThrow(await env.exists(path, context))).toBe(true);
		} finally {
			getOrThrow(await env.remove(dir, { recursive: true }, context));
		}
	});

	it("rejects invalid temporary names", async () => {
		const env = await remoteWorker(start);
		for (const prefix of ["", ".", "..", "path/", "part\\", "null\0"]) {
			expect(await env.createTempDir(prefix, context)).toMatchObject({ ok: false, error: { code: "invalid" } });
		}
		for (const options of [{ prefix: "path/" }, { suffix: "folder\\file" }, { suffix: "nul\0" }]) {
			expect(await env.createTempFile(options, context)).toMatchObject({ ok: false, error: { code: "invalid" } });
		}
	});

	it("replaces a truncated multi-byte sequence once in both text APIs", async () => {
		const env = await remoteWorker(start);
		getOrThrow(await env.writeFile("partial", Uint8Array.of(65, 0xe2, 0x82), context));
		expect(getOrThrow(await env.readTextFile("partial", context))).toBe("A\ufffd");
		expect(getOrThrow(await env.readTextLines("partial", undefined, context))).toEqual(["A\ufffd"]);
	});

	it("keeps the stream name when a zero-size window only reports skipped output", async () => {
		const env = await remoteWorker(start);
		const received: unknown[] = [];
		const result = getOrThrow(
			await env.exec(
				[process.execPath, "-e", 'process.stderr.write("雪\\n🌱\\n")'],
				{
					window: { maxBytes: 0, maxLines: 4, minIntervalMs: 1000, bytesPerSecond: 1 },
					onOutput(text, _context, info) {
						received.push({ text, ...info });
					},
				},
				context,
			),
		);
		expect(result.exitCode).toBe(0);
		expect(received).toEqual([
			{ stream: "stderr", text: "", skipped: { bytes: 9, newlines: 2, endsWithNewline: true } },
		]);
	});
	it("flushes dangling UTF-8 bytes in the last error chunk while preserving spilled bytes", async () => {
		const env = await remoteWorker(start);
		const received: unknown[] = [];
		const result = getOrThrow(
			await env.exec(
				[process.execPath, "-e", "process.stderr.write(Buffer.from([0xe2,0x82]))"],
				{
					spill: { afterBytes: 1, afterLines: 1 },
					onOutput(text, _context, info) {
						received.push({ text, ...info });
					},
				},
				context,
			),
		);
		expect(result.exitCode).toBe(0);
		expect(received).toEqual([{ stream: "stderr", text: "\ufffd" }]);
		const path = expectPresent(result.spillPath);
		expect(getOrThrow(await env.readBinaryFile(path, context))).toEqual(Uint8Array.of(0xe2, 0x82));
	});

	it("reports path identity rules for new files", async () => {
		const env = await remoteWorker(start);
		if (!env.pathCaseSensitive) throw new Error("Missing path case rules");
		expect(getOrThrow(await env.pathCaseSensitive("partial", context))).toBe(
			process.platform !== "win32" && process.platform !== "darwin",
		);
	});
});

it("rejects a malformed remote success without losing the next request", async () => {
	const peer = `const replies = [
 { ok: true, value: { exitCode: "0" } },
 { ok: "false", value: "saved" },
 { ok: true, value: "false" },
 { ok: true, value: {handle:2,mode:"native"} },
 { ok: true, value: {handle:5,mode:"stream"} },
 { ok: false, error: {code:"timeout",message:"Took too long",spillPath:"task.log"} },
 { ok: true, value:false }
 ];
 require("node:readline").createInterface({input:process.stdin}).on("line", line=>{
  const {id}=JSON.parse(line);
  console.log(JSON.stringify({id,kind:"return",value:replies.shift()}))
 });`;
	const env = connectEnvironment({
		id: "replies",
		cwd: process.cwd(),
		start: () => spawn(process.execPath, ["-e", peer]),
	});
	onTestFinished(() => env.cleanup());
	expect(await env.exec("status", undefined, context)).toMatchObject({ ok: false, error: { code: "unknown" } });
	expect(await env.writeFile("log", "draft", context)).toMatchObject({ ok: false, error: { code: "unknown" } });
	expect(await env.exists("log", context)).toMatchObject({ ok: false });
	expect(await env.watch([], () => {}, context)).toMatchObject({ ok: false });
	expect(await env.watch([], () => {}, context)).toMatchObject({ ok: false });
	expect(await env.exec("status", undefined, context)).toMatchObject({
		ok: false,
		error: { code: "timeout", spillPath: "task.log" },
	});
	expect(await env.exists("log", context)).toEqual({ ok: true, value: false });
});

it("distinguishes a failed launch from losing the reply to a dispatched command", async () => {
	const peer = `require("node:readline").createInterface({input:process.stdin}).on("line", line => {
		const {id, args: [command]} = JSON.parse(line);
		if (command === "run") process.exit(0);
		console.log(JSON.stringify({id, kind:"return", value:{ok:false, error:{code:"spawn_error", message:"missing"}}}));
	});`;
	const env = connectEnvironment({
		id: "command-outcome",
		cwd: process.cwd(),
		start: () => spawn(process.execPath, ["-e", peer]),
	});
	onTestFinished(() => env.cleanup());
	expect(await env.exec("missing", undefined, context)).toMatchObject({ ok: false, error: { code: "spawn_error" } });
	expect(await env.exec("run", undefined, context)).toMatchObject({ ok: false, error: { code: "unknown" } });
});

it("invalid replies fail affected waiters, deliver one failure per watcher and allow a new connection", async () => {
	const changes: string[] = [];
	let starts = 0;
	const env = connectEnvironment({
		cwd: process.cwd(),
		id: "reconnect",
		start: () => {
			starts++;
			if (starts > 1)
				return startWorker(expectPresent(worker).contents, (loader) => spawn(process.execPath, ["-e", loader]));
			return spawn(process.execPath, [
				"-e",
				`require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
			const {id,op}=JSON.parse(line);
			if(op==="watch")console.log(JSON.stringify({kind:"return",id,value:{ok:true,value:{handle:id,mode:"native"}}}));
			else console.log(JSON.stringify({id,kind:"unexpected"}))
		})`,
			]);
		},
	});
	onTestFinished(() => env.cleanup());
	let replacement: ReturnType<typeof env.watch> | undefined;
	const watcher = getOrThrow(
		await env.watch(
			[{ path: "." }],
			(change) => {
				changes.push(change.kind);
				if (change.kind === "failed")
					replacement = env.watch([{ path: "package.json" }], (event) => changes.push(event.kind), context);
			},
			context,
		),
	);
	const pending = await Promise.all([env.exists("a", context), env.exists("b", context)]);
	expect(pending.map((r) => (r.ok ? "ok" : r.error.message))).toEqual([
		"Invalid SSH environment reply",
		"Invalid SSH environment reply",
	]);
	const next = getOrThrow(await expectPresent(replacement));
	expect(changes).toEqual(["failed"]);
	await next.stop(context);
	await watcher.stop(context);
	expect(getOrThrow(await env.exists("package.json", context))).toBe(true);
	expect(starts).toBe(2);
});

it.each(["stdout", "stderr"] as const)("settles pending reads and reconnects after a worker %s error", async (pipe) => {
	const child = spawn(process.execPath, ["-e", "process.stdin.resume()"]);
	let starts = 0;
	const env = connectEnvironment({
		id: "broken-pipe",
		cwd: process.cwd(),
		start: () =>
			++starts === 1
				? child
				: startWorker(expectPresent(worker).contents, (loader) => spawn(process.execPath, ["-e", loader])),
	});
	onTestFinished(() => env.cleanup());
	const pending = env.readTextFile("package.json", context);
	child[pipe].emit("error", new Error("Worker pipe interrupted"));
	expect(await pending).toMatchObject({ ok: false, error: { message: "Worker pipe interrupted" } });
	expect(getOrThrow(await env.exists("package.json", context))).toBe(true);
	expect(starts).toBe(2);
});

it("reports the tail of the remote diagnostic without retaining the entire error stream", async () => {
	const env = connectEnvironment({
		cwd: process.cwd(),
		id: "diagnostic",
		start: () =>
			spawn(process.execPath, [
				"-e",
				'process.stdin.once("data",()=>process.stderr.write("discard".repeat(3000)+"interrupted",()=>process.exit(3)))',
			]),
	});
	onTestFinished(() => env.cleanup());
	const result = await env.exists("file", context);
	if (result.ok) throw new Error("Unexpected remote success");
	expect(result.error.message).toMatch(/interrupted$/);
	expect(result.error.message.length).toBeLessThanOrEqual(2048);
});

it("a worker rejects a reader request on the root and closes an open reader and watch on EOF", async () => {
	const child = spawn(process.execPath, [
		"--conditions=source",
		fileURLToPath(new URL("../src/node/ssh-worker.ts", import.meta.url)),
	]);
	const exit = once(child, "close");
	onTestFinished(() => {
		child.kill();
	});
	const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
	async function request(id: number, op: string, args: unknown[], handle?: number) {
		child.stdin.write(`${JSON.stringify({ id, op, cwd: await realpath(process.cwd()), args, handle })}\n`);
		const line = await replies.next();
		if (line.done) throw new Error("Worker exited early");
		return decodeSshResponse(line.value);
	}
	expect(await request(1, "readLine", [])).toMatchObject({
		kind: "error",
		error: { message: "Unknown environment operation." },
	});
	expect(await request(2, "openTextLineReader", ["package.json"])).toMatchObject({ id: 2, value: { ok: true } });
	expect(await request(3, "watch", [[{ path: "package.json" }]])).toMatchObject({ id: 3, value: { ok: true } });
	expect(await request(4, "backup", ["list"], 2)).toMatchObject({
		kind: "error",
		error: { message: "Unexpected backup handle." },
	});
	expect(await request(5, "backup", ["list"])).toMatchObject({
		kind: "return",
		value: { ok: true, value: expect.arrayContaining(["package.json"]) },
	});
	expect(await request(6, "terminal", ["capabilities"])).toMatchObject({ value: { ok: true, value: { version: 0 } } });
	for (const [operation, handle] of [
		["open", undefined],
		["capabilities", 2],
	] as const)
		expect(await request(7, "terminal", [operation], handle)).toMatchObject({
			kind: "error",
			error: { message: "This worker cannot keep a terminal." },
		});
	child.stdin.end();
	expect(await exit).toEqual([0, null]);
});

it("stops delivering buffered remote output when the callback fails", async () => {
	const env = connectEnvironment({
		cwd: process.cwd(),
		id: "batched-output",
		start: () =>
			spawn(process.execPath, [
				"-e",
				`
			process.stdin.once("data", data => {
				const { id } = JSON.parse(data);
				const frames = ["first", "second"].map(text => ({id, kind:"output", text, info:{stream:"stdout"}}));
				process.stdout.write(frames.map(frame => JSON.stringify(frame) + "\\n").join(""));
			});
			process.stdin.resume();
		`,
			]),
	});
	onTestFinished(() => env.cleanup());
	const received: string[] = [];
	const result = await env.exec(
		"read",
		{
			onOutput(chunk) {
				received.push(chunk);
				throw new Error("Consumer closed");
			},
		},
		context,
	);
	expect(result).toMatchObject({ ok: false, error: { code: "callback_error" } });
	expect(received).toEqual(["first"]);
});

it("keeps other requests connected when a remote watch observer throws", async () => {
	const env = connectEnvironment({
		cwd: process.cwd(),
		id: "watch-observer",
		start: () =>
			spawn(process.execPath, [
				"-e",
				`
			require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
				const { id, op } = JSON.parse(line);
				if (op === "exists") console.log(JSON.stringify({kind:"change", id:1, change:{kind:"overflow"}}));
				const value = op === "watch" ? { handle:id, mode:"native" } : true;
				console.log(JSON.stringify({kind:"return", id, value:{ok:true, value}}));
			});
		`,
			]),
	});
	onTestFinished(() => env.cleanup());
	const changes: string[] = [];
	const watch = getOrThrow(
		await env.watch(
			[{ path: "." }],
			(change) => {
				changes.push(change.kind);
				if (change.kind === "overflow") throw new Error("View closed");
			},
			context,
		),
	);
	expect(await env.exists("file", context)).toEqual({ ok: true, value: true });
	await watch.stop(context);
	expect(changes).toEqual(["overflow"]);
});

it("rejects broken adapters, forwards polling notifications and aborts outstanding work on EOF", async () => {
	const adapter = new URL("../src/node/local-environment.ts", import.meta.url);
	const workerUrl = new URL("../src/node/ssh-worker.ts", import.meta.url);
	const child = spawn(process.execPath, [
		"--conditions=source",
		"--input-type=module",
		"-e",
		`
 const { NodeExecutionEnv }=await import(${JSON.stringify(adapter.href)});
 const adapter=NodeExecutionEnv.prototype;
 adapter.joinPath=null;
 adapter.openDirReader=async()=>({ok:true,value:null});
 adapter.openTextLineReader=async()=>({ok:true,value:{stop(){}}});
 adapter.watch=async(_,notify)=>{
 notify({kind:"overflow"});
 return {ok:true,value:{mode:"polling",stop(){}}};
 };
 adapter.readTextFile=(_,ctx)=>new Promise(resolve=>{
 ctx.abortSignal.addEventListener("abort",()=>resolve({ok:false,error:{code:"aborted",message:"closed"}}));
 });
 await import(${JSON.stringify(workerUrl.href)});
`,
	]);
	const closed = once(child, "close");
	onTestFinished(() => {
		child.kill();
	});
	const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
	const take = async () => {
		const item = await replies.next();
		if (item.done) throw new Error("worker disconnected");
		return decodeSshResponse(item.value);
	};
	function send(id: number, op: string, args: unknown[] = []) {
		child.stdin.write(`${JSON.stringify({ id, op, args, cwd: process.cwd() })}\n`);
	}
	send(1, "joinPath");
	expect(await take()).toMatchObject({ kind: "error", error: { message: "Unknown environment operation." } });
	for (const method of ["openDirReader", "openTextLineReader"]) {
		send(2, method);
		expect(await take()).toMatchObject({ kind: "error", error: { message: "Invalid remote resource." } });
	}
	send(3, "watch", [[]]);
	expect(await take()).toEqual({ id: 3, kind: "change", change: { kind: "overflow" } });
	expect(await take()).toMatchObject({ id: 3, kind: "return", value: { ok: true, value: { mode: "polling" } } });
	send(4, "readTextFile", ["note"]);
	child.stdin.end();
	expect(await take()).toMatchObject({ id: 4, kind: "return", value: { ok: false, error: { code: "aborted" } } });
	expect(await closed).toEqual([0, null]);
});

it.each(workers)(
	"reuses one $kind SSH worker for a create-only backup collection and validates names and limits",
	async ({ start }) => {
		const cwd = await realpath(await mkdtemp(join(tmpdir(), "tome-remote-vault-")));
		let launches = 0;
		const store = connectBackup({
			id: "host",
			cwd,
			start() {
				launches++;
				return start();
			},
		});
		try {
			const data = Buffer.alloc(200000, 37);
			expect(await store.list()).toEqual([]);
			await expect(store.read("missing", 32)).resolves.toBeUndefined();
			expect((await Promise.all([store.create("first", data), store.create("first", data)])).sort()).toEqual([
				false,
				true,
			]);
			expect(await store.create("first", new Uint8Array(4))).toBe(false);
			await expect(store.read("first", 32)).rejects.toThrow(/exceeds/);
			await expect(store.read("../outside", 40)).rejects.toThrow(/Invalid/);
			await expect(store.create("first/../fake", data)).rejects.toThrow(/Invalid/);
			expect(await store.copy?.("first", "duplicate")).toBe(true);
			expect(await store.copy?.("first", "duplicate")).toBe(false);
			await store.remove("first");
			expect(await store.list()).toEqual(["duplicate"]);
			const stored = await store.read("duplicate", data.length);
			expect(stored && data.equals(stored)).toBe(true);
			await store.remove("first");
			await store.remove("duplicate");
			await expect(store.list(AbortSignal.abort())).rejects.toThrow();
			expect(launches).toBe(1);
		} finally {
			await store.close();
			await rm(cwd, { force: true, recursive: true });
		}
	},
);
