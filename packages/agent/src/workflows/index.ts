import { agentLoop } from "../turns/agent-loop.ts";
import { contextCompaction } from "../compaction/context-compaction.ts";
import { nestedToolWorkflow } from "../tools/nested-tool-workflow.ts";

export { agentLoop, contextCompaction };
export { defineWorkflow } from "../execution/workflow-definition.ts";
export { joinChildren, waitForAnyChild } from "../execution/child-runs.ts";
export {
	AGENT_LOOP_ID,
	CONTEXT_COMPACTION_ID,
	type RetrySnapshot,
	type AgentLoopInput,
	type AgentLoopOutput,
	type ContextCompactionInput,
	type ContextCompactionOutput,
	type PrepareTurnResult,
	type PlannedToolCall,
	type CallModelResult,
	type GateToolResult,
	type ToolWakePayload,
	type ExecToolResult,
	type AfterToolsResult,
	type OnYieldResult,
	type DrainBoundaryStepResult,
	type SettleRunStepResult,
	type SelectCompactionResult,
	type SummarizeCompactionResult,
	type CommitCompactionResult,
	type AgentActivityMap,
} from "../execution/workflow-steps.ts";

/** Register this complete set when a worker runs conversations, compaction, and tools that call other tools. */
export const BUILTIN_WORKFLOWS = [agentLoop, contextCompaction, nestedToolWorkflow] as const;
