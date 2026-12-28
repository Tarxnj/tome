import { BACKGROUND_CONTEXT } from "@tome/spine/context";
import { expect, it, onTestFinished } from "vitest";
import { InProcessEngine } from "../src/index.ts";
import { GATE_RECHECK_SIGNAL } from "../src/execution/workflow-steps.ts";
import {
	AGENT_LOOP_ID,
	BUILTIN_WORKFLOWS,
	type AgentActivityMap,
	type PrepareTurnResult,
} from "../src/workflows/index.ts";

const ready = {
	kind: "ready",
	cutoffEntryId: 1,
	modelProvider: "test",
	modelId: "local",
	toolExecution: "sequential",
	steeringMode: "all",
	followUpMode: "all",
	afterFailedRun: "keep",
	compaction: "none",
	overflowCompactionEnabled: true,
	retry: { enabled: false, maxRetries: 0, baseDelayMs: 1, maxDelayMs: 1 },
} as const satisfies PrepareTurnResult;

async function start(activities: Partial<AgentActivityMap>, child?: Promise<string>) {
	const engine = new InProcessEngine();
	onTestFinished(() => engine.close());
	const settlements: string[] = [];
	engine.register({
		workflows: [...BUILTIN_WORKFLOWS, { name: "helper", run: async () => child ?? "complete" }],
		activities: {
			"turn.prepare": async () => ready,
			"turn.callModel": async () => ({ kind: "ok", assistantEntryId: 2, toolCalls: [] }),
			"turn.onYield": async () => ({ continueTurn: false }),
			"turn.settleRun": async (_, ctx) => {
				settlements.push(ctx.stepKey);
				return {};
			},
			...activities,
		} satisfies Partial<AgentActivityMap>,
	});
	if (child) await engine.startRun({ runId: "child", workflow: "helper", input: {} });
	await engine.startRun({
		runId: "parent",
		workflow: AGENT_LOOP_ID,
		input: { conversationId: 1, answerBoundaryVersion: 2 },
	});
	return { engine, settlements, outcome: () => engine.waitForRun("parent", AbortSignal.timeout(3000)) };
}

it.each(["blocking", "overflow", "background"] as const)(
	"handles a failed %s summary at the correct boundary",
	async (mode) => {
		const inputs: string[] = [];
		const { outcome, settlements } = await start({
			"turn.prepare": async () => ({ ...ready, compaction: mode === "overflow" ? "none" : mode }),
			"compaction.select": async ({ reason, blocking }) => {
				inputs.push(`${reason}:${blocking}`);
				return { kind: "error", error: "Summary unavailable" };
			},
			"turn.callModel": async () =>
				mode === "overflow"
					? { kind: "overflow", error: "Prompt too large" }
					: { kind: "ok", assistantEntryId: 2, toolCalls: [] },
		});
		const result = await outcome();
		expect(result).toMatchObject({
			status: "completed",
			value:
				mode === "background"
					? { status: "done", turns: 1, answerEntryId: 2 }
					: {
							status: "unanswered",
							turns: 0,
							reason: "failed",
							error: mode === "overflow" ? "Prompt too large" : "Summary unavailable",
						},
		});
		expect(inputs).toEqual([mode === "overflow" ? "overflow:true" : `threshold:${mode === "blocking"}`]);
		expect(settlements).toHaveLength(1);
	},
);

const tools = {
	"turn.callModel": async () => ({
		kind: "ok",
		assistantEntryId: 2,
		toolCalls: [{ callId: "a", name: "lookup", executionMode: "sequential", replay: "safe" }],
	}),
	"tool.gate": async () => ({ kind: "allow", args: {} }),
	"tool.exec": async () => ({ kind: "done", entryId: 3, isError: false }),
} satisfies Partial<AgentActivityMap>;

it("does not settle or cancel a parked tool on lease loss", async () => {
	let cancelled = false;
	const { outcome, settlements } = await start({
		...tools,
		"tool.exec": async () => ({ kind: "park_sleep", signals: [{ signal: "resume", key: "a" }] }),
		"signal.checkBuffered": async () => {
			throw Object.assign(new Error("Lost lease"), { name: "LeaseLostError" });
		},
		"tool.cancel": async () => {
			cancelled = true;
			return null;
		},
	});
	expect(await outcome()).toMatchObject({ status: "failed", error: { message: "Lost lease" } });
	expect(settlements).toEqual([]);
	expect(cancelled).toBe(false);
});

it("settles a reset between a tool result and a model request", async () => {
	const { outcome, settlements } = await start({
		...tools,
		"tool.afterTools": async () => ({ terminate: false, handoffApplied: false }),
		"turn.drainBoundary": async ({ at }) => ({ reset: at === "postTools", placedCount: 0 }),
	});
	expect(await outcome()).toMatchObject({
		status: "completed",
		value: { status: "unanswered", reason: "reset", turns: 1 },
	});
	expect(settlements).toEqual(["settle"]);
});

it("parks while an owned child awaits admission and rechecks settlement without repeating the model", async () => {
	const attempts: string[] = [];
	let calls = 0;
	const { engine, outcome } = await start({
		"turn.callModel": async () => {
			calls++;
			return { kind: "ok", assistantEntryId: 2, toolCalls: [] };
		},
		"turn.settleRun": async (_, ctx) => {
			attempts.push(ctx.stepKey);
			return attempts.length === 1 ? { pendingSubagentRuns: [] } : {};
		},
	});
	const tree = engine.taskTreeSource("parent");
	await expect
		.poll(async () => (await tree.read(BACKGROUND_CONTEXT)).value.nodes[0]?.blocked)
		.toContainEqual({ kind: "sleep", until: expect.any(Number) });
	expect(await outcome()).toMatchObject({ status: "completed", value: { status: "done" } });
	expect(attempts).toEqual(["turn:0:settle", "turn:0:settle:resume:1"]);
	expect(calls).toBe(1);
});

it("drains an owned helper before a terminating tool settles, then resets the turn budget for queued input", async () => {
	const child = Promise.withResolvers<string>();
	const counts: (number | undefined)[] = [];
	const keys: string[] = [];
	const { engine, outcome } = await start(
		{
			...tools,
			"turn.prepare": async ({ turnCount }) => {
				counts.push(turnCount);
				return ready;
			},
			"turn.callModel": async () =>
				counts.length === 1 ? tools["turn.callModel"]() : { kind: "ok", assistantEntryId: 4, toolCalls: [] },
			"tool.afterTools": async () => ({ terminate: true, handoffApplied: false, ownedSubagentRunIds: ["child"] }),
			"turn.settleRun": async (_, ctx) => {
				keys.push(ctx.stepKey);
				return keys.length === 1 ? { continued: true } : {};
			},
		},
		child.promise,
	);
	const tree = engine.taskTreeSource("parent");
	try {
		await expect
			.poll(async () => (await tree.read(BACKGROUND_CONTEXT)).value.nodes[0]?.blocked)
			.toContainEqual({ kind: "children", runIds: ["child"] });
		expect(keys).toEqual([]);
	} finally {
		child.resolve("done");
	}
	expect(await outcome()).toMatchObject({
		status: "completed",
		value: { status: "done", turns: 2, answerEntryId: 4 },
	});
	expect(keys).toEqual(["turn:0:settle", "turn:1:settle"]);
	expect(counts).toEqual([0, 0]);
});

it("uses the newly prepared cutoff after a blocking summary and calls the model only once", async () => {
	const cutoffs: number[] = [];
	const { outcome } = await start({
		"turn.prepare": async ({ alreadyCompacted }) =>
			alreadyCompacted ? { ...ready, cutoffEntryId: 8 } : { ...ready, compaction: "blocking" },
		"compaction.select": async () => ({ kind: "done", entryId: 7 }),
		"turn.callModel": async ({ cutoffEntryId }) => {
			cutoffs.push(cutoffEntryId);
			return { kind: "ok", assistantEntryId: 9, toolCalls: [] };
		},
	});
	expect(await outcome()).toMatchObject({
		status: "completed",
		value: { status: "done", answerEntryId: 9, turns: 1 },
	});
	expect(cutoffs).toEqual([8]);
});

it.each(["blocking", "overflow"] as const)("rechecks conversation ownership after %s compaction", async (mode) => {
	const steps: string[] = [];
	const { outcome, settlements } = await start({
		"turn.prepare": async ({ alreadyCompacted }, ctx) => {
			steps.push(ctx.stepKey);
			if (alreadyCompacted)
				return {
					kind: "stop",
					reason: "nothing_to_answer",
					error: "Moved",
					superseded: true,
					afterFailedRun: "keep",
				};
			return { ...ready, compaction: mode === "blocking" ? "blocking" : "none" };
		},
		"turn.callModel": async () => ({ kind: "overflow", error: "Prompt too large" }),
		"compaction.select": async () => ({ kind: "done", entryId: 2 }),
	});
	expect(await outcome()).toMatchObject({
		status: "completed",
		value: { status: "unanswered", reason: "interrupted" },
	});
	expect(steps).toEqual([
		"turn:0:prepare",
		mode === "blocking" ? "turn:0:prepare-post-compact" : "turn:0:prepare-overflow:1",
	]);
	expect(settlements).toEqual([]);
});

it.each(["failure", "cancellation"] as const)("surfaces a blocking summary worker %s", async (reason) => {
	const started = Promise.withResolvers<string>();
	const { engine, outcome } = await start({
		"turn.prepare": async () => ({ ...ready, compaction: "blocking" }),
		"compaction.select": async (_, ctx) => {
			started.resolve(ctx.runId);
			if (reason === "failure") throw new Error("Storage unavailable");
			return new Promise((_, reject) =>
				ctx.signal.addEventListener("abort", () => reject(ctx.signal.reason), { once: true }),
			);
		},
		"compaction.fail": async () => {},
	});
	if (reason === "cancellation") await engine.cancelRun(await started.promise);
	expect(await outcome()).toMatchObject({
		status: "completed",
		value: { status: "unanswered", error: reason === "failure" ? "Storage unavailable" : "Compaction cancelled" },
	});
});

it("passes a timeout to the gate when a recheck arrives after the deadline", async () => {
	const wakes: Array<string | undefined> = [];
	const { outcome } = await start({
		...tools,
		"tool.gate": async ({ wake }) => {
			wakes.push(wake?.kind);
			if (wakes.length === 1) return { kind: "sleep", recheckKey: "permit", until: 1 };
			return { kind: "blocked", entryId: 3 };
		},
		"signal.checkBuffered": async () => ({ kind: "signal", signal: GATE_RECHECK_SIGNAL, key: "permit", value: null }),
		"tool.afterTools": async () => ({ terminate: true, handoffApplied: false }),
	});
	expect(await outcome()).toMatchObject({ status: "completed", value: { status: "done" } });
	expect(wakes).toEqual([undefined, "timeout"]);
});

it.each([new Error("Hook failed"), undefined])(
	"finishes the answer and propagates a rejected after-run hook (%s)",
	async (failure) => {
		const steps: string[] = [];
		const { outcome } = await start({
			"turn.settleRun": async () => ({ afterRun: true }),
			"turn.afterRun": async () => Promise.reject(failure),
			"turn.finishRun": async (_, ctx) => {
				steps.push(ctx.stepKey);
				return {};
			},
		});
		const result = await outcome();
		expect(steps).toEqual(["turn:0:settle:finish"]);
		expect(result).toMatchObject({
			status: "failed",
			error: { message: failure?.message ?? "After-run activity failed without a reason" },
		});
	},
);

it("records the provider's explanation even if it rejects with a string", async () => {
	const failures: (string | undefined)[] = [];
	const { outcome } = await start({
		"turn.callModel": async () => Promise.reject("Account unavailable"),
		"turn.settleRun": async ({ error }) => {
			failures.push(error);
			return {};
		},
	});
	expect((await outcome()).status).toBe("failed");
	expect(failures).toEqual(["Account unavailable"]);
});

it("settles a summary failure without details from a different compaction worker", async () => {
	const engine = new InProcessEngine();
	onTestFinished(() => engine.close());
	engine.register({
		workflows: [BUILTIN_WORKFLOWS[0], { name: BUILTIN_WORKFLOWS[1].name, run: async () => ({ status: "failed" }) }],
		activities: {
			"turn.prepare": async () => ({ ...ready, compaction: "blocking" }),
			"turn.settleRun": async () => ({}),
		},
	});
	await engine.startRun({
		runId: "summary",
		workflow: AGENT_LOOP_ID,
		input: { conversationId: 1, answerBoundaryVersion: 2 },
	});
	expect(await engine.waitForRun("summary", AbortSignal.timeout(3000))).toMatchObject({
		status: "completed",
		value: { status: "unanswered", error: "Compaction failed", turns: 0 },
	});
});

it("keeps an unoffered call marked after polling a provider without an offer list", async () => {
	const received: unknown[] = [];
	const { outcome } = await start({
		"turn.callModel": async () => ({
			kind: "deferred",
			modelProvider: "test",
			modelId: "local",
			handle: 42,
			pollAfterMs: 0,
		}),
		"turn.pollDeferred": async (input) => {
			received.push(input);
			return {
				kind: "ok",
				assistantEntryId: 2,
				toolCalls: [{ callId: "x", name: "removed", replay: "safe", executionMode: "sequential", unoffered: true }],
			};
		},
		"tool.gate": async (input) => {
			received.push(input);
			return { kind: "allow", args: {} };
		},
		"tool.exec": async (input) => {
			received.push(input);
			return { kind: "done", entryId: 3, isError: true };
		},
		"tool.afterTools": async () => ({ terminate: true, handoffApplied: false }),
	});
	expect(await outcome()).toMatchObject({ status: "completed" });
	expect(received[0]).not.toHaveProperty("offeredNames");
	expect(received).toMatchObject([{ handle: 42 }, { callId: "x", unoffered: true }, { callId: "x", unoffered: true }]);
});

it("hands a deferred request back to the engine if cancellation loses its lease", async () => {
	const { outcome, settlements } = await start({
		"turn.callModel": async () => ({
			kind: "deferred",
			modelProvider: "test",
			modelId: "local",
			handle: 42,
			pollAfterMs: 0,
		}),
		"turn.pollDeferred": async () => {
			throw new Error("Offline");
		},
		"turn.cancelDeferred": async () => {
			throw Object.assign(new Error("Lost lease"), { name: "LeaseLostError" });
		},
	});
	expect(await outcome()).toMatchObject({ status: "failed", error: { message: "Lost lease" } });
	expect(settlements).toEqual([]);
});

it("settles a rejected tool call without running its cancellation callback", async () => {
	const result = await start({
		...tools,
		"tool.exec": async () => {
			throw new Error("operation failed");
		},
		"tool.cancel": async () => {
			throw new Error("cancellation was unexpected");
		},
	});
	expect(await result.outcome()).toMatchObject({
		status: "failed",
		error: { message: "operation failed" },
	});
	expect(result.settlements).toEqual(["error:settle"]);
});

it("keeps the polling error when ordinary deferred cancellation also fails", async () => {
	const { outcome, settlements } = await start({
		"turn.callModel": async () => ({
			kind: "deferred",
			modelProvider: "test",
			modelId: "local",
			handle: 42,
			pollAfterMs: 0,
		}),
		"turn.pollDeferred": async () => {
			throw new Error("result unavailable");
		},
		"turn.cancelDeferred": async () => {
			throw new Error("cannot clean up");
		},
	});
	expect(await outcome()).toMatchObject({
		status: "failed",
		error: { message: "result unavailable" },
	});
	expect(settlements).toEqual(["error:settle"]);
});
