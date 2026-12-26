import { assertPresent, expectPresent } from "../../../test/expect-present.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRuntime, createSubagentsExtension, defineExtension, defineTool, type AgentRuntime } from "@tome/agent";
import { openNodeSqliteStore } from "@tome/agent/store/sqlite/node";
import { createModels, fauxAssistantMessage as reply, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { expect, it } from "vitest";
import { openNodeSqliteEngine } from "../src/node.ts";

function tool(name: string, args: Parameters<typeof fauxToolCall>[1], id = name) {
	return reply([fauxToolCall(name, args, { id })], { stopReason: "toolUse" });
}

async function open(path: string, includeFinish = false) {
	const models = createModels();
	const mock = fauxProvider();
	models.setProvider(mock.provider);
	const m = mock.getModel();
	const store = await openNodeSqliteStore(path);
	const engine = await openNodeSqliteEngine(path, { concurrency: 1, pollIntervalMs: 5 });
	const ask = defineTool({
		name: "ask_review",
		description: "Wait for a decision",
		parameters: Type.Object({}),
		replay: "safe",
		async execute(_args, api) {
			if (!api.wake) return { kind: "sleep", signals: [{ signal: "decision", key: "item" }], checkpoint: "asked" };
			expect(api.checkpoint).toBe("asked");
			return { output: [{ type: "text", text: JSON.stringify(api.wake) }] };
		},
	});
	const finish = defineTool({
		name: "finish",
		description: "Finish the review",
		parameters: Type.Object({}),
		async execute() {
			return { output: [], control: { terminate: true } };
		},
	});
	const runtime: AgentRuntime = createRuntime({
		models,
		engine,
		store,
		ownsEngine: true,
		ownsStore: true,
		extensions: [
			createSubagentsExtension({ runtime: () => runtime }),
			defineExtension({ name: "review", tools: includeFinish ? [ask, finish] : [ask] }),
		],
	});
	return { runtime, engine, mock, model: { provider: m.provider, modelId: m.id } };
}

it.each(["foreground", "background", "graph"])(
	"releases one worker during a %s subagent wait and resumes the same child after restart",
	async (mode) => {
		const dir = await mkdtemp(join(tmpdir(), "tome-subagent-wait-"));
		const path = join(dir, "wait.sqlite");
		let host = await open(path);
		try {
			const parent = await host.runtime.createConversation({ agent: { model: host.model } });
			const first =
				mode === "graph"
					? tool("run_task_graph", {
							tasks: [
								{ id: "verify", task: "Collect approval" },
								{ id: "publish", task: "Summarize", dependsOn: ["verify"] },
							],
						})
					: tool("spawn_subagent", { task: "Collect approval", wait: mode === "foreground" });
			const ask = tool("ask_review", {});
			if (mode === "background") {
				host.mock.setResponses([
					first,
					async () => {
						const [child] = await parent.subagents();
						return tool("wait_subagent", { ids: [expectPresent(child).id] });
					},
					ask,
				]);
			} else host.mock.setResponses([first, ask]);
			const input = await parent.submit({ type: "input", content: "Delegate" });
			await expect
				.poll(async () => (await host.engine.listRuns({ status: "suspended" })).items.length, { timeout: 2500 })
				.toBe(2);
			const children = await parent.subagents();
			expect(children).toHaveLength(1);
			const child = expectPresent(children[0]);
			expect(child.status).toBe("running");
			await host.runtime.close();
			host = await open(path);
			const approved = "Approved by reviewer";
			const summary = "Reviewer accepted";
			const step =
				(expected: string, answer: string): Parameters<typeof host.mock.setResponses>[0][number] =>
				(ctx) => {
					expect(JSON.stringify(ctx.messages)).toContain(expected);
					return reply(answer);
				};
			host.mock.setResponses([
				step("approved", approved),
				...(mode === "graph" ? [step(approved, summary)] : []),
				step(mode === "graph" ? summary : approved, "Parent done"),
			]);
			expect(await host.runtime.sendSignal(expectPresent(child.runId), "decision", "item", "approved")).toBe(
				"delivered",
			);
			const pending = await host.runtime.submission(input.id);
			expect((await expectPresent(pending).wait()).status).toBe("done");
			const resumed = await host.runtime.openConversation(parent.id);
			assertPresent(resumed);
			await resumed.waitForIdle();
			const expected = mode === "graph" ? 3 : 2;
			expect(await resumed.subagents()).toMatchObject([
				{ id: child.id, status: "completed", answerText: approved },
				...(mode === "graph" ? [{ status: "completed", answerText: summary }] : []),
			]);
			expect(host.mock.state.callCount).toBe(expected);
			expect((await host.engine.listRuns({})).items).toHaveLength(expected);
		} finally {
			await host.runtime.close();
			await rm(dir, { recursive: true, force: true });
		}
	},
);

it.each(["text answer", "terminating tool"])(
	"keeps the parent input open across restart after a %s with a queued delegation",
	async (boundary) => {
		const dir = await mkdtemp(join(tmpdir(), "tome-subagent-queue-"));
		const path = join(dir, "wait.sqlite");
		let host = await open(path, boundary === "terminating tool");
		try {
			const parent = await host.runtime.createConversation({ agent: { model: host.model } });
			host.mock.setResponses([
				async () => {
					await parent.spawnSubagent({
						input: "Check draft",
						async prepareConversation(chat) {
							await chat.submit({ type: "input", content: "Other work" });
						},
					});
					return boundary === "text answer" ? reply("Draft") : tool("finish", {});
				},
				tool("ask_review", {}),
			]);
			const input = await parent.submit({ type: "input", content: "Delegate" });
			const waiting = async () => (await host.engine.listRuns({ status: "suspended" })).items.length;
			await expect.poll(waiting).toBe(2);
			const child = expectPresent((await parent.subagents())[0]);
			expect(child.runId).toBeUndefined();
			const predecessor = expectPresent(await host.runtime.store.getActiveRun(child.conversationId));
			await host.runtime.close();
			host = await open(path, boundary === "terminating tool");
			host.mock.setResponses([reply("Other work done"), tool("ask_review", {}), reply("Checked")]);
			await host.runtime.sendSignal(predecessor.runId, "decision", "item", "approved");
			const current = expectPresent(await host.runtime.submission(input.id));
			await expect.poll(() => host.mock.state.callCount).toBe(2);
			await expect
				.poll(async () => (await waiting()) === 2 || (await current.status()).status === "done")
				.toBe(true);
			expect((await current.status()).status).toBe("placed");
			const delegated = expectPresent(await host.runtime.store.getActiveRun(child.conversationId));
			expect(delegated.runId).not.toBe(predecessor.runId);
			await host.runtime.sendSignal(delegated.runId, "decision", "item", "approved");
			expect((await current.wait()).status).toBe("done");
			const resumed = expectPresent(await host.runtime.openConversation(parent.id));
			await resumed.waitForIdle();
			expect(await resumed.subagents()).toMatchObject([{ status: "completed", answerText: "Checked" }]);
			expect(host.mock.state.callCount).toBe(3);
			expect((await host.engine.listRuns({})).items).toHaveLength(3);
		} finally {
			await host.runtime.close();
			await rm(dir, { recursive: true, force: true });
		}
	},
);

it.each(["any", "failFast", "graph failFast"])(
	"applies %s to suspended subagents without occupying the worker",
	async (policy) => {
		const host = await open(":memory:");
		try {
			const parent = await host.runtime.createConversation({ agent: { model: host.model } });
			const start = (id: string) => tool("spawn_subagent", { task: id, wait: false }, id);
			const ask = tool("ask_review", {});
			if (policy === "graph failFast") {
				host.mock.setResponses([
					tool("run_task_graph", {
						tasks: ["one", "two"].map((id) => ({ id, task: id })),
						failurePolicy: "failFast",
					}),
					ask,
					ask,
				]);
			} else
				host.mock.setResponses([
					start("one"),
					start("two"),
					async () => tool("wait_subagent", { ids: (await parent.subagents()).map((child) => child.id), policy }),
					ask,
					ask,
				]);
			const input = await parent.submit({ type: "input", content: "Collect two approvals" });
			await expect.poll(async () => (await host.engine.listRuns({ status: "suspended" })).items.length).toBe(3);
			const [first, second] = await parent.subagents();
			const child = await host.runtime.openConversation(expectPresent(first).conversationId);
			host.mock.setResponses([reply("Collected"), reply("Second approved")]);
			await expectPresent(child).abort("Declined");
			if (policy === "any") {
				await expect.poll(() => host.mock.state.callCount).toBe(6);
				expect(expectPresent((await parent.subagents())[1]).status).toBe("running");
				await host.runtime.sendSignal(expectPresent(expectPresent(second).runId), "decision", "item", "approved");
			}
			await expect.poll(async () => (await input.status()).status).toBe("done");
			expect((await parent.subagents()).map((item) => item.status)).toEqual([
				"cancelled",
				policy === "any" ? "completed" : "cancelled",
			]);
		} finally {
			await host.runtime.close();
		}
	},
);
