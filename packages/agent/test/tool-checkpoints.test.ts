import { expect, it, vi } from "vitest";
import { expectPresent } from "../../../test/expect-present.ts";
import { fauxAssistantMessage, fauxToolCall, Type } from "@tome/ai";
import { BACKGROUND_CONTEXT as context } from "@tome/spine/context";
import { InProcessEngine, RuntimeClosedError, type AgentHooks, type ToolRegistration } from "../src/index.ts";
import { AGENT_STATE_NS } from "../src/agents/resolve-agent.ts";
import {
	cleanupFailedChildRun,
	runToolCancel,
	runToolGate,
	validateAndPrepareArgs,
} from "../src/tools/tool-preparation.ts";
import { recordNestedRun, nestedRunIds, cancelNestedRuns } from "../src/tools/nested-runs.ts";
import { turnWorker } from "./turn-worker.ts";

const call = fauxToolCall("search", {}, { id: "one" });
const tool: ToolRegistration = {
	name: "search",
	description: "Find",
	parameters: Type.Object({}),
	execute: async () => ({}),
};

async function ready(hooks: AgentHooks = {}, engine?: InProcessEngine) {
	const f = await turnWorker(hooks, { ...(engine && { engine }), settings: () => ({ progress: { persist: false } }) });
	const [row] = await f.store.appendEntries(f.chat.id, [
		{
			kind: "tome.assistant",
			model: [
				{ role: "user", content: "search", timestamp: 1 },
				fauxAssistantMessage([call], { stopReason: "toolUse" }),
			],
		},
	]);
	const input = { conversationId: f.chat.id, assistantEntryId: expectPresent(row).id, callId: call.id, args: {} };
	return { ...f, input };
}

it.each(["gate", "exec", "recovery"])("fails closed if the store does not retain the %s completion", async (where) => {
	await using f = await ready({ beforeTool: () => ({ kind: "block", reason: "unavailable" }) });
	const append = f.store.appendEntries.bind(f.store);
	vi.spyOn(f.store, "appendEntries").mockImplementationOnce(async (id, rows, opts) => {
		const { memo: _, ...rest } = expectPresent(opts);
		return append(id, rows, rest);
	});
	const run =
		where === "gate"
			? f.activities["tool.gate"](f.input, f.context)
			: f.activities["tool.exec"]({ ...f.input, unoffered: where === "recovery" }, f.context);
	await expect(run).rejects.toThrow(/completion/i);
});

it("refuses to run batch controls over an incomplete transcript", async () => {
	const afterTools = vi.fn();
	await using f = await ready({ afterTools });
	const input = {
		...f.input,
		toolResultEntryIds: [f.input.assistantEntryId],
		controls: [{ handoff: "should not run" }],
	};
	await expect(f.activities["tool.afterTools"](input, f.context)).rejects.toThrow(/tool result/i);
	expect(afterTools).not.toHaveBeenCalled();
	expect((await f.chat.snapshot()).entries).toHaveLength(2);
});

it("passes archived results without diagnostics to a batch hook and applies its controls once", async () => {
	const afterTools = vi.fn(() => ({ addTools: ["search"], handoff: "next", terminate: true }));
	await using f = await ready({ afterTools });
	const entries = await f.store.appendEntries(
		f.chat.id,
		["tome.tool-result", "imported.result"].map((kind, i) => ({
			kind,
			model: [
				{
					role: "toolResult" as const,
					toolName: "search",
					toolCallId: `id${i}`,
					isError: false,
					timestamp: 1,
					content: [],
				},
			],
		})),
	);
	const input = { ...f.input, toolResultEntryIds: entries.map((e) => e.id), controls: [{ handoff: "first" }] };
	for (let i = 0; i < 2; i++)
		expect(await f.activities["tool.afterTools"](input, f.context)).toEqual({
			terminate: true,
			handoffApplied: true,
		});
	expect(afterTools.mock.calls[0]).toMatchObject({
		0: [
			{ callId: "id0", diagnostics: [] },
			{ callId: "id1", diagnostics: [] },
		],
	});
	expect((await f.chat.context()).messages).toMatchObject([{ content: "next" }]);
	expect((await f.chat.snapshot()).entries).toHaveLength(5);
	expect(await f.store.getState(f.chat.id, AGENT_STATE_NS)).toMatchObject({ addedTools: ["search"] });
});

it("requires the handoff to be saved before announcing a context reset", async () => {
	await using f = await ready();
	vi.spyOn(f.store, "appendEntries").mockResolvedValueOnce([]);
	const announce = vi.fn();
	f.chat.subscribe(announce);
	await expect(
		f.activities["tool.afterTools"](
			{ ...f.input, toolResultEntryIds: [], controls: [{ handoff: "next" }] },
			f.context,
		),
	).rejects.toThrow("Missing saved handoff");
	expect(announce).not.toHaveBeenCalled();
});

it("rechecks tool availability and preserves the first completed decision after an access change", async () => {
	await using f = await ready({
		afterTool: (_call, result) => ({ ...result, control: { handoff: "approval needed" } }),
	});
	const input = { ...f.input, unoffered: true };
	const result = await f.activities["tool.exec"](input, f.context);
	expect(result).toMatchObject({ kind: "done", isError: true, control: { handoff: "approval needed" } });
	expect(await f.activities["tool.exec"](f.input, f.context)).toEqual(result);
	expect(JSON.stringify((await f.chat.snapshot()).entries)).toContain("tool_unavailable");
});

it("observes a competing completion without publishing a stale sleep", async () => {
	await using f = await ready();
	const prepared = await f.host.resolveAgent(f.chat.id, context);
	const parked = {
		...tool,
		execute: vi.fn(async () => {
			await f.store.putMemo("tool-done:pending:poll", { kind: "done", entryId: 7, isError: false });
			return { kind: "sleep" as const, until: 100 };
		}),
	};
	vi.spyOn(f.host, "resolveAgent").mockResolvedValue({ ...prepared, tools: [parked] });
	const event = vi.fn();
	f.chat.subscribe(event);
	expect(await f.activities["tool.exec"](f.input, f.context)).toEqual({ kind: "done", entryId: 7, isError: false });
	expect(event).not.toHaveBeenCalledWith(expect.objectContaining({ type: "tool_parked" }));
});

it("rejects a missing call and permits an explicit allow without argument changes", async () => {
	await using f = await ready({ beforeTool: () => ({ kind: "allow" }) });
	await expect(f.activities["tool.gate"]({ ...f.input, callId: "absent" }, f.context)).rejects.toThrow(
		"has no tool call absent",
	);
	expect(await f.activities["tool.gate"](f.input, f.context)).toEqual({ kind: "allow", args: {} });
	expect(validateAndPrepareArgs({ ...tool, prepareArguments: () => undefined }, call)).toEqual({ ok: true, args: {} });
});

it("propagates runtime closure during a gate instead of recording a denial", async () => {
	const reason = new RuntimeClosedError();
	await using f = await ready({
		beforeTool: () => {
			throw reason;
		},
	});
	await expect(f.activities["tool.gate"](f.input, f.context)).rejects.toBe(reason);
	expect(f.report).not.toHaveBeenCalled();
});

it.each([-1, 0.5, 2, Number.NaN])("rejects an invalid gate cursor %s before running a hook", async (startIndex) => {
	const beforeTool = vi.fn();
	await using f = await ready({ beforeTool });
	const agent = await f.host.resolveAgent(f.chat.id, context);
	const { runId, signal } = f.context;
	await expect(
		runToolGate({
			host: f.host,
			agent,
			tool,
			call: { ...call, arguments: {} },
			hookApi: f.host.makeHookApi(f.chat.id, runId, signal, undefined),
			context,
			signal,
			startIndex,
		}),
	).rejects.toThrow(/extension|index/i);
	expect(beforeTool).not.toHaveBeenCalled();
});

it("cleans up interrupted tools without an optional checkpoint and ignores output from cancel", async () => {
	const cancel = vi.fn<NonNullable<ToolRegistration["cancel"]>>(async (_, api) => {
		expect(api.checkpoint).toBeUndefined();
		api.output("stopped");
		api.details({ stopped: true });
		api.diagnostic({ severity: "info", code: "closing", message: "ignored" });
		expect(api.retainedOutput().text).toBe("");
	});
	await using f = await ready();
	const agent = await f.host.resolveAgent(f.chat.id, context);
	vi.spyOn(f.host, "resolveAgent").mockResolvedValue({ ...agent, tools: [{ ...tool, cancel }] });
	await f.store.putMemo("tool-started:pending:poll", true);
	const result = await f.activities["tool.exec"]({ ...f.input, wake: { kind: "timeout" } }, f.context);
	expect(result).toMatchObject({ kind: "done", isError: true });
	expect(cancel).toHaveBeenCalledOnce();
	expect(f.report).not.toHaveBeenCalled();
	expect(JSON.stringify((await f.chat.snapshot()).entries)).not.toContain("stopped");
	await runToolCancel({ host: f.host, conversationId: f.chat.id, activity: f.context, call, tool, args: {}, context });
	expect(cancel).toHaveBeenCalledOnce();
});

it("settles an explicit cancellation without a parked execution round", async () => {
	await using f = await ready();
	await f.activities["tool.cancel"](f.input, f.context);
	expect(JSON.stringify((await f.chat.snapshot()).entries)).toContain("aborted");
	await expect(
		f.activities["tool.cancelRuns"]({ runIds: ["unknown"], reason: "cleanup" }, f.context),
	).resolves.toBeNull();
});

it.each([false, true])("cleans up a child that never started (engine=%s)", async (hasEngine) => {
	const engine = new InProcessEngine();
	const wait = vi.spyOn(engine, "waitForRun");
	try {
		await using f = await ready({}, hasEngine ? engine : undefined);
		const owner = [f.host, f.chat.id, "pending", "poll"] as const;
		await recordNestedRun(...owner, "child", context);
		expect(await cleanupFailedChildRun(...owner, "child", undefined, new Error("startup"), context)).toBe(true);
		expect(wait).not.toHaveBeenCalled();
		expect(await nestedRunIds(...owner, context)).toEqual([]);
	} finally {
		await engine.close();
	}
});

it("keeps every failed child for retry and forgets successfully cancelled siblings", async () => {
	const engine = new InProcessEngine();
	const first = new Error("down"),
		second = new Error("busy");
	const cancel = vi
		.spyOn(engine, "cancelRun")
		.mockRejectedValueOnce(first)
		.mockResolvedValueOnce("not_found")
		.mockRejectedValueOnce(second);
	try {
		await using f = await ready({}, engine);
		const owner = [f.host, f.chat.id, "pending", "poll"] as const;
		for (const id of ["a", "b", "c"]) await recordNestedRun(...owner, id, context);
		await expect(cancelNestedRuns(...owner, context)).rejects.toMatchObject({ errors: [first, second] });
		expect(await nestedRunIds(...owner, context)).toEqual(["a", "c"]);
		await cancelNestedRuns(...owner, context);
		expect(cancel).toHaveBeenCalledTimes(5);
		expect(await nestedRunIds(...owner, context)).toEqual([]);
	} finally {
		await engine.close();
	}
});

it("does not save an invalid tool control returned by a JavaScript extension", async () => {
	const afterTool = vi.fn().mockReturnValue({ control: { terminate: "yes" } });
	await using f = await ready({ afterTool });
	await expect(f.activities["tool.exec"](f.input, f.context)).rejects.toThrow(/tool (control|exec)/i);
	expect(await f.store.getMemo("tool-done:pending:poll")).toBeUndefined();
	expect((await f.chat.snapshot()).entries).toHaveLength(2);
});
it("will not skip over a missing tool extension", async () => {
	await using f = await ready();
	const agent = await f.host.resolveAgent(f.chat.id, context);
	const { runId, signal } = f.context;
	await expect(
		runToolGate({
			host: f.host,
			agent: { ...agent, extensions: new Array<(typeof agent.extensions)[number]>(1) },
			tool,
			call: { ...call, arguments: {} },
			hookApi: f.host.makeHookApi(f.chat.id, runId, signal, undefined),
			context,
			signal,
		}),
	).rejects.toThrow("Missing tool extension.");
});

it("reports an invalid batch decision without applying part of it", async () => {
	await using f = await ready({
		afterTools: vi.fn().mockReturnValue({ handoff: "next", addTools: "search", terminate: true }),
	});
	const result = await f.activities["tool.afterTools"](
		{ ...f.input, toolResultEntryIds: [], controls: [] },
		f.context,
	);
	expect(result).toMatchObject({ terminate: false, handoffApplied: false });
	expect(f.report).toHaveBeenCalledWith(
		expect.objectContaining({ message: "Invalid tool control." }),
		expect.objectContaining({ kind: "extension_error", hook: "afterTools" }),
		expect.anything(),
	);
	expect((await f.chat.snapshot()).entries).toHaveLength(2);
});
