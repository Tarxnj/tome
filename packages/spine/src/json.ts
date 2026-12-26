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
const descriptor: PropertyDescriptor = { value: undefined, enumerable: true, writable: true, configurable: true };

export function copyJson(value: unknown, options?: CopyJsonOptions): JsonValue {
	return copy(value, undefined, options?.omitUndefinedProperties === true);
}

/** Detach a typed JSON record before storing it, dropping absent optional fields.
 * The caller supplies the record type. Use copyJson and a decoder for untrusted input.
 */
export function cloneJson<T>(value: T): T {
	return copyJson(value, { omitUndefinedProperties: true }) as T;
}

export function isJsonValue(value: unknown): value is JsonValue {
	return check(value, new Set());
}

export function jsonEqual(left: unknown, right: unknown): boolean {
	if (left === right) return true;
	if (left === null || right === null || typeof left !== "object" || typeof right !== "object") return false;
	if (Array.isArray(left) || Array.isArray(right)) {
		if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
		for (let i = 0; i < left.length; i++) {
			if (i in left !== i in right || !jsonEqual(left[i], right[i])) return false;
		}
		return true;
	}
	const leftProto: object | null = Object.getPrototypeOf(left);
	const rightProto: object | null = Object.getPrototypeOf(right);
	if (
		(leftProto !== Object.prototype && leftProto !== null) ||
		(rightProto !== Object.prototype && rightProto !== null)
	)
		return false;
	const keys = Object.keys(left);
	return (
		keys.length === Object.keys(right).length &&
		keys.every(
			(key) =>
				Object.prototype.propertyIsEnumerable.call(right, key) &&
				jsonEqual(Reflect.get(left, key), Reflect.get(right, key)),
		)
	);
}

function define(target: object, key: PropertyKey, value: JsonValue): void {
	descriptor.value = value;
	Object.defineProperty(target, key, descriptor);
	descriptor.value = undefined;
}

function copy(value: unknown, parents: Set<object> | undefined, omitUndefined: boolean): JsonValue {
	if (value === null || typeof value === "boolean" || typeof value === "string") return value;
	if (typeof value === "number") {
		if (Number.isFinite(value)) return value;
		throw new TypeError("Value contains a non-finite number and is not strict JSON");
	}
	if (typeof value !== "object") {
		throw new TypeError(`Value contains a non-JSON ${typeof value}; expected strict JSON`);
	}
	parents ??= new Set();
	if (parents.has(value)) throw new TypeError("Value contains cycles and is not strict JSON");
	parents.add(value);
	try {
		if (Array.isArray(value)) {
			if (Object.getPrototypeOf(value) !== Array.prototype || Reflect.ownKeys(value).length !== value.length + 1) {
				throw new TypeError("Value must contain strict JSON dense plain arrays");
			}
			const result = new Array<JsonValue>(value.length);
			for (let i = 0; i < value.length; i++) {
				const property = Object.getOwnPropertyDescriptor(value, i);
				if (property === undefined || !property.enumerable || !("value" in property)) {
					throw new TypeError("Value must contain strict JSON enumerable indexed data properties");
				}
				define(result, String(i), copy(property.value, parents, omitUndefined));
			}
			return result;
		}
		const prototype: object | null = Object.getPrototypeOf(value);
		if (prototype !== Object.prototype && prototype !== null) {
			throw new TypeError("Value must contain strict JSON plain objects or arrays");
		}
		const result: Record<string, JsonValue> = Object.create(prototype);
		for (const key of Reflect.ownKeys(value)) {
			if (typeof key === "symbol") throw new TypeError("Value contains a symbol key and is not strict JSON");
			const property = Object.getOwnPropertyDescriptor(value, key);
			if (!property?.enumerable || !("value" in property)) {
				throw new TypeError("Value must contain strict JSON enumerable data properties");
			}
			if (property.value === undefined && omitUndefined) continue;
			define(result, key, copy(property.value, parents, omitUndefined));
		}
		return result;
	} finally {
		parents.delete(value);
	}
}

function check(value: unknown, parents: Set<object>): boolean {
	if (value === null || typeof value === "string" || typeof value === "boolean") return true;
	if (typeof value === "number") return Number.isFinite(value);
	if (Array.isArray(value)) {
		if (Object.getPrototypeOf(value) !== Array.prototype) return false;
		const keys = Reflect.ownKeys(value);
		if (keys.length !== value.length + 1 || keys.some((key) => typeof key !== "string")) return false;
		if (parents.has(value)) return false;
		parents.add(value);
		try {
			for (let i = 0; i < value.length; i++) {
				const property = Object.getOwnPropertyDescriptor(value, String(i));
				if (
					property === undefined ||
					!property.enumerable ||
					!("value" in property) ||
					!check(property.value, parents)
				)
					return false;
			}
			return true;
		} finally {
			parents.delete(value);
		}
	}
	if (typeof value !== "object" || value === null) return false;
	const prototype: object | null = Object.getPrototypeOf(value);
	if (prototype !== Object.prototype && prototype !== null) return false;
	if (Reflect.ownKeys(value).some((key) => typeof key !== "string")) return false;
	if (parents.has(value)) return false;
	parents.add(value);
	try {
		for (const property of Object.values(Object.getOwnPropertyDescriptors(value))) {
			if (!property?.enumerable || !("value" in property) || !check(property.value, parents)) return false;
		}
		return true;
	} finally {
		parents.delete(value);
	}
}
