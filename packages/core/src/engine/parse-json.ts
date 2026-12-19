/** A string-keyed object whose values can be represented in JSON. */
export type JsonObject = { [key: string]: JsonValue };
export type JsonValue = null | boolean | number | string | JsonValue[] | JsonObject;

/** Narrow an unknown value before inspecting fields. Values inside still need their own checks. */
export function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Decode strict JSON. A syntactically valid number can still overflow to infinity. */
export function parseJson(text: string): JsonValue;
export function parseJson(text: string, expected: "number"): number;
export function parseJson(text: string, expected: "string"): string;
export function parseJson(text: string, expected?: "number" | "string"): JsonValue {
	const value: unknown = JSON.parse(text);
	if (expected !== undefined && typeof value !== expected) throw new TypeError(`Expected a JSON ${expected}`);
	if (!isFiniteTree(value)) throw new TypeError("Expected finite JSON values");
	return value;
}

// Only for fresh JSON.parse results. The parser guarantees plain data and dense, acyclic arrays.
function isFiniteTree(value: unknown): value is JsonValue {
	if (value === null || typeof value === "string" || typeof value === "boolean") return true;
	if (typeof value === "number") return Number.isFinite(value);
	if (Array.isArray(value)) return value.every(isFiniteTree);
	if (!isRecord(value)) return false;
	for (const key in value) if (Object.hasOwn(value, key) && !isFiniteTree(value[key])) return false;
	return true;
}
