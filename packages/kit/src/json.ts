import { traverse, plainPrototype } from "./json-tree.ts";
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

/** Encode strict JSON without invoking getters, toJSON or recursive container serialization. */
export function stringifyJson(value: unknown): string {
	return traverse(value, "encode");
}

// Only for fresh JSON.parse results. The parser guarantees plain data and dense, acyclic arrays.
function isFiniteTree(value: unknown): value is JsonValue {
	const stack = [value];
	while (stack.length) {
		const item = stack.pop();
		if (typeof item === "number" && !Number.isFinite(item)) return false;
		if (Array.isArray(item)) {
			for (const child of item) stack.push(child);
		} else if (isRecord(item)) {
			for (const key of Object.keys(item)) stack.push(item[key]);
		}
	}
	return true;
}

export type JsonRepresentation<T> = unknown extends T
	? JsonValue
	: T extends null | boolean | number | string
		? T
		: T extends readonly (infer Item)[]
			? JsonRepresentation<Item>[]
			: T extends object
				? { [Key in keyof T]: JsonRepresentation<T[Key]> }
				: never;

export type CopyJsonOptions = { readonly omitUndefinedProperties?: boolean };
export function copyJson(value: unknown, options?: CopyJsonOptions): JsonValue {
	return traverse(value, "copy", options?.omitUndefinedProperties);
}

/** Encode a stable identity for a JSON record. Sort object keys recursively and preserve array order. */
export function stringifyOrderedJson(value: unknown, options?: CopyJsonOptions): string {
	return JSON.stringify(traverse(value, "ordered", options?.omitUndefinedProperties));
}

/** Detach a typed JSON record before storing it, dropping absent optional fields.
 * The caller supplies the record type. Use copyJson and a decoder for untrusted input.
 */
export function cloneJson<T>(value: T): T {
	return copyJson(value, { omitUndefinedProperties: true }) as T;
}

export function isJsonValue(value: unknown): value is JsonValue {
	try {
		traverse(value, "check");
		return true;
	} catch {
		return false;
	}
}

/** Compare own enumerable fields without depending on object insertion order. */
export function jsonEqual(left: unknown, right: unknown): boolean {
	interface Frame {
		left: object;
		right: object;
		parent: Frame | undefined;
	}
	const active = new Set<object>();
	let parent: Frame | undefined;
	const queue: Frame[] = [];
	function compare(a: unknown, b: unknown) {
		if (a === b) return true;
		if (a === null || b === null || typeof a !== "object" || typeof b !== "object" || active.has(a)) return false;
		queue.push({ left: a, right: b, parent });
		return true;
	}
	if (!compare(left, right)) return false;
	for (let pair = queue.pop(); pair; pair = queue.pop()) {
		// Returning to a sibling retires only the ancestors we have left.
		while (parent && parent !== pair.parent) {
			active.delete(parent.left);
			parent = parent.parent;
		}
		const a = pair.left,
			b = pair.right;
		active.add(a);
		parent = pair;
		if (Array.isArray(a) || Array.isArray(b)) {
			if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
			for (let i = 0; i < a.length; i++) {
				if (i in a !== i in b || !compare(a[i], b[i])) return false;
			}
		} else {
			if (!plainPrototype(Object.getPrototypeOf(a)) || !plainPrototype(Object.getPrototypeOf(b))) return false;
			const keys = Object.keys(a);
			if (keys.length !== Object.keys(b).length) return false;
			for (const key of keys) {
				if (
					!Object.prototype.propertyIsEnumerable.call(b, key) ||
					!compare(Reflect.get(a, key), Reflect.get(b, key))
				)
					return false;
			}
		}
	}
	return true;
}
