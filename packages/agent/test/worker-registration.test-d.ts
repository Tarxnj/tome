import { BUILTIN_WORKFLOWS, type AgentActivityMap, type PrepareTurnResult } from "@tome/agent/workflows";
import type { createAgentActivities } from "@tome/agent/activities";
import type { DurableEngine } from "@tome/core/engine";

export function preparedModelOrError(result: PrepareTurnResult): string {
	switch (result.kind) {
		case "ready":
			return result.modelId;
		case "stop":
			return result.error;
		default: {
			const unreachable: never = result;
			return unreachable;
		}
	}
}

export function registerWorker(engine: DurableEngine, host: ReturnType<typeof createAgentActivities>) {
	const activities: AgentActivityMap = host.activities;
	engine.register({ workflows: BUILTIN_WORKFLOWS, activities });
	const { "tool.nestedExec": execute, ...incomplete } = activities;
	void execute;
	// @ts-expect-error An agent worker must accept nested tool execution.
	const missingStep: AgentActivityMap = incomplete;
	void missingStep;
}
