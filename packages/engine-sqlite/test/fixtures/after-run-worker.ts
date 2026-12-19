import { appendFileSync, readFileSync } from "node:fs";
import { conversationId, createRuntime, defineExtension, submissionId } from "@tome/agent";
import { openNodeSqliteStore } from "@tome/agent/store/sqlite/node";
import { createModels, fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { openNodeSqliteEngine } from "../../src/node.ts";

const [phase, databasePath, logPath, metadataPath] = process.argv.slice(2);
if (!databasePath || !logPath || !metadataPath) throw new Error("Missing afterRun worker arguments");
const entered = Promise.withResolvers<void>();
const scripted = fauxProvider();
scripted.setResponses([fauxAssistantMessage(phase === "start" ? "first answer" : "queued answer")]);
const models = createModels();
models.setProvider(scripted.provider);
const model = scripted.getModel();
const extension = defineExtension({
	name: "after-run",
	hooks: {
		afterRun: async (_summary, api) => {
			appendFileSync(logPath, `${phase}\n`);
			if (phase !== "start") return;
			entered.resolve();
			await new Promise<void>((_resolve, reject) => {
				const timer = setInterval(() => {}, 1_000);
				api.signal.addEventListener(
					"abort",
					() => {
						clearInterval(timer);
						reject(api.signal.reason);
					},
					{ once: true },
				);
			});
		},
	},
});
const store = await openNodeSqliteStore(databasePath);
const engine = await openNodeSqliteEngine(databasePath, { leaseMs: 500, pollIntervalMs: 10 });
const runtime = createRuntime({
	models,
	store,
	engine,
	extensions: [extension],
	ownsStore: true,
	ownsEngine: true,
	pollIntervalMs: 10,
});
if (phase === "start") {
	const conv = await runtime.createConversation({ agent: { model: { provider: model.provider, modelId: model.id } } });
	const first = await conv.submit({ type: "input", content: "first", requestId: "first" });
	await first.wait();
	await entered.promise;
	const queued = await conv.followUp("queued", { requestId: "queued" });
	process.stdout.write(
		`READY:${JSON.stringify({ conversationId: conv.id, firstId: first.id, queuedId: queued.id })}\n`,
	);
} else {
	try {
		const metadata = JSON.parse(readFileSync(metadataPath, "utf8"));
		if (
			typeof metadata.conversationId !== "number" ||
			typeof metadata.firstId !== "number" ||
			typeof metadata.queuedId !== "number"
		)
			throw new Error("Invalid afterRun test metadata");
		await engine.recover({ forceReclaimAll: true });
		const conv = await runtime.openConversation(conversationId(metadata.conversationId));
		const first = await runtime.submission(submissionId(metadata.firstId));
		const queued = await runtime.submission(submissionId(metadata.queuedId));
		if (!conv || !first || !queued) throw new Error("Lost retained afterRun conversation/submissions");
		const original = await first.wait();
		const following = await queued.wait();
		await conv.waitForIdle();
		const entries = (await conv.entries({ order: "ascending" })).items;
		process.stdout.write(
			`DONE:${JSON.stringify({ original, following, providerCalls: scripted.state.callCount, entries, active: await store.getActiveRun(conv.id) })}\n`,
		);
	} finally {
		await runtime.close();
	}
}
