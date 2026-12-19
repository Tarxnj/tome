import { expectPresent } from "../../../test/expect-present.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";
import { openNodeSqliteStore } from "@tome/agent/store/sqlite/node";
import { createRuntime, defineTool, defineExtension, ToolResultEntry, wrapTool } from "@tome/agent";
import { createModels, fauxProvider, fauxAssistantMessage, fauxToolCall, Type } from "@tome/ai";
import { InlineCodemodeSandbox, loadQuickJSWasm } from "@tome/codemode";
import { expect, it } from "vitest";
import { createCodemodeExtension } from "../src/index.ts";

it.each([
	[true, false],
	[false, true],
	[true, true],
	[false, false],
])("releases a waiting script and preserves the original deadline (sqlite %s, expire %s)", async (sqlite, expire) => {
	const folder = await mkdtemp(join(tmpdir(), "tome-idle-"));
	const file = join(folder, "script.sqlite");
	const model = fauxProvider();
	const models = createModels();
	models.setProvider(model.provider);
	const machine = model.getModel();
	let opened = 0,
		closed = 0,
		started = 0;
	const nested: string[] = [];
	const pair = sqlite && !expire;
	const lateStatus = !sqlite && !expire;
	let observations = 0;
	const deferFirstObservation = wrapTool("codemode", (original) => ({
		...original,
		execute(args, api, context) {
			return original.execute(
				args,
				{
					...api,
					async suspendedNestedRunIds(keys) {
						if (++observations === 1) return undefined;
						return api.suspendedNestedRunIds?.(keys);
					},
				},
				context,
			);
		},
	}));
	class Sandbox extends InlineCodemodeSandbox {
		override async close() {
			await super.close();
			closed++;
		}
	}
	const tool = defineTool({
		name: "pause",
		description: "Wait for permission",
		parameters: Type.Object({}),
		callers: ["tools"],
		replay: "safe",
		async execute(_, api) {
			if (!api.wake) {
				nested.push(api.runId);
				started++;
				return { kind: "sleep", signals: [{ signal: "continue", key: "one" }] };
			}
			return { output: [{ type: "text", text: "approved" }] };
		},
	});
	model.setResponses([
		fauxAssistantMessage(
			[
				fauxToolCall(
					"codemode",
					{
						code: pair
							? "return await Promise.all([tools.pause({}), tools.pause({})]);"
							: "return await tools.pause({});",
					},
					{ id: "script" },
				),
			],
			{
				stopReason: "toolUse",
			},
		),
		fauxAssistantMessage("Done"),
	]);
	const open = async () =>
		createRuntime({
			models,
			...(sqlite
				? {
						engine: await openNodeSqliteEngine(file, { workerId: "idle", concurrency: 1, pollIntervalMs: 10 }),
						store: await openNodeSqliteStore(file),
						ownsEngine: true,
						ownsStore: true,
					}
				: {}),
			extensions: [
				createCodemodeExtension({
					models: false,
					timeoutMs: expire ? 1500 : 10000,
					sandbox: () => {
						opened++;
						return new Sandbox({ wasm: loadQuickJSWasm() });
					},
				}),
				defineExtension({
					name: "decisions",
					tools: [tool],
					wraps: lateStatus ? [deferFirstObservation] : [],
				}),
			],
		});
	let runtime = await open();
	let parked = false;
	runtime.subscribe((event) => {
		if (event.type === "tool_parked" && !nested.includes(event.runId)) parked = true;
	});
	try {
		let chat = await runtime.createConversation({
			agent: { model: { provider: machine.provider, modelId: machine.id } },
		});
		const { runId } = await chat.submit({ type: "input", content: "Check" });
		await expect.poll(() => parked && closed === 1, { timeout: 2500 }).toBe(true);
		if (lateStatus) expect(observations).toBeGreaterThanOrEqual(2);
		if (pair) {
			if (!runId) throw new Error("The input was queued without a run");
			await expect.poll(async () => (await runtime.engine.getRunRecord?.(runId))?.status).toBe("suspended");
			const id = chat.id;
			await runtime.close();
			runtime = await open();
			const reopened = await runtime.openConversation(id);
			if (!reopened) throw new Error("Conversation missing after restart");
			chat = reopened;
			expect(nested).toHaveLength(2);
			await runtime.engine.sendSignal({
				runId: expectPresent(nested[1]),
				signal: "continue",
				key: "one",
				payload: true,
			});
			await expect.poll(() => closed, { timeout: 4500 }).toBe(2);
		}
		if (!expire)
			await runtime.engine.sendSignal({
				runId: expectPresent(nested[0]),
				signal: "continue",
				key: "one",
				payload: true,
			});
		await chat.waitForIdle();
		const entries = (await chat.entries({}, 20)).items.filter(ToolResultEntry.is);
		expect(entries).toHaveLength(1);
		expect(JSON.stringify(entries[0]?.model)).toContain(expire ? "timed out" : "approved");
		expect(started).toBe(pair ? 2 : 1);
		expect(opened).toBe(expire ? 1 : started + 1);
		expect(closed).toBe(opened);
		expect(
			(await runtime.engine.listRunRecords?.())?.filter((r) => r.runId.startsWith("deadline:")).map((r) => r.status),
		).toEqual(Array(started).fill(expire ? "completed" : "cancelled"));
	} finally {
		await runtime.close();
		await rm(folder, { recursive: true, force: true });
	}
});

it("reports failed sandbox cleanup without replacing the completed result", async () => {
	const model = fauxProvider();
	const models = createModels();
	models.setProvider(model.provider);
	const machine = model.getModel();
	class Sandbox extends InlineCodemodeSandbox {
		override async close() {
			await super.close();
			throw new Error("internal close detail");
		}
	}
	model.setResponses([
		fauxAssistantMessage([fauxToolCall("codemode", { code: "return 4821;" }, { id: "script" })], {
			stopReason: "toolUse",
		}),
		fauxAssistantMessage("Done"),
	]);
	const runtime = await createRuntime({
		models,
		extensions: [createCodemodeExtension({ sandbox: () => new Sandbox({ wasm: loadQuickJSWasm() }) })],
	});
	try {
		const chat = await runtime.createConversation({
			agent: { model: { provider: machine.provider, modelId: machine.id } },
		});
		await chat.submit({ type: "input", content: "Run" });
		await chat.waitForIdle();
		const entries = (await chat.entries({}, 20)).items.filter(ToolResultEntry.is);
		expect(entries).toHaveLength(1);
		const response = JSON.stringify(entries[0]?.model);
		expect(response).toContain("4821");
		expect(response).toContain("Could not close the Code Mode sandbox");
		expect(response).not.toContain("internal close detail");
	} finally {
		await runtime.close();
	}
});
