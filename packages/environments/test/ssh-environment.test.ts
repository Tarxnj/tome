import { expectPresent } from "../../../test/expect-present.ts";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { BACKGROUND_CONTEXT as context, withAbortSignal } from "@tome/core/context";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { describe, expect, it, onTestFinished } from "vitest";
import { registerEnvConformance } from "../src/conformance/index.ts";
import { startWorker } from "../src/node/ssh.ts";
import { connectEnvironment } from "../src/node/ssh-environment.ts";
import { getOrThrow } from "../src/execution-env.ts";

const [worker] = buildSync({
	entryPoints: [fileURLToPath(new URL("../src/node/ssh-worker.ts", import.meta.url))],
	bundle: true,
	conditions: ["source"],
	write: false,
	platform: "node",
	minify: true,
}).outputFiles;
registerEnvConformance(
	{ describe, expect, it },
	"remote environment over a local pipe",
	async (use) => {
		const cwd = await mkdtemp(join(tmpdir(), "tome-remote-"));
		const env = connectEnvironment({
			cwd,
			id: "test",
			start: () => startWorker(expectPresent(worker).contents, (loader) => spawn(process.execPath, ["-e", loader])),
		});
		try {
			await use(env);
		} finally {
			await env.cleanup();
			await rm(cwd, { force: true, recursive: true, maxRetries: 5 });
		}
	},
	{ listFiles: true, symlinks: process.platform !== "win32" },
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

async function remoteWorker() {
	const cwd = await mkdtemp(join(tmpdir(), "tome-remote-worker-"));
	const entry = fileURLToPath(new URL("../src/node/ssh-worker.ts", import.meta.url));
	const env = connectEnvironment({
		cwd,
		id: "reader",
		start: () => spawn(process.execPath, ["--conditions=source", entry]),
	});
	onTestFinished(async () => {
		await env.cleanup();
		await rm(cwd, { force: true, recursive: true, maxRetries: 5 });
	});
	return env;
}

it("releases remote readers and watchers even when the caller has already cancelled", async () => {
	const env = await remoteWorker();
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
	const env = await remoteWorker();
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
	const env = await remoteWorker();
	const path = getOrThrow(await env.createTempFile({ prefix: "draft-", suffix: ".txt" }, context));
	getOrThrow(await env.writeFile(path, "one\ntwo\n", context));
	expect(getOrThrow(await env.readTextLines(path, { maxLines: 1 }, context))).toEqual(["one"]);
	await env.cleanup();
	await expect(realpath(path)).rejects.toMatchObject({ code: "ENOENT" });
});

it("preserves remote bytes, file boundaries and callback failures", async () => {
	const env = await remoteWorker();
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
	expect(await env.exec("status", undefined, context)).toMatchObject({ ok: false, error: { code: "spawn_error" } });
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
