import {
	createExtensionReloader,
	createRuntime,
	createSubagentsExtension,
	defineAgent,
	defineSignal,
	defineTool,
	runTaskGraph,
	SignalValidationError,
	spawnSubagent,
	SUBMISSION_SETTLED_SIGNAL,
	type ActivityContext as AgentActivityContext,
	type DurableEngine as AgentDurableEngine,
	type StepCommitTransaction as AgentStepCommitTransaction,
	type SubmissionNotify,
	type SubmissionSettledSignal,
} from "@tome/agent";
import { loadExtensionModule, watchExtensionModules } from "@tome/agent/hot-reload/node";
import type {
	DurableEngine as AdapterDurableEngine,
	WorkflowContext as AgentWorkflowContext,
} from "@tome/agent/engine";
import { createModels, fauxProvider, Type, type AuthEvent } from "@tome/ai";
import type { OAuthDeviceCodeInfo } from "@tome/ai/oauth";
import { CodemodeSandbox } from "@tome/codemode";
import { BACKGROUND_CONTEXT } from "@tome/spine/context";
import type {
	ActivityContext,
	DurableEngine,
	EngineJsonValue,
	SignalValidator,
	StepCommitTransaction,
	WorkflowContext,
} from "@tome/core/engine";
import { sqliteEngineFactory } from "@tome/engine-sqlite/node";
import { NodeExecutionEnv } from "@tome/environments";
import { createPhotonImages } from "@tome/images";
import { createMcpExtension, HttpMcpTransport, McpClient, McpManager } from "@tome/mcp";
import { StdioMcpTransport } from "@tome/mcp/stdio";
import { InMemoryTelemetryContext } from "@tome/telemetry";
import { CodingTools } from "@tome/tools";

function existingEngineImports(
	engine: DurableEngine,
	activity: ActivityContext,
	workflow: WorkflowContext,
	commitTx: StepCommitTransaction,
): [AgentDurableEngine, AdapterDurableEngine, AgentActivityContext, AgentWorkflowContext, AgentStepCommitTransaction] {
	return [engine, engine, activity, workflow, commitTx];
}
void existingEngineImports;

const approvalSignal = defineSignal({
	name: "approval",
	schema: Type.Object({ approved: Type.Boolean() }),
});
const approvalValidator: SignalValidator<{ approved: boolean }> = approvalSignal;
const sampleNotify: SubmissionNotify = { runId: "orch-1", key: "k1", signal: SUBMISSION_SETTLED_SIGNAL };
const sampleSettledSignal: EngineJsonValue = null as unknown as SubmissionSettledSignal;
void [approvalValidator, SignalValidationError, sampleNotify, sampleSettledSignal];

const deviceEvent = (info: OAuthDeviceCodeInfo): AuthEvent => ({ ...info, type: "device_code" });
void deviceEvent;

const ping = defineTool({
	name: "ping",
	description: "Echo text",
	parameters: Type.Object({ text: Type.String() }),
	async execute({ text }) {
		return { output: [{ type: "text", text }] };
	},
});
const fake = fauxProvider();
const model = fake.getModel();
const models = createModels();
models.setProvider(fake.provider);
const agent = defineAgent({
	name: "consumer",
	tools: [ping],
	model: { provider: model.provider, modelId: model.id },
	extensions: [CodingTools],
});
const runtime = createRuntime({ models, agents: [agent] });
await runtime.close();
void [
	CodemodeSandbox,
	BACKGROUND_CONTEXT,
	sqliteEngineFactory,
	NodeExecutionEnv,
	createPhotonImages,
	InMemoryTelemetryContext,
	createExtensionReloader,
	createSubagentsExtension,
	runTaskGraph,
	spawnSubagent,
	loadExtensionModule,
	watchExtensionModules,
	createMcpExtension,
	HttpMcpTransport,
	McpClient,
	McpManager,
	StdioMcpTransport,
];
