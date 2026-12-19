import { defineState } from "@tome/agent";
import type { ChannelStarter } from "@tome/shared";

export interface AgentContextValue {
	agentId: string;
	channelId: string;
	startedBy: ChannelStarter;
	depth: number;
	readOnly: boolean;
	subagentRole?: string;
	allowedTools?: string[];
	helperOwner?: number;
	machine?: string;
}

export const AgentContextState = defineState<AgentContextValue>({
	namespace: "workspace.context",
	forkPolicy: "initial",
	initial: () => ({ agentId: "", channelId: "", startedBy: "user", depth: 0, readOnly: false }),
});
