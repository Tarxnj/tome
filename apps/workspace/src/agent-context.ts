import { defineState } from "@tome/agent";
import type { Agent, ChannelStarter } from "@tome/shared";

/** A local helper can only receive one of its parent chat's documents. This is an upper bound. */
export type DocumentAssignment = { kind?: "board"; id: string; channel: string; access: "read" | "edit" };

export interface AgentContextValue {
	agentId: string;
	channelId: string;
	startedBy: ChannelStarter;
	depth: number;
	readOnly: boolean;
	subagentRole?: string;
	allowedTools?: string[];
	helperOwner?: number;
	assignedDocument?: DocumentAssignment;
	machine?: string;
}

export interface ResolvedToolContext {
	ctx: AgentContextValue;
	agent: Agent | undefined;
	workspaceDir: string;
	/** The browser runs on this host even when file and shell tools run over SSH. */
	localWorkspaceDir: string;
}

/** Without a limit, keep all available tools. An empty limit explicitly grants none. */
export function restrictTools(available: string[], limit?: readonly string[]) {
	if (!limit) return available;
	const granted = new Set(limit);
	return available.filter((name) => granted.has(name));
}

export const AgentContextState = defineState<AgentContextValue>({
	namespace: "workspace.context",
	forkPolicy: "initial",
	initial: () => ({ agentId: "", channelId: "", startedBy: "user", depth: 0, readOnly: false }),
});
