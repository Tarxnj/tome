import { expectPresent } from "../../../test/expect-present.ts";
import assert from "node:assert/strict";
import { createModels, fauxAssistantMessage, fauxToolCall, Type } from "@tome/ai";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@tome/core/context";
import { describe, expect, it } from "vitest";
import { createAgentActivities } from "../src/activities/index.ts";
import {
	createRuntime,
	defineExtension,
	defineTool,
	InProcessEngine,
	MemoryConversationStore,
	type ConversationStore,
	type ToolRegistration,
} from "../src/index.ts";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";

async function toolHarness(tools: readonly ToolRegistration[], suppliedStore?: ConversationStore) {
	const store = suppliedStore ?? (await openNodeSqliteStore(":memory:"));
	const models = createModels();
	const runtime = createRuntime({ models, store, extensions: [defineExtension({ name: "test", tools })] });
	const conv = await runtime.createConversation();
	const [assistant] = await store.appendEntries(conv.id, [
		{
			kind: "tome.assistant",
			model: [fauxAssistantMessage([fauxToolCall("driver", {}, { id: "outer" })], { stopReason: "toolUse" })],
		},
	]);
	const { activities, close } = createAgentActivities({
		store,
		stream: runtime.stream,
		models: () => models,
		registry: runtime.registry,
	});
	return {
		store,
		conversationId: conv.id,
		activities,
		invoke(round = 0, signal = new AbortController().signal) {
			return activities["tool.exec"](
				{
					conversationId: conv.id,
					assistantEntryId: expectPresent(assistant).id,
					callId: "outer",
					args: {},
					...(round === 0 ? {} : { wake: { kind: "timeout" as const } }),
				},
				{ runId: "run:test", stepKey: `turn:0:tool:outer:exec:${round}`, attempt: 1, signal, heartbeat() {} },
			);
		},
		async close() {
			await close();
			await runtime.close();
			await store.close();
		},
	};
}

describe("Nested tool recovery and call identity", () => {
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
					result: { isError: true, diagnostics: [{ code: replay === "safe" ? "restart_limit" : "interrupted" }] },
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
