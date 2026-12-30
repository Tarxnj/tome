import type { JsonObject, JsonValue } from "./json.ts";
export function plainPrototype(proto: object | null) {
	return proto === null || proto === Object.prototype;
}

type Container = JsonValue[] | JsonObject;
interface Cursor {
	source: object;
	target: Container | null;
	keys: Iterator<PropertyKey, unknown>;
	parent: Cursor | undefined;
	first: boolean;
}

function orderedKeys(keys: (string | symbol)[]) {
	if (keys.length < 2) return keys;
	const fields: Record<PropertyKey, null> = Object.create(null);
	for (const key of keys.sort()) fields[key] = null;
	return Reflect.ownKeys(fields);
}

// Checking, encoding, copying and freezing share one descriptor walk. Writable copies
// detach repeated children. Immutable views preserve sharing and optional fields.
export function traverse(value: unknown, mode: "check" | "copy", omitUndefined?: boolean): JsonValue;
export function traverse(value: unknown, mode: "encode" | "ordered", omitUndefined?: boolean): string;
export function traverse<T>(value: T, mode: "snapshot"): T;
export function traverse(
	value: unknown,
	mode: "check" | "copy" | "ordered" | "snapshot" | "encode",
	omitUndefined = false,
): unknown {
	const output: string[] | undefined = mode === "encode" || mode === "ordered" ? [] : undefined;
	const allocate = mode !== "check" && !output;
	const copies = mode === "snapshot" ? new Map<object, Container>() : undefined;
	let frame: Cursor | undefined;
	const parents = new Set<object>();
	function visit(item: unknown): JsonValue {
		if (item === null || typeof item === "boolean" || typeof item === "string" || typeof item === "number") {
			if (typeof item === "number" && !Number.isFinite(item))
				throw new TypeError("Value contains a non-finite number and is not strict JSON");
			output?.push(JSON.stringify(item));
			return item;
		}
		if (typeof item !== "object")
			throw new TypeError(`Value contains a non-JSON ${typeof item}; expected strict JSON`);
		if (parents.has(item)) throw new TypeError("Value contains cycles and is not strict JSON");
		const prior = copies?.get(item);
		if (prior) return prior;
		let keys: Iterator<PropertyKey, unknown>;
		let target: Container | null = null;
		if (Array.isArray(item)) {
			if (Object.getPrototypeOf(item) !== Array.prototype || Reflect.ownKeys(item).length !== item.length + 1)
				throw new TypeError("Value must contain strict JSON dense plain arrays");
			keys = Array.prototype.keys.call(item);
			output?.push("[");
			if (allocate) target = new Array<JsonValue>(item.length);
		} else {
			const proto: object | null = Object.getPrototypeOf(item);
			if (!plainPrototype(proto)) throw new TypeError("Value must contain strict JSON plain objects or arrays");
			const own = Reflect.ownKeys(item);
			keys = (mode === "ordered" ? orderedKeys(own) : own).values();
			output?.push("{");
			if (allocate) target = copies ? {} : Object.create(proto);
		}
		parents.add(item);
		frame = { source: item, target, keys, parent: frame, first: true };
		return target;
	}

	const result = visit(value);
	while (frame) {
		const { source, target, keys } = frame;
		const next = keys.next();
		if (next.done) {
			output?.push(Array.isArray(source) ? "]" : "}");
			if (copies && target) {
				Object.freeze(target);
				copies.set(source, target);
			}
			parents.delete(source);
			frame = frame.parent;
			continue;
		}
		const key = next.value;
		if (typeof key === "symbol") throw new TypeError("Value contains a symbol key and is not strict JSON");
		const property = Object.getOwnPropertyDescriptor(source, key);
		if (!property?.enumerable || !("value" in property))
			throw new TypeError(
				typeof key === "number"
					? "Value must contain strict JSON enumerable indexed data properties"
					: "Value must contain strict JSON enumerable data properties",
			);
		if (typeof key === "string" && property.value === undefined && omitUndefined) continue;
		if (output) {
			if (!frame.first) output.push(",");
			frame.first = false;
			if (typeof key === "string") output.push(JSON.stringify(key), ":");
		}
		const child =
			copies && typeof key === "string" && property.value === undefined ? undefined : visit(property.value);
		if (target)
			Object.defineProperty(target, key, { value: child, enumerable: true, writable: true, configurable: true });
	}
	return output ? output.join("") : result;
}

export function immutable<T>(value: T): T {
	return traverse(value, "snapshot");
}
