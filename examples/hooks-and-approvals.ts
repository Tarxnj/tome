import assert from "node:assert/strict";
import {
	AssistantEntry,
	createRuntime,
	defineAgent,
	defineExtension,
	defineState,
	defineTool,
	section,
	ToolResultEntry,
	wrapTool,
} from "@tome/agent";
import { createModels, fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall, Type } from "@tome/ai";

const PolicyState = defineState<{ readonly environment: string }>({
	namespace: "ops.policy",
	initial: () => ({ environment: "production" }),
});

let deletedCount = 0;
let deployedCount = 0;
const approvalRequested = Promise.withResolvers<{ runId: string; key: string }>();

const deleteDatabase = defineTool({
	name: "delete_database",
	description: "Drop a database.",
	parameters: Type.Object({ name: Type.String() }),
	async execute() {
		deletedCount++;
		return { output: [{ type: "text", text: "dropped" }] };
	},
});

const deployRelease = defineTool({
	name: "deploy_release",
	description: "Deploy a release version.",
	parameters: Type.Object({ version: Type.String() }),
	async execute({ version }) {
		deployedCount++;
		return { output: [{ type: "text", text: `deployed:${version}` }] };
	},
});

const governance = defineExtension({
	name: "governance",
	tools: [deleteDatabase, deployRelease],
	sections: [
		section("environment-policy", async (input) => {
			const policy = await input.readState(PolicyState);
			return `Current environment: ${policy.environment}. Never drop databases.`;
		}),
	],
	wraps: [
		wrapTool("deploy_release", (base) => ({
			...base,
			async execute(args, api, ctx) {
				const result = await base.execute(args, api, ctx);
				if ("kind" in result) return result;
				return {
					...result,
					output: [...(result.output ?? []), { type: "text", text: "[wrapped:audit-logged]" }],
				};
			},
		})),
	],
	hooks: {
		async beforeTool(call, api) {
			if (call.name === "delete_database") {
				return { kind: "block", reason: "Database drops are forbidden in production." };
			}
			if (call.name === "deploy_release") {
				const batch = await api.entries({ order: "descending" });
				const response = batch.items.find(AssistantEntry.is);
				if (!response || call.parent) return { kind: "block", reason: "A saved top-level request is required." };
				const key = JSON.stringify([response.id, call.id]);
				if (api.wake?.kind === "signal" && api.wake.signal === "deploy.approval" && api.wake.key === key) {
					const approved =
						typeof api.wake.value === "object" &&
						api.wake.value !== null &&
						"approved" in api.wake.value &&
						api.wake.value.approved === true;
					return approved ? { kind: "allow" } : { kind: "block", reason: "Deploy rejected by operator." };
				}
				approvalRequested.resolve({ runId: api.runId, key });
				return {
					kind: "sleep",
					sleep: { signals: [{ signal: "deploy.approval", key }] },
				};
			}
			return undefined;
		},
		afterTool(call, result) {
			if (call.name !== "deploy_release") return undefined;
			return {
				...result,
				diagnostics: [
					...(result.diagnostics ?? []),
					{ severity: "info", code: "release", message: "Verified by afterTool hook." },
				],
			};
		},
	},
});

const scripted = fauxProvider();
scripted.setResponses([
	fauxAssistantMessage(
		[
			fauxToolCall("delete_database", { name: "main" }, { id: "c-drop" }),
			fauxToolCall("deploy_release", { version: "v2.4.0" }, { id: "c-deploy" }),
		],
		{ stopReason: "toolUse" },
	),
	fauxAssistantMessage([fauxText("Blocked database drop and completed approved deploy of v2.4.0.")]),
]);

const models = createModels();
models.setProvider(scripted.provider);
const model = scripted.getModel();

const opsAgent = defineAgent({
	name: "ops-agent",
	model: { provider: model.provider, modelId: model.id },
	toolExecution: "sequential",
	extensions: [governance],
});

const runtime = createRuntime({ models, agents: [opsAgent] });
try {
	const conv = await runtime.fromAgent(opsAgent);
	const handle = await conv.submit({ type: "input", content: "Drop main and deploy v2.4.0." });

	const { runId, key } = await Promise.race([
		approvalRequested.promise,
		handle.wait().then((s) => {
			throw new Error(`Run settled before deploy approval gate fired: ${s.status}`);
		}),
	]);
	const delivery = await runtime.sendSignal(runId, "deploy.approval", key, { approved: true });
	assert.equal(delivery, "delivered");

	const settled = await handle.wait();
	assert.equal(settled.status, "done");
	assert.equal(deletedCount, 0);
	assert.equal(deployedCount, 1);

	const toolResults = (await conv.entries({}, 50)).items
		.filter(ToolResultEntry.is)
		.flatMap((entry) => entry.model ?? [])
		.filter((msg) => msg.role === "toolResult");

	const dropMsg = toolResults.find((msg) => msg.toolCallId === "c-drop");
	assert.ok(dropMsg);
	const dropText = dropMsg.content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
	assert.ok(dropText.includes("Database drops are forbidden in production."));

	const deployMsg = toolResults.find((msg) => msg.toolCallId === "c-deploy");
	assert.ok(deployMsg);
	const deployText = deployMsg.content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
	assert.ok(deployText.includes("deployed:v2.4.0"));
	assert.ok(deployText.includes("[wrapped:audit-logged]"));
	assert.ok(deployText.includes("Verified by afterTool hook."));

	console.log("Executed deletes:", deletedCount, "Approved deploys:", deployedCount);
	console.log("Deploy result:", deployText.replaceAll("\n", " | "));
} finally {
	await runtime.close();
}
