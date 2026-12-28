import { copyJson, isRecord, type JsonObject, type JsonValue } from "@tome/spine/json";

export const needsCallIdentity = Symbol("tome.tool.needsCallIdentity");
export const CALL_IDENTITY = "tome.call.identity";

export function callMemoKey(prefix: string, runId: string, stepKey: string, key: string) {
	return `${prefix}-v3:${JSON.stringify([runId, stepKey, key])}`;
}

export function toolMemoKey(runId: string, stepKey: string, key: string) {
	return callMemoKey("tool-memo", runId, stepKey, key);
}

export function copyArguments(input: unknown, omitUndefinedProperties = false): JsonObject {
	const value = copyJson(input, { omitUndefinedProperties });
	if (value === null || typeof value !== "object" || Array.isArray(value))
		throw new TypeError("Tool arguments must be a JSON object");
	return value;
}

export type WakeData<T> =
	| { readonly kind: "signal"; readonly signal: string; readonly key: string; readonly value: T }
	| { readonly kind: "timeout" }
	| {
			readonly kind: "children";
			readonly outcomes: readonly {
				readonly runId: string;
				readonly status: string;
				readonly value?: T;
				readonly error?: string;
			}[];
	  };

/** Reason a suspended tool resumed. */
export type ToolWake = WakeData<JsonValue>;

// A resumed run can read a journal written by another host. Detach the payload
// before giving an extension access to it, as we do for tool arguments.
export function copyToolWake(input: unknown): ToolWake {
	const wake = copyJson(input);
	if (!isWake(wake)) throw new TypeError("Invalid tool wake");
	return wake;
}

function isWake(wake: JsonValue): wake is JsonValue & ToolWake {
	if (!isRecord(wake)) return false;
	switch (wake.kind) {
		case "signal":
			return typeof wake.signal === "string" && typeof wake.key === "string" && Object.hasOwn(wake, "value");
		case "children":
			return (
				Array.isArray(wake.outcomes) &&
				wake.outcomes.every(
					(row: unknown) =>
						isRecord(row) &&
						typeof row.runId === "string" &&
						typeof row.status === "string" &&
						(row.error === undefined || typeof row.error === "string"),
				)
			);
		case "timeout":
			return true;
		default:
			return false;
	}
}
