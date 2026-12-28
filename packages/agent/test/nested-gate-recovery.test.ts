import { expect, it, vi } from "vitest";
import { BACKGROUND_CONTEXT as context } from "@tome/spine/context";
import { expectPresent } from "../../../test/expect-present.ts";
import { InProcessEngine, RuntimeClosedError, type ActivityHost } from "../src/index.ts";
import { createNestedToolActivities } from "../src/tools/nested-tool-activities.ts";
import { nestedToolWorkflow } from "../src/tools/nested-tool-workflow.ts";
import { resolveNestedTool } from "../src/tools/resolve-nested-tool.ts";
import { GATE_RECHECK_SIGNAL, PENDING_GATES_STATE, type AgentActivityMap } from "../src/execution/workflow-steps.ts";
import { turnWorker } from "./turn-worker.ts";

const initial = { index: 0, sleep: { until: 1 }, arguments: {} };
function child(conversationId: number) {
	return {
		conversationId,
		memoRunId: "parent",
		memoStepKey: "job/sub",
		legacyStepKeys: [],
		call: { type: "toolCall" as const, id: "work/sub", name: "search", arguments: {} },
		progressCallId: "sub",
		emitProgress: true,
		gate: initial,
	};
}

it("replays a gate without firing the hook twice and wakes on a change during admission", async () => {
	const beforeTool = vi.fn(() => ({ kind: "sleep" as const, sleep: { until: 1500 } }));
	await using f = await turnWorker({ beforeTool });
	const wakeGate = vi.fn(async () => {});
	let revision = 0;
	const activities = createNestedToolActivities({ ...f.host, gateRegistryToken: () => String(++revision), wakeGate });
	const request = { ...child(f.chat.id), wake: { kind: "timeout" as const }, recheckKey: "wait" };
	const run = () => activities["tool.nestedGate"](request, f.context);
	const first = await run();
	expect(first).toMatchObject({ kind: "sleep", recheckKey: "wait", gate: { registryToken: "1" } });
	expect(await run()).toEqual(first);
	expect(wakeGate).toHaveBeenCalledExactlyOnceWith("pending", "wait");
	expect(beforeTool).toHaveBeenCalledOnce();
	expect(await f.store.getState(f.chat.id, PENDING_GATES_STATE)).toEqual([
		{ runId: "pending", callId: "work/sub", key: "wait" },
	]);
});

it("resumes a legacy nested gate without a registry token or original arguments", async () => {
	const beforeTool = vi.fn(() => ({ kind: "sleep" as const, sleep: { until: 8 } }));
	await using f = await turnWorker({ beforeTool });
	const { gateRegistryToken: _, ...host } = f.host;
	const activities = createNestedToolActivities(host);
	const request = { ...child(f.chat.id), gate: { index: 0, sleep: { until: 1 } }, wake: { kind: "timeout" as const } };
	const result = await activities["tool.nestedGate"](request, f.context);
	expect(result).toEqual({ kind: "sleep", args: {}, gate: { index: 0, sleep: { until: 8 } } });
});

it("rechecks a pending group changed while reading its deadline", async () => {
	await using f = await turnWorker();
	const agent = await f.host.resolveAgent(f.chat.id, context);
	const search = expectPresent(agent.tools[0]);
	const group = { name: "inbox", description: "Mail", pending: true };
	const loaded = { ...agent, extensions: [{ name: "mail", namespace: group, tools: [search] }] };
	const connecting = { ...loaded, callable: [] };
	const resolveAgent = vi.fn().mockResolvedValueOnce(connecting).mockResolvedValue(loaded);
	let token = 0;
	const host: ActivityHost = { ...f.host, resolveAgent, gateRegistryToken: () => String(token++) };
	const resolve = (name: string) => resolveNestedTool(host, f.chat.id, context, name, "inbox", undefined, "wait");
	expect((await resolve("search")).tool).toBe(search);
	expect(resolveAgent).toHaveBeenCalledTimes(2);
	await f.store.putMemo("wait", 0);
	expect(await resolve(".__")).toMatchObject({ tool: undefined, connecting: true });
});

it("reacts to a registry change during lookup even on hosts without gate tokens", async () => {
	await using f = await turnWorker();
	const agent = await f.host.resolveAgent(f.chat.id, context);
	const search = expectPresent(agent.tools[0]);
	const group = { name: "inbox", description: "Mail", pending: true };
	const loaded = { ...agent, extensions: [{ name: "mail", namespace: group, tools: [search] }] };
	const registry = f.host.registry;
	const initialSnapshot = registry.snapshot();
	const snapshot = vi
		.fn()
		.mockReturnValueOnce(initialSnapshot)
		.mockReturnValue({ ...initialSnapshot });
	const { gateRegistryToken: _, ...host } = f.host;
	const resolveAgent = vi
		.fn()
		.mockResolvedValueOnce({ ...loaded, callable: [] })
		.mockResolvedValue(loaded);
	const ctl = AbortSignal.timeout(300);
	const result = await resolveNestedTool(
		{ ...host, registry: { snapshot, subscribe: registry.subscribe.bind(registry) }, resolveAgent },
		f.chat.id,
		{ ...context, abortSignal: ctl },
		"search",
		"inbox",
		undefined,
		"wait",
	);
	expect(result.tool).toBe(search);
});

it.each(["timeout", "changed", "legacy"])("rechecks nested gate %s with a deterministic wake", async (mode) => {
	const engine = new InProcessEngine({ now: () => 100 });
	const gate = vi
		.fn<AgentActivityMap["tool.nestedGate"]>()
		.mockResolvedValueOnce({
			kind: "sleep",
			args: {},
			gate: { ...initial, sleep: { until: mode === "changed" ? 120 : 10 } },
			...(mode === "legacy" ? {} : { recheckKey: "first" }),
		})
		.mockResolvedValueOnce({ kind: "blocked", result: { isError: true } });
	try {
		engine.register({
			workflows: [nestedToolWorkflow],
			activities: {
				"tool.nestedGate": gate,
				"signal.checkBuffered": async () => ({
					kind: "signal",
					signal: GATE_RECHECK_SIGNAL,
					key: "first",
					value: null,
				}),
			},
		});
		await engine.startRun({ runId: "nested", workflow: nestedToolWorkflow.name, input: child(1) });
		expect(await engine.waitForRun("nested")).toMatchObject({
			status: "completed",
			value: { result: { isError: true } },
		});
		const next = expectPresent(gate.mock.calls[1])[0];
		expect(next.wake).toEqual(mode === "changed" ? undefined : { kind: "timeout" });
		expect(next.recheck).toBe(mode === "legacy" ? undefined : true);
	} finally {
		await engine.close();
	}
});

it.each(["gate", "exec", "interrupted"])(
	"propagates %s failures without invoking cancellation in a live workflow",
	async (stage) => {
		const engine = new InProcessEngine();
		const stopped = vi.fn();
		const fail = async () => {
			throw stage === "interrupted" ? new RuntimeClosedError("worker closed") : new Error("database failed");
		};
		try {
			engine.register({
				workflows: [nestedToolWorkflow],
				activities: {
					"tool.nestedGate": stage === "exec" ? async () => ({ kind: "allow", args: {} }) : fail,
					"tool.nestedExec": fail,
					"tool.nestedCancel": stopped,
				},
			});
			await engine.startRun({ runId: "nested", workflow: nestedToolWorkflow.name, input: child(1) });
			expect(await engine.waitForRun("nested")).toMatchObject({
				status: "failed",
				error: { message: stage === "interrupted" ? "worker closed" : "database failed" },
			});
			expect(stopped).not.toHaveBeenCalled();
		} finally {
			await engine.close();
		}
	},
);

it("retains reported details across a nested execution and cancels an interrupted wake without a checkpoint", async () => {
	await using f = await turnWorker();
	const agent = await f.host.resolveAgent(f.chat.id, context);
	const cancel = vi.fn(async () => {});
	const original = expectPresent(agent.tools[0]);
	const search: typeof original = {
		...original,
		cancel,
		execute: async (_, api) => {
			api.details({ current: "opened" });
			return {};
		},
	};
	vi.spyOn(f.host, "resolveAgent").mockResolvedValue({ ...agent, callable: [search] });
	const start = { ...f.context, stepKey: "exec:0" };
	const input = child(f.chat.id);
	const run = f.activities["tool.nestedExec"];
	const first = await run(input, start);
	expect(first).toMatchObject({ kind: "done", value: { details: { current: "opened" } } });
	expect(await run(input, start)).toEqual(first);
	await f.store.putMemo("nested-exec-started:pending:exec:1", true);
	const recovered = await run({ ...input, wake: { kind: "timeout" } }, { ...start, stepKey: "exec:1" });
	expect(recovered).toMatchObject({ kind: "done", value: { result: { isError: true } } });
	expect(cancel).toHaveBeenCalledOnce();
});

it("wakes a sleeping gate on unversioned hosts that reload during a check", async () => {
	await using f = await turnWorker();
	const { gateRegistryToken: _, ...host } = f.host;
	const wakeGate = vi.fn(async () => {});
	const snapshot = f.host.registry.snapshot();
	const registry = {
		snapshot: vi
			.fn()
			.mockReturnValueOnce(snapshot)
			.mockReturnValue({ ...snapshot }),
		subscribe: () => () => {},
	};
	const activities = createNestedToolActivities({ ...host, wakeGate, registry });
	await activities["tool.nestedGate"]({ ...child(f.chat.id), recheckKey: "ready" }, f.context);
	expect(wakeGate).toHaveBeenCalledExactlyOnceWith("pending", "ready");
});

it("rejects invalid nested controls without saving an unreadable step", async () => {
	await using f = await turnWorker();
	const agent = await f.host.resolveAgent(f.chat.id, context);
	const search = {
		...expectPresent(agent.tools[0]),
		execute: vi.fn().mockResolvedValue({ control: { terminate: 1 } }),
	};
	vi.spyOn(f.host, "resolveAgent").mockResolvedValue({ ...agent, callable: [search] });
	const start = { ...f.context, stepKey: "exec:0" };
	const exec = f.activities["tool.nestedExec"];
	const input = child(f.chat.id);
	await expect(exec(input, start)).rejects.toThrow(/Invalid tool control/);
	expect(await f.store.getMemo("nested-exec-done:pending:exec:0")).toBeUndefined();
	expect(await exec(input, start)).toMatchObject({
		kind: "done",
		value: { result: { isError: true, diagnostics: [{ code: "interrupted" }] } },
	});
	expect(search.execute).toHaveBeenCalledOnce();
});
