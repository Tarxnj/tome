import { once } from "node:events";
import { createInterface } from "node:readline";
import { decodeSshResponse } from "../src/node/ssh-protocol.ts";
import { expectPresent } from "../../../test/expect-present.ts";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { BACKGROUND_CONTEXT as context, withAbortSignal } from "@tome/spine/context";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { describe, expect, it, onTestFinished } from "vitest";
import { registerEnvConformance } from "../src/conformance/index.ts";
import { connectEnvironment, startWorker } from "../src/node/ssh-environment.ts";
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
	async function request(id: number, op: string, args: unknown[]) {
		child.stdin.write(`${JSON.stringify({ id, op, cwd: process.cwd(), args })}\n`);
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
