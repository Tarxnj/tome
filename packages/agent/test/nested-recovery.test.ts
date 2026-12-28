import type { ActivityContext, WorkflowDefinition } from "@tome/core/engine";
import { Type } from "@tome/ai";
import { it, expect, vi } from "vitest";
import { defineTool, InProcessEngine } from "../src/index.ts";
import { toolHarness } from "./tool-harness.ts";
import { NESTED_TOOL_WORKFLOW } from "../src/execution/workflow-steps.ts";
import { waitForToolPark } from "../src/execution/parking.ts";
import type { AgentActivityMap, ToolWakePayload } from "../src/workflows/index.ts";

const pending = "nested-started:run:test:turn:0:tool:outer:exec:0:reply";
const currentPending = 'nested-started-v3:["run:test","turn:0:tool:outer:exec:0","reply"]';
const childId = "run:test:nested:prev";
const original = { name: "fetch", args: {}, arguments: {}, replay: "unsafe", invocationId: "prev" };
const gate = { index: 0, sleep: { until: 5 } };

async function setup(available = true) {
	const engine = new InProcessEngine();
	const replies: unknown[] = [];
	const errors: unknown[] = [];
	const requests: string[] = [];
	const driver = defineTool({
		name: "driver",
		description: "Download through another tool",
		parameters: Type.Object({}),
		replay: "safe",
		async execute(_, api, ctx) {
			try {
				replies.push(await api.executeTool("fetch", {}, ctx, { key: "reply" }));
			} catch (e) {
				errors.push(e);
			}
			return {};
		},
	});
	const fetch = defineTool({
		name: "fetch",
		description: "Download",
		parameters: Type.Object({}),
		async execute() {
			return { kind: "sleep", until: 123 };
		},
	});
	const h = await toolHarness(available ? [driver, fetch] : [driver], undefined, {}, engine);
	const start: NonNullable<ActivityContext["startChild"]> = async (_, options) => {
		requests.push(options.runId);
		return {
			runId: options.runId,
			cancel: async () => {},
			result: async () => ({ status: "failed", error: { message: "Network outage" } }),
		};
	};
	const get = vi.spyOn(engine, "getRun").mockResolvedValue({ status: "cancelled" });
	const cancel = vi.spyOn(engine, "cancelRun").mockResolvedValue("settled");
	const wait = vi.spyOn(engine, "waitForRun").mockResolvedValue({ status: "cancelled" });
	return {
		...h,
		get,
		cancel,
		wait,
		replies,
		errors,
		requests,
		start,
		run: () => h.invoke(0, undefined, start),
		async close() {
			await h.close();
			await engine.close();
		},
	};
}

it("reuses one retry identity if two parents recover the same cancelled child before its gate opens", async () => {
	const h = await setup();
	try {
		await h.store.putMemo(pending, { ...original, gate });
		const ready = Promise.withResolvers<void>();
		let arrivals = 0;
		h.get.mockImplementation(async (id) => {
			if (id !== childId) return undefined;
			if (++arrivals === 2) ready.resolve();
			await ready.promise;
			return { status: "cancelled" };
		});
		await Promise.all([h.run(), h.run()]);
		expect(h.errors).toEqual([]);
		expect(h.requests).toHaveLength(2);
		expect(h.requests).not.toContain(childId);
		expect(new Set(h.requests).size).toBe(1);
		expect(h.replies).toMatchObject(
			[0, 1].map(() => ({ isError: true, diagnostics: [{ code: "tool_error", message: "Network outage" }] })),
		);
	} finally {
		await h.close();
	}
});
it.each([true, false])("does not retry an unsafe child after execution (had gate = %s)", async (parked) => {
	const h = await setup();
	try {
		await h.store.putMemo(pending, { ...original, ...(parked ? { gate } : {}) });
		await h.store.putMemo(`nested-exec-started:${childId}:exec:0`, "claim");
		await h.store.putProgress?.(h.conversationId, childId, "tool:exec:0", {
			kind: "tool",
			callId: "reply",
			toolName: "fetch",
			stepKey: "exec:0",
			output: "Partially downloaded",
			droppedLines: 2,
			droppedBytes: 20,
		});
		await h.run();
		expect(h.requests).toEqual([]);
		expect(h.cancel).toHaveBeenCalledWith(childId, expect.any(String));
		expect(h.wait).toHaveBeenCalledWith(childId);
		expect(h.replies).toMatchObject([
			{
				isError: true,
				diagnostics: [{ message: expect.stringContaining("20 bytes dropped") }, { code: "interrupted" }],
				details: { partialOutput: "Partially downloaded" },
			},
		]);
	} finally {
		await h.close();
	}
});

it.each(["cancelled", "cleanup failed"])("cancels a pending child when its tool disappears (%s)", async (result) => {
	const h = await setup(false);
	const failure = new Error("Cannot stop child");
	if (result === "cleanup failed") h.cancel.mockRejectedValue(failure);
	try {
		await h.store.putMemo(pending, original);
		await h.run();
		expect(h.requests).toEqual([]);
		expect(h.cancel).toHaveBeenCalledWith(childId, expect.stringContaining("no longer callable"));
		if (result === "cleanup failed")
			expect(h.report).toHaveBeenCalledWith(
				failure,
				expect.objectContaining({ kind: "run_error", runId: childId }),
				expect.anything(),
			);
		else expect(h.wait).toHaveBeenCalledWith(childId);
		expect(h.replies).toMatchObject([{ isError: true, diagnostics: [{ code: "tool_unavailable" }] }]);
	} finally {
		await h.close();
	}
});

it.each(["done", "started"] as const)("recovers a %s child after the tool disappears on wake", async (state) => {
	const h = await setup(false);
	try {
		await h.store.putMemo(pending, original);
		await h.store.putMemo(`nested-exec-done:${childId}:exec:0`, { kind: "park", park: { kind: "sleep", until: 5 } });
		await h.store.putMemo(`nested-exec-started:${childId}:exec:1`, "claim");
		await h.store.putProgress?.(h.conversationId, childId, "tool:exec:1", {
			kind: "tool",
			callId: "reply",
			toolName: "fetch",
			stepKey: "exec:1",
			output: "Writing",
			droppedLines: 0,
			droppedBytes: 0,
		});
		if (state === "done") {
			await h.store.putMemo(`nested-exec-done:${childId}:exec:1`, {
				kind: "done",
				value: {
					result: { output: [{ type: "text", text: "Saved" }] },
					retained: { text: "", droppedBytes: 0, droppedLines: 0 },
					diagnostics: [],
					durationMs: 20,
				},
			});
		}
		await h.run();
		expect(h.requests).toEqual([]);
		expect(h.replies).toMatchObject([
			state === "done"
				? { isError: false, output: [{ text: "Saved" }] }
				: { isError: true, diagnostics: [{ code: "interrupted" }], details: { partialOutput: "Writing" } },
		]);
		expect(await h.store.listProgress?.(h.conversationId, { runId: childId })).toEqual([]);
	} finally {
		await h.close();
	}
});

it("rejects a parked result in an inline call", async () => {
	const h = await setup();
	try {
		await h.invoke();
		expect(h.replies).toMatchObject([{ isError: true, diagnostics: [{ code: "invalid_park" }] }]);
	} finally {
		await h.close();
	}
});

it.each(["prior", "simultaneous"])("rejects a %s claim on the same key for a different tool", async (when) => {
	const h = await setup();
	try {
		const other = { ...original, name: "other" };
		if (when === "prior") await h.store.putMemo(pending, other);
		else {
			const save = h.store.putMemo.bind(h.store);
			vi.spyOn(h.store, "putMemo").mockImplementation(async (key, value, options, ctx) => {
				if (key === currentPending) await save(currentPending, other);
				return save(key, value, options, ctx);
			});
		}
		await h.run();
		expect(h.requests).toEqual([]);
		expect(h.errors).toMatchObject([{ name: "NestedCallConflict" }]);
	} finally {
		await h.close();
	}
});

it.each([
	{ value: original, outcome: "interrupted" },
	{ value: { ...original, invocationId: null }, outcome: "invalid" },
	{ value: { ...original, invocationId: "" }, outcome: "invalid" },
	{ value: { ...original, usageKey: null }, outcome: "invalid" },
	{ value: { ...original, usageKey: "" }, outcome: "invalid" },
])("checks a concurrently saved intent before launch ($outcome)", async ({ value: claim, outcome }) => {
	const h = await setup();
	try {
		const save = h.store.putMemo.bind(h.store);
		vi.spyOn(h.store, "putMemo").mockImplementation(async (key, value, options, ctx) => {
			if (key === currentPending) await save(currentPending, claim);
			return save(key, value, options, ctx);
		});
		await h.run();
		expect(h.requests).toEqual([]);
		if (outcome === "interrupted") expect(h.replies).toMatchObject([{ diagnostics: [{ code: "interrupted" }] }]);
		else expect(h.errors).toMatchObject([{ message: expect.stringContaining("Invalid saved tool intent") }]);
	} finally {
		await h.close();
	}
});

it("honors the latest retry after a restart even if the earlier run is gone", async () => {
	const h = await setup();
	try {
		await h.store.putMemo(pending, { ...original, gate });
		await h.store.putMemo(`nested-retry:${childId}`, "replacement");
		await h.store.putMemo("nested-exec-started:run:test:nested:replacement:exec:0", "claim");
		await h.run();
		expect(h.requests).toEqual([]);
		expect(h.get).not.toHaveBeenCalledWith(childId);
		expect(h.cancel).toHaveBeenCalledWith("run:test:nested:replacement", expect.any(String));
		expect(h.replies).toMatchObject([{ diagnostics: [{ code: "interrupted" }] }]);
	} finally {
		await h.close();
	}
});

it.each(["prev", null, ""])("refuses a corrupt child retry link %s", async (link) => {
	const h = await setup();
	try {
		await h.store.putMemo(pending, { ...original, replay: "safe" });
		await h.store.putMemo(`nested-retry:${childId}`, link);
		await h.run();
		expect(h.requests).toEqual([]);
		expect(h.errors).toMatchObject([{ message: "Invalid nested retry identity" }]);
	} finally {
		await h.close();
	}
});

it.each(["inline", "durable", "after gate"])(
	"checks the current replay policy before repeating a formerly safe tool (%s)",
	async (mode) => {
		const h = await setup();
		try {
			await h.store.putMemo(pending, { ...original, replay: "safe", ...(mode === "after gate" ? { gate } : {}) });
			await h.store.putMemo(`nested-exec-started:${childId}:exec:0`, { replay: "safe", reclaims: 0 });
			if (mode === "inline") await h.invoke();
			else await h.run();
			expect(h.requests).toEqual([]);
			expect(h.replies).toMatchObject([{ isError: true, diagnostics: [{ code: "interrupted" }] }]);
		} finally {
			await h.close();
		}
	},
);

it("removes the saved output of a child abandoned on an earlier attempt after draining it", async () => {
	const h = await setup();
	try {
		await h.store.updateState(h.conversationId, "tome.tool.children:run:test:turn:0:tool:outer:exec:0", () => [
			childId,
		]);
		await h.store.putProgress?.(h.conversationId, childId, "tool:exec:0", {
			kind: "tool",
			callId: "detached",
			toolName: "fetch",
			stepKey: "exec:0",
			output: "Partial",
			droppedLines: 0,
			droppedBytes: 0,
		});
		await h.invoke();
		expect(h.wait.mock.calls[0]?.[0]).toBe(childId);
		expect(await h.store.listProgress?.(h.conversationId, { runId: childId })).toEqual([]);
	} finally {
		await h.close();
	}
});

it("reports a detached child cleanup failure without replacing a saved parent result", async () => {
	const h = await setup();
	try {
		const failure = new Error("Unable to cancel");
		h.cancel.mockRejectedValue(failure);
		await h.store.updateState(h.conversationId, "tome.tool.children:run:test:turn:0:tool:outer:exec:0", () => [
			childId,
		]);
		const result = await h.invoke();
		expect(result.kind).toBe("done");
		expect(h.report).toHaveBeenCalledWith(
			failure,
			expect.objectContaining({ kind: "run_error", runId: "run:test" }),
			expect.anything(),
		);
	} finally {
		await h.close();
	}
});

it("continues a tool when the progress checkpoint fails and reports the failure", async () => {
	const release = Promise.withResolvers<void>();
	const h = await toolHarness([
		defineTool({
			name: "driver",
			description: "Stream a response",
			parameters: Type.Object({}),
			async execute(_, api) {
				api.output("partial");
				await release.promise;
				return { output: [{ type: "text", text: "finished" }] };
			},
		}),
	]);
	try {
		const failure = new Error("No space for progress");
		vi.spyOn(h.store, "putProgress").mockRejectedValueOnce(failure);
		const active = h.invoke();
		try {
			await expect.poll(() => h.report.mock.calls.some(([error]) => error === failure)).toBe(true);
		} finally {
			release.resolve();
			await active;
		}
		expect(await active).toMatchObject({ kind: "done", isError: false });
	} finally {
		await h.close();
	}
});

it.each(["unchanged", "other child", "other outcome", "missing outcome"])(
	"checks a stored join on engines without a native child selector (%s)",
	async (mode) => {
		const engine = new InProcessEngine();
		const h = await setup();
		const workflow: WorkflowDefinition<null, ToolWakePayload, AgentActivityMap> = {
			name: "parent",
			async run(ctx) {
				await ctx.startChild("start", { runId: "a", workflow: "child", input: null });
				const { waitForAnyChild: _skip, ...legacy } = ctx;
				return waitForToolPark(legacy, "park", "join", { kind: "wait", policy: "failFast", runIds: ["a"] });
			},
		};
		try {
			engine.register({
				workflows: [
					workflow,
					{
						name: "child",
						async run() {
							return "success";
						},
					},
				],
				activities: {
					"tool.joinWake":
						mode === "unchanged"
							? h.activities["tool.joinWake"]
							: async () => ({
									kind: "children",
									outcomes:
										mode === "missing outcome"
											? []
											: [{ runId: mode === "other child" ? "b" : "a", status: "cancelled" }],
								}),
				},
			});
			await engine.startRun({ runId: "parent", workflow: "parent", input: null });
			const outcome = await engine.waitForRun("parent", AbortSignal.timeout(2000));
			if (mode === "unchanged")
				expect(outcome).toEqual({
					status: "completed",
					value: { kind: "children", outcomes: [{ runId: "a", status: "completed", value: "success" }] },
				});
			else
				expect(outcome).toMatchObject({
					status: "failed",
					error: { message: "Invalid child result for the selected run." },
				});
		} finally {
			await engine.close();
			await h.close();
		}
	},
);

it("does not cancel the only child or run an empty wait, and detects a failed deadline", async () => {
	const engine = new InProcessEngine();
	const parent: WorkflowDefinition<null, ToolWakePayload, AgentActivityMap> = {
		name: "parent",
		async run(ctx) {
			const idle = await waitForToolPark(ctx, "pause", "wake", { kind: "sleep" });
			expect(idle).toEqual({ kind: "timeout" });
			const empty = await waitForToolPark(ctx, "empty", "collect", { kind: "wait", runIds: [] });
			expect(empty).toEqual({ kind: "children", outcomes: [] });
			await ctx.startChild("start", { runId: "ready", workflow: "quick", input: null });
			const only = await waitForToolPark(ctx, "one", "take", {
				kind: "wait",
				runIds: ["ready"],
				policy: "any",
				cancelRemaining: true,
			});
			expect(only).toEqual({
				kind: "children",
				outcomes: [{ runId: "ready", status: "completed", value: "value" }],
			});
			await ctx.startChild("slow", { runId: "later", workflow: "slow", input: null, parentClosePolicy: "cancel" });
			return waitForToolPark(ctx, "clock", "deadline", { kind: "wait", runIds: ["later"], policy: "any", until: 5 });
		},
	};
	try {
		engine.register({
			workflows: [
				parent,
				{ name: "quick", run: async () => "value" },
				{
					name: "slow",
					run: async (ctx) => {
						await ctx.sleepUntil("sleep", Date.now() + 60000);
						return null;
					},
				},
				{
					name: NESTED_TOOL_WORKFLOW,
					run: async () => {
						throw Error("clock stopped");
					},
				},
			],
			activities: {},
		});
		await engine.startRun({ runId: "parent", workflow: "parent", input: null });
		expect(await engine.waitForRun("parent", AbortSignal.timeout(5000))).toMatchObject({
			status: "failed",
			error: { message: "Tool deadline did not complete" },
		});
	} finally {
		await engine.close();
	}
});

it.each(["previous", "concurrent", "changing"])(
	"reattaches to an already running unsafe child with a %s claim",
	async (mode) => {
		const h = await setup();
		try {
			h.get.mockResolvedValue({ status: "running" });
			if (mode === "previous") await h.store.putMemo(pending, original);
			else if (mode === "changing") {
				await h.store.putMemo(pending, { ...original, gate });
				await h.store.putMemo(`nested-exec-started:${childId}:exec:0`, "claim");
				h.get.mockResolvedValueOnce({ status: "cancelled" });
			} else {
				const save = h.store.putMemo.bind(h.store);
				vi.spyOn(h.store, "putMemo").mockImplementation(async (key, value, options, ctx) => {
					if (key === currentPending) await save(currentPending, original);
					return save(key, value, options, ctx);
				});
			}
			await h.run();
			expect(h.errors).toEqual([]);
			expect(h.requests).toEqual([childId]);
			expect(await h.store.getMemo(`nested-retry:${childId}`)).toBeUndefined();
		} finally {
			await h.close();
		}
	},
);

it("does not start a child if the store acknowledges an empty intent", async () => {
	const h = await setup();
	try {
		const save = h.store.putMemo.bind(h.store);
		vi.spyOn(h.store, "putMemo").mockImplementation(async (key, value, options, ctx) => {
			if (key === currentPending) return undefined;
			return save(key, value, options, ctx);
		});
		await h.run();
		expect(h.requests).toEqual([]);
		expect(h.errors).toMatchObject([{ message: "Missing committed tool intent" }]);
	} finally {
		await h.close();
	}
});

it.each(["explicit", "default"])("saves the %s cancellation message for a nested call", async (mode) => {
	const h = await setup();
	try {
		await h.invoke(0, undefined, async (_, options) => ({
			runId: options.runId,
			cancel: async () => {},
			result: async () => ({ status: "cancelled", ...(mode === "explicit" ? { reason: "withdrawn" } : {}) }),
		}));
		expect(h.replies).toMatchObject([
			{
				isError: true,
				diagnostics: [
					{ code: "aborted", message: mode === "explicit" ? "withdrawn" : "Nested tool was cancelled" },
				],
			},
		]);
	} finally {
		await h.close();
	}
});
