import { raceWithAbort } from "@tome/spine/platform";
import type { ActivityHost } from "./activity-host.ts";
import type { ActivityContext, ChildRunHandle, EngineJsonValue, RunOutcome } from "@tome/core/engine";
import type { JsonValue } from "@tome/spine/json";
import { errorMessage } from "../errors.ts";
import { isEngineInterruption } from "../execution/interruption.ts";
import { createWorkflowLauncher, type WorkflowRequest } from "./extension-workflows.ts";
import type { HookApi } from "../extensions/hooks.ts";

import type { ConversationId } from "../conversations/record-ids.ts";
import type { ExecutionEnv } from "@tome/environments";

export function createWorkflowHookApi(
	host: ActivityHost,
	conversationId: ConversationId,
	env: ExecutionEnv | undefined,
	activity: ActivityContext,
	extension: string,
): HookApi {
	const api = host.makeHookApi(conversationId, activity.runId, activity.signal, env);
	if (!activity.startChild) return api;
	const startChild = activity.startChild.bind(activity);
	const runWorkflow = createWorkflowLauncher(
		activity.signal,
		async <R extends EngineJsonValue>(key: string, request: WorkflowRequest<JsonValue>): Promise<RunOutcome<R>> => {
			const childKey = JSON.stringify([extension, key]);
			let child: ChildRunHandle<R> | undefined;
			try {
				child = await startChild<JsonValue, R>(childKey, {
					...request,
					runId: `hook:${JSON.stringify([activity.runId, activity.stepKey, extension, key])}`,
					parentClosePolicy: "cancel",
				});
				const outcome = await raceWithAbort(child.result(), activity.signal);
				activity.signal.throwIfAborted();
				return outcome;
			} catch (error) {
				if (child && !isEngineInterruption(error) && !isEngineInterruption(activity.signal.reason)) {
					try {
						await child.cancel(errorMessage(error));
						await child.result();
					} catch (cleanup) {
						if (cleanup !== error)
							host.report(cleanup, { kind: "run_error", runId: api.runId, conversationId: api.conversationId });
					}
				}
				throw error;
			}
		},
	);
	Object.defineProperty(api, "runWorkflow", { enumerable: true, configurable: true, value: runWorkflow });
	return api;
}
