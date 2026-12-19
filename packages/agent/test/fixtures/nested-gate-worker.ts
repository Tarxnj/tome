import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { conversationId, createRuntime, defineExtension, defineTool, ToolResultEntry } from "@tome/agent";
import { openNodeSqliteStore } from "@tome/agent/store/sqlite/node";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";
import { crashWorker } from "../../../../test/fixtures/worker-crash.ts";

const [phase, replay, directory, wakeMode] = process.argv.slice(2);
if (!directory || (replay !== "safe" && replay !== "unsafe")) throw new Error("Expected phase, replay, directory");
const log = join(directory, "effects.log");
const metadata = join(directory, "metadata.json");
const record = (line: string) => appendFileSync(log, `${line}\n`);
const scripted = fauxProvider();
const models = createModels();
models.setProvider(scripted.provider);
const model = scripted.getModel();
const inner = defineTool({
	name: "inner",
	description: "Durable timer child",
	parameters: Type.Object({ value: Type.Number() }),
	callers: ["tools"],
	async execute(args, api) {
		const memo = await api.putMemo("identity", { stable: 42 }, { ifAbsent: true });
		if (!api.wake) {
			record(`inner:init:${args.value}`);
			if (phase === "effect-start") crashWorker();
			return { kind: "sleep", until: api.now() + 250, checkpoint: { lock: "owned" } };
		}
		record(`inner:wake:${JSON.stringify({ runId: api.runId, memo, checkpoint: api.checkpoint, wake: api.wake })}`);
		return { output: [{ type: "text", text: "child-completed" }] };
	},
	async cancel(_args, api) {
		record(`cancel:${JSON.stringify(api.checkpoint)}`);
	},
});
const outer = defineTool({
	name: "outer",
	description: "Parent effect before a nested timer wait",
	parameters: Type.Object({}),
	...(replay === "safe" ? { replay: "safe" as const } : {}),
	async execute(_args, api, context) {
		record("outer");
		if (phase === "resume") await new Promise((resolve) => setTimeout(resolve, 100));
		if (!api.wake && !(await api.getMemo("effect"))) {
			record("effect");
			await api.putMemo("effect", true, { ifAbsent: true });
		}
		const child = await api.executeTool("inner", { value: 1 }, context, { key: "child" });
		return {
			isError: child.isError,
			...(child.output !== undefined && { output: child.output }),
			...(child.diagnostics !== undefined && { diagnostics: child.diagnostics }),
		};
	},
});
const database = join(directory, "agent.sqlite");
const store = await openNodeSqliteStore(database);
const engine = await openNodeSqliteEngine(database, {
	workerId: "nested-park-crash",
	reclaimOwnLeasesOnOpen: true,
	concurrency: 4,
	leaseMs: 500,
	pollIntervalMs: 10,
});
const runtime = createRuntime({
	models,
	store,
	engine,
	extensions: [
		defineExtension({
			name: "rewrite",
			tools: [inner, outer],
			hooks: {
				beforeTool(call) {
					if (call.name !== "inner") return;
					record("rewrite");
					return { kind: "allow", arguments: { value: 2 } };
				},
			},
		}),
		defineExtension({
			name: "gate",
			hooks: {
				beforeTool(call, api) {
					if (call.name !== "inner") return;
					record(`gate:${call.arguments.value}:${JSON.stringify(api.wake ?? null)}`);
					if (!api.wake)
						return {
							kind: "sleep",
							sleep:
								wakeMode === "signal"
									? { signals: [{ signal: "approve", key: "child" }] }
									: { until: api.now() + 750 },
						};
					return { kind: "allow", arguments: { value: 3 } };
				},
			},
		}),
	],
	ownsStore: true,
	ownsEngine: true,
	pollIntervalMs: 10,
});
if (phase === "start" || phase === "effect-start") {
	scripted.setResponses([
		fauxAssistantMessage([fauxToolCall("outer", {}, { id: "outer-call" })], { stopReason: "toolUse" }),
	]);
	const parked = Promise.withResolvers<string>();
	runtime.subscribe((event) => {
		if (event.type === "tool_parked") parked.resolve(event.runId);
	});
	const conversation = await runtime.createConversation({
		agent: { model: { provider: model.provider, modelId: model.id } },
	});
	const handle = await conversation.submit({ type: "input", content: "Nested timer" });
	const childRunId = await parked.promise;
	while ((await engine.getRunRecord(childRunId))?.status !== "suspended")
		await new Promise((resolve) => setTimeout(resolve, 5));
	writeFileSync(metadata, JSON.stringify({ conversationId: conversation.id, childRunId, parentRunId: handle.runId }));
	if (phase === "start") crashWorker();
	else await new Promise(() => {});
} else {
	scripted.setResponses([fauxAssistantMessage("Recovered")]);
	const meta = JSON.parse(readFileSync(metadata, "utf8"));
	const conversation = await runtime.openConversation(conversationId(meta.conversationId));
	if (!conversation) throw new Error("Missing conversation");
	if (wakeMode === "signal" && replay === "safe")
		await runtime.sendSignal(meta.childRunId, "approve", "child", { approver: "test" });
	await conversation.waitForIdle();
	const results = (await conversation.entries({ order: "ascending" }, 100)).items.filter(ToolResultEntry.is);
	const interrupted = results.some((entry) =>
		entry.model?.some(
			(message) =>
				message.role === "toolResult" &&
				message.isError &&
				message.content.some((part) => part.type === "text" && part.text.includes("interrupted")),
		),
	);
	console.log(
		JSON.stringify({
			interrupted,
			modelCalls: scripted.state.callCount,
			child: (await engine.getRun(meta.childRunId))?.status,
		}),
	);
	await runtime.close();
}
