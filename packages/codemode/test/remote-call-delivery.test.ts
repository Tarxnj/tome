import * as inline from "../src/executors/inline.ts";
import { describe, expect, it, vi } from "vitest";
import {
	CodemodeSandbox,
	loadQuickJSWasm,
	parseCodemodeSource,
	RemoteCodemodeSandbox,
	serveCodemodeRemote,
	type CodemodeRemoteMessage,
} from "../src/index.ts";
import { errorMessage } from "../src/errors.ts";

describe("remote call delivery", () => {
	it("enforces maxMemoryLimitBytes and maxInterruptBudget even when remote requests supply NaN or negative values", async () => {
		const wasm = await loadQuickJSWasm();
		for (const badMem of [Number.NaN, -1, 0]) {
			const messages: CodemodeRemoteMessage[] = [];
			await serveCodemodeRemote(
				{
					data: {
						code: "return 'x'.repeat(32 * 1024 * 1024);",
						tools: [],
						globals: [],
						store: {},
						memoryLimitBytes: badMem,
					},
				},
				async (batch) => {
					messages.push(...batch);
					return null;
				},
				{ wasm, maxMemoryLimitBytes: 8 * 1024 * 1024 },
			);
			const done = messages.find((m) => m.type === "done");
			expect(done, `memoryLimitBytes=${String(badMem)}`).toMatchObject({
				type: "done",
				ok: false,
			});
		}

		for (const badBudget of [Number.NaN, -1, 0]) {
			const messages: CodemodeRemoteMessage[] = [];
			await serveCodemodeRemote(
				{
					interruptBudget: badBudget,
					data: {
						code: "async function spin() { for (let i = 0; i < 500; i++) await Promise.resolve(); return i; } return spin();",
						tools: [],
						globals: [],
						store: {},
						memoryLimitBytes: undefined,
					},
				},
				async (batch) => {
					messages.push(...batch);
					return null;
				},
				{ wasm, maxInterruptBudget: 5 },
			);
			const failure = messages.find((m) => m.type === "failure");
			expect(failure, `interruptBudget=${String(badBudget)}`).toMatchObject({
				type: "failure",
				error: { kind: "timeout" },
			});
		}
	});

	it("serializes remote output flushes, settles duplicate call IDs, and skips remote launch on synchronous abort", async () => {
		const wasm = await loadQuickJSWasm();
		let callCount = 0;
		const remoteSandbox = new RemoteCodemodeSandbox({
			remote: () => ({
				execute: (request, exchange) =>
					serveCodemodeRemote(
						request,
						async (batch) => {
							const n = ++callCount;
							await new Promise((r) => setTimeout(r, n === 1 ? 30 : 1));
							return exchange(batch);
						},
						{ wasm },
					),
			}),
		});
		try {
			const outRes = await remoteSandbox.execute('for (let i = 0; i < 1001; i++) text(String(i)); return "ok";');
			expect(outRes.ok).toBe(true);
			expect(outRes.output).toHaveLength(1001);
		} finally {
			await remoteSandbox.close();
		}

		const dupSandbox = new RemoteCodemodeSandbox({
			remote: () => ({
				async execute(_request, exchange) {
					const call = { type: "call" as const, id: 1, target: "tool" as const, name: "a", args: undefined };
					const [r1, r2] = await Promise.all([exchange([call]), exchange([call])]);
					expect(r1).toEqual({ type: "stop" });
					expect(r2).toEqual({ type: "stop" });
				},
			}),
		});
		try {
			const res = await dupSandbox.execute("return 1;");
			expect(res.ok).toBe(false);
		} finally {
			await dupSandbox.close();
		}

		let remoteLaunched = false;
		const abortSandbox = new RemoteCodemodeSandbox({
			remote: () => ({
				async execute() {
					remoteLaunched = true;
				},
			}),
		});
		try {
			const ac = new AbortController();
			const p = abortSandbox.execute("return 1;", { signal: ac.signal });
			ac.abort();
			const res = await p;
			expect(res).toMatchObject({ ok: false, error: { kind: "aborted" } });
			await new Promise((r) => setTimeout(r, 10));
			expect(remoteLaunched).toBe(false);
		} finally {
			await abortSandbox.close();
		}
	});

	it("rejects malformed remote failure messages and multi-call remote batches, and cancels async worker spawn on close", async () => {
		const malformedSandbox = new RemoteCodemodeSandbox({
			remote: () => ({
				async execute(_req, exchange) {
					await exchange([{ type: "failure" } as never]);
				},
			}),
		});
		try {
			const res = await malformedSandbox.execute("return 1;");
			expect(res).toMatchObject({ ok: false, error: { kind: "sandbox" } });
		} finally {
			await malformedSandbox.close();
		}

		const multiCallSandbox = new RemoteCodemodeSandbox({
			remote: () => ({
				async execute(_req, exchange) {
					const reply = await exchange([
						{ type: "call", id: 1, target: "tool", name: "a", args: undefined },
						{ type: "call", id: 2, target: "tool", name: "b", args: undefined },
					]);
					expect(reply).toEqual({ type: "stop" });
				},
			}),
		});
		try {
			const res = await multiCallSandbox.execute("return 1;");
			expect(res).toMatchObject({ ok: false, error: { kind: "sandbox" } });
		} finally {
			await multiCallSandbox.close();
		}

		const gate = Promise.withResolvers<Awaited<ReturnType<typeof loadQuickJSWasm>>>();
		let workerStarted = false;
		const delayedSandbox = new CodemodeSandbox({
			wasm: gate.promise,
			onWorkerStarted: () => {
				workerStarted = true;
			},
		});
		const ac = new AbortController();
		const running = delayedSandbox.execute("return 1;", { signal: ac.signal });
		ac.abort();
		expect(await running).toMatchObject({ ok: false, error: { kind: "aborted" } });
		gate.resolve(await loadQuickJSWasm());
		await new Promise((r) => setTimeout(r, 20));
		expect(workerStarted).toBe(false);
		await delayedSandbox.close();
	});

	it("flushes buffered started/output before unawaited call on synchronous finish, validates script failure shape, and stringifies revoked Proxy safely", async () => {
		const wasm = await loadQuickJSWasm();
		const received: CodemodeRemoteMessage[] = [];
		await serveCodemodeRemote(
			{
				data: {
					code: 'text("hello"); void tools.bg(); exit(7);',
					tools: [{ name: "bg", jsName: "bg", description: "bg" }],
					globals: [],
					store: {},
					memoryLimitBytes: undefined,
					deterministic: { startedAt: 100, seed: 1 },
				},
			},
			async (batch) => {
				received.push(...batch);
				return null;
			},
			{ wasm },
		);
		expect(received).toMatchObject([
			{ type: "started" },
			{ type: "output", item: { text: "hello" } },
			{ type: "call", name: "bg", id: 1 },
			{ type: "done", ok: true, during: { seq: 0, issued: 1 } },
		]);

		const badScriptSandbox = new RemoteCodemodeSandbox({
			remote: () => ({
				async execute(_req, exchange) {
					await exchange([
						{ type: "failure", error: { kind: "script", name: 123, message: "bad", stack: 456 } } as never,
					]);
				},
			}),
		});
		try {
			expect(await badScriptSandbox.execute("return 1;")).toMatchObject({
				ok: false,
				error: { kind: "sandbox" },
			});
		} finally {
			await badScriptSandbox.close();
		}

		const { proxy, revoke } = Proxy.revocable({}, {});
		revoke();
		expect(errorMessage(proxy)).toBe("[unprintable error]");

		expect(() => parseCodemodeSource("const a = [.../abc/.exec(s)];\n// @options: {}\n")).toThrow(/first line/);
		expect(() => parseCodemodeSource("for await (const x of xs) /abc/.test(x);\n// @options: {}\n")).toThrow(
			/first line/,
		);
	});
});

it("drops work cancelled while the inline VM is loading", async () => {
	const controller = new AbortController();
	const message = vi.fn(),
		failure = vi.fn();
	const pending = inline.inlineLauncher(loadQuickJSWasm())(
		{ code: "return 1", tools: [], globals: [], store: {}, memoryLimitBytes: undefined },
		{ signal: controller.signal, message, failure },
	);
	controller.abort();
	const channel = await pending;
	channel.post({ type: "result", id: 1, ok: true, payload: "late" });
	await channel.stop();
	expect(message).not.toHaveBeenCalled();
	expect(failure).not.toHaveBeenCalled();
});

it("delivers an early reply exactly once and rejects malformed worker messages", async () => {
	const ready = Promise.withResolvers<void>();
	const received: CodemodeRemoteMessage[] = [];
	const reply = { type: "result", id: 1, ok: true, payload: "42" } as const;
	const stop = vi.fn(async () => {});
	const posted = vi.fn();
	const launcher = vi.spyOn(inline, "inlineLauncher").mockReturnValue(async (_data, events) => {
		events.message({ type: "call", target: "tool", id: 1, name: "work" });
		await ready.promise;
		await new Promise<void>((resolve) => setImmediate(resolve));
		return {
			post(value) {
				posted(value);
				events.message({ type: "done", ok: "yes" });
			},
			stop,
		};
	});
	try {
		await serveCodemodeRemote(
			{
				data: {
					code: "return tools.work()",
					tools: [{ jsName: "work", description: "task", name: "work" }],
					globals: [],
					store: {},
					memoryLimitBytes: undefined,
				},
			},
			async (batch) => {
				received.push(...batch);
				if (batch[0]?.type !== "call") return null;
				ready.resolve();
				return reply;
			},
			{ wasm: loadQuickJSWasm() },
		);
		expect(posted.mock.calls).toEqual([[reply]]);
		expect(received).toMatchObject([
			{ type: "call" },
			{ type: "failure", error: { kind: "sandbox", message: "Invalid message from the worker" } },
		]);
		expect(stop).toHaveBeenCalledOnce();
	} finally {
		launcher.mockRestore();
	}
}, 5000);
