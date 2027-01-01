import type { Manage } from "../../plugins/extension-manager/server/management-tools.js";
import type { AgentRuntime, HookApi, ToolExecutionApi, ToolPark, ToolRegistration } from "@tome/agent";
import type { Agent, SavedTool, SubagentRunSummary, ChannelSummary } from "@tome/shared";
import type { LaunchSubagentInput } from "../../plugins/subagents/server/delegation.js";
import type { DocumentAssignment, ResolvedToolContext } from "../agent-context.js";
import type { A2aManager } from "../../plugins/a2a/server/agent-bridge.js";

import type { ToolComputer } from "../workers/session-services.js";
import type { TomeDb } from "../storage/database.js";
import type { EventHub } from "../http/websocket-events.js";

import type { PreviewTarget } from "../../plugins/preview/server/output-watcher.js";
import type { RequestPort } from "../../plugins/execution/server/agent-ports.js";
import type { RequestWidget } from "../../plugins/attachments/server/widget-actions.js";

export type ExtensionHost = {
	readonly manage?: Manage;
	readonly workspaceGuide?: string;
	readonly git?: boolean;
	readonly memory?: boolean;
	readonly preview?: PreviewTarget;
	readonly requestPort?: RequestPort;
	readonly requestWidget?: RequestWidget;
	readonly a2a: A2aManager;
	restartSubagent(channel: ChannelSummary, id?: string): Promise<SubagentRunSummary | undefined>;
	stopChild(channelId: string): Promise<void>;
	changeSubagentModel(channelId: string, modelId: string): Promise<void>;
	connectedAppIds(): ReadonlySet<string>;
	availableTools(
		agent: Agent,
		readOnly: boolean,
		ownerChat?: boolean,
		assignedDocument?: DocumentAssignment,
		channelId?: string,
	): Promise<string[]>;
	readonly computer: ToolComputer;
	readonly db: TomeDb;
	readonly events: EventHub;
	launchSubagent(input: LaunchSubagentInput): Promise<SubagentRunSummary | Extract<ToolPark, { kind: "wait" }>>;
	registerSavedTool(tool: SavedTool, write: () => Promise<boolean>): Promise<boolean>;
	resolveToolContext(api: ToolExecutionApi | HookApi): Promise<ResolvedToolContext>;
	runtime(): AgentRuntime<ToolRegistration>;
	waitForSubagent(
		record: SubagentRunSummary,
		api: ToolExecutionApi,
		runId?: string,
	): Promise<SubagentRunSummary | Extract<ToolPark, { kind: "wait" }>>;
	extensionTools(): readonly string[];
};
