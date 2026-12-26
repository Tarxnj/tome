import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { conversationId, createRuntime, defineExtension, defineTool, ToolResultEntry } from "@tome/agent";
import { openNodeSqliteStore } from "@tome/agent/store/sqlite/node";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";
import { crashWorker } from "../../../../test/fixtures/worker-crash.ts";

const [phase, policy, directory, mode] = process.argv.slice(2);
const replay = policy === "missing" ? "unsafe" : policy;
if ((replay !== "safe" && replay !== "unsafe") || !directory) throw new Error("Expected phase, replay, directory");
const receipts = join(directory, "receipts.log");
const metadata = join(directory, "conversation.txt");
const scripted = fauxProvider();
const models = createModels();
models.setProvider(scripted.provider);
const model = scripted.getModel();
const child = defineTool({
	name: "child",
	description: "Local receipt interrupted before result commit",
	parameters: Type.Object({}),
	replay,
	async execute(_, api) {
		appendFileSync(receipts, "effect\n");
		if (phase === "start") {
			api.output("Recorded receipt");
			for (;;) {
				const rows = await store.listProgress(api.conversationId, { runId: api.runId });
				if (rows.some(({ payload }) => payload.kind === "tool" && payload.output === "Recorded receipt"))
					crashWorker();
				await setImmediate();
			}
		}
		return { output: [{ type: "text", text: "completed" }] };
	},
});
let interrupted = false;
let output: string | undefined;
const driver = defineTool({
	name: "driver",
	description: "Replay-safe coordinator",
	parameters: Type.Object({}),
	replay: "safe",
	async execute(_args, api, context) {
		const result = await api.executeTool("child", {}, context, { key: "one" });
		output = result.output?.find((item) => item.type === "text")?.text;
		interrupted = result.isError && result.diagnostics.some((diagnostic) => diagnostic.code === "interrupted");
		return {};
	},
});
const database = join(directory, "agent.sqlite");
const store = await openNodeSqliteStore(database);
const engine = await openNodeSqliteEngine(database, {
	workerId: "nested-crash-test",
	reclaimOwnLeasesOnOpen: true,
	leaseMs: 500,
	pollIntervalMs: 10,
});
const runtime = createRuntime({
	models,
	store,
	engine,
	extensions: [defineExtension({ name: "nested", tools: policy === "missing" ? [driver] : [child, driver] })],
	ownsStore: true,
	ownsEngine: true,
	pollIntervalMs: 10,
});
if (phase === "start") {
	scripted.setResponses([
		fauxAssistantMessage([fauxToolCall(mode === "direct" ? "child" : "driver", {}, { id: "outer" })], {
			stopReason: "toolUse",
		}),
	]);
	const conv = await runtime.createConversation({ agent: { model: { provider: model.provider, modelId: model.id } } });
	writeFileSync(metadata, String(conv.id));
	await conv.prompt("Record one effect");
} else {
	scripted.setResponses([fauxAssistantMessage("Recovered")]);
	await engine.recover({ forceReclaimAll: true });
	const conv = await runtime.openConversation(conversationId(Number(readFileSync(metadata, "utf8"))));
	if (!conv) throw new Error("Conversation missing after crash");
	await conv.waitForIdle();
	if (mode === "direct") {
		const entries = (await conv.entries({}, 10)).items.filter(ToolResultEntry.is);
		if (entries.length !== 1) throw new Error("Expected one result for the recovered execution");
		const result = entries[0]?.model?.find((message) => message.role === "toolResult");
		output = result?.content.find((item) => item.type === "text")?.text;
		interrupted = entries[0]?.data?.diagnostics?.some((d) => d.code === "interrupted") ?? false;
	}
	console.log(JSON.stringify({ interrupted, output, modelCalls: scripted.state.callCount }));
	await runtime.close();
}
