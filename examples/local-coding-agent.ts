import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRuntime, defineAgent } from "@tome/agent";
import { CodingTools } from "@tome/tools";
import { contentText, createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@tome/ai";
import { builtinModels } from "@tome/ai/providers/all";
import { NodeExecutionEnv } from "@tome/environments";

const workspace = await mkdtemp(join(tmpdir(), "tome-coding-example-"));
await writeFile(join(workspace, "greeting.txt"), "Hello from tome.\n", "utf8");

const models = process.env.ANTHROPIC_API_KEY ? builtinModels() : createModels();
let modelRef: { provider: string; modelId: string };

if (process.env.ANTHROPIC_API_KEY) {
	modelRef = { provider: "anthropic", modelId: "claude-sonnet-4-6" };
} else {
	const scripted = fauxProvider();
	scripted.setResponses([
		fauxAssistantMessage([fauxToolCall("read", { path: "greeting.txt" }, { id: "call-read-1" })], {
			stopReason: "toolUse",
		}),
		({ messages }) => {
			const read = messages.at(-1);
			assert.ok(read?.role === "toolResult" && read.toolName === "read" && !read.isError);
			return fauxAssistantMessage(`greeting.txt contains: ${contentText(read.content).trim()}`);
		},
	]);
	models.setProvider(scripted.provider);
	const model = scripted.getModel();
	modelRef = { provider: model.provider, modelId: model.id };
}

const codingAgent = defineAgent({
	name: "local-coder",
	model: modelRef,
	instructions: "Read files in the workspace and answer concisely.",
	extensions: [CodingTools],
});

const env = new NodeExecutionEnv({ cwd: workspace });
const runtime = createRuntime({ models, env });

try {
	const result = await runtime.run(codingAgent, "Read greeting.txt and tell me what it says.");
	assert.equal(result.submission.status, "done");
	assert.ok(result.answer);
	console.log("Status:", result.submission.status);
	console.log("Answer:", contentText(result.answer.content));
} finally {
	await runtime.close();
	await env.cleanup();
	await rm(workspace, { recursive: true, force: true });
}
