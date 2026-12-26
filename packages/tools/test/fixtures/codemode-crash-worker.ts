import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { createRuntime, defineExtension, defineTool, ToolResultEntry } from "@tome/agent";
import { openNodeSqliteStore } from "@tome/agent/store/sqlite/node";
import { fauxAssistantMessage, fauxToolCall, Type } from "@tome/ai";
import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";
import { expectPresent } from "../../../../test/expect-present.ts";
import { crashWorker } from "../../../../test/fixtures/worker-crash.ts";
import { createCodemodeExtension } from "../../src/codemode/index.ts";
import { resultText, scriptedProvider } from "./tool-run.ts";

const [directory, phase] = process.argv.slice(2);
if (!directory || (phase !== "before" && phase !== "after")) throw new Error("Expected directory and phase");
const sample = defineTool({
	name: "sample",
	description: "Report which worker handled this step.",
	parameters: Type.Object({ step: Type.Integer() }),
	callers: ["tools"],
	replay: "safe",
	async execute({ step }) {
		appendFileSync(join(directory, "calls"), `${phase} ${step}\n`);
		if (phase === "before" && step === 2) crashWorker();
		return { output: [{ type: "text", text: phase }] };
	},
});
const { scripted, models, selected } = scriptedProvider();
const code = 'const first = await tools.sample({step: 1}); return first + "/" + await tools.sample({step: 2});';
scripted.setResponses([
	phase === "before"
		? fauxAssistantMessage([fauxToolCall("codemode", { code }, { id: "script" })], { stopReason: "toolUse" })
		: fauxAssistantMessage("Done"),
]);
const file = join(directory, "session.sqlite");
const runtime = createRuntime({
	models,
	store: await openNodeSqliteStore(file),
	engine: await openNodeSqliteEngine(file, { workerId: "script", reclaimOwnLeasesOnOpen: true }),
	ownsStore: true,
	ownsEngine: true,
	extensions: [createCodemodeExtension({ models: false }), defineExtension({ name: "steps", tools: [sample] })],
});
try {
	if (phase === "before") {
		const chat = await runtime.createConversation({ agent: { model: selected } });
		await chat.prompt("Sample both steps");
		throw new Error("The script finished before the interruption");
	}
	const saved = expectPresent((await runtime.listConversations()).items[0]);
	const chat = expectPresent(await runtime.openConversation(saved.id));
	await chat.waitForIdle();
	const results = (await chat.entries()).items.filter(ToolResultEntry.is);
	const output = results.map((entry) => {
		const message = entry.model?.[0];
		if (message?.role !== "toolResult") throw new Error("Missing script result");
		return { isError: message.isError, text: resultText(entry) };
	});
	console.log(JSON.stringify(output));
} finally {
	await runtime.close();
}
