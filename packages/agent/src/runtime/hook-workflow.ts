import { raceWithAbort } from "@tome/core/host";
import type { ActivityHost } from "./activity-host.ts";
import type { ActivityContext, ChildRunHandle, ChildRunOptions, EngineJsonValue, RunOutcome } from "@tome/core/engine";
import { copyJson, jsonEqual, type JsonValue } from "@tome/core/json";
import { errorMessage } from "../errors.ts";
import { isEngineInterruption } from "../execution/interruption.ts";
import { isBuiltinWorkflow } from "./workflow-registration.ts";
import type { HookApi } from "../extensions/hooks.ts";

export function withHookWorkflow(
	api: HookApi,
	activity: ActivityContext,
	extension: string,
	report: ActivityHost["report"],
): HookApi {
	if (!activity.startChild) return api;
	const startChild = activity.startChild.bind(activity);
	const wrapped: Record<PropertyKey, unknown> = {};
	for (const key of Reflect.ownKeys(api)) {
		const desc = Object.getOwnPropertyDescriptor(api, key);
		if (!desc) continue;
		if (desc.get) {
			Object.defineProperty(wrapped, key, {
				enumerable: desc.enumerable ?? false,
				configurable: true,
				get: () => Reflect.get(api, key, api),
			});
		} else {
			Object.defineProperty(wrapped, key, {
				enumerable: desc.enumerable ?? false,
				configurable: true,
				writable: desc.writable ?? false,
				value:
					typeof desc.value === "function"
						? (desc.value as (...args: unknown[]) => unknown).bind(api)
						: desc.value,
			});
		}
	}
	const workflowCalls = new Map<
		string,
		{
			readonly workflow: string;
			readonly version: number | undefined;
			readonly input: JsonValue;
			readonly concurrencyKey: string | undefined;
			readonly promise: Promise<RunOutcome<EngineJsonValue>>;
		}
	>();
	Object.defineProperty(wrapped, "runWorkflow", {
		enumerable: true,
		configurable: true,
		value: function runWorkflow<I extends EngineJsonValue, R extends EngineJsonValue>(
			key: string,
			options: Pick<ChildRunOptions<I>, "workflow" | "version" | "input" | "concurrencyKey">,
		): Promise<RunOutcome<R>> {
			if (activity.signal.aborted) return Promise.reject(activity.signal.reason ?? new Error("Aborted"));
			const workflowName = options.workflow.trim();
			if (!workflowName) {
				return Promise.reject(new Error("Workflow name must be a non-empty string"));
			}
			if (isBuiltinWorkflow(workflowName)) {
				return Promise.reject(new Error(`Built-in workflow "${workflowName}" cannot be started from a hook`));
			}
			if (options.concurrencyKey?.startsWith("conversation:")) {
				return Promise.reject(
					new Error(`Workflow concurrencyKey "${options.concurrencyKey}" uses a reserved conversation prefix`),
				);
			}
			let normalizedInput: JsonValue;
			try {
				normalizedInput = copyJson(options.input, { omitUndefinedProperties: true });
			} catch (error) {
				return Promise.reject(error);
			}
			const existingCall = workflowCalls.get(key);
			if (existingCall) {
				if (
					existingCall.workflow !== options.workflow ||
					existingCall.version !== options.version ||
					existingCall.concurrencyKey !== options.concurrencyKey ||
					!jsonEqual(existingCall.input, normalizedInput)
				) {
					return Promise.reject(
						new Error(`Hook workflow key ${key} was already used for another workflow or input`),
					);
				}
				return existingCall.promise as Promise<RunOutcome<R>>;
			}
			const childKey = JSON.stringify([extension, key]);
			const run = (async (): Promise<RunOutcome<R>> => {
				let child: ChildRunHandle<R> | undefined;
				try {
					child = await startChild<I, R>(childKey, {
						...options,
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
								report(cleanup, { kind: "run_error", runId: api.runId, conversationId: api.conversationId });
						}
					}
					throw error;
				}
			})();
			run.catch(() => {});
			workflowCalls.set(key, {
				workflow: options.workflow,
				version: options.version,
				input: normalizedInput,
				concurrencyKey: options.concurrencyKey,
				promise: run,
			});
			return run;
		},
	});
	return wrapped as HookApi;
}
