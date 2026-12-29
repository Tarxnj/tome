import { InlineCodemodeSandbox, loadQuickJSWasm } from "@tome/codemode";
import { FileError, NodeExecutionEnv } from "@tome/environments";
import { BACKGROUND_CONTEXT as context, withAbortSignal } from "@tome/kit/context";
import { expect, it, onTestFinished, vi } from "vitest";
import { createCodemodeExtension, createCodemodeTool } from "../src/index.ts";
import { scriptHost } from "./fixtures/script-host.ts";

function inline() {
	const sandbox = new InlineCodemodeSandbox({ wasm: loadQuickJSWasm() });
	onTestFinished(() => sandbox.close());
	return sandbox;
}

it("accepts plain source and keeps a script deadline even when the operator permits unlimited runtime", async () => {
	const { memos, makeApi } = scriptHost();
	expect(createCodemodeExtension().tools?.map((t) => t.name)).toContain("codemode");
	const tool = createCodemodeTool({ timeoutMs: Infinity, memoryLimitBytes: 64 * 1024 * 1024 });
	const code = '// @options: {"timeout_ms":4500}\nreturn 5';
	expect(tool.prepareArguments?.(code)).toEqual({ code });
	expect(tool.prepareArguments?.({ code })).toEqual({ code });
	await expect(tool.execute({ code }, makeApi(), context)).resolves.toMatchObject({ isError: false });
	expect(memos.get("codemode.start")).toMatchObject({ deadline: 5500 });
});

it("does not open a sandbox after losing the host lease during startup", async () => {
	const lease = new AbortController();
	const reason = new Error("worker drained");
	const { memos, makeApi } = scriptHost();
	const api = makeApi();
	const put = api.putMemo;
	api.putMemo = async (key, value, options, ctx) => {
		const saved = await put(key, value, options, ctx);
		if (key === "codemode.start") lease.abort(reason);
		return saved;
	};
	const start = vi.fn(inline);
	const tool = createCodemodeTool({ sandbox: start });
	await expect(tool.execute({ code: "await tools.ping()" }, api, withAbortSignal(lease.signal, context))).rejects.toBe(
		reason,
	);
	expect(start).not.toHaveBeenCalled();
	expect(memos.has("codemode.result")).toBe(false);
});

it("cancels a rejected global without saving host errors as script results", async () => {
	const lease = new AbortController();
	const reason = new Error("worker gone");
	const { makeApi, memos } = scriptHost();
	const tool = createCodemodeTool({
		globals: [
			{
				name: "stop",
				async execute() {
					lease.abort(reason);
					throw reason;
				},
			},
		],
	});
	await expect(
		tool.execute({ code: "return await stop()" }, makeApi(), withAbortSignal(lease.signal, context)),
	).rejects.toBe(reason);
	expect(memos.has("codemode.result")).toBe(false);
});

it.each(["new", "reused"])(
	"retains truncated output if the %s temporary directory cannot accept a write",
	async (mode) => {
		const { memos, makeApi } = scriptHost();
		const env = new NodeExecutionEnv({ cwd: process.cwd() });
		onTestFinished(() => env.cleanup());
		const failure = { ok: false as const, error: new FileError("permission_denied", "read only") };
		const create = vi.spyOn(env, "createTempDir").mockResolvedValue(failure);
		const write = vi.spyOn(env, "writeFile").mockResolvedValue(failure);
		if (mode === "reused") memos.set("codemode.outputDir", "scratch");
		const tool = createCodemodeTool({ maxOutputTokens: 1 });
		const result = await tool.execute({ code: "return 'too long to show'" }, { ...makeApi(), env }, context);
		expect(result).toMatchObject({ isError: false });
		expect(JSON.stringify(result)).toContain("Could not save the full output: read only");
		expect(create).toHaveBeenCalledTimes(mode === "new" ? 1 : 0);
		expect(write).toHaveBeenCalledTimes(mode === "reused" ? 1 : 0);
	},
);

it("rejects an unavailable global on restart without running a new implementation", async () => {
	const { memos, makeApi } = scriptHost();
	const code = "await tools.ping(); return await previous()";
	const global = vi.fn(async () => 1);
	const first = createCodemodeTool({ globals: [{ name: "previous", execute: global }] });
	await expect(first.execute({ code }, makeApi(true), context)).rejects.toThrow("transient");
	expect(memos.has("codemode.result")).toBe(false);
	const result = await createCodemodeTool().execute({ code }, makeApi(), context);
	expect(result).toMatchObject({ isError: true });
	expect(JSON.stringify(result)).toContain("Unknown global previous");
	expect(global).not.toHaveBeenCalled();
});

it("keeps a changed sandbox retryable when the rejection cannot be stored", async () => {
	const { memos, makeApi } = scriptHost();
	const tool = createCodemodeTool({ models: false });
	const input = { code: "await tools.ping()" };
	await expect(tool.execute(input, makeApi(true), context)).rejects.toThrow("transient");
	const saved = memos.get("codemode.start");
	if (!saved || typeof saved !== "object") throw new Error("expected a saved start");
	memos.set("codemode.start", { ...saved, fingerprint: "previous" });
	const api = makeApi();
	vi.spyOn(api, "putMemo").mockRejectedValue(new Error("write failed"));
	await expect(tool.execute(input, api, context)).rejects.toThrow("write failed");
	expect(memos.has("codemode.result")).toBe(false);
});

it("retains partial-output warnings without a spill location", async () => {
	const api = scriptHost().makeApi(false, {
		isError: false,
		callId: "c1",
		durationMs: 1,
		structuredOutput: "short",
		diagnostics: [{ code: "truncated", severity: "warn", message: "some lines omitted" }],
	});
	const result = await createCodemodeTool().execute({ code: "return await tools.ping()" }, api, context);
	expect(result).toMatchObject({
		diagnostics: [{ code: "nested_output_truncated", message: "tools.ping: some lines omitted" }],
	});
});

it("rejects a gap in the sandbox's call sequence before it can dispatch a tool", async () => {
	const sandbox = inline();
	const start = sandbox.start.bind(sandbox);
	vi.spyOn(sandbox, "start").mockImplementation((code, opts) =>
		start(code, {
			...opts,
			onCall: (call) => opts.onCall({ ...call, id: call.id + 1 }),
			onIdle: (seq, count) => opts.onIdle?.(seq, count + 1),
		}),
	);
	const api = scriptHost().makeApi();
	const nested = vi.spyOn(api, "executeTool");
	await expect(
		createCodemodeTool({ sandbox, timeoutMs: 500 }).execute({ code: "return await tools.ping()" }, api, context),
	).rejects.toThrow("Invalid Code Mode call sequence");
	expect(nested).not.toHaveBeenCalled();
});

it("rejects a custom sandbox that cannot enforce dynamic limits before starting it", () => {
	const sandbox = vi.fn(inline);
	expect(() =>
		createCodemodeTool({ sandbox, getLimits: async () => ({ timeoutMs: 1000, memoryLimitBytes: 64 * 1024 * 1024 }) }),
	).toThrow(/built-in sandbox/);
	expect(sandbox).not.toHaveBeenCalled();
});
