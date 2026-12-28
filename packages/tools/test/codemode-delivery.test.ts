import {
	InlineCodemodeSandbox,
	loadQuickJSWasm,
	type CodemodeResult,
	type CodemodeRun,
	type CodemodeRunOptions,
} from "@tome/codemode";
import { BACKGROUND_CONTEXT as context } from "@tome/spine/context";
import { expect, it, onTestFinished, vi } from "vitest";
import { createCodemodeTool } from "../src/index.ts";
import { scriptHost } from "./fixtures/script-host.ts";

function bridge() {
	const { makeApi, memos } = scriptHost();
	const api = makeApi();
	const sandbox = new InlineCodemodeSandbox({ wasm: loadQuickJSWasm() });
	const tool = createCodemodeTool({ sandbox, timeoutMs: Infinity });
	const done = Promise.withResolvers<CodemodeResult>();
	const start = Promise.withResolvers<CodemodeRunOptions>();
	const deliver = vi.fn<CodemodeRun["deliver"]>();
	let finished = false;
	function finish(result: CodemodeResult) {
		finished = true;
		done.resolve(result);
	}
	vi.spyOn(sandbox, "start").mockImplementation((_, opts) => {
		opts.signal?.addEventListener(
			"abort",
			() => finish({ ok: false, error: { kind: "aborted", message: "closed" }, calls: [], output: [] }),
			{ once: true },
		);
		opts.onStarted?.("fixture");
		start.resolve(opts);
		return {
			get finished() {
				return finished;
			},
			result: done.promise,
			deliver,
		};
	});
	onTestFinished(() => sandbox.close());
	return {
		memos,
		api,
		deliver,
		begin: () => tool.execute({ code: "script" }, api, context),
		started: start.promise,
		finish: () => finish({ ok: true, value: "done", output: [], calls: [], storeWrites: { set: {}, delete: [] } }),
	};
}
const ping = (id: number) => ({ id, target: "tool" as const, name: "ping", args: {} });
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
function clock() {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
}

it("drains an outstanding history save before returning, retaining its first failure", async () => {
	const { api, begin, started, finish, memos } = bridge();
	const failure = new Error("journal unavailable");
	const writing = Promise.withResolvers<void>();
	const blocked = Promise.withResolvers<never>();
	const put = api.putMemo;
	api.putMemo = async (key, value, opts, ctx) => {
		if (key === "codemode.journal") {
			writing.resolve();
			return blocked.promise;
		}
		return put(key, value, opts, ctx);
	};
	const pending = begin();
	const control = await started;
	control.onCall(ping(1));
	control.onIdle?.(0, 1);
	await writing.promise;
	finish();
	await tick();
	expect(memos.has("codemode.result")).toBe(false);
	blocked.reject(failure);
	await expect(pending).rejects.toBe(failure);
	expect(memos.has("codemode.result")).toBe(false);
});

it("preserves a bridge failure that arrives before an outstanding write fails", async () => {
	const { api, begin, started, memos } = bridge();
	const blocked = Promise.withResolvers<never>();
	const save = api.putMemo;
	api.putMemo = async (key, value, opts, ctx) =>
		key === "codemode.journal" ? blocked.promise : save(key, value, opts, ctx);
	const pending = begin();
	const control = await started;
	control.onCall(ping(1));
	control.onIdle?.(0, 1);
	control.onIdle?.(1, 1);
	blocked.reject(new Error("storage also failed"));
	await expect(pending).rejects.toThrow("Invalid Code Mode progress");
	expect(memos.has("codemode.result")).toBe(false);
});

it.each([false, true])("does not deliver to a closed sandbox when acknowledgements lag (replay %s)", async (replay) => {
	const { api, begin, started, deliver, finish, memos } = bridge();
	if (replay) {
		const setup = createCodemodeTool({ models: false });
		await setup.execute({ code: "return 1" }, api, context);
		memos.delete("codemode.result");
		const saved = memos.get("codemode.start");
		if (!saved || typeof saved !== "object") throw new Error("No recorded start");
		memos.set("codemode.start", { ...saved, fingerprint: "fixture" });
		memos.set("codemode.journal", {
			entries: [
				{ id: 1, at: 1000 },
				{ id: 2, at: 1000 },
			],
		});
	}
	const pending = begin();
	const control = await started;
	control.onCall(ping(1));
	control.onCall(ping(2));
	control.onIdle?.(0, 2);
	await tick();
	expect(deliver).toHaveBeenCalledTimes(2);
	control.onIdle?.(1, 2);
	control.onIdle?.(2, 2);
	finish();
	await expect(pending).resolves.toMatchObject({ isError: false });
	expect(deliver).toHaveBeenCalledTimes(2);
});

it("never invokes replay tools when the script waits for a call it has not issued", async () => {
	const { makeApi, memos } = scriptHost();
	const api = makeApi();
	const tool = createCodemodeTool({ models: false });
	await tool.execute({ code: "return 1" }, api, context);
	memos.delete("codemode.result");
	memos.set("codemode.journal", {
		entries: [
			{ id: 2, at: 1000 },
			{ id: 1, at: 1000 },
		],
	});
	const call = vi.spyOn(api, "executeTool");
	const failed = await tool.execute({ code: "return await tools.ping()" }, api, context);
	expect(JSON.stringify(failed)).toContain("waits without making call 2");
	expect(call).not.toHaveBeenCalled();
});

it("does not park on a stale observation after a nested tool finished", async () => {
	clock();
	const { begin, started, finish, deliver, api } = bridge();
	const first = Promise.withResolvers<void>();
	const observed = Promise.withResolvers<string[]>();
	const execute = api.executeTool;
	vi.spyOn(api, "executeTool").mockImplementation(async (name, args, ctx, options) => {
		await first.promise;
		return execute(name, args, ctx, options);
	});
	api.suspendedNestedRunIds = vi.fn(() => observed.promise);
	const result = begin();
	const control = await started;
	control.onCall(ping(1));
	control.onIdle?.(0, 1);
	await vi.advanceTimersByTimeAsync(200);
	expect(api.suspendedNestedRunIds).toHaveBeenCalledOnce();
	first.resolve();
	await tick();
	expect(deliver).toHaveBeenCalledOnce();
	observed.resolve(["older"]);
	await tick();
	finish();
	await expect(result).resolves.toMatchObject({ isError: false });
});

it("waits for the durable batch before parking, preserving an unlimited deadline", async () => {
	clock();
	const { api, begin, started } = bridge();
	const ready = Promise.withResolvers<void>();
	const put = api.putMemo;
	api.putMemo = async (key, value, opts, ctx) => {
		if (key === "codemode.journal") await ready.promise;
		return put(key, value, opts, ctx);
	};
	api.executeTool = (_name, _args, ctx) =>
		new Promise<never>((_, reject) =>
			ctx.abortSignal?.addEventListener("abort", () => reject(ctx.abortSignal?.reason)),
		);
	api.suspendedNestedRunIds = vi.fn(async () => ["child"]);
	const pending = begin();
	const control = await started;
	control.onCall(ping(1));
	control.onIdle?.(0, 1);
	await vi.advanceTimersByTimeAsync(100);
	expect(api.suspendedNestedRunIds).not.toHaveBeenCalled();
	ready.resolve();
	await vi.advanceTimersByTimeAsync(300);
	await expect(pending).resolves.toEqual({ kind: "wait", policy: "any", runIds: ["child"] });
});

it("does not park while a script still has a host operation in progress", async () => {
	clock();
	const { api, begin, started, finish } = bridge();
	const list = Promise.withResolvers<never[]>();
	api.models.getAvailableOfType = () => list.promise;
	api.suspendedNestedRunIds = vi.fn(async () => ["child"]);
	const result = begin();
	const control = await started;
	control.onCall({ id: 1, target: "global", name: "models.getAvailableOfType", args: ["chat"] });
	control.onIdle?.(0, 1);
	await vi.advanceTimersByTimeAsync(100);
	expect(api.suspendedNestedRunIds).not.toHaveBeenCalled();
	list.resolve([]);
	await tick();
	control.onCall(ping(2));
	control.onIdle?.(1, 2);
	await vi.advanceTimersByTimeAsync(100);
	expect(api.suspendedNestedRunIds).not.toHaveBeenCalled();
	finish();
	await expect(result).resolves.toMatchObject({ isError: false });
});

it("stops an in-flight batch when the sandbox closes between deliveries", async () => {
	const { api, begin, started, finish, deliver } = bridge();
	const put = api.putMemo;
	const firstWrite = Promise.withResolvers<void>();
	const unblock = Promise.withResolvers<void>();
	api.putMemo = async (key, value, options, ctx) => {
		if (key === "codemode.journal" && JSON.stringify(value).includes('"id":1')) {
			firstWrite.resolve();
			await unblock.promise;
		}
		return put(key, value, options, ctx);
	};
	deliver.mockImplementation((seq) => {
		if (seq === 2) finish();
	});
	const pending = begin();
	const control = await started;
	for (const id of [1, 2, 3]) control.onCall(ping(id));
	control.onIdle?.(0, 3);
	await firstWrite.promise;
	await tick();
	unblock.resolve();
	await expect(pending).resolves.toMatchObject({ isError: false });
	expect(deliver.mock.calls.map(([seq]) => seq)).toEqual([1, 2]);
});

it("does not start queued tools or a newly admitted model after a synchronous sandbox close", async () => {
	const { api, begin, started, finish } = bridge();
	const invoke = api.executeTool;
	const calls = vi.spyOn(api, "executeTool").mockImplementation((name, args, ctx, options) => {
		finish();
		return invoke(name, args, ctx, options);
	});
	const pending = begin();
	const control = await started;
	control.onCall({ id: 1, target: "global", name: "models.classify", args: [{}, {}] });
	control.onCall(ping(2));
	control.onCall(ping(3));
	control.onIdle?.(0, 3);
	await expect(pending).resolves.toMatchObject({ isError: false });
	expect(calls.mock.calls.map(([name]) => name)).toEqual(["ping"]);
});
