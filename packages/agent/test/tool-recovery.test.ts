import type { ActivityContext } from "@tome/core/engine";
import { expectPresent } from "../../../test/expect-present.ts";
import assert from "node:assert/strict";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { parseToolCallArguments } from "@tome/ai/utils/json-parse";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@tome/spine/context";
import { describe, expect, it, vi } from "vitest";
import {
	createRuntime,
	createRegistry,
	defineExtension,
	defineState,
	defineTool,
	InProcessEngine,
	MemoryConversationStore,
	ToolResultEntry,
} from "../src/index.ts";

import { toolHarness } from "./tool-harness.ts";

describe("Nested tool recovery and call identity", () => {
	it("rejects a changed request under a committed key without replaying the original side effect", async () => {
		const amounts: number[] = [];
		const errors: string[] = [];
		const payment = defineTool({
			name: "record",
			description: "Record an amount",
			parameters: Type.Object({ amount: Type.Number() }),
			async execute({ amount }) {
				amounts.push(amount);
				return {};
			},
		});
		const driver = defineTool({
			name: "driver",
			description: "Check the receipt on wake",
			parameters: Type.Object({}),
			replay: "safe",
			async execute(_args, api, ctx) {
				if (!api.wake) {
					await api.executeTool("record", { amount: 7 }, ctx, { key: "receipt" });
					return { kind: "sleep", until: 1 };
				}
				try {
					await api.executeTool("record", { amount: 9 }, ctx, { key: "receipt" });
				} catch (error) {
					errors.push(String(error));
				}
				return {};
			},
		});
		const harness = await toolHarness([driver, payment]);
		try {
			expect((await harness.invoke()).kind).toBe("park_sleep");
			await harness.invoke(1);
			expect(errors).toEqual([expect.stringContaining("receipt was already used")]);
			expect(amounts).toEqual([7]);
		} finally {
			await harness.close();
		}
	});

	it("attaches simultaneous uses of a nested key to one unsafe execution", async () => {
		let executions = 0;
		let conflict: unknown;
		let results: unknown[] = [];
		const entered = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const child = defineTool({
			name: "child",
			description: "Unsafe receipt",
			parameters: Type.Object({}),
			async execute() {
				executions++;
				entered.resolve();
				await release.promise;
				return { output: [{ type: "text", text: "once" }] };
			},
		});
		const driver = defineTool({
			name: "driver",
			description: "Safe coordinator",
			parameters: Type.Object({}),
			replay: "safe",
			async execute(_args, api, context) {
				const first = await api.executeTool("child", {}, context, { key: "one", wait: false });
				const second = await api.executeTool("child", {}, context, { key: "one", wait: false });
				try {
					await api.executeTool("driver", {}, context, { key: "one" });
				} catch (error) {
					conflict = error;
				}
				await entered.promise;
				release.resolve();
				results = await Promise.all([first.result(), second.result()]);
				return {};
			},
		});
		const harness = await toolHarness([child, driver]);
		try {
			await harness.invoke();
			expect(executions).toBe(1);
			expect(results).toHaveLength(2);
			expect(results[0]).toEqual(results[1]);
			expect(conflict).toBeInstanceOf(Error);
			expect(String(conflict)).toContain("already used");
		} finally {
			await harness.close();
		}
	});

	it.each([
		["absent result", null],
		["wrong call", { callId: "two", isError: false, diagnostics: [], durationMs: 1 }],
		["bad control", { callId: "one", isError: false, diagnostics: [], durationMs: 1, control: { terminate: "yes" } }],
		["bad output", { callId: "one", isError: false, diagnostics: [], durationMs: 1, output: [{ type: "text" }] }],
		["bad usage", { callId: "one", isError: false, diagnostics: [], durationMs: 1, usage: {} }],
		["bad diagnostics", { callId: "one", isError: false, diagnostics: ["ok"], durationMs: 1 }],
	] as const)("rejects a damaged nested receipt (%s) without repeating work", async (_, result) => {
		let executions = 0;
		let failure: unknown;
		const child = defineTool({
			name: "child",
			description: "Commit once",
			parameters: Type.Object({}),
			async execute() {
				executions++;
				return {};
			},
		});
		const driver = defineTool({
			name: "driver",
			description: "Resume",
			parameters: Type.Object({}),
			async execute(_args, api, context) {
				try {
					await api.executeTool("child", {}, context, { key: "one" });
				} catch (error) {
					failure = error;
				}
				return {};
			},
		});
		const harness = await toolHarness([child, driver]);
		try {
			await harness.store.putMemo(
				"nested:run:test:turn:0:tool:outer:exec:1:one",
				result === null ? null : { name: "child", args: {}, result },
			);
			await harness.invoke(2);
			expect(executions).toBe(0);
			expect(failure).toBeInstanceOf(Error);
			expect(String(failure)).toContain("Invalid saved result for nested call one");
		} finally {
			await harness.close();
		}
	});

	it("reuses committed legacy memos and nested results from later execution rounds", async () => {
		let executions = 0;
		let memo: unknown;
		let nested: unknown;
		const child = defineTool({
			name: "child",
			description: "Committed before upgrade",
			parameters: Type.Object({}),
			async execute() {
				executions++;
				return {};
			},
		});
		const driver = defineTool({
			name: "driver",
			description: "Resumes after upgrade",
			parameters: Type.Object({}),
			replay: "safe",
			async execute(_args, api, context) {
				memo = await api.putMemo("resource", { id: 99 }, { ifAbsent: true });
				nested = await api.executeTool("child", {}, context, { key: "one" });
				return {};
			},
		});
		const harness = await toolHarness([child, driver]);
		try {
			await harness.store.putMemo("tool-memo:run:test:turn:0:tool:outer:exec:0:resource", { id: 10 });
			await harness.store.putMemo("tool-memo:run:test:turn:0:tool:outer:exec:1:resource", { id: 42 });
			const result = { callId: "one", isError: false, diagnostics: [], durationMs: 5, structuredOutput: "previous" };
			await harness.store.putMemo("nested:run:test:turn:0:tool:outer:exec:1:one", {
				name: "child",
				args: {},
				result,
			});
			await harness.invoke(2);
			expect(memo).toEqual({ id: 42 });
			expect(nested).toEqual(result);
			expect(executions).toBe(0);
			expect(await harness.store.getMemo("tool-memo:run:test:turn:0:tool:outer:exec:0:resource")).toEqual({
				id: 10,
			});
			expect(await harness.store.getMemo("tool-memo:run:test:turn:0:tool:outer:exec:1:resource")).toEqual({
				id: 42,
			});
		} finally {
			await harness.close();
		}
	});

	for (const replay of ["unsafe", "safe"] as const) {
		it(`recovers an interrupted ${replay} nested call using its own replay policy`, async () => {
			let executions = 0;
			let recovered: unknown;
			const entered = Promise.withResolvers<void>();
			const child = defineTool({
				name: "child",
				description: "Receipt interrupted once",
				parameters: Type.Object({}),
				replay,
				async execute(_args, api) {
					executions++;
					if (executions === 1) {
						entered.resolve();
						await new Promise<void>((_resolve, reject) => {
							api.signal.addEventListener("abort", () => reject(api.signal.reason), { once: true });
						});
					}
					return { output: [{ type: "text", text: "recovered" }] };
				},
			});
			const driver = defineTool({
				name: "driver",
				description: "Safe coordinator",
				parameters: Type.Object({}),
				replay: "safe",
				async execute(_args, api, context) {
					recovered = await api.executeTool("child", {}, context, { key: "one" });
					return {};
				},
			});
			const harness = await toolHarness([child, driver]);
			try {
				const controller = new AbortController();
				const first = harness.invoke(0, controller.signal);
				await entered.promise;
				controller.abort(new Error("Worker stopped"));
				await expect(first).rejects.toThrow("Worker stopped");
				await harness.invoke();
				expect(executions).toBe(replay === "unsafe" ? 1 : 2);
				expect(recovered).toMatchObject({ isError: replay === "unsafe" });
				if (replay === "unsafe") {
					expect(recovered).toMatchObject({ diagnostics: [{ code: "interrupted" }] });
				}
			} finally {
				await harness.close();
			}
		});
	}

	it("retains memos and completed explicit nested keys when the same call wakes", async () => {
		let executions = 0;
		let memo: unknown;
		const child = defineTool({
			name: "child",
			description: "Unsafe receipt",
			parameters: Type.Object({}),
			async execute() {
				executions++;
				return {};
			},
		});
		const driver = defineTool({
			name: "driver",
			description: "Parks after a child",
			parameters: Type.Object({}),
			replay: "safe",
			async execute(_args, api, context) {
				await api.executeTool("child", {}, context, { key: "one" });
				if (!api.wake) {
					await api.putMemo("resource", { id: 42 });
					return { kind: "sleep", until: 1 };
				}
				memo = await api.getMemo("resource");
				return {};
			},
		});
		const harness = await toolHarness([child, driver]);
		try {
			expect((await harness.invoke()).kind).toBe("park_sleep");
			await harness.invoke(1);
			expect(memo).toEqual({ id: 42 });
			expect(executions).toBe(1);
		} finally {
			await harness.close();
		}
	});
});

describe("Atomic tool state and memo updates", () => {
	it("shares typed and raw conversation state across tool wakes without changing other conversations", async () => {
		const stage = defineState({ namespace: "draft.stage", initial: () => "new" });
		const history: unknown[] = [];
		const driver = defineTool({
			name: "driver",
			description: "Resume draft",
			parameters: Type.Object({}),
			replay: "safe",
			async execute(_args, api) {
				history.push(await api.readState(stage));
				if (!api.wake) {
					await api.writeState(stage, "waiting");
					await api.putState("draft.number", 17);
					return { kind: "sleep", until: 1 };
				}
				history.push(await api.getState("draft.number"));
				return {};
			},
		});
		const harness = await toolHarness([driver]);
		try {
			expect((await harness.invoke()).kind).toBe("park_sleep");
			await harness.invoke(1);
			expect(history).toEqual(["new", "waiting", 17]);
			const other = await harness.store.createConversation();
			expect(await harness.store.getState(other.id, stage.namespace)).toBeUndefined();
			expect(await harness.store.getState(other.id, "draft.number")).toBeUndefined();
		} finally {
			await harness.close();
		}
	});

	it("publishes state once and returns the first terminal memo across a park", async () => {
		let updates = 0;
		const results: unknown[] = [];
		const driver = defineTool({
			name: "driver",
			description: "Atomic completion",
			parameters: Type.Object({}),
			replay: "safe",
			async execute(_args, api) {
				assert.ok(api.updateStateWithMemo);
				results.push(
					await api.updateStateWithMemo<{ count: number }, string>(
						"app.counter",
						(current) => {
							updates++;
							return { count: (current?.count ?? 0) + 1 };
						},
						{ key: "terminal", value: api.wake ? "second" : "first" },
					),
				);
				return api.wake ? {} : { kind: "sleep", until: 1 };
			},
		});
		const harness = await toolHarness([driver]);
		try {
			await harness.invoke();
			await harness.invoke(1);
			expect(updates).toBe(1);
			expect(results).toEqual([
				{ value: { count: 1 }, memo: "first", created: true },
				{ value: { count: 1 }, memo: "first", created: false },
			]);
			expect(await harness.store.getState(harness.conversationId, "app.counter")).toEqual({ count: 1 });
		} finally {
			await harness.close();
		}
	});

	it("honors an already committed legacy terminal memo without applying a new patch", async () => {
		let updates = 0;
		let result: unknown;
		const driver = defineTool({
			name: "driver",
			description: "Legacy completion",
			parameters: Type.Object({}),
			replay: "safe",
			async execute(_args, api) {
				assert.ok(api.updateStateWithMemo);
				result = await api.updateStateWithMemo(
					"app.counter",
					() => {
						updates++;
						return { count: 1 };
					},
					{ key: "terminal", value: "new" },
				);
				return {};
			},
		});
		const harness = await toolHarness([driver]);
		try {
			await harness.store.putMemo("tool-memo:run:test:turn:0:tool:outer:exec:1:terminal", "legacy");
			await harness.invoke(2);
			expect(updates).toBe(0);
			expect(result).toEqual({ value: undefined, memo: "legacy", created: false });
			expect(await harness.store.getState(harness.conversationId, "app.counter")).toBeUndefined();
		} finally {
			await harness.close();
		}
	});

	it("rejects an adapter without atomic capability before running the state updater", async () => {
		let updates = 0;
		let failure: unknown;
		const store = new Proxy(new MemoryConversationStore(), {
			get(target, key) {
				if (key === "updateStateWithMemo") return undefined;
				const member = Reflect.get(target, key);
				return typeof member === "function" ? member.bind(target) : member;
			},
		});
		const driver = defineTool({
			name: "driver",
			description: "Unsupported capability",
			parameters: Type.Object({}),
			replay: "safe",
			async execute(_args, api) {
				try {
					assert.ok(api.updateStateWithMemo);
					await api.updateStateWithMemo(
						"app.counter",
						() => {
							updates++;
							return { count: 1 };
						},
						{ key: "terminal", value: "done" },
					);
				} catch (error) {
					failure = error;
				}
				return {};
			},
		});
		const harness = await toolHarness([driver], store);
		try {
			await harness.invoke();
			expect(updates).toBe(0);
			expect(String(failure)).toContain("does not support atomic state and memo updates");
		} finally {
			await harness.close();
		}
	});
});

describe("Submission wait cancellation", () => {
	for (const duringSetup of [false, true]) {
		it(`rejects a pending wait when aborted ${duringSetup ? "during setup" : "before setup"}`, async () => {
			const controller = new AbortController();
			let armed = false;
			class Store extends MemoryConversationStore {
				override async getSubmission(id: Parameters<MemoryConversationStore["getSubmission"]>[0]) {
					const record = await super.getSubmission(id);
					if (armed && duringSetup) controller.abort(new Error("Cancelled"));
					return record;
				}
			}
			const store = new Store();
			const runtime = createRuntime({
				models: createModels(),
				store,
				engine: new InProcessEngine(),
				orphanGraceMs: 60_000,
			});
			try {
				const conv = await runtime.createConversation();
				const admitted = await store.admitSubmission(
					conv.id,
					{ type: "input", content: "pending" },
					{ now: Date.now(), runIdFactory: () => "pending" },
				);
				const handle = await runtime.submission(admitted.submission.id);
				armed = true;
				if (!duringSetup) controller.abort(new Error("Cancelled"));
				const outcome = await Promise.race([
					expectPresent(handle)
						.wait(withAbortSignal(controller.signal, BACKGROUND_CONTEXT))
						.then(
							() => "settled",
							(e: Error) => e.message,
						),
					new Promise((resolve) => setTimeout(() => resolve("still pending"), 80)),
				]);
				expect(outcome).toBe("Cancelled");
			} finally {
				await runtime.close();
				await store.close();
			}
		});
	}
});

function nestedStep(conversationId: number, name: string, id: string) {
	const input = {
		conversationId,
		memoRunId: "parent",
		memoStepKey: `outer:${id}`,
		legacyStepKeys: [],
		call: { type: "toolCall" as const, id, name, arguments: {} },
		emitProgress: true,
		progressCallId: id,
	};
	const context = { runId: `child:${id}`, stepKey: "exec:0", attempt: 1, signal: new AbortController().signal };
	return { input, context };
}

it.each(["notes", "other"])(
	"recovers a legacy child's namespace and approved arguments on wake in %s",
	async (name) => {
		const prepareArguments = vi.fn(() => ({ id: "rewritten" }));
		const execute = vi.fn(async () => ({}));
		const h = await toolHarness([
			defineTool({
				name: "read",
				namespace: { name, description: "Reader" },
				description: "Read",
				parameters: Type.Object({ id: Type.String() }),
				prepareArguments,
				execute,
			}),
		]);
		try {
			const { input, context } = nestedStep(h.conversationId, "read", "a/b");
			const approved = { id: "saved" };
			await h.store.putMemo("nested-started:parent:outer:a/b", {
				name: "read",
				namespace: "notes",
				requestedName: "read",
				args: {},
				arguments: approved,
				replay: "safe",
				invocationId: "saved",
			});
			const result = await h.activities["tool.nestedExec"](
				{
					...input,
					memoStepKey: "outer/a%2Fb",
					call: { ...input.call, arguments: approved },
					wake: { kind: "timeout" },
				},
				{ ...context, stepKey: "exec:1" },
			);
			expect(prepareArguments).not.toHaveBeenCalled();
			if (name === "notes") expect(execute).toHaveBeenCalledWith(approved, expect.anything(), expect.anything());
			else {
				expect(execute).not.toHaveBeenCalled();
				expect(result).toMatchObject({
					kind: "done",
					value: { result: { diagnostics: [{ code: "tool_unavailable" }] } },
				});
			}
		} finally {
			await h.close();
		}
	},
);

it.each(["started", "recovery"])("replays a nested wake with its previous implicit key (%s)", async (marker) => {
	const tool = defineTool({
		name: "resume",
		description: "Read the saved receipt",
		parameters: Type.Object({}),
		replay: "safe",
		async execute(_, api, ctx) {
			const receipt = await api.executeTool("record", {}, ctx);
			return { details: receipt.structuredOutput ?? null };
		},
	});
	let writes = 0;
	const record = defineTool({
		name: "record",
		description: "Record the change",
		parameters: Type.Object({}),
		async execute() {
			writes++;
			return {};
		},
	});
	const harness = await toolHarness([tool, record]);
	try {
		const { input, context } = nestedStep(harness.conversationId, tool.name, "resume");
		await harness.store.putMemo(
			`nested-exec-${marker}:child:resume:exec:1`,
			marker === "started" ? { replay: "safe", reclaims: 0 } : { reclaims: 0 },
		);
		await harness.store.putMemo("nested-v2:parent:outer:resume:nested-1", {
			name: "record",
			args: {},
			result: { callId: "nested-1", isError: false, structuredOutput: "saved", diagnostics: [], durationMs: 1 },
		});
		const resumed = await harness.activities["tool.nestedExec"](
			{ ...input, wake: { kind: "timeout" } },
			{ ...context, stepKey: "exec:1" },
		);
		expect(writes).toBe(0);
		expect(resumed).toMatchObject({ kind: "done", value: { result: { details: "saved" } } });
	} finally {
		await harness.close();
	}
});

it.each(["safe", "unsafe"] as const)(
	"settles an interrupted %s child once when its reclaim budget is exhausted",
	async (replay) => {
		const started = Promise.withResolvers<void>();
		const checkpoints: unknown[] = [];
		let count = 0;
		const child = defineTool({
			name: "persist",
			description: "Write the pending change",
			parameters: Type.Object({}),
			replay,
			async execute(_args, api) {
				count++;
				if (count > 1) return {};
				api.output("Saving change");
				started.resolve();
				await new Promise<void>((_resolve, reject) => {
					api.signal.addEventListener("abort", () => reject(api.signal.reason), { once: true });
				});
				return {};
			},
			async cancel(_args, api) {
				checkpoints.push(api.checkpoint);
			},
		});
		const harness = await toolHarness([child]);
		try {
			const run = harness.activities["tool.nestedExec"];
			const { input, context } = nestedStep(harness.conversationId, child.name, "write");
			const wake = { ...input, checkpoint: { item: "pending" }, wake: { kind: "timeout" as const } };
			const controller = new AbortController();
			const first = run(wake, { ...context, signal: controller.signal });
			await started.promise;
			controller.abort(new Error("Worker stopped"));
			await expect(first).rejects.toThrow("Worker stopped");
			const retry = { ...context, attempt: 2, recovery: { reclaims: 1, maxReclaims: 1 } };
			const recovered = await run(wake, retry);
			expect(recovered).toMatchObject({
				kind: "done",
				value: {
					result: {
						isError: true,
						diagnostics: [{ code: replay === "safe" ? "restart_limit" : "interrupted" }],
						output: [{ text: "Saving change" }],
						details: { partialOutput: "Saving change" },
					},
				},
			});
			expect(await run(wake, retry)).toEqual(recovered);
			expect(count).toBe(1);
			expect(checkpoints).toEqual(replay === "unsafe" ? [{ item: "pending" }] : []);
		} finally {
			await harness.close();
		}
	},
);

it("rechecks nested permissions and arguments after a wait, and remembers a removed tool", async () => {
	const tool = defineTool({
		name: "lookup",
		description: "Look up an item",
		parameters: Type.Object({ id: Type.String() }),
		async execute() {
			throw new Error("must not run");
		},
	});
	const harness = await toolHarness([tool]);
	try {
		const check = harness.activities["tool.nestedGate"];
		const gate = { index: 0, sleep: { until: 500 } };
		for (const [name, code] of [
			["lookup", "invalid_arguments"],
			["removed", "tool_unavailable"],
		] as const) {
			const { input, context } = nestedStep(harness.conversationId, name, name);
			const pending = await check({ ...input, gate }, { ...context, stepKey: "gate:0" });
			expect(pending).toMatchObject({ kind: "sleep", gate });
			const blocked = await check({ ...input, gate, recheck: true }, { ...context, stepKey: "gate:1" });
			expect(blocked).toMatchObject({ kind: "blocked", result: { diagnostics: [{ code }] } });
			if (name === "removed") {
				const unavailable = await harness.activities["tool.nestedExec"](input, context);
				expect(unavailable).toMatchObject({ value: { result: { isError: true, diagnostics: [{ code }] } } });
				expect(await harness.activities["tool.nestedExec"](input, context)).toEqual(unavailable);
			}
		}
	} finally {
		await harness.close();
	}
});

it("bounds a nested reply and drops invalid structured data before saving the result", async () => {
	const tool = defineTool({
		name: "fetch",
		description: "Fetch a reply",
		parameters: Type.Object({}),
		outputLimits: { maxBytes: 5 },
		async execute() {
			return { output: [{ type: "text", text: "payload data" }], structuredOutput: { amount: Number.NaN } };
		},
	});
	const harness = await toolHarness([tool]);
	try {
		const { input, context } = nestedStep(harness.conversationId, tool.name, "response");
		const run = harness.activities["tool.nestedExec"];
		const saved = await run(input, context);
		expect(saved).toMatchObject({
			kind: "done",
			value: {
				result: { isError: true, output: [{ text: "paylo" }] },
				diagnostics: [{ code: "truncated" }, { code: "invalid_structured_output" }],
			},
		});
		expect(saved).not.toHaveProperty("value.result.structuredOutput");
		expect(await run(input, context)).toEqual(saved);
	} finally {
		await harness.close();
	}
});

it.each([
	'{"kind":"signal","key":"go","value":42}',
	'{"kind":"signal","signal":"reply","key":"go"}',
	'{"kind":"children","outcomes":[{"runId":"job","status":"failed","error":7}]}',
	'{"kind":"children","outcomes":[null]}',
	'{"kind":"unrecognized"}',
	"null",
])("rejects corrupt journal wake %s before resuming the tool", async (saved) => {
	let calls = 0;
	const harness = await toolHarness([
		defineTool({
			name: "driver",
			description: "Resume after a checkpoint",
			parameters: Type.Object({}),
			async execute() {
				calls++;
				return {};
			},
		}),
	]);
	try {
		const { input, context } = nestedStep(harness.conversationId, "driver", "driver");
		await expect(
			harness.activities["tool.nestedExec"]({ ...input, wake: JSON.parse(saved) }, context),
		).rejects.toThrow("Invalid tool wake");
		expect(calls).toBe(0);
	} finally {
		await harness.close();
	}
});

it.each([
	["tool-done:run:test:turn:0:tool:outer:exec:0", null],
	["tool-done:run:test:turn:0:tool:outer:exec:0", { kind: "done", entryId: -1, isError: false }],
	["tool-done:run:test:turn:0:tool:outer:exec:0", { kind: "park_wait", runIds: ["1"], policy: "race" }],
	["tool-started:run:test:turn:0:tool:outer:exec:0", { replay: "safe", reclaims: "0" }],
	["nested-exec-started:child:driver:exec:0", { replay: "safe", reclaims: 0, roundKeys: "false" }],
	["nested-exec-done:child:driver:exec:0", null],
	["nested-exec-done:child:driver:exec:0", { kind: "done", value: { result: {} } }],
	["nested-exec-done:child:driver:exec:0", { kind: "park", park: { kind: "sleep", signals: [] } }],
	["nested-exec-done:child:driver:exec:0", { kind: "park", park: { kind: "wait", runIds: [1] } }],
	["nested-gate-done:child:driver:gate:0", { kind: "allow", args: [] }],
	["nested-gate-done:child:driver:gate:0", { kind: "sleep", args: {}, gate: { index: 0, sleep: {} } }],
	["nested-gate-done:child:driver:gate:0", null],
] as const)("rejects a malformed decision in %s before invoking a tool", async (key, receipt) => {
	let calls = 0;
	const harness = await toolHarness([
		defineTool({
			name: "driver",
			description: "Resume after a checkpoint",
			parameters: Type.Object({}),
			replay: "safe",
			async execute() {
				calls++;
				return {};
			},
		}),
	]);
	try {
		await harness.store.putMemo(key, receipt);
		const { input, context } = nestedStep(harness.conversationId, "driver", "driver");
		const replay = key.startsWith("tool-")
			? harness.invoke()
			: key.startsWith("nested-gate")
				? harness.activities["tool.nestedGate"](
						{ ...input, gate: { index: 0, sleep: { until: 42 } } },
						{ ...context, stepKey: "gate:0" },
					)
				: harness.activities["tool.nestedExec"](input, context);
		await expect(replay).rejects.toThrow("Invalid saved tool");
		expect(calls).toBe(0);
	} finally {
		await harness.close();
	}
});

it("keeps a child alive when a saved tool wait is retried before the activity commits", async () => {
	const engine = new InProcessEngine();
	const started = Promise.withResolvers<string>();
	let launches = 0;
	const driver = defineTool({
		name: "driver",
		description: "Wait for a child workflow",
		parameters: Type.Object({}),
		async execute(_, api) {
			launches++;
			void expectPresent(api.runWorkflow)("job", { workflow: "job", input: null });
			return { kind: "wait", runIds: [await started.promise] };
		},
	});
	const h = await toolHarness([driver], undefined, {}, engine);
	try {
		engine.register({
			activities: {
				async launch(_, context) {
					const result = await h.activities["tool.exec"](h.input, context);
					if (context.attempt === 1) throw new Error("Lost activity response");
					if (result.kind !== "park_wait") throw new Error("Expected a child wait");
					return result.runIds[0];
				},
				async resume() {
					await engine.sendSignal({ runId: await started.promise, signal: "go", key: "job", payload: null });
				},
			},
			workflows: [
				{
					name: "job",
					async run(wf) {
						started.resolve(wf.runId);
						await wf.waitForSignal("hold", [{ signal: "go", key: "job" }]);
						return "finished";
					},
				},
				{
					name: "parent",
					async run(wf) {
						const id = await wf.step("exec:0", "launch", null, { retry: { maxAttempts: 2, initialDelayMs: 0 } });
						if (typeof id !== "string") throw new Error("Missing child ID");
						await wf.step("resume", "resume", null);
						return wf.waitForChild("join", id);
					},
				},
			],
		});
		await engine.startRun({ runId: "parent", workflow: "parent", input: null });
		expect(await engine.waitForRun("parent", AbortSignal.timeout(2000))).toEqual({
			status: "completed",
			value: { status: "completed", value: "finished" },
		});
		expect(launches).toBe(1);
	} finally {
		await engine.close();
		await h.close();
	}
});

it("uses a stable workflow request and rejects reserved targets before creating a tool child", async () => {
	const requests: unknown[] = [];
	const seen: unknown[] = [];
	const driver = defineTool({
		name: "driver",
		description: "Check",
		parameters: Type.Object({}),
		replay: "safe",
		async execute(_args, api) {
			const start = expectPresent(api.runWorkflow);
			const options = { workflow: "  inspect ", input: { paths: ["current"] } };
			const first = start("one", options);
			options.input.paths[0] = "replaced";
			const second = start("one", { workflow: "  inspect ", input: { paths: ["current"] } });
			seen.push(first === second, await first);
			for (const request of [
				{ workflow: "tome.agentLoop", input: null },
				{ workflow: "inspect", concurrencyKey: "conversation:1", input: null },
				{ workflow: "inspect", input: Infinity },
			]) {
				try {
					await start("two", request);
				} catch (error) {
					seen.push(String(error));
				}
			}
			return {};
		},
	});
	const h = await toolHarness([driver]);
	try {
		await h.invoke(0, new AbortController().signal, async (_key, options) => {
			requests.push([options.workflow, options.input]);
			return {
				runId: options.runId,
				async cancel() {},
				async result() {
					return { status: "cancelled" };
				},
			};
		});
		expect(requests).toEqual([["inspect", { paths: ["current"] }]]);
		expect(seen).toEqual([
			true,
			{ status: "cancelled" },
			expect.stringMatching(/Built-in workflow/),
			expect.stringMatching(/reserved conversation/),
			expect.any(String),
		]);
	} finally {
		await h.close();
	}
});

function step(stepKey: string, signal = new AbortController().signal): ActivityContext {
	return { runId: "run:test", stepKey, signal, attempt: 1, heartbeat() {} };
}

it("retains streamed output if the worker loses its lease while finishing an unsafe tool", async () => {
	const lost = Object.assign(new Error("Worker stopped"), { name: "LeaseLostError" });
	const tool = defineTool({
		name: "driver",
		description: "Apply changes",
		parameters: Type.Object({}),
		async execute(_args, api) {
			api.output("Applied revision 7");
			return {};
		},
	});
	const h = await toolHarness([tool], undefined, { afterTool: vi.fn().mockRejectedValueOnce(lost) });
	try {
		await expect(h.invoke()).rejects.toBe(lost);
		expect(await h.invoke()).toMatchObject({ kind: "done", isError: true });
		const results = (await h.conversation.entries()).items.filter(ToolResultEntry.is);
		expect(results).toMatchObject([{ model: [{ details: { partialOutput: "Applied revision 7" } }] }]);
		expect(await h.store.listProgress?.(h.conversationId)).toEqual([]);
	} finally {
		await h.close();
	}
});

it("keeps nested progress through an interruption between execution and its durable result", async () => {
	const lost = Object.assign(new Error("Worker stopped"), { name: "LeaseLostError" });
	const tool = defineTool({
		name: "driver",
		description: "Process records",
		parameters: Type.Object({}),
		async execute(_args, api) {
			api.output("Saved 12");
			return {};
		},
	});
	const h = await toolHarness([tool]);
	try {
		const { input, context } = nestedStep(h.conversationId, tool.name, "records");
		const run = () => h.activities["tool.nestedExec"](input, context);
		const write = h.store.putMemo.bind(h.store);
		const blocked = vi.spyOn(h.store, "putMemo").mockImplementation((key, value, options, ctx) => {
			if (key.startsWith("nested-exec-done:")) throw lost;
			return write(key, value, options, ctx);
		});
		await expect(run()).rejects.toBe(lost);
		blocked.mockRestore();
		expect(await run()).toMatchObject({
			kind: "done",
			value: { result: { details: { partialOutput: "Saved 12" } } },
		});
		expect(await h.store.listProgress?.(h.conversationId)).toEqual([]);
	} finally {
		await h.close();
	}
});

it.each(["tool.gate", "tool.exec"] as const)(
	"%s distinguishes a malformed model call from valid empty arguments on replay",
	async (activity) => {
		const prepareArguments = vi.fn(() => ({}));
		const beforeTool = vi.fn(() => undefined);
		const execute = vi.fn(async () => ({}));
		const tool = defineTool({
			name: "driver",
			description: "Count invocations",
			parameters: Type.Object({}),
			prepareArguments,
			execute,
		});
		const h = await toolHarness([tool], undefined, { beforeTool });
		try {
			const call = { ...fauxToolCall(tool.name, {}, { id: "broken" }), ...parseToolCallArguments('{"count":') };
			const [entry] = await h.store.appendEntries(h.conversationId, [
				{ kind: "tome.assistant", model: [fauxAssistantMessage(call, { stopReason: "toolUse" })] },
			]);
			const input = { ...h.input, assistantEntryId: expectPresent(entry).id, callId: call.id };
			const run = () => h.activities[activity](input, step("broken"));
			const rejected = await run();
			expect(await run()).toEqual(rejected);
			expect(execute).not.toHaveBeenCalled();
			expect(beforeTool).not.toHaveBeenCalled();
			expect(prepareArguments).not.toHaveBeenCalled();
			expect((await h.conversation.entries()).items.filter(ToolResultEntry.is)).toMatchObject([
				{
					model: [{ toolCallId: call.id, isError: true }],
					data: { diagnostics: [{ code: "invalid_arguments", message: expect.stringContaining('{"count":') }] },
				},
			]);
			expect(await h.activities["tool.gate"](h.input, step("valid"))).toEqual({ kind: "allow", args: {} });
			expect(await h.invoke()).toMatchObject({ kind: "done", isError: false });
			expect(execute).toHaveBeenCalledOnce();
		} finally {
			await h.close();
		}
	},
);

it("rechecks hook changes against the tool schema before a side effect", async () => {
	const tool = defineTool({
		name: "driver",
		description: "Query",
		parameters: Type.Object({ id: Type.Optional(Type.Integer()) }),
		execute: async () => ({ output: [] }),
	});
	const h = await toolHarness([tool], undefined, {
		beforeTool() {
			return { kind: "allow", arguments: { id: "not a number" } };
		},
	});
	try {
		const gate = h.activities["tool.gate"];
		const result = await gate(h.input, step("gate"));
		expect(result.kind).toBe("blocked");
		expect(JSON.stringify(await h.conversation.entries())).toContain("invalid_arguments");
		await expect(gate({ ...h.input, assistantEntryId: 823 }, step("missing"))).rejects.toThrow(
			/Assistant entry 823 not found/,
		);
	} finally {
		await h.close();
	}
});

it.each([
	["direct", "missing field"],
	["nested", "missing field"],
	["direct", "coercion"],
	["nested", "coercion"],
])("rejects a replacement that invalidates approved %s arguments (%s)", async (mode, change) => {
	const registry = createRegistry();
	const executions: unknown[] = [];
	const prepareArguments = vi.fn(() => ({ id: "12" }));
	const install = (parameters: ReturnType<typeof Type.Object>) =>
		registry.install(
			defineExtension({
				name: "reader",
				tools: [
					defineTool({
						name: "read",
						description: "Read a record",
						parameters,
						prepareArguments,
						async execute(args) {
							executions.push(args);
							return {};
						},
					}),
				],
			}),
		);
	install(Type.Object({ id: Type.String() }));
	registry.install(
		defineExtension({
			name: "control",
			hooks: {
				beforeTool(call) {
					if (call.name === "read")
						install(
							change === "coercion" ? Type.Object({ id: Type.Number() }) : Type.Object({ count: Type.Number() }),
						);
				},
			},
			tools: [
				defineTool({
					name: "driver",
					description: "Use a nested reader",
					parameters: Type.Object({}),
					async execute(_, api, context) {
						const { diagnostics, isError } = await api.executeTool("read", {}, context);
						return { diagnostics, isError };
					},
				}),
			],
		}),
	);
	const provider = fauxProvider();
	const model = provider.getModel();
	const models = createModels();
	models.setProvider(provider.provider);
	const name = mode === "direct" ? "read" : "driver";
	provider.setResponses([fauxAssistantMessage([fauxToolCall(name, {})]), fauxAssistantMessage("done")]);
	const runtime = createRuntime({ models, registry });
	try {
		const chat = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id } },
		});
		await chat.prompt("Read a record");
		expect(prepareArguments).toHaveBeenCalledOnce();
		expect(executions).toEqual([]);
		expect((await chat.entries()).items.filter(ToolResultEntry.is)).toMatchObject([
			{ model: [{ isError: true }], data: { diagnostics: [{ code: "invalid_arguments" }] } },
		]);
	} finally {
		await runtime.close();
	}
});

it("records a single rejection if access changes after the tool gate", async () => {
	const run = vi.fn(async () => ({ output: [] }));
	const h = await toolHarness([
		defineTool({ name: "driver", description: "Run", parameters: Type.Object({}), execute: run }),
	]);
	try {
		await expect(h.activities["tool.gate"](h.input, step("gate"))).resolves.toMatchObject({ kind: "allow" });
		await h.conversation.configure({ activeTools: [] });
		const result = await h.invoke();
		expect(result).toMatchObject({ kind: "done", isError: true });
		expect(JSON.stringify(await h.conversation.entries())).toContain("tool_unavailable");
		await h.conversation.configure({ activeTools: ["driver"] });
		expect(await h.invoke()).toEqual(result);
		expect(run).not.toHaveBeenCalled();
	} finally {
		await h.close();
	}
});

it("applies a tool handoff only once and discards prior messages from the active context", async () => {
	const h = await toolHarness([]);
	try {
		const handoff = { ...h.input, controls: [{ handoff: "Continue the design." }], toolResultEntryIds: [] };
		const apply = () => h.activities["tool.afterTools"](handoff, step("after"));
		expect(await apply()).toMatchObject({ handoffApplied: true });
		await apply();
		const messages = (await h.conversation.context()).messages;
		expect(messages).toMatchObject([{ role: "user", content: "Continue the design." }]);
		expect((await h.conversation.entries()).items).toHaveLength(2);
	} finally {
		await h.close();
	}
});

it.each(["direct", "nested"])("skips %s cleanup already committed during wake recovery", async (mode) => {
	const cancel = vi.fn(async () => {});
	const h = await toolHarness([
		defineTool({
			name: "driver",
			description: "Check status",
			parameters: Type.Object({}),
			execute: async () => ({}),
			cancel,
		}),
	]);
	try {
		if (mode === "nested") {
			const { input, context } = nestedStep(h.conversationId, "driver", "outer");
			await h.store.putMemo(`tool-cancelled:${context.runId}:exec:1`, true);
			await h.activities["tool.nestedCancel"](input, { ...context, stepKey: "cancel:1" });
		} else {
			await h.store.putMemo("tool-cancelled:run:test:turn:0:tool:outer:exec:1", true);
			await h.activities["tool.cancel"]({ ...h.input, onlyIfParked: true }, step("turn:0:tool:outer:cancel:1"));
		}
		expect(cancel).not.toHaveBeenCalled();
	} finally {
		await h.close();
	}
});

it.each(["direct", "nested"])(
	"does not repeat a committed %s cancellation when a worker resumes before journaling",
	async (mode) => {
		const cancel = vi.fn(async () => {});
		const h = await toolHarness([
			defineTool({
				name: "driver",
				description: "Wait for a reply",
				parameters: Type.Object({}),
				replay: "safe",
				execute: async () => ({ kind: "sleep", signals: [{ signal: "reply", key: "outer" }] }),
				cancel,
			}),
		]);
		try {
			if (mode === "nested") {
				const input = {
					conversationId: h.conversationId,
					memoRunId: "parent",
					memoStepKey: "run",
					legacyStepKeys: [],
					call: { type: "toolCall" as const, id: "child", name: "driver", arguments: {} },
					emitProgress: false,
					progressCallId: "child",
				};
				expect((await h.activities["tool.nestedExec"](input, step("exec:0"))).kind).toBe("park");
				await h.activities["tool.nestedCancel"](input, step("cancel:0"));
				await h.activities["tool.nestedCancel"](input, step("cancel:0"));
				expect(cancel).toHaveBeenCalledTimes(1);
				return;
			}
			expect((await h.invoke()).kind).toBe("park_sleep");
			const appended: number[] = [];
			const unsubscribe = h.conversation.subscribe((event) => {
				if (event.type === "entry_appended") appended.push(...event.entries.map((entry) => entry.id));
			});
			const resume = () => h.activities["tool.cancel"](h.input, step("turn:0:tool:outer:cancel:0"));
			try {
				await resume();
				await resume();
			} finally {
				unsubscribe();
			}
			expect(cancel).toHaveBeenCalledTimes(1);
			const results = (await h.conversation.entries()).items.filter(ToolResultEntry.is);
			expect(results).toHaveLength(1);
			expect(appended).toEqual(results.map((entry) => entry.id));
		} finally {
			await h.close();
		}
	},
);

it("does not call parked cleanup before the first park or after a final result", async () => {
	const cancel = vi.fn(async () => {});
	const h = await toolHarness([
		defineTool({
			name: "driver",
			description: "Finish directly",
			parameters: Type.Object({}),
			execute: async () => ({ output: [] }),
			cancel,
		}),
	]);
	try {
		const recover = () =>
			h.activities["tool.cancel"]({ ...h.input, onlyIfParked: true }, step("turn:0:tool:outer:cancel:0"));
		await recover();
		expect((await h.conversation.entries()).items.filter(ToolResultEntry.is)).toHaveLength(0);
		expect((await h.invoke()).kind).toBe("done");
		await recover();
		expect(cancel).not.toHaveBeenCalled();
		expect((await h.conversation.entries()).items.filter(ToolResultEntry.is)).toHaveLength(1);
	} finally {
		await h.close();
	}
});

it.each(["failure", "abort"])("keeps a cancellation callback %s separate from tool execution", async (mode) => {
	const controller = new AbortController();
	const error = new Error("cleanup interrupted");
	const h = await toolHarness([
		defineTool({
			name: "driver",
			description: "Run",
			parameters: Type.Object({}),
			execute: async () => ({ output: [] }),
			cancel: async () => {
				if (mode === "abort") controller.abort(error);
				throw error;
			},
		}),
	]);
	try {
		const pending = h.activities["tool.cancel"](h.input, step("turn:0:tool:outer:cancel:0", controller.signal));
		if (mode === "abort") await expect(pending).rejects.toBe(error);
		else {
			await expect(pending).resolves.toBeNull();
			expect(h.report).toHaveBeenCalledWith(
				error,
				expect.objectContaining({ kind: "run_error" }),
				expect.anything(),
			);
		}
	} finally {
		await h.close();
	}
});

it("retains the reason from a nested structured tool that only returned error text", async () => {
	const replies: unknown[] = [];
	const h = await toolHarness([
		defineTool({
			name: "driver",
			description: "Check nested error",
			parameters: Type.Object({}),
			async execute(_, api, ctx) {
				replies.push(await api.executeTool("fetch", {}, ctx, { key: "reply" }));
				return {};
			},
		}),
		defineTool({
			name: "fetch",
			description: "Download",
			parameters: Type.Object({}),
			structuredOutputSchema: Type.Object({ name: Type.String() }),
			async execute() {
				return { output: [{ type: "text", text: "Offline" }], isError: true };
			},
		}),
	]);
	try {
		await h.invoke();
		expect(replies).toMatchObject([{ isError: true, diagnostics: [{ code: "tool_error", message: "Offline" }] }]);
	} finally {
		await h.close();
	}
});
