import type { AgentActivityMap } from "../execution/workflow-steps.ts";
import { createCompactionActivities } from "../compaction/compaction-activities.ts";
import { createActivityHost, type ActivityHost, type CreateActivityHostOptions } from "../runtime/activity-host.ts";
import { createToolActivities } from "../tools/tool-activities.ts";
import { createNestedToolActivities } from "../tools/nested-tool-activities.ts";
import { createTurnActivities } from "../turns/turn-activities.ts";

export { createActivityHost, type ActivityHost, type CreateActivityHostOptions } from "../runtime/activity-host.ts";
export {
	COMPACTION_SUMMARY_PROMPT,
	COMPACTION_SYSTEM_PROMPT,
	estimateContext,
	selectCut,
	summarizedMessages,
} from "../compaction/compaction-activities.ts";

/** Bind the built-in workflow steps to a host. Register the resulting activity map alongside the workflows. */
export function createAgentActivities(options: CreateActivityHostOptions): {
	readonly host: ActivityHost;
	readonly activities: AgentActivityMap;
	close(): Promise<void>;
} {
	const host = createActivityHost(options);
	const activities: AgentActivityMap = {
		...createTurnActivities(host),
		...createToolActivities(host),
		...createNestedToolActivities(host),
		...createCompactionActivities(host),
	};
	return {
		host,
		activities,
		close: () => host.close(),
	};
}
