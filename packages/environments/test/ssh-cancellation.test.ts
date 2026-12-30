import { spawn } from "node:child_process";
import { BACKGROUND_CONTEXT as context, withCancel } from "@tome/kit/context";
import { expect, it, onTestFinished, vi } from "vitest";
import { getOrThrow } from "../src/execution-env.ts";
import { connectEnvironment } from "../src/node/ssh-environment.ts";

function scriptedWorker(script: string) {
	const env = connectEnvironment({
		id: "cancellation",
		cwd: process.cwd(),
		start: () =>
			spawn(process.execPath, [
				"-e",
				`
			const send = frame => console.log(JSON.stringify(frame));
			const done = (id, value) => send({ id, kind: "return", value: { ok: true, value } });
			const input = require("node:readline").createInterface({ input: process.stdin });
			${script}
		`,
			]),
	});
	onTestFinished(() => {
		vi.useRealTimers();
		return env.cleanup();
	});
	return env;
}

it("ends unanswered cancellations without losing other work or delivering late events", async () => {
	const env = scriptedWorker(`
		const requests = new Map(), cancelled = [], released = [];
		input.on("line", line => {
			const {id, op, handle} = JSON.parse(line);
			if (op === "cancel") cancelled.push(requests.get(id));
			else if (op === "close" || op === "stop") {
				released.push(op + ":" + requests.get(handle));
				done(id);
			} else if (op === "exists") done(id, cancelled.sort().join() === "appendFile,exec,openDirReader,watch");
			else if (op === "readTextFile") {
				for (const [late, method] of requests) {
					if (method === "exec") send({id:late, kind:"output", text:"late", info:{stream:"stdout"}});
					if (method === "watch") send({id:late, kind:"change", change:{kind:"overflow"}});
					if (method === "appendFile") send({id:late, kind:"error", error:{message:"late"}});
					else done(late, method === "exec" ? {exitCode:0} : {handle:late, mode:"native"});
				}
				done(id, released.sort().join());
			} else requests.set(id, op);
		});
	`);
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	const call = withCancel(context);
	const events: string[] = [];
	const pending = Promise.all([
		env.exec("build", { onOutput: (text) => events.push(text) }, call.context),
		env.appendFile("history", "entry", call.context),
		env.watch([], (event) => events.push(event.kind), call.context),
		env.openDirReader(".", call.context),
	]);
	call.cancel();
	expect(getOrThrow(await env.exists("probe", context))).toBe(true);
	await vi.advanceTimersByTimeAsync(1000);
	expect(await Promise.race([pending, "pending"])).toBe("pending");
	await vi.advanceTimersByTimeAsync(500);
	expect(await Promise.race([pending, "pending"])).toMatchObject(
		Array(4).fill({ ok: false, error: { code: "aborted", message: expect.stringMatching(/outcome.*unknown/i) } }),
	);
	expect(getOrThrow(await env.readTextFile("probe", context))).toBe("close:openDirReader,stop:watch");
	expect(events).toEqual([]);
});

it("preserves a completed append and command log when cancellation gets a reply", async () => {
	const env = scriptedWorker(`
		const pending = new Map();
		input.on("line", line => {
			const {id, op} = JSON.parse(line);
			if (op !== "cancel") pending.set(id, op);
			else if (pending.get(id) === "appendFile") done(id);
			else send({id, kind:"return", value:{ok:false, error:{code:"aborted", message:"stopped", spillPath:"build.log"}}});
		});
	`);
	const call = withCancel(context);
	const write = env.appendFile("history", "entry", call.context);
	const command = env.exec("build", undefined, call.context);
	call.cancel();
	expect(await write).toEqual({ ok: true, value: undefined });
	expect(await command).toMatchObject({ ok: false, error: { code: "aborted", spillPath: "build.log" } });
});

it("lets the worker finish cleanup when cancellation follows input shutdown", async () => {
	const env = scriptedWorker(`
		let append;
		input.on("line", line => { append = JSON.parse(line).id; });
		input.on("close", () => done(append));
	`);
	const call = withCancel(context);
	const write = env.appendFile("history", "entry", call.context);
	const stopped = env.cleanup();
	call.cancel();
	expect(await write).toEqual({ ok: true, value: undefined });
	await stopped;
});

it("does not dispatch a command cancelled while preparing its options", async () => {
	const env = scriptedWorker(`
		let ran = false;
		input.on("line", line => {
			const {id, op} = JSON.parse(line);
			if (op === "exec") {
				ran = true;
				done(id, {exitCode: 0});
			} else if (op === "exists") done(id, ran);
		});
	`);
	const call = withCancel(context);
	const result = await env.exec(
		"build",
		{
			get cwd() {
				call.cancel();
				return ".";
			},
		},
		call.context,
	);
	expect(getOrThrow(await env.exists("probe", context))).toBe(false);
	expect(result).toMatchObject({ ok: false, error: { code: "aborted" } });
});

it("drops buffered changes after a watch fails to open and still accepts other requests", async () => {
	const env = scriptedWorker(`
 input.on("line", line => {
 const {id,op}=JSON.parse(line);
 if(op==="watch"){
 const failure={id,kind:"return",value:{ok:false,error:{message:"private folder",code:"permission_denied"}}};
 const change={id,kind:"change",change:{kind:"overflow"}};
 process.stdout.write([failure,change].map(item=>JSON.stringify(item)).join("\\n")+"\\n");
 }else if(op==="readTextFile")send({id,kind:"error",error:{message:"read failed"}});
 else done(id,true);
 });
 `);
	const events = vi.fn();
	expect(await env.watch([{ path: "." }], events, context)).toMatchObject({
		ok: false,
		error: { code: "permission_denied" },
	});
	expect(await env.readTextFile("ignored", context)).toMatchObject({ ok: false, error: { message: "read failed" } });
	expect(getOrThrow(await env.exists(".", context))).toBe(true);
	expect(events).not.toHaveBeenCalled();
});

it("reports only one failure for a remote watch when the worker later disconnects", async () => {
	const env = scriptedWorker(`
		input.on("line", line => {
			const { id } = JSON.parse(line);
			done(id, { handle: id, mode: "polling" });
			if (id === 1) send({ id, kind: "change", change: { kind: "failed", error: { message: "scan failed" } } });
		});
	`);
	const failures: string[] = [];
	const watch = async (path: string) =>
		getOrThrow(
			await env.watch(
				[{ path }],
				(change) => {
					if (change.kind === "failed") failures.push(path);
				},
				context,
			),
		);
	const first = await watch("first");
	const second = await watch("second");
	await env.cleanup();
	await first.stop(context);
	await second.stop(context);
	expect(failures).toEqual(["first", "second"]);
});

it("cancels a command only once if the output callback fails after aborting", async () => {
	const env = scriptedWorker(`
 let count=0;
 input.on("line",line=>{
 const {id,op}=JSON.parse(line);
 if(op==="exec")send({id,kind:"output",text:"abort",info:{stream:"stdout"}});
 if(op==="cancel")count++;
 if(op==="readTextFile")done(id,String(count));
 });
 `);
	const call = withCancel(context);
	expect(
		await env.exec(
			"build",
			{
				onOutput() {
					call.cancel();
					throw new Error("stopped");
				},
			},
			call.context,
		),
	).toMatchObject({ ok: false, error: { code: "callback_error" } });
	expect(getOrThrow(await env.readTextFile("count", context))).toBe("1");
});
it("times out cancellation after input shutdown and stops an unresponsive worker", async () => {
	const env = scriptedWorker(`
 input.on("line",line=>{
 const {op,id}=JSON.parse(line);
 if(op==="exists")done(id,true);
 });
 setInterval(()=>{},1000);
 `);
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	const call = withCancel(context);
	const op = env.openDirReader(".", call.context);
	expect(getOrThrow(await env.exists("ping", context))).toBe(true);
	call.cancel();
	const stopped = env.cleanup();
	await vi.advanceTimersByTimeAsync(1500);
	expect(await op).toMatchObject({ ok: false, error: { code: "aborted" } });
	await vi.advanceTimersByTimeAsync(1500);
	await stopped;
});
