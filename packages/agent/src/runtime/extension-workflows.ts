import type { ChildRunOptions, EngineJsonValue, RunOutcome } from "@tome/core/engine";
import { copyJson, jsonEqual, type JsonValue } from "@tome/spine/json";
import { customWorkflowName } from "./workflow-registration.ts";

export type WorkflowRequest<I extends EngineJsonValue> = Pick<
	ChildRunOptions<I>,
	"workflow" | "version" | "input" | "concurrencyKey"
>;

export function createWorkflowLauncher(
	signal: AbortSignal,
	start: <R extends EngineJsonValue>(key: string, request: WorkflowRequest<JsonValue>) => Promise<RunOutcome<R>>,
	ensureOpen?: () => void,
) {
	const requests = new Map<string, { request: WorkflowRequest<JsonValue>; promise: Promise<RunOutcome> }>();
	return function runWorkflow<I extends EngineJsonValue, R extends EngineJsonValue = EngineJsonValue>(
		key: string,
		options: WorkflowRequest<I>,
	): Promise<RunOutcome<R>> {
		try {
			ensureOpen?.();
			signal.throwIfAborted();
			const { version, concurrencyKey } = options;
			const request = {
				workflow: customWorkflowName(options.workflow, concurrencyKey),
				input: copyJson(options.input, { omitUndefinedProperties: true }),
				...(version === undefined ? {} : { version }),
				...(concurrencyKey === undefined ? {} : { concurrencyKey }),
			};
			const previous = requests.get(key);
			if (previous) {
				if (!jsonEqual(previous.request, request))
					throw new Error(`Workflow key ${key} was already used for another workflow or input`);
				return previous.promise as Promise<RunOutcome<R>>;
			}
			const pending = Promise.withResolvers<RunOutcome<R>>();
			requests.set(key, { request, promise: pending.promise });
			try {
				start<R>(key, request).then(pending.resolve, pending.reject);
			} catch (error) {
				pending.reject(error);
			}
			pending.promise.catch(() => undefined);
			return pending.promise;
		} catch (error) {
			return Promise.reject(error);
		}
	};
}
