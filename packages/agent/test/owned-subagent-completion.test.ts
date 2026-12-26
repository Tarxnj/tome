import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@tome/spine/context";
import { expectCapability, expectPresent } from "../../../test/expect-present.ts";
import { createModels, fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall, Type } from "@tome/ai";
import { expect, it } from "vitest";
import { createAgentActivities } from "../src/activities/index.ts";
import {
	AssistantEntry,
	cancelSubagents,
	createRuntime,
	createRegistry,
	defineAgent,
	defineExtension,
	defineState,
	defineTool,
	MemoryConversationStore,
	ToolResultEntry,
} from "../src/index.ts";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";
import { LiveStreamHub } from "../src/stream/index.ts";
import { SUBAGENT_STATE_NS, SubagentContextState, type SubagentState } from "../src/subagents/subagent-lifecycle.ts";
import { createSubagentsExtension } from "../src/subagents/index.ts";

it.each(["spawn_subagent", "run_task_graph"])(
	"keeps %s calls distinct when a later turn reuses the provider ID",
	async (name) => {
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();
		const request = (task: string) =>
			fauxAssistantMessage([
				fauxToolCall(name, name === "spawn_subagent" ? { task } : { tasks: [{ id: "read", task }] }, {
					id: "same",
				}),
			]);
		scripted.setResponses([
			request("Read A"),
			fauxAssistantMessage("Answer A"),
			request("Read B"),
			fauxAssistantMessage("Answer B"),
			fauxAssistantMessage("Complete"),
		]);
		let runtime: ReturnType<typeof createRuntime>;
		runtime = createRuntime({ models, extensions: [createSubagentsExtension({ runtime: () => runtime })] });
		try {
			const parent = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const { messages } = await parent.prompt("Review two files");
			const results = messages.filter((m) => m.role === "toolResult");
			expect(results.map((result) => result.toolCallId)).toEqual(["same", "same"]);
			expect(JSON.stringify(results[0])).toContain("Answer A");
			expect(JSON.stringify(results[1])).toContain("Answer B");
			const children = await parent.subagents();
			expect(children.map((child) => child.answerText)).toEqual(["Answer A", "Answer B"]);
			expect(new Set(children.map((child) => child.conversationId)).size).toBe(2);
		} finally {
			await runtime.close();
		}
	},
);

it("keeps inline delegations distinct across turns and reuses each one on retry", async () => {
	const scripted = fauxProvider();
	const models = createModels();
	models.setProvider(scripted.provider);
	const model = scripted.getModel();
	scripted.setResponses([fauxAssistantMessage("Answer A"), fauxAssistantMessage("Answer B")]);
	const driver = defineTool({
		name: "delegate",
		description: "Start a background review",
		parameters: Type.Object({ task: Type.String() }),
		async execute({ task }, api, context) {
			const args = { task, owned: false, wait: false };
			const result = await api.executeTool("spawn_subagent", args, context, { key: "review" });
			return { isError: result.isError, diagnostics: result.diagnostics };
		},
	});
	let runtime: ReturnType<typeof createRuntime>;
	runtime = createRuntime({
		models,
		extensions: [
			defineExtension({ name: "review", tools: [driver] }),
			createSubagentsExtension({ runtime: () => runtime }),
		],
	});
	const { store, stream, registry } = runtime;
	const worker = createAgentActivities({ store, stream, registry, models: () => models });
	try {
		const parent = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id } },
		});
		for (const [turn, task] of ["Read A", "Read B"].entries()) {
			const call = fauxToolCall(driver.name, { task }, { id: "same" });
			const [entry] = await store.appendEntries(parent.id, [
				{ kind: AssistantEntry.kind, model: [fauxAssistantMessage([call])] },
			]);
			const input = {
				conversationId: parent.id,
				assistantEntryId: expectPresent(entry).id,
				callId: call.id,
				args: { task },
			};
			const stepKey = `turn:${turn}:tool:${call.id}:exec:0`;
			const run = (attempt: number) =>
				worker.activities["tool.exec"](input, {
					runId: "review",
					stepKey,
					attempt,
					signal: new AbortController().signal,
				});
			const first = await run(1);
			expect(first).toMatchObject({ kind: "done", isError: false });
			expect(await run(2)).toEqual(first);
		}
		await expect
			.poll(async () => (await parent.subagents()).map((child) => child.answerText))
			.toEqual(["Answer A", "Answer B"]);
	} finally {
		await worker.close();
		await runtime.close();
	}
});

it.each(["started", "answered", "second claimed"])(
	"resumes after a legacy delegation (%s) with a repeated call ID",
	async (phase) => {
		const directory = mkdtempSync(join(tmpdir(), "tome-delegation-"));
		const db = join(directory, "agent.sqlite");
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();
		scripted.setResponses([fauxAssistantMessage("Answer A"), fauxAssistantMessage("Answer B")]);
		let store = await openNodeSqliteStore(db);
		let runtime = createRuntime({ store, models });
		try {
			const parent = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const runId = "old-run",
				callId = "same",
				toolName = "spawn_subagent";
			const args = (task: string) => ({ task, owned: false, wait: false });
			const request = async (task: string) =>
				expectPresent(
					(
						await store.appendEntries(parent.id, [
							{
								kind: AssistantEntry.kind,
								model: [fauxAssistantMessage([fauxToolCall(toolName, args(task), { id: callId })])],
							},
						])
					)[0],
				).id;
			const step = (turn: number) => `turn:${turn}:tool:${callId}:exec:0`;
			const first = await request("A");
			await store.putMemo(`tool-started:${runId}:${step(0)}`, { replay: "safe", reclaims: 0 });
			const child = await parent.spawnSubagent({
				input: "A",
				owned: false,
				parentRunId: runId,
				idempotencyKey: `${runId}:${callId}`,
			});
			await child.wait();
			if (phase !== "started") {
				const [entry] = await store.appendEntries(parent.id, [
					{
						kind: ToolResultEntry.kind,
						model: [
							{
								role: "toolResult",
								toolCallId: callId,
								toolName,
								timestamp: 1,
								content: [fauxText("Answer A")],
								isError: false,
							},
						],
					},
				]);
				await store.putMemo(`tool-done:${runId}:${step(0)}`, {
					kind: "done",
					entryId: expectPresent(entry).id,
					isError: false,
				});
			}
			const pending = phase === "started" ? undefined : await request("B");
			if (phase === "second claimed")
				await store.putMemo(`tool-started:${runId}:${step(1)}`, { replay: "safe", reclaims: 0 });
			await runtime.close();
			await store.close();
			store = await openNodeSqliteStore(db);
			runtime = createRuntime({ models, store, extensions: [createSubagentsExtension({ runtime: () => runtime })] });
			const chat = expectPresent(await runtime.openConversation(parent.id));
			const worker = createAgentActivities({
				store,
				models: () => models,
				stream: runtime.stream,
				registry: runtime.registry,
			});
			try {
				const run = (turn: number, assistantEntryId: number, task: string) =>
					worker.activities["tool.exec"](
						{ conversationId: chat.id, assistantEntryId, callId, args: args(task) },
						{ runId, stepKey: step(turn), attempt: 1, signal: new AbortController().signal },
					);
				if (phase === "started") await run(0, first, "A");
				expect((await chat.subagents()).map((c) => c.conversationId)).toEqual([child.conversationId]);
				const second = pending ?? (await request("B"));
				const result = await run(1, second, "B");
				expect(result).toMatchObject({ kind: "done", isError: false });
				expect(await run(1, second, "B")).toEqual(result);
				await expect
					.poll(async () => (await chat.subagents()).map((c) => c.answerText))
					.toEqual(["Answer A", "Answer B"]);
			} finally {
				await worker.close();
			}
		} finally {
			await runtime.close();
			await store.close();
			rmSync(directory, { recursive: true, force: true });
		}
	},
);

it.each(["before", "during", "after"])("cancels a child from another SQLite worker %s admission", async (phase) => {
	const directory = mkdtempSync(join(tmpdir(), "tome-queued-child-"));
	const path = join(directory, "agent.sqlite");
	const provider = fauxProvider(),
		models = createModels();
	models.setProvider(provider.provider);
	const model = provider.getModel();
	const runtime = createRuntime({ models, store: await openNodeSqliteStore(path), ownsStore: true });
	const ready = Promise.withResolvers<void>(),
		finish = Promise.withResolvers<void>(),
		paused = Promise.withResolvers<void>(),
		resume = Promise.withResolvers<void>();
	provider.setResponses([
		async (_, options) => {
			options?.signal?.addEventListener("abort", () => finish.resolve(), { once: true });
			ready.resolve();
			await finish.promise;
			return fauxAssistantMessage("Earlier answer.");
		},
		fauxAssistantMessage("Unexpected delegation."),
	]);
	try {
		const parent = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id } },
		});
		let previous: Awaited<ReturnType<typeof parent.submit>> | undefined;
		const spawning = parent.spawnSubagent({
			input: "Delegate.",
			async prepareConversation(chat) {
				previous = await chat.submit({ type: "input", content: "Do something first." });
				await ready.promise;
				const submit = chat.submit;
				chat.submit = async (...args) => {
					const accepted = phase === "after" && (await submit(...args));
					paused.resolve();
					await resume.promise;
					return accepted || submit(...args);
				};
			},
		});
		await paused.promise;
		const other = createRuntime({ models, store: await openNodeSqliteStore(path), ownsStore: true });
		try {
			const reopened = expectPresent(await other.openConversation(parent.id));
			if (phase === "during") {
				const read = reopened.readState;
				reopened.readState = async (...args) => {
					const pending = await read(...args);
					resume.resolve();
					await spawning;
					return pending;
				};
			}
			expect.soft(await cancelSubagents(other, reopened)).toBe(1);
		} finally {
			await other.close();
		}
		resume.resolve();
		if (phase === "before") await expect(spawning).rejects.toMatchObject({ name: "AbortError" });
		else expect(await (await spawning).wait()).toMatchObject({ status: "cancelled", turns: 0 });
		finish.resolve();
		expect((await expectPresent(previous).wait()).status).toBe("done");
		expect(await parent.subagents()).toMatchObject([{ status: "cancelled" }]);
		expect(provider.state.callCount).toBe(1);
	} finally {
		finish.resolve();
		resume.resolve();
		await runtime.close();
		rmSync(directory, { recursive: true, force: true });
	}
});

it("closes an interrupted delegation when the recovered parent settles before child admission", async () => {
	const directory = mkdtempSync(join(tmpdir(), "tome-unsubmitted-child-"));
	const path = join(directory, "agent.sqlite");
	let store = await openNodeSqliteStore(path);
	try {
		const parent = await store.createConversation();
		const child = await store.createConversation();
		const submit = (id: typeof parent.id, runId: string) =>
			store.admitSubmission(id, { type: "input", content: "Work." }, { now: 1, runIdFactory: () => runId });
		const owner = await submit(parent.id, "owner");
		await submit(child.id, "predecessor");
		await store.putState<SubagentState>(parent.id, SUBAGENT_STATE_NS, {
			depth: 0,
			children: [
				{
					id: "review",
					parentConversationId: parent.id,
					parentRunId: "owner",
					admissionPending: true,
					conversationId: child.id,
					status: "running",
					createdAt: 1,
					depth: 1,
				},
			],
		});
		await store.close();
		store = await openNodeSqliteStore(path);
		const stream = new LiveStreamHub();
		const worker = createAgentActivities({ store, stream, models: createModels, registry: createRegistry() });
		try {
			const settle = (reclaims: number) =>
				worker.activities["turn.settleRun"](
					{ conversationId: parent.id, status: "done", afterFailedRun: "keep", turns: 1 },
					{
						runId: "owner",
						stepKey: `settle:${reclaims}`,
						attempt: 1,
						signal: new AbortController().signal,
						recovery: { reclaims, maxReclaims: 5 },
					},
				);
			expect(await settle(0)).toEqual({ pendingSubagentRuns: [] });
			expect(await settle(1)).toEqual({});
			expect((await store.getSubmission(owner.submission.id))?.status).toBe("done");
			expect((await store.getActiveRun(child.id))?.runId).toBe("predecessor");
			const state = await store.getState<SubagentState>(parent.id, SUBAGENT_STATE_NS);
			expect(state?.children).toMatchObject([{ status: "cancelled" }]);
		} finally {
			await worker.close();
			stream.close();
		}
	} finally {
		await store.close();
		rmSync(directory, { recursive: true, force: true });
	}
});

it("settles the parent while a legacy child's conversation runs a different job", async () => {
	const store = new MemoryConversationStore();
	const parent = await store.createConversation();
	const child = await store.createConversation();
	const submit = (id: typeof child.id, runId: string) =>
		store.admitSubmission(id, { type: "input", content: "Work." }, { now: 1, runIdFactory: () => runId });
	const owner = await submit(parent.id, "owner");
	await submit(child.id, "different");
	await store.putState<SubagentState>(parent.id, SUBAGENT_STATE_NS, {
		depth: 0,
		children: [
			{
				id: "review",
				parentRunId: "owner",
				runId: "old",
				conversationId: child.id,
				status: "running",
				createdAt: 1,
				depth: 1,
			},
		],
	});
	const stream = new LiveStreamHub();
	const worker = createAgentActivities({ store, stream, models: createModels, registry: createRegistry() });
	try {
		await worker.activities["turn.settleRun"](
			{ conversationId: parent.id, status: "done", afterFailedRun: "keep", turns: 1 },
			{ runId: "owner", stepKey: "settle", attempt: 1, signal: new AbortController().signal },
		);
		expect((await store.getSubmission(owner.submission.id))?.status).toBe("done");
		expect((await store.getActiveRun(child.id))?.runId).toBe("different");
	} finally {
		await worker.close();
		stream.close();
	}
});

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
	const preparing = await record("before-admission");
	const busy = await record("unrelated");
	const queued = await store.admitSubmission(
		busy.conversationId,
		{ type: "input", content: "Owned task" },
		{ now: 2, runIdFactory: () => "later" },
	);
	expect(queued.submission.status).toBe("queued");
	const previous = await record("other-job");
	const notify = { runId: "listener", signal: "finished", key: "child" };
	const settled = await store.admitSubmission(
		previous.conversationId,
		{ type: "input", content: "Withdrawn before cleanup", notify },
		{ now: 2, runIdFactory: () => "withdrawn" },
	);
	expect(await store.abortSubmission(settled.submission.id)).toBe("aborted");
	const active = await record("first");
	const placed = await store.admitSubmission(
		active.conversationId,
		{ type: "input", content: "Owned task" },
		{ now: 2, runIdFactory: () => "next" },
	);
	const { nextRun } = await store.settleRun(active.conversationId, {
		runId: "first",
		settlement: { status: "done" },
		now: 3,
		afterFailedRun: "keep",
	});
	const placedRun = expectPresent(nextRun).runId;
	await store.putState<SubagentState>(parent, SUBAGENT_STATE_NS, {
		depth: 0,
		children: [
			await record("recover"),
			{ ...preparing, parentConversationId: parent, admissionPending: true },
			{ ...busy, submissionId: queued.submission.id },
			{ ...previous, submissionId: settled.submission.id },
			{ ...active, submissionId: placed.submission.id },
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
	const withdrawn: number[] = [];
	const notifications: unknown[] = [];
	stream.subscribeAll((event) => {
		if (event.type === "submission_settled" && event.conversationId !== parent) withdrawn.push(event.submission.id);
	});
	const { activities, close } = createAgentActivities({
		store,
		stream,
		models: createModels,
		registry: createRegistry(),
		report: (error) => failures.push(error),
		engine: {
			async sendSignal(signal) {
				notifications.push(signal);
				return "delivered";
			},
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
		expect(cancelled.sort()).toEqual(["offline", "recover", placedRun].sort());
		expect(waited.sort()).toEqual(["recover", placedRun].sort());
		const state = await store.getState<SubagentState>(parent, SUBAGENT_STATE_NS);
		expect(state?.children.find((item) => item.id === preparing.id)?.status).toBe("cancelled");
		expect(withdrawn).toEqual([queued.submission.id]);
		expect(notifications).toMatchObject([
			{
				...notify,
				payload: {
					id: settled.submission.id,
					conversationId: previous.conversationId,
					settlement: { status: "unanswered", reason: "aborted" },
				},
			},
		]);
		expect(await store.getSubmission(queued.submission.id)).toMatchObject({
			settlement: { status: "unanswered", reason: "aborted" },
		});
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

it.each(["accepted", "vetoed"])(
	"keeps the parent open while a child runs and the onYield continuation is %s",
	async (decision) => {
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();
		const ready = Promise.withResolvers<string>();
		const answer = Promise.withResolvers<void>();
		const finish = Promise.withResolvers<void>();
		let reviews = 0;
		const review = defineExtension({
			name: "review",
			hooks: {
				onYield() {
					if (++reviews === 1) return { continue: "Revise" };
					return undefined;
				},
			},
		});
		const runtime = createRuntime({ models, extensions: [review] });
		try {
			const parent = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			scripted.setResponses([
				async () => {
					const child = await parent.spawnSubagent({ input: "Check draft" });
					ready.resolve(expectPresent(child.runId));
					await answer.promise;
					return fauxAssistantMessage("Draft");
				},
				async () => {
					await finish.promise;
					return fauxAssistantMessage("Checked");
				},
				fauxAssistantMessage("Final answer"),
			]);
			const input = await parent.submit({ type: "input", content: "Prepare a draft" });
			const child = await ready.promise;
			await expect.poll(() => scripted.state.callCount).toBe(2);
			const queued = decision === "vetoed" ? await parent.followUp("New request") : undefined;
			answer.resolve();
			const tree = expectCapability(runtime.engine, "taskTreeSource").taskTreeSource(expectPresent(input.runId));
			await expect
				.poll(async () => (await tree.read(BACKGROUND_CONTEXT)).value.nodes[0]?.blocked)
				.toContainEqual({ kind: "children", runIds: [child] });
			expect((await input.status()).status).toBe("placed");
			if (queued) expect((await queued.status()).status).toBe("queued");
			expect(scripted.state.callCount).toBe(queued ? 2 : 3);
			finish.resolve();
			expect((await input.wait()).status).toBe("done");
			if (queued) expect((await queued.wait()).status).toBe("done");
			expect((await parent.context()).messages.filter((m) => m.role === "user").map((m) => m.content)).toEqual([
				"Prepare a draft",
				queued ? "New request" : "Revise",
			]);
		} finally {
			answer.resolve();
			finish.resolve();
			await runtime.close();
		}
	},
);

it("stops a parent waiting on an owned subagent before it dispatches queued work", async () => {
	const scripted = fauxProvider();
	const models = createModels();
	models.setProvider(scripted.provider);
	const model = scripted.getModel();
	const runtime = createRuntime({ models });
	const released = Promise.withResolvers<void>();
	try {
		const parent = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id } },
		});
		const ready = Promise.withResolvers<string>();
		scripted.setResponses([
			async () => {
				const child = await parent.spawnSubagent({ input: "Check the draft" });
				ready.resolve(expectPresent(child.runId));
				return fauxAssistantMessage("Draft");
			},
			async (_, options) => {
				options?.signal?.addEventListener("abort", () => released.resolve(), { once: true });
				await released.promise;
				return fauxAssistantMessage("", { stopReason: "aborted" });
			},
		]);
		const input = await parent.submit({ type: "input", content: "Prepare a draft" });
		const runId = expectPresent(input.runId);
		const child = await ready.promise;
		const tree = expectCapability(runtime.engine, "taskTreeSource").taskTreeSource(runId);
		await expect
			.poll(async () => (await tree.read(BACKGROUND_CONTEXT)).value.nodes[0]?.blocked)
			.toContainEqual({ kind: "children", runIds: [child] });
		const discarded = await parent.followUp("Discard on abort");
		const kept = await parent.submit({ type: "input", content: "Save for later", onAbort: "keep" });
		await parent.abort({ runId });
		expect((await runtime.engine.getRun(child))?.status).toBe("cancelled");
		expect((await input.wait()).settlement).toEqual({ status: "unanswered", reason: "aborted" });
		expect((await discarded.status()).settlement).toEqual({ status: "unanswered", reason: "aborted" });
		expect((await kept.status()).status).toBe("queued");
		expect(scripted.state.callCount).toBe(2);
	} finally {
		released.resolve();
		await runtime.close();
	}
});

it("limits a targeted abort to children of the selected parent run", async () => {
	const runtime = createRuntime({ models: createModels() });
	try {
		const parent = await runtime.createConversation();
		const other = await runtime.createConversation();
		for (const [chat, runId] of [
			[parent, "selected"],
			[other, "child"],
		] as const) {
			await runtime.store.admitSubmission(
				chat.id,
				{ type: "input", content: "start" },
				{ now: 1, runIdFactory: () => runId },
			);
		}
		await parent.writeState(SubagentContextState, {
			depth: 0,
			children: [
				{
					id: "child",
					conversationId: other.id,
					parentRunId: "other",
					runId: "child",
					status: "running",
					depth: 1,
					createdAt: 1,
				},
			],
		});
		await parent.abort({ runId: "selected" });
		expect(await runtime.store.getActiveRun(parent.id)).toBeUndefined();
		expect((await runtime.store.getActiveRun(other.id))?.runId).toBe("child");
	} finally {
		await runtime.close();
	}
});
