import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRuntime, ToolResultEntry } from "@tome/agent";
import { contentText, createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, getCurrentTools } from "@tome/ai";
import { NodeExecutionEnv } from "@tome/environments";
import { createReadOnlyTools } from "@tome/tools/coding";

const root = await mkdtemp(join(tmpdir(), "tome-reader-"));
const guide = join(root, "guide.txt");
const files = createReadOnlyTools({
	resolvePath(path) {
		if (path !== root && path !== guide) throw new Error("Only the guide is shared.");
		return path;
	},
});
const provider = fauxProvider();
const models = createModels();
models.setProvider(provider.provider);
const model = provider.getModel();
const reviewer = { model: { provider: model.provider, modelId: model.id } };
const env = new NodeExecutionEnv({ cwd: root });
const runtime = createRuntime({ models, env, extensions: [files] });
try {
	await writeFile(guide, "Step 1. Make a backup.");
	await writeFile(join(root, "private.txt"), "personal notes");
	provider.setResponses([
		({ messages }) => {
			assert.deepEqual(
				getCurrentTools(messages)
					.map((t) => t.name)
					.sort(),
				["find", "grep", "ls", "read"],
			);
			return fauxAssistantMessage(
				[
					fauxToolCall("grep", { pattern: "backup" }, { id: "check" }),
					fauxToolCall("read", { path: "private.txt" }, { id: "private" }),
					fauxToolCall("write", { path: "guide.txt", content: "replaced" }, { id: "edit" }),
				],
				{ stopReason: "toolUse" },
			);
		},
		fauxAssistantMessage("Finished the review."),
	]);
	const chat = await runtime.createConversation({ agent: reviewer });
	await chat.prompt("Check the guide.");
	const results = (await chat.entries({}, 50)).items
		.filter(ToolResultEntry.is)
		.flatMap((entry) => entry.model ?? [])
		.filter((m) => m.role === "toolResult");
	const search = results.find((m) => m.toolName === "grep");
	assert.ok(search && !search.isError);
	assert.match(contentText(search.content), /guide.txt:1: Step 1/);
	assert.doesNotMatch(contentText(search.content), /private|personal/);
	for (const name of ["read", "write"]) assert.equal(results.find((m) => m.toolName === name)?.isError, true);
	assert.equal(await readFile(guide, "utf8"), "Step 1. Make a backup.");
	process.stdout.write(`${contentText(search.content)}\n`);
} finally {
	await runtime.close();
	await env.cleanup();
	await rm(root, { force: true, recursive: true });
}
