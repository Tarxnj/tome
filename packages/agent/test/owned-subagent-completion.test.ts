import { expectPresent } from "../../../test/expect-present.ts";
import { createModels, fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall, Type } from "@tome/ai";
import { expect, it } from "vitest";
import { createAgentActivities } from "../src/activities/index.ts";
import {
	createRuntime,
	createRegistry,
	defineAgent,
	defineExtension,
	defineState,
	defineTool,
	MemoryConversationStore,
} from "../src/index.ts";
import { LiveStreamHub } from "../src/stream/index.ts";
import { SUBAGENT_STATE_NS, type SubagentState } from "../src/subagents/subagent-lifecycle.ts";
import { createSubagentsExtension } from "../src/subagents/index.ts";

it("cancels only live owned children across an interrupted admission and reports cancellation failures", async () => {
	const store = new MemoryConversationStore();
	const start = async (runId: string) => {
		const { id } = await store.createConversation();
		await store.admitSubmission(id, { type: "input", content: "start" }, { now: 1, runIdFactory: () => runId });
		return id;
	};
	const parent = await start("owner");
	const record = async (id: string) =>
		({
			id,
			parentRunId: "owner",
			status: "running",
			createdAt: 1,
			depth: 1,
			conversationId: await start(id),
		}) as const;
	await store.putState<SubagentState>(parent, SUBAGENT_STATE_NS, {
		depth: 0,
		children: [
			await record("recover"),
			{ ...(await record("other")), parentRunId: "different", runId: "other" },
			{ ...(await record("detached")), owned: false, runId: "detached" },
			{ ...(await record("finished")), status: "completed", runId: "finished" },
			{ ...(await record("offline")), runId: "offline" },
		],
	});
	const cancelled: string[] = [],
		waited: string[] = [],
		failures: unknown[] = [];
	const failure = new Error("Worker lost");
	const stream = new LiveStreamHub();
	const { activities, close } = createAgentActivities({
		store,
		stream,
		models: createModels,
		registry: createRegistry(),
		report: (error) => failures.push(error),
		engine: {
			async cancelRun(id) {
				cancelled.push(id);
				if (id === "offline") throw failure;
				return "cancelled";
			},
			async getRun() {
				return { status: "running" };
			},
			async waitForRun(id) {
				waited.push(id);
				return { status: "cancelled" };
			},
		},
	});
	try {
		await activities["turn.abortCleanup"](
			{ conversationId: parent, completedCallIds: [], turns: 0 },
			{ runId: "owner", stepKey: "abort:cleanup", attempt: 1, signal: new AbortController().signal },
		);
		expect(cancelled.sort()).toEqual(["offline", "recover"]);
		expect(waited).toEqual(["recover"]);
		expect(failures).toEqual([failure]);
		expect(await store.getActiveRun(parent)).toBeUndefined();
	} finally {
		await close();
		stream.close();
	}
});

it("keeps parent busy until owned background subagents finish and makes spawnSubagent idempotent on rerun", async () => {
	const childRelease = Promise.withResolvers<void>();
	let childFinished = false;
	const slowChildTool = defineTool({
		name: "slow_work",
		description: "Waits until released",
		parameters: Type.Object({}),
		replay: "safe",
		async execute() {
			await childRelease.promise;
			childFinished = true;
			return { output: [{ type: "text", text: "child-done" }] };
		},
	});

	const scripted = fauxProvider();
	scripted.setResponses([
		fauxAssistantMessage([fauxToolCall("spawn_subagent", { task: "Background work", wait: false })]),
		fauxAssistantMessage([fauxToolCall("slow_work", {})]),
		fauxAssistantMessage([fauxText("Parent finished turn text")]),
		fauxAssistantMessage([fauxText("Child finished reply")]),
	]);
	const models = createModels();
	models.setProvider(scripted.provider);
	const model = scripted.getModel();

	const rtRef: { current?: ReturnType<typeof createRuntime> } = {};
	const runtime = createRuntime({
		models,
		extensions: [
			defineExtension({ name: "child-tools", tools: [slowChildTool] }),
			createSubagentsExtension({ runtime: () => expectPresent(rtRef.current) }),
		],
	});
	rtRef.current = runtime;
	try {
		const parent = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id } },
		});

		let parentSettled = false;
		const parentPrompt = parent.prompt("Launch background subagent").then((r) => {
			parentSettled = true;
			return r;
		});

		await expect.poll(async () => (await parent.subagents()).length).toBe(1);
		await new Promise((r) => setTimeout(r, 40));
		expect(parentSettled).toBe(false);
		expect(childFinished).toBe(false);

		childRelease.resolve();
		const result = await parentPrompt;
		expect(result.submission.status).toBe("done");
		expect(childFinished).toBe(true);

		const bp = defineAgent({
			name: "idempotent-helper",
			model: { provider: model.provider, modelId: model.id },
		});
		scripted.setResponses([fauxAssistantMessage([fauxText("Once only")])]);
		const appState = defineState({ namespace: "host.child", initial: () => "unset" });
		let preparations = 0;
		const prepareConversation = async (conversation: import("../src/index.ts").Conversation) => {
			preparations++;
			await conversation.writeState(appState, "ready");
		};
		const first = await runtime.spawnSubagent({
			agent: bp,
			input: "Do once",
			idempotencyKey: "same-spawn-key",
			prepareConversation,
		});
		const second = await runtime.spawnSubagent({
			agent: bp,
			input: "Do once",
			idempotencyKey: "same-spawn-key",
			prepareConversation,
		});
		expect(second.conversationId).toBe(first.conversationId);
		expect(preparations).toBe(2);
		expect(await expectPresent(await second.conversation()).readState(appState)).toBe("ready");
		const secondResult = await second.wait();
		expect(secondResult.error).toBeUndefined();
		expect(secondResult).toMatchObject({ status: "completed", answerText: "Once only" });
	} finally {
		await runtime.close();
	}
});
