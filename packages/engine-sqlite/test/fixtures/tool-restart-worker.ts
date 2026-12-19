import { expectPresent } from "../../../../test/expect-present.ts";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createRuntime, defineExtension, defineTool, ToolResultEntry, conversationId } from "@tome/agent";
import { openNodeSqliteStore } from "@tome/agent/store/sqlite/node";
import {
	createModels,
	fauxAssistantMessage,
	fauxProvider,
	fauxToolCall,
	Type,
	type FauxResponseFactory,
} from "@tome/ai";
import { openNodeSqliteEngine } from "../../src/node.ts";

const mode = expectPresent(process.argv[2]),
	directory = expectPresent(process.argv[3]);
const maxReclaims = process.argv[4] === undefined ? 2 : Number(process.argv[4]);
const database = join(directory, "agent.sqlite"),
	effects = join(directory, "effects.log");
const engine = await openNodeSqliteEngine(database, {
	workerId: "restart-worker",
	reclaimOwnLeasesOnOpen: true,
	maxReclaims,
	leaseMs: 200,
	pollIntervalMs: 10,
});
const interrupted = async () => {
	appendFileSync(effects, "executed\n");
	process.stdout.write("READY\n");
	await new Promise<never>(() => {});
	return null;
};

if (mode === "workflow") {
	engine.register({
		workflows: [
			{
				name: "fixture.workflow",
				async run(context) {
					return context.step("work", "work", null);
				},
			},
		],
		activities: { work: interrupted },
	});
	await engine.startRun({ runId: "workflow", workflow: "fixture.workflow", input: {} });
	const outcome = await engine.waitForRun("workflow");
	process.stdout.write(`DONE:${JSON.stringify({ outcome })}\n`);
	await engine.close();
} else {
	const provider = fauxProvider(),
		models = createModels();
	models.setProvider(provider.provider);
	const response: FauxResponseFactory = (context) =>
		context.messages.some((message) => message.role === "toolResult")
			? fauxAssistantMessage("FINISHED AFTER BOUNDED RESTARTS")
			: fauxAssistantMessage([fauxToolCall("harmless", {}, { id: "safe-restart" })], { stopReason: "toolUse" });
	provider.setResponses([response, response]);
	const tool = defineTool({
		name: "harmless",
		description: "Harmless interrupted tool",
		parameters: Type.Object({}),
		replay: mode === "unsafe" ? "unsafe" : "safe",
		async execute() {
			if (mode === "resume" && existsSync(effects)) appendFileSync(effects, "recovered\n");
			else await interrupted();
			return {};
		},
	});
	const store = await openNodeSqliteStore(database);
	const runtime = createRuntime({
		models,
		engine,
		store,
		ownsEngine: true,
		ownsStore: true,
		extensions: [
			defineExtension({
				name: "fixture",
				tools: [tool],
				hooks: {
					afterTool() {
						appendFileSync(join(directory, "hooks.log"), "hook\n");
					},
				},
			}),
		],
		orphanGraceMs: 0,
		settings: { retry: { enabled: false }, compaction: { enabled: false } },
	});
	try {
		const meta = join(directory, "conversation");
		const conversation = existsSync(meta)
			? await runtime.openConversation(conversationId(Number(readFileSync(meta, "utf8"))))
			: await runtime.createConversation({
					agent: { model: { provider: provider.getModel().provider, modelId: provider.getModel().id } },
				});
		if (!conversation) throw new Error("Missing conversation");
		writeFileSync(meta, String(conversation.id));
		const handle = await conversation.submit({
			type: "input",
			content: "Exercise safe restart budget",
			requestId: "one-request",
		});
		const settled = await handle.wait();
		const entries = (await conversation.entries({}, 100)).items;
		const result = {
			status: settled.status,
			outcome: await engine.getRun(expectPresent(settled.runId)),
			diagnostics: entries.filter(ToolResultEntry.is).map((entry) => entry.data?.diagnostics),
			answer: entries.at(-1)?.model?.[0],
		};
		process.stdout.write(`DONE:${JSON.stringify(result)}\n`);
	} finally {
		await runtime.close();
	}
}
