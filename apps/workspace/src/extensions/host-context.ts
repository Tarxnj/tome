import type { AgentRuntime, HookApi, ToolExecutionApi, ToolPark, ToolRegistration } from "@tome/agent";
import type { Agent, SavedTool, SubagentRunSummary, ChannelSummary } from "@tome/shared";
import type { LaunchSubagentInput } from "../../plugins/subagents/server/delegation.js";
import type { AgentContextValue } from "../agent-context.js";
import type { A2aManager } from "../../plugins/a2a/server/agent-bridge.js";

import type { ToolComputer } from "../workers/session-services.js";
import type { TomeDb } from "../storage/database.js";
import type { EventHub } from "../http/websocket-events.js";

import type { PreviewTarget } from "../../plugins/preview/server/output-watcher.js";

export type ExtensionHost = {
	readonly workspaceGuide?: string;
	readonly git?: boolean;
	readonly memory?: boolean;
	readonly preview?: PreviewTarget;
	readonly a2a: A2aManager;
	watchSubagent(record: SubagentRunSummary, channel: ChannelSummary): void;
	stopChild(channelId: string): Promise<void>;
	changeSubagentModel(channelId: string, modelId: string): Promise<void>;
	availableTools(agent: Agent, readOnly: boolean, ownerChat?: boolean): Promise<string[]>;
	readonly computer: ToolComputer;
	readonly db: TomeDb;
	readonly events: EventHub;
	launchSubagent(input: LaunchSubagentInput): Promise<SubagentRunSummary | Extract<ToolPark, { kind: "wait" }>>;
	registerSavedTool(tool: SavedTool, write: () => Promise<boolean>): Promise<boolean>;
	resolveToolContext(api: ToolExecutionApi | HookApi): Promise<{
		ctx: AgentContextValue;
		agent: Agent | undefined;
		workspaceDir: string;
	}>;
	runtime(): AgentRuntime<ToolRegistration>;
	waitForSubagent(
		record: SubagentRunSummary,
		api: ToolExecutionApi,
		runId?: string,
	): Promise<SubagentRunSummary | Extract<ToolPark, { kind: "wait" }>>;
	extensionTools(): readonly string[];
};
