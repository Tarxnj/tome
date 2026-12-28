import { BACKGROUND_CONTEXT } from "@tome/spine/context";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { expect, it, onTestFinished, vi } from "vitest";
import { expectPresent } from "../../../test/expect-present.ts";
import {
	conversationId,
	createRuntime,
	createSubagentsExtension,
	defineAgent,
	defineTool,
	SubagentContextState,
	type AgentRuntime,
	type ToolExecutionApi,
	type ToolRegistration,
} from "../src/index.ts";
import { graphReport } from "../src/subagents/extension.ts";
import { CALL_IDENTITY } from "../src/tools/tool-input.ts";

async function family(identity?: string) {
	const models = createModels();
	const provider = fauxProvider();
	models.setProvider(provider.provider);
	const model = provider.getModel();
	let runtime: AgentRuntime<ToolRegistration>;
	const extension = createSubagentsExtension({
		runtime: () => runtime,
		roles: {
			reader: defineAgent({ name: "reader", instructions: "Read carefully" }),
			quiet: defineAgent({ name: "quiet" }),
			writer: { instructions: "Write carefully" },
		},
	});
	const pending = Promise.withResolvers<ToolExecutionApi>();
	const capture = defineTool({
		name: "capture",
		parameters: Type.Object({}),
		description: "Save invocation context",
		async execute(_input, api) {
			if (identity !== undefined) await api.putMemo(CALL_IDENTITY, identity);
			pending.resolve(api);
			return { output: [] };
		},
	});
	runtime = createRuntime({
		models,
		extensions: [extension, { name: "inspect", tools: [capture] }],
		settings: { retry: { enabled: false } },
	});
	onTestFinished(() => runtime.close());
	const parent = await runtime.createConversation({
		agent: { model: { provider: model.provider, modelId: model.id }, cwd: "/agent/work" },
	});
	provider.setResponses([fauxAssistantMessage([fauxToolCall("capture", {})]), fauxAssistantMessage("ready")]);
	const setup = await parent.prompt("Set up");
	expect(setup.submission.status).toBe("done");
	const api = await pending.promise;
	function call(name: string, args: object = {}, props: Partial<ToolExecutionApi> = {}) {
		const tool = expectPresent(extension.tools?.find((item) => item.name === name));
		return tool.execute(args, { ...api, ...props }, BACKGROUND_CONTEXT);
	}
	return { runtime, provider, parent, call };
}

it("rejects delegation after losing its parent without creating a detached chat", async () => {
	const { runtime, call } = await family();
	const create = vi.spyOn(runtime, "createConversation");
	for (const [name, args] of [
		["spawn_subagent", { task: "Review", wait: false }],
		["run_task_graph", { tasks: [{ id: "a", task: "Build" }] }],
		["list_subagents", {}],
		["cancel_subagent", {}],
		["wait_subagent", { ids: ["unknown"] }],
	] as const)
		await expect(call(name, args, { conversationId: conversationId(9001) })).rejects.toThrow(/parent conversation/i);
	expect(create).not.toHaveBeenCalled();
});

it("reports saved answers and failure states without starting a second child on wake", async () => {
	const { call, parent } = await family("");
	const wake = { kind: "children", outcomes: [] } as const;
	const spawn = (checkpoint: unknown) => call("spawn_subagent", { task: "review" }, { wake, checkpoint });
	await parent.writeState(SubagentContextState, {
		depth: 0,
		children: [
			{ id: "completed", status: "completed", depth: 1, createdAt: 0, conversationId: conversationId(2) },
			{ id: "failed", status: "failed", depth: 1, createdAt: 0, conversationId: conversationId(3) },
			{
				id: "interrupted",
				status: "cancelled",
				depth: 1,
				createdAt: 0,
				conversationId: conversationId(4),
				turns: 3,
				error: "timeout",
			},
			{
				id: "pending",
				admissionPending: true,
				status: "running",
				depth: 1,
				createdAt: 0,
				conversationId: conversationId(5),
			},
		],
	});
	for (const id of [null, 42, "absent", "pending"])
		await expect(spawn(id)).rejects.toThrow(/Missing settled subagent/);
	expect(await spawn("completed")).toMatchObject({
		isError: false,
		output: [{ text: expect.stringMatching(/no text output/) }],
	});
	expect(await spawn("failed")).toMatchObject({
		isError: true,
		details: { turns: 0 },
		output: [{ text: expect.stringMatching(/Failed/) }],
	});
	expect(await spawn("interrupted")).toMatchObject({
		isError: true,
		details: { turns: 3 },
		output: [{ text: expect.stringMatching(/timeout/) }],
	});
	const list = await call("list_subagents");
	expect(list).toMatchObject({
		details: { subagents: expect.arrayContaining([expect.objectContaining({ role: null })]) },
	});
	expect(await call("wait_subagent", { ids: ["completed", "failed", "interrupted"] })).toMatchObject({
		isError: true,
		output: [{ text: expect.stringMatching(/no text output[\s\S]*Failed[\s\S]*timeout/) }],
	});
	await expect(call("wait_subagent", { ids: ["pending"] })).rejects.toThrow(/no active run/);
	await expect(call("wait_subagent", { ids: ["absent"] })).rejects.toThrow(/Unknown subagent/);
	await expect(call("wait_subagent", { ids: [], policy: "any" })).rejects.toThrow(/Expected a finished/);
	await expect(call("spawn_subagent", { task: "review" })).rejects.toThrow(/Invalid saved delegation/);
});

it.each([
	{ role: "reader", change: {}, instructions: "Read carefully" },
	{ role: "reader", change: { activeTools: [] }, instructions: "Read carefully" },
	{ role: "writer", change: { instructions: "Edit only" }, instructions: "Edit only" },
])("runs the $role role with $change without mutating its preset", async ({ role, change, instructions }) => {
	const { parent, provider, runtime } = await family();
	provider.setResponses([
		fauxAssistantMessage([fauxToolCall("spawn_subagent", { role, task: "Write", ...change })]),
		fauxAssistantMessage("Child"),
		fauxAssistantMessage("Parent"),
	]);
	const result = await parent.prompt("Use specialist");
	expect(result.submission.status).toBe("done");
	const [record] = await parent.subagents();
	expect(record).toMatchObject({ role, answerText: "Child" });
	const child = await runtime.openConversation(expectPresent(record).conversationId);
	expect(await child?.agent()).toMatchObject({ instructions, cwd: "/agent/work", ...change });
});

it("reports skipped graph nodes without a fake conversation ID", async () => {
	const { parent, provider } = await family();
	provider.setResponses([
		fauxAssistantMessage([
			fauxToolCall("run_task_graph", {
				tasks: [
					{ id: "first", title: "Read", role: "reader", task: "check" },
					{ id: "second", task: "answer", dependsOn: ["first"] },
				],
			}),
		]),
		fauxAssistantMessage([], { stopReason: "error", errorMessage: "Source missing" }),
		fauxAssistantMessage("Stopped"),
	]);
	const result = await parent.prompt("Run the graph");
	const reply = result.messages.find((msg) => msg.role === "toolResult" && msg.toolName === "run_task_graph");
	expect(reply).toMatchObject({
		isError: true,
		details: { nodes: { first: { status: "failed" }, second: { status: "skipped", conversationId: null } } },
	});
});

it("attempts every sibling even if the first cancellation target disappears", async () => {
	const { parent, runtime, call } = await family();
	const child = await runtime.createConversation();
	const current = await runtime.store.admitSubmission(
		child.id,
		{ type: "input", content: "wait" },
		{ now: 1, runIdFactory: () => "active" },
	);
	await parent.writeState(SubagentContextState, {
		depth: 0,
		children: [
			{
				id: "gone",
				status: "running",
				depth: 1,
				createdAt: 1,
				conversationId: conversationId(1000),
				runId: "vanished",
				admissionPending: true,
			},
			{
				id: "active",
				status: "running",
				depth: 1,
				createdAt: 2,
				conversationId: child.id,
				runId: "active",
				submissionId: current.submission.id,
			},
			{ id: "failed", status: "failed", depth: 1, createdAt: 0, conversationId: conversationId(2000) },
		],
	});
	const abort = vi.spyOn(child, "abort").mockResolvedValue(undefined);
	const open = runtime.openConversation;
	vi.spyOn(runtime, "openConversation").mockImplementation(async (id, ctx) =>
		id === child.id ? child : open(id, ctx),
	);
	await expect(call("wait_subagent", { policy: "failFast", ids: ["failed", "gone", "active"] })).rejects.toThrow(
		/gone/,
	);
	expect(abort).toHaveBeenCalledExactlyOnceWith(
		{ runId: "active", reason: expect.stringMatching(/failFast/) },
		BACKGROUND_CONTEXT,
	);
});

it("reports zero IDs, empty answers and incomplete task checkpoints without reading inherited keys", () => {
	const report = {
		id: "notes",
		createdAt: 1,
		status: "failed",
		order: ["first", "second"],
		nodes: {
			first: { id: "first", conversationId: conversationId(0), status: "completed", dependsOn: [] },
			second: { id: "second", status: "failed", dependsOn: [] },
		},
	} as const;
	expect(graphReport(report)).toMatchObject({
		isError: true,
		output: [{ text: expect.stringMatching(/no text output[\s\S]*Did not complete/) }],
		details: { nodes: { first: { conversationId: 0 }, second: { conversationId: null } } },
	});
	expect(() => graphReport({ ...report, order: ["constructor"] })).toThrow(/Missing result/);
});
