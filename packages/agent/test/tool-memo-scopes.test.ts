import { fauxAssistantMessage, fauxToolCall, Type } from "@tome/ai";
import { expect, it, vi } from "vitest";
import { expectCapability, expectPresent } from "../../../test/expect-present.ts";
import { defineTool, type AgentHooks, type ToolRegistration } from "../src/index.ts";
import { toolHarness } from "./tool-harness.ts";

const calls = [
	{ id: "a", key: "x:exec:0:y" },
	{ id: "a:exec:0:x", key: "y" },
] as const;

const usage = {
	input: 1,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 1,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

async function scopedCalls(tools: readonly ToolRegistration[], hooks: AgentHooks = {}) {
	const h = await toolHarness(tools, undefined, hooks);
	const [entry] = await h.store.appendEntries(h.conversationId, [
		{
			kind: "tome.assistant",
			model: [
				fauxAssistantMessage(
					calls.map(({ id, key }) => fauxToolCall("driver", { key }, { id })),
					{ stopReason: "toolUse" },
				),
			],
		},
	]);
	return {
		...h,
		invokeCall(index: number, round = 0) {
			const call = expectPresent(calls[index]);
			return h.activities["tool.exec"](
				{
					conversationId: h.conversationId,
					assistantEntryId: expectPresent(entry).id,
					callId: call.id,
					args: { key: call.key },
					...(round === 0 ? {} : { wake: { kind: "timeout" as const } }),
				},
				{
					runId: "run:test",
					stepKey: `turn:0:tool:${call.id}:exec:${round}`,
					attempt: 1,
					signal: new AbortController().signal,
				},
			);
		},
	};
}

it("keeps delimiter-bearing call IDs and memo keys independent across wakes", async () => {
	const observed: unknown[] = [];
	const driver = defineTool({
		name: "driver",
		description: "Keep each call's receipt",
		parameters: Type.Object({ key: Type.String() }),
		replay: "safe",
		async execute({ key }, api) {
			const before = await api.getMemo(key);
			const value = await api.putMemo(key, api.callId, { ifAbsent: true });
			observed.push({ callId: api.callId, before, value });
			return api.wake ? {} : { kind: "sleep", until: 1 };
		},
	});
	const h = await scopedCalls([driver]);
	try {
		for (const round of [0, 1]) {
			for (const index of [0, 1]) await h.invokeCall(index, round);
		}
		expect(observed).toEqual([
			...calls.map(({ id }) => ({ callId: id, before: undefined, value: id })),
			...calls.map(({ id }) => ({ callId: id, before: id, value: id })),
		]);
	} finally {
		await h.close();
	}
});

it("captures tool memo writes before checking for earlier receipts", async () => {
	const observed: unknown[] = [];
	const driver = defineTool({
		name: "driver",
		description: "Save progress",
		parameters: Type.Object({}),
		async execute(_, api) {
			await api.putMemo("first", 1);
			const options = { ifAbsent: true };
			const value = { step: 2 };
			const first = api.putMemo("first", 2, options);
			const second = api.putMemo("second", value, options);
			options.ifAbsent = false;
			value.step = 3;
			observed.push(await first, await second);
			const receipt = { key: "saved", value: { step: 4 } };
			const pending = expectCapability(api, "updateStateWithMemo").updateStateWithMemo("counter", () => 1, receipt);
			receipt.key = "other";
			receipt.value.step = 5;
			await pending;
			observed.push(await api.getMemo("saved"), await api.getMemo("other"));
			return {};
		},
	});
	const h = await toolHarness([driver]);
	try {
		await h.invoke();
		expect(observed).toEqual([1, { step: 2 }, { step: 4 }, undefined]);
	} finally {
		await h.close();
	}
});

it("commits one state update per scoped memo even when the former addresses collide", async () => {
	let updates = 0;
	const observed: unknown[] = [];
	const driver = defineTool({
		name: "driver",
		description: "Commit each call's change once",
		parameters: Type.Object({ key: Type.String() }),
		replay: "safe",
		async execute({ key }, api) {
			const result = await expectCapability(api, "updateStateWithMemo").updateStateWithMemo<number, string>(
				"app.changes",
				(current) => {
					updates++;
					return (current ?? 0) + 1;
				},
				{ key, value: api.callId },
			);
			observed.push({ callId: api.callId, ...result });
			return api.wake ? {} : { kind: "sleep", until: 1 };
		},
	});
	const h = await scopedCalls([driver]);
	try {
		for (const round of [0, 1]) {
			for (const index of [0, 1]) await h.invokeCall(index, round);
		}
		expect(updates).toBe(2);
		expect(await h.store.getState(h.conversationId, "app.changes")).toBe(2);
		expect(observed).toEqual([
			{ callId: calls[0].id, value: 1, memo: calls[0].id, created: true },
			{ callId: calls[1].id, value: 2, memo: calls[1].id, created: true },
			{ callId: calls[0].id, value: 2, memo: calls[0].id, created: false },
			{ callId: calls[1].id, value: 2, memo: calls[1].id, created: false },
		]);
	} finally {
		await h.close();
	}
});

it("keeps child memo run IDs separate from delimiter-bearing logical step keys", async () => {
	const observed: unknown[] = [];
	const driver = defineTool({
		name: "driver",
		description: "Record a child identity",
		parameters: Type.Object({}),
		async execute(_, api) {
			observed.push(await api.putMemo("receipt", api.callId, { ifAbsent: true }));
			return {};
		},
	});
	const h = await toolHarness([driver]);
	try {
		const scopes = [
			["job", "part:step"],
			["job:part", "step"],
		] as const;
		for (const [index, [memoRunId, memoStepKey]] of scopes.entries()) {
			await h.activities["tool.nestedExec"](
				{
					conversationId: h.conversationId,
					memoRunId,
					memoStepKey,
					namespace: null,
					legacyStepKeys: [],
					call: { type: "toolCall", id: `call:${index}`, name: "driver", arguments: {} },
					emitProgress: true,
					progressCallId: `call:${index}`,
				},
				{ runId: `execution:${index}`, stepKey: "exec:0", attempt: 1, signal: new AbortController().signal },
			);
		}
		expect(observed).toEqual(["call:0", "call:1"]);
	} finally {
		await h.close();
	}
});

it("keeps nested unsafe receipts separate when call IDs and nested keys contain delimiters", async () => {
	const effects: string[] = [];
	const observed: unknown[] = [];
	const child = defineTool({
		name: "child",
		description: "Record one change",
		parameters: Type.Object({}),
		async execute(_, api) {
			effects.push(api.callId);
			return { output: [{ type: "text", text: api.callId }], usage };
		},
	});
	const driver = defineTool({
		name: "driver",
		description: "Read a child receipt on wake",
		parameters: Type.Object({ key: Type.String() }),
		replay: "safe",
		async execute({ key }, api, context) {
			const result = await api.executeTool("child", {}, context, { key });
			observed.push({ callId: api.callId, value: result.output?.find((item) => item.type === "text")?.text });
			return api.wake ? {} : { kind: "sleep", until: 1 };
		},
	});
	const h = await scopedCalls([driver, child]);
	try {
		for (const round of [0, 1]) {
			for (const index of [0, 1]) await h.invokeCall(index, round);
		}
		expect(effects).toEqual(calls.map(({ id, key }) => `${id}/${key}`));
		expect((await h.store.getUsage(h.conversationId)).tools.child?.totalTokens).toBe(2);
		const receipts = calls.map(({ id, key }) => ({ callId: id, value: `${id}/${key}` }));
		expect(observed).toEqual([...receipts, ...receipts]);
	} finally {
		await h.close();
	}
});

it("retains the usage identity of a legacy nested intent across repeated recovery", async () => {
	const child = defineTool({
		name: "child",
		description: "Recover a committed charge",
		parameters: Type.Object({}),
		replay: "safe",
		async execute() {
			return { usage };
		},
	});
	const driver = defineTool({
		name: "driver",
		description: "Recover a child",
		parameters: Type.Object({}),
		replay: "safe",
		async execute(_, api, context) {
			await api.executeTool("child", {}, context, { key: "charged" });
			return api.wake ? {} : { kind: "sleep", until: 1 };
		},
	});
	const h = await toolHarness([driver, child]);
	const step = "turn:0:tool:outer:exec:0";
	try {
		await h.store.putMemo(`nested-started:run:test:${step}:charged`, {
			name: "child",
			args: {},
			arguments: {},
			replay: "safe",
			invocationId: "charged",
		});
		await h.store.recordUsage(h.conversationId, "tools", "child", usage, {
			idempotencyKey: `nested-v2:run:test:${step}:charged:usage`,
		});
		await h.invoke();
		await h.invoke(1);
		expect((await h.store.getUsage(h.conversationId)).tools.child).toEqual(usage);
	} finally {
		await h.close();
	}
});

it.each(["v1", "v2"])(
	"promotes %s receipts and retains an uncertain unsafe intent without repeating it",
	async (version) => {
		let effects = 0;
		let updates = 0;
		let observed: unknown;
		const child = defineTool({
			name: "child",
			description: "Previously admitted change",
			parameters: Type.Object({}),
			replay: "safe",
			async execute() {
				effects++;
				return {};
			},
		});
		const driver = defineTool({
			name: "driver",
			description: "Recover saved decisions",
			parameters: Type.Object({}),
			replay: "safe",
			async execute(_, api, context) {
				const before = await api.getMemo("receipt");
				const after = await api.putMemo("receipt", "replacement", { ifAbsent: true });
				const atomic = await expectCapability(api, "updateStateWithMemo").updateStateWithMemo(
					"app.changes",
					() => {
						updates++;
						return 1;
					},
					{ key: "receipt", value: "replacement" },
				);
				const completed = await api.executeTool("child", {}, context, { key: "completed" });
				const uncertain = await api.executeTool("child", {}, context, { key: "uncertain" });
				observed = { before, after, atomic, completed, uncertain };
				return {};
			},
		});
		const h = await toolHarness([driver, child]);
		const step = "turn:0:tool:outer:exec:0";
		const legacyStep = version === "v2" ? step : "turn:0:tool:outer:exec:1";
		const oldMemo = `${version === "v2" ? "tool-memo-v2" : "tool-memo"}:run:test:${legacyStep}:receipt`;
		const oldNested = `${version === "v2" ? "nested-v2" : "nested"}:run:test:${legacyStep}:completed`;
		const oldIntent = `nested-started:run:test:${step}:uncertain`;
		const result = { callId: "completed", isError: false, structuredOutput: "saved", diagnostics: [], durationMs: 1 };
		const intent = { name: "child", args: {}, arguments: {}, replay: "unsafe", invocationId: "admitted" };
		try {
			await h.store.putMemo(`tool-memo:run:test:${step}:receipt`, "outdated");
			await h.store.putMemo(oldMemo, "saved");
			await h.store.putMemo(oldNested, { name: "child", args: {}, result });
			await h.store.putMemo(oldIntent, intent);
			await h.store.putMemo("nested-started:run:test:turn:0:tool:outer:exec:1:uncertain", {
				...intent,
				replay: "safe",
				invocationId: "older-round",
			});
			await h.invoke(2);
			expect(effects).toBe(0);
			expect(updates).toBe(0);
			expect(observed).toMatchObject({
				before: "saved",
				after: "saved",
				atomic: { memo: "saved", created: false },
				completed: result,
				uncertain: { isError: true, diagnostics: [{ code: "interrupted" }] },
			});
			expect(await h.store.getMemo(`tool-memo-v3:${JSON.stringify(["run:test", step, "receipt"])}`)).toBe("saved");
			expect(await h.store.getMemo(`nested-v3:${JSON.stringify(["run:test", step, "completed"])}`)).toEqual({
				name: "child",
				args: {},
				result,
			});
			expect(await h.store.getMemo(`nested-started-v3:${JSON.stringify(["run:test", step, "uncertain"])}`)).toEqual(
				intent,
			);
			expect(await h.store.getMemo(oldMemo)).toBe("saved");
			expect(await h.store.getMemo(oldNested)).toEqual({ name: "child", args: {}, result });
			expect(await h.store.getMemo(oldIntent)).toEqual(intent);
		} finally {
			await h.close();
		}
	},
);

const pendingGroup = defineTool({
	name: "placeholder",
	description: "Declare a pending group",
	namespace: { name: "docs", description: "Library", pending: true },
	parameters: Type.Object({}),
	async execute() {
		return {};
	},
});

it("gives delimiter-bearing nested waits independent deadlines and usage receipts", async () => {
	const settled: string[] = [];
	const driver = defineTool({
		name: "driver",
		description: "Wait for a connector",
		parameters: Type.Object({ key: Type.String() }),
		async execute({ key }, api, context) {
			await api.executeTool("find", {}, context, { namespace: "docs", key });
			settled.push(api.callId);
			return {};
		},
	});
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
	const h = await scopedCalls([driver, pendingGroup], {
		afterTool(call, result) {
			return call.name === "find" ? { ...result, usage } : undefined;
		},
	});
	const pending: Promise<unknown>[] = [];
	try {
		pending.push(h.invokeCall(0));
		await vi.advanceTimersByTimeAsync(30_000);
		pending.push(h.invokeCall(1));
		await vi.advanceTimersByTimeAsync(29_999);
		expect(settled).toEqual([]);
		await vi.advanceTimersByTimeAsync(1);
		expect(settled).toEqual([calls[0].id]);
		await vi.advanceTimersByTimeAsync(29_999);
		expect(settled).toEqual([calls[0].id]);
		await vi.advanceTimersByTimeAsync(1);
		await Promise.all(pending);
		expect(settled).toEqual(calls.map(({ id }) => id));
		expect((await h.store.getUsage(h.conversationId)).tools.find?.totalTokens).toBe(2);
	} finally {
		await vi.advanceTimersByTimeAsync(60_000);
		await Promise.allSettled(pending);
		vi.useRealTimers();
		await h.close();
	}
});

it("retains an expired legacy connector deadline during recovery", async () => {
	let diagnostic: string | undefined;
	const driver = defineTool({
		name: "driver",
		description: "Recover a connector wait",
		parameters: Type.Object({}),
		async execute(_, api, context) {
			const result = await api.executeTool("find", {}, context, { namespace: "docs", key: "expired" });
			diagnostic = result.diagnostics[0]?.message;
			return {};
		},
	});
	const h = await toolHarness([driver, pendingGroup]);
	const step = "turn:0:tool:outer:exec:0";
	const legacy = `nested-wait:run:test:${step}:expired`;
	try {
		await h.store.putMemo(legacy, 0);
		await h.store.putMemo("nested-wait:run:test:turn:0:tool:outer:exec:1:expired", Date.now() + 60_000);
		await h.invoke(2, AbortSignal.timeout(2_000));
		expect(diagnostic).toBe("Tool group docs is still connecting");
		expect(await h.store.getMemo(`nested-wait-v3:${JSON.stringify(["run:test", step, "expired"])}`)).toBe(0);
		expect(await h.store.getMemo(legacy)).toBe(0);
	} finally {
		await h.close();
	}
});
