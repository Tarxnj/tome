import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InlineCodemodeSandbox, loadQuickJSWasm } from "@tome/codemode";
import { NodeExecutionEnv } from "@tome/environments";
import { NestedCallConflict } from "@tome/agent";
import { Type } from "@tome/ai";
import { BACKGROUND_CONTEXT as context } from "@tome/kit/context";
import { expect, it, vi } from "vitest";
import { assertWorkerCrash } from "../../../test/fixtures/worker-crash.ts";
import { formatResult } from "../src/codemode/output.ts";
import { createCodemodeTool } from "../src/codemode/execute-code.ts";
import { scriptHost } from "./fixtures/script-host.ts";

it("reuses the first result after the host dies inside the second Code Mode call", () => {
	const directory = mkdtempSync(join(tmpdir(), "tome-script-restart-"));
	const worker = join(import.meta.dirname, "fixtures/codemode-crash-worker.ts");
	const run = (phase: "before" | "after") =>
		spawnSync(process.execPath, ["--conditions=source", worker, directory, phase], {
			encoding: "utf8",
			timeout: 15_000,
		});
	try {
		const first = run("before");
		expect(first.error).toBeUndefined();
		assertWorkerCrash(first.status, first.signal, first.stderr);
		const next = run("after");
		expect(next.error).toBeUndefined();
		expect(next.status, next.stderr).toBe(0);
		expect(readFileSync(join(directory, "calls"), "utf8")).toBe("before 1\nbefore 2\nafter 2\n");
		expect(JSON.parse(next.stdout)).toEqual([{ isError: false, text: expect.stringContaining("before/after") }]);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

it("recovers on a new request after a failed WASM load", async () => {
	const library = await import("@tome/codemode");
	const wasm = vi.spyOn(library, "loadQuickJSWasm").mockRejectedValueOnce(new Error("WASM temporarily missing"));
	try {
		const tool = createCodemodeTool({ models: false });
		const { makeApi } = scriptHost();
		const one = await tool.execute({ code: "return 1" }, makeApi(), context);
		expect(JSON.stringify(one)).toContain("WASM temporarily missing");
		const two = await tool.execute({ code: "return 2" }, scriptHost().makeApi(), context);
		expect(two).toMatchObject({ isError: false });
		expect(wasm).toHaveBeenCalledTimes(2);
	} finally {
		wasm.mockRestore();
	}
});

it.each(["result", "start", "journal", "entries", "outcome", "duplicate", "orphan"])(
	"rejects a damaged %s before calling a tool during recovery",
	async (mode) => {
		const { makeApi, memos } = scriptHost();
		let visits = 0;
		const tool = createCodemodeTool({
			models: false,
			globals: [
				{
					name: "mark",
					async execute() {
						return ++visits;
					},
				},
			],
		});
		const code = "await mark(); return await tools.ping()";
		await expect(tool.execute({ code }, makeApi(true), context)).rejects.toThrow("transient");
		const broken = { id: 1, at: 1, global: { name: "mark", outcome: { ok: "yes" } } };
		if (mode === "orphan") memos.delete("codemode.start");
		else if (mode === "entries") memos.set("codemode.journal", { entries: [null] });
		else if (mode === "duplicate")
			memos.set("codemode.journal", {
				entries: [
					{ id: 1, at: 1 },
					{ id: 1, at: 2 },
				],
			});
		else if (mode === "outcome") memos.set("codemode.journal", { entries: [broken] });
		else memos.set(`codemode.${mode}`, null);
		const api = makeApi();
		const call = vi.spyOn(api, "executeTool");
		await expect(tool.execute({ code }, api, context)).rejects.toThrow(/Invalid saved Code Mode/);
		expect(visits).toBe(1);
		expect(call).not.toHaveBeenCalled();
	},
);

it.each(["fingerprint", "journal", "divergence"])("keeps a %s storage failure retryable", async (stage) => {
	const { makeApi, memos } = scriptHost();
	const api = makeApi();
	const tool = createCodemodeTool({ models: false });
	const code = "return await tools.ping()";
	if (stage === "divergence")
		await expect(tool.execute({ code }, makeApi(true), context)).rejects.toThrow("transient");
	const broken: typeof api = {
		...api,
		async putMemo(key, value, options, c) {
			if (
				(stage === "fingerprint" && key === "codemode.start" && !options) ||
				(stage === "journal" && key === "codemode.journal") ||
				(stage === "divergence" && key === "codemode.result")
			)
				throw new Error("storage unavailable");
			return api.putMemo(key, value, options, c);
		},
	};
	await expect(tool.execute({ code: stage === "divergence" ? "return 0" : code }, broken, context)).rejects.toThrow(
		"storage unavailable",
	);
	expect(memos.has("codemode.result")).toBe(false);
	expect(await tool.execute({ code }, api, context)).toMatchObject({ isError: false });
});

it("keeps cancelled nested calls and unavailable storage retryable during replay", async () => {
	const { makeApi, memos } = scriptHost();
	const tool = createCodemodeTool({ models: false });
	const code = "return await tools.ping()";
	await tool.execute({ code }, makeApi(), context);
	memos.delete("codemode.result");
	const ctrl = new AbortController();
	const api = makeApi();
	const failure = new Error("cancelled by host");
	await expect(
		tool.execute(
			{ code },
			{
				...api,
				executeTool: async () => {
					ctrl.abort(failure);
					throw failure;
				},
			},
			{ ...context, abortSignal: ctrl.signal },
		),
	).rejects.toThrow("cancelled by host");
	expect(memos.has("codemode.result")).toBe(false);
	await expect(tool.execute({ code }, makeApi(true), context)).rejects.toThrow("transient storage outage");
	expect(memos.has("codemode.result")).toBe(false);
	expect(await tool.execute({ code }, makeApi(), context)).toMatchObject({ isError: false });
});

it("warns about missing model images and keeps console output after results", async () => {
	const result = await formatResult(
		{
			ok: true,
			output: [{ type: "text", text: "from log", console: true }],
			value: "summary",
			calls: [],
			storeWrites: { set: {}, delete: [] },
		},
		{
			generatedImages: 2,
			wallMs: 1,
			maxOutputTokens: 100,
			calls: [],
			limits: { maxBytes: 2048, maxLines: 500 },
			write: async () => ({ kind: "failed", error: "unavailable" }),
		},
	);
	const text = JSON.stringify(result.content);
	expect(text).toMatch(/summary.*<console_output>.*from log.*2 images/);
});

it("never commits a script result when its host rejects without a reason", async () => {
	const { makeApi, memos } = scriptHost();
	const tool = createCodemodeTool({ models: false });
	await expect(
		tool.execute(
			{ code: "return await tools.ping();" },
			{ ...makeApi(), executeTool: () => Promise.reject<never>() },
			context,
		),
	).rejects.toThrow();
	expect(memos.has("codemode.result")).toBe(false);
});

it("does not treat a broken persistent store as a new empty store", async () => {
	const { makeApi, memos } = scriptHost();
	const api = makeApi();
	vi.spyOn(api, "getState").mockResolvedValue(null);
	await expect(createCodemodeTool().execute({ code: "store('a',1);" }, api, context)).rejects.toThrow(
		/Invalid saved Code Mode store/,
	);
	expect(memos.size).toBe(0);
});

it("refuses to create a script catalog from an array-shaped tool schema", async () => {
	const { makeApi, memos } = scriptHost();
	const api = makeApi();
	const agent = await api.agent(context);
	for (const tool of agent.callable) Object.defineProperty(tool, "parameters", { value: [] });
	vi.spyOn(api, "agent").mockResolvedValue(agent);
	await expect(createCodemodeTool().execute({ code: "return 0;" }, api, context)).rejects.toThrow(/Tool schemas/);
	expect(memos.size).toBe(0);
});

it("reports an output directory failure without losing the tool's result", async () => {
	const { makeApi } = scriptHost();
	const env = new NodeExecutionEnv({ cwd: process.cwd() });
	vi.spyOn(env, "createTempDir").mockRejectedValue(new Error("no space available"));
	try {
		const result = await createCodemodeTool({ models: false, maxOutputTokens: 1 }).execute(
			{ code: "return 'hello world' " },
			{ ...makeApi(), env },
			context,
		);
		expect(result).toMatchObject({ isError: false });
		expect(JSON.stringify(result)).toContain("Could not save the full output: no space available");
	} finally {
		await env.cleanup();
	}
});

it.each(["target", "initial", "subsequent", "throw", "storage"])(
	"reports a change on replay (%s) without releasing other calls",
	async (mode) => {
		const { makeApi, memos } = scriptHost();
		const tool = createCodemodeTool({
			models: false,
			globals: [
				{
					name: "local",
					async execute() {
						return 3;
					},
				},
			],
		});
		const code = "await tools.ping(); await tools.ping()";
		await tool.execute({ code }, makeApi(), context);
		memos.delete("codemode.result");
		const api = makeApi();
		const calls = vi.spyOn(api, "executeTool");
		const changed =
			mode === "initial"
				? "await Promise.all([tools.ping(), tools.ping()])"
				: mode === "subsequent"
					? "await tools.ping(); await Promise.all([tools.ping(),tools.ping()])"
					: mode === "throw"
						? "await tools.ping(); throw new Error('script changed')"
						: "await local();";
		if (mode === "storage") {
			const save = api.putMemo;
			api.putMemo = async (key, value, opts, ctx) => {
				if (key === "codemode.result") throw new Error("could not save divergence");
				return save(key, value, opts, ctx);
			};
			await expect(tool.execute({ code: changed }, api, context)).rejects.toThrow("could not save divergence");
			expect(memos.has("codemode.result")).toBe(false);
		} else {
			const output = await tool.execute({ code: changed }, api, context);
			expect(JSON.stringify(output)).toContain("different path");
			expect(calls.mock.calls.length).toBeLessThanOrEqual(1);
		}
	},
);

it("retains model diagnostics when a nested tool returns a structured failure", async () => {
	const { makeApi } = scriptHost();
	const api = makeApi(false, {
		callId: "ping",
		durationMs: 3,
		isError: true,
		structured: true,
		structuredOutput: { reason: "input" },
		diagnostics: [{ code: "invalid", severity: "error", message: "Invalid input" }],
	});
	const agent = await api.agent(context);
	for (const tool of agent.callable)
		Object.defineProperty(tool, "structuredOutputSchema", { value: Type.Object({ reason: Type.String() }) });
	vi.spyOn(api, "agent").mockResolvedValue(agent);
	const result = await createCodemodeTool({ models: false }).execute(
		{ code: "return await tools.ping()" },
		api,
		context,
	);
	expect(result).toMatchObject({ isError: false, details: { calls: [{ error: "Invalid input", status: "error" }] } });
});

it.each(["none", "during", "later"])("cancels model requests on sandbox close (host lease timing %s)", async (end) => {
	const { makeApi, memos } = scriptHost();
	const sandbox = new InlineCodemodeSandbox({ wasm: loadQuickJSWasm() });
	const tool = createCodemodeTool({ sandbox });
	const api = makeApi();
	const lease = end === "none" ? undefined : new AbortController();
	let cancelled = 0;
	const opening = Promise.withResolvers<void>();
	let started = 0;
	api.executeTool = (_name, _args, c) =>
		new Promise<never>((_, reject) => {
			c.abortSignal?.addEventListener(
				"abort",
				() => {
					cancelled++;
					if (end === "during") lease?.abort(new Error("Host stopped"));
					reject(c.abortSignal?.reason);
				},
				{ once: true },
			);
			if (++started === 4) opening.resolve();
		});
	const code = "return await Promise.all(Array.from({length: 9},()=>models.classify({},{})));";
	const pending = tool.execute({ code }, api, lease ? { ...context, abortSignal: lease.signal } : context);
	await Promise.race([opening.promise, pending]);
	await sandbox.close();
	if (lease) {
		const stopped = expect(pending).rejects.toThrow("Host stopped");
		try {
			await expect.poll(() => cancelled).toBe(4);
		} finally {
			if (end === "later") lease.abort(new Error("Host stopped"));
			await stopped;
		}
	} else {
		await expect(pending).rejects.toThrow(/sandbox was closed/);
	}
	expect(started).toBe(4);
	expect(memos.has("codemode.result")).toBe(false);
});

it("resumes against the saved declarations when live discovery is unavailable", async () => {
	const { makeApi, memos } = scriptHost();
	const { execute } = createCodemodeTool({ models: false });
	const input = { code: "await describeTool('ping'); return await tools.ping()" };
	await expect(execute(input, makeApi(true), context)).rejects.toThrow("transient");
	expect(memos.has("codemode.result")).toBe(false);
	const api = makeApi();
	vi.spyOn(api, "agent").mockRejectedValue(new Error("Discovery offline"));
	const nested = vi.spyOn(api, "executeTool");
	await expect(execute(input, api, context)).resolves.toMatchObject({ isError: false });
	expect(nested).toHaveBeenCalledOnce();
});

it.each([false, true])("only a current idle check may fail a batch of nested tools (superseded %s)", async (stale) => {
	const { makeApi, memos } = scriptHost();
	const api = makeApi();
	const finishFirst = Promise.withResolvers<void>();
	const progressed = Promise.withResolvers<void>();
	const run = api.executeTool;
	const calls = vi.spyOn(api, "executeTool").mockImplementation(async (name, args, c, options) => {
		if (stale && options?.key === "c1") {
			await finishFirst.promise;
			return run(name, args, c, options);
		}
		return new Promise<never>((_, reject) => {
			c.abortSignal?.addEventListener("abort", () => reject(c.abortSignal?.reason), { once: true });
		});
	});
	api.suspendedNestedRunIds = async (keys) => {
		if (keys.length === 32) {
			if (stale) {
				finishFirst.resolve();
				await progressed.promise;
			}
			throw new Error("Observation expired");
		}
		progressed.resolve();
		return keys.map((key) => `child-${key}`);
	};
	const code = "return await Promise.all(Array.from({length:32}, () => tools.ping()))";
	const result = createCodemodeTool({ models: false, timeoutMs: 3000 }).execute({ code }, api, context);
	if (stale) {
		await expect(result).resolves.toMatchObject({
			kind: "wait",
			runIds: Array.from({ length: 31 }, (_, index) => `child-c${index + 2}`),
		});
	} else {
		await expect(result).rejects.toThrow("Observation expired");
	}
	expect(calls).toHaveBeenCalledTimes(32);
	expect(memos.has("codemode.result")).toBe(false);
});

it("does not save a false divergence when storage fails twice before a tool returns", async () => {
	const { makeApi, memos } = scriptHost();
	const code = "await tools.ping();";
	const tool = createCodemodeTool({ models: false });
	for (let i = 0; i < 2; i++)
		await expect(tool.execute({ code }, makeApi(true), context)).rejects.toThrow("transient storage outage");
	expect(memos.has("codemode.result")).toBe(false);
	expect(await tool.execute({ code }, makeApi(), context)).toMatchObject({ isError: false });
});

it("diagnoses a conflicting nested key as a script mismatch on replay", async () => {
	const { makeApi, memos } = scriptHost();
	const code = "return await tools.ping()";
	const tool = createCodemodeTool({ models: false });
	const api = makeApi();
	await tool.execute({ code }, api, context);
	memos.delete("codemode.result");
	const value = await tool.execute(
		{ code },
		{
			...api,
			executeTool: async () => {
				throw new NestedCallConflict("c1");
			},
		},
		context,
	);
	expect(JSON.stringify(value)).toMatch(/different path.*c1.*another tool/);
});

it("recognizes early completion even when an idle acknowledgement was lost", async () => {
	const { memos, makeApi } = scriptHost();
	const { execute } = createCodemodeTool({ models: false });
	const code = "await tools.ping();await tools.ping()";
	await execute({ code }, makeApi(), context);
	memos.delete("codemode.result");
	memos.set("codemode.journal", {
		firstIssued: 1,
		entries: [
			{ id: 1, at: 1000 },
			{ id: 2, at: 1001 },
		],
	});
	const result = await execute({ code: "await tools.ping(); return 1;" }, makeApi(), context);
	expect(JSON.stringify(result)).toContain("ended after result 1");
});

it("propagates failures delivering a saved result to a sandbox", async () => {
	const { memos, makeApi } = scriptHost();
	const sandbox = new InlineCodemodeSandbox({ wasm: loadQuickJSWasm() });
	const start = sandbox.start.bind(sandbox);
	vi.spyOn(sandbox, "start").mockImplementation((code, options) => {
		const run = start(code, options);
		run.deliver = () => {
			throw new Error("sandbox transport disconnected");
		};
		return run;
	});
	const tool = createCodemodeTool({ models: false, sandbox, timeoutMs: 350 });
	try {
		const code = "await tools.ping()";
		await expect(tool.execute({ code }, makeApi(), context)).rejects.toThrow("sandbox transport disconnected");
		expect(memos.has("codemode.result")).toBe(false);
		await expect(tool.execute({ code }, makeApi(), context)).rejects.toThrow("sandbox transport disconnected");
	} finally {
		await sandbox.close();
	}
});

it.each([
	[-1, 1],
	[0.5, 1],
	[2, 1],
	[0, 99],
])("refuses an invalid sandbox progress report (%i, %i) before saving it", async (seq, issued) => {
	const { memos, makeApi } = scriptHost();
	const sandbox = new InlineCodemodeSandbox({ wasm: loadQuickJSWasm() });
	const start = sandbox.start.bind(sandbox);
	vi.spyOn(sandbox, "start").mockImplementation((code, options) =>
		start(code, { ...options, onIdle: () => options.onIdle?.(seq, issued) }),
	);
	const tool = createCodemodeTool({ models: false, sandbox, timeoutMs: 500 });
	try {
		const api = makeApi();
		const call = vi.spyOn(api, "executeTool");
		await expect(tool.execute({ code: "await tools.ping()" }, api, context)).rejects.toThrow(
			"Invalid Code Mode progress",
		);
		expect(call).not.toHaveBeenCalled();
		expect(memos.has("codemode.journal")).toBe(false);
		expect(memos.has("codemode.result")).toBe(false);
	} finally {
		await sandbox.close();
	}
});

it.each([
	{ requested: 600_000, expected: 8_000 },
	{ requested: 4_000, expected: 4_000 },
])("keeps the tighter deadline when a script requests $requested ms and resumes", async ({ requested, expected }) => {
	const { makeApi, memos } = scriptHost();
	const { execute } = createCodemodeTool({ models: false, timeoutMs: 8_000 });
	const input = { code: `// @options: {"timeout_ms":${requested}}\nreturn await tools.ping()` };
	const first = makeApi(true);
	const deadline = first.now() + expected;
	await expect(execute(input, first, context)).rejects.toThrow("transient storage outage");
	expect(memos.get("codemode.start")).toMatchObject({ deadline });

	const resumed = makeApi();
	vi.spyOn(resumed, "now").mockReturnValue(deadline);
	const nested = vi.spyOn(resumed, "executeTool");
	await expect(execute(input, resumed, context)).resolves.toMatchObject({
		isError: true,
		output: [{ type: "text", text: expect.stringContaining("Script timed out") }],
	});
	expect(nested).not.toHaveBeenCalled();
});

it("keeps an explicitly unlimited deadline across a replay on a sandbox with a short default", async () => {
	const { makeApi, memos } = scriptHost();
	const tool = createCodemodeTool({
		models: false,
		timeoutMs: Infinity,
		sandbox: () => new InlineCodemodeSandbox({ wasm: loadQuickJSWasm(), timeoutMs: 1 }),
		globals: [
			{
				name: "pause",
				async execute() {
					await new Promise((resolve) => setTimeout(resolve, 25));
					return "resumed";
				},
			},
		],
	});
	const code = "return await pause()";
	expect(await tool.execute({ code }, makeApi(), context)).toMatchObject({ isError: false });
	memos.delete("codemode.result");
	expect(await tool.execute({ code }, makeApi(), context)).toMatchObject({ isError: false });
});

it("cancels outstanding calls and closes an owned sandbox when startup throws", async () => {
	const sandbox = new InlineCodemodeSandbox({ wasm: loadQuickJSWasm() });
	const close = vi.spyOn(sandbox, "close");
	const failure = new Error("Sandbox startup failed");
	const cancel = vi.fn();
	vi.spyOn(sandbox, "start").mockImplementation((_, options) => {
		options.signal?.addEventListener("abort", cancel);
		throw failure;
	});
	const tool = createCodemodeTool({ sandbox: () => sandbox });
	await expect(tool.execute({ code: "return 42" }, scriptHost().makeApi(), context)).rejects.toBe(failure);
	expect(cancel).toHaveBeenCalledOnce();
	expect(close).toHaveBeenCalledOnce();
});

it("samples host limits once for each new script and recovers the original memory cap and deadline", async () => {
	const first = scriptHost();
	const limits = vi.fn(async () => ({ timeoutMs: 120_000, memoryLimitBytes: 16 * 1024 * 1024 }));
	const tool = createCodemodeTool({ models: false, getLimits: limits });
	const input = { code: "return await tools.ping()" };
	const api = first.makeApi(true);
	await expect(tool.execute(input, api, context)).rejects.toThrow("transient storage outage");
	expect(first.memos.get("codemode.start")).toMatchObject({
		deadline: api.now() + 120_000,
		memoryLimitBytes: 16777216,
	});
	limits.mockResolvedValue({ timeoutMs: 250, memoryLimitBytes: 8 * 1024 * 1024 });
	await tool.execute(input, first.makeApi(), context);
	expect(limits).toHaveBeenCalledTimes(1);
	const second = scriptHost();
	const next = second.makeApi();
	await tool.execute({ code: "return 'ok'" }, next, context);
	expect(second.memos.get("codemode.start")).toMatchObject({ deadline: next.now() + 250, memoryLimitBytes: 8388608 });
	expect(limits).toHaveBeenCalledTimes(2);
});

it("holds runtime host limits below explicit ceilings and rejects invalid overrides before starting", async () => {
	const script = scriptHost();
	const api = script.makeApi();
	const bad = createCodemodeTool({ getLimits: async () => ({ timeoutMs: 0, memoryLimitBytes: NaN }) });
	await expect(bad.execute({ code: "return 1" }, api, context)).rejects.toThrow("Invalid Code Mode limits");
	expect(script.memos.has("codemode.start")).toBe(false);
	const tool = createCodemodeTool({
		timeoutMs: 5_000,
		memoryLimitBytes: 16777216,
		getLimits: async () => ({ timeoutMs: 300_000, memoryLimitBytes: 67108864 }),
	});
	await tool.execute({ code: "return 2" }, api, context);
	expect(script.memos.get("codemode.start")).toMatchObject({ deadline: api.now() + 5000, memoryLimitBytes: 16777216 });
});

it("retains a static heap limit across a restart with a larger default", async () => {
	const { makeApi } = scriptHost();
	const first = createCodemodeTool({ models: false, memoryLimitBytes: 16 * 1024 * 1024 });
	const input = { code: "return await tools.ping()" };
	await expect(first.execute(input, makeApi(true), context)).rejects.toThrow("transient storage outage");
	const restarted = createCodemodeTool({ models: false, memoryLimitBytes: 32 * 1024 * 1024 });
	const result = await restarted.execute(input, makeApi(), context);
	expect(result).toMatchObject({
		isError: false,
		output: [
			{ type: "text", text: expect.stringContaining("Script completed") },
			{ type: "text", text: "pong" },
		],
	});
});

it("refuses to replay a script when its saved heap exceeds the new ceiling", async () => {
	const { makeApi } = scriptHost();
	const first = createCodemodeTool({ models: false, memoryLimitBytes: 32 * 1024 * 1024 });
	const input = { code: "return await tools.ping()" };
	await expect(first.execute(input, makeApi(true), context)).rejects.toThrow("transient storage outage");
	const restarted = createCodemodeTool({ models: false, memoryLimitBytes: 16 * 1024 * 1024 });
	const api = makeApi();
	const call = vi.spyOn(api, "executeTool");
	const result = await restarted.execute(input, api, context);
	expect(result).toMatchObject({
		isError: true,
		output: [{ type: "text", text: expect.stringContaining("sandbox changed") }],
	});
	expect(call).not.toHaveBeenCalled();
});

it("refuses invalid static budgets before writing a start record", () => {
	expect(() => createCodemodeTool({ timeoutMs: NaN })).toThrow(/timeoutMs/);
	expect(() => createCodemodeTool({ memoryLimitBytes: 0 })).toThrow(/memoryLimitBytes/);
});
