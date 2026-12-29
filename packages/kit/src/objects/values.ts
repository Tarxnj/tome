import { Type, type Static, type TSchema, type TUnsafe } from "typebox";
import { Check } from "typebox/value";
import { copyJson, isRecord, parseJson, type JsonValue } from "../json.ts";
import { readJsonSchema } from "../transport/schema.ts";

const byteKey = "tome.bytes";
const defaultLimit = 4 * 1024 * 1024;
const depthLimit = 128;

/** A byte leaf in an object method input or result. Only the selected bytes of a view are sent. */
export function bytes({ minBytes = 0, maxBytes = defaultLimit } = {}): TUnsafe<Uint8Array> {
	if (!Number.isSafeInteger(minBytes) || !Number.isSafeInteger(maxBytes) || minBytes < 0 || maxBytes < minBytes)
		throw new RangeError("Invalid byte limits.");
	return Type.Unsafe<Uint8Array>({ [byteKey]: { minBytes, maxBytes } });
}

function isBytes(schema: object): schema is TUnsafe<Uint8Array> & {
	readonly [byteKey]: { readonly minBytes: number; readonly maxBytes: number };
} {
	return (
		isRecord(schema) &&
		isRecord(schema[byteKey]) &&
		typeof schema[byteKey].minBytes === "number" &&
		typeof schema[byteKey].maxBytes === "number"
	);
}

const schemas = new WeakMap<TSchema, boolean>();
export function hasBytes(schema: TSchema): boolean {
	const cached = schemas.get(schema);
	if (cached !== undefined) return cached;
	const pending: unknown[] = [schema];
	const visited = new Set<object>();
	while (pending.length) {
		const current = pending.pop();
		if (!current || typeof current !== "object" || visited.has(current)) continue;
		if (isBytes(current)) {
			schemas.set(schema, true);
			return true;
		}
		visited.add(current);
		for (const child of Object.values(current)) pending.push(child);
	}
	schemas.set(schema, false);
	return false;
}

type Path = (string | number)[];
type Segment = { path: Path; bytes: Uint8Array<ArrayBuffer> };

function isPath(value: unknown): value is Path {
	return (
		Array.isArray(value) &&
		value.length <= depthLimit &&
		value.every(
			(part) => typeof part === "string" || (typeof part === "number" && Number.isSafeInteger(part) && part >= 0),
		)
	);
}

function capture(value: unknown, maxBytes: number) {
	let used = 0;
	const active = new Set<object>();
	const segments: Segment[] = [];
	function walk(value: unknown, path: Path): JsonValue {
		if (path.length > depthLimit) throw new TypeError("Object value is too deeply nested.");
		if (value instanceof Uint8Array) {
			used += value.byteLength;
			if (used > maxBytes || segments.length >= 1024) throw new RangeError("Object byte limit exceeded.");
			segments.push({ path, bytes: new Uint8Array(value) });
			return null;
		}
		if (value === null || typeof value === "string" || typeof value === "boolean") return value;
		if (typeof value === "number" && Number.isFinite(value)) return value;
		if (typeof value !== "object" || !value || active.has(value)) throw new TypeError("Invalid object value.");
		const prototype: unknown = Object.getPrototypeOf(value);
		if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null)
			throw new TypeError("Expected plain object data.");
		active.add(value);
		try {
			if (Array.isArray(value)) {
				const result: JsonValue[] = [];
				for (let i = 0; i < value.length; i++) {
					const item = Object.getOwnPropertyDescriptor(value, String(i));
					if (!item || !("value" in item)) throw new TypeError("Expected dense array data.");
					result.push(walk(item.value, [...path, i]));
				}
				return result;
			}
			const result: Record<string, JsonValue> = {};
			for (const name of Object.keys(value)) {
				const item = Object.getOwnPropertyDescriptor(value, name);
				if (!item || !("value" in item)) throw new TypeError("Expected plain data properties.");
				if (item.value === undefined) continue;
				Object.defineProperty(result, name, {
					value: walk(item.value, [...path, name]),
					enumerable: true,
					writable: true,
					configurable: true,
				});
			}
			return result;
		} finally {
			active.delete(value);
		}
	}
	return { value: walk(value, []), segments };
}

function restore(value: unknown, path: Path, bytes: Uint8Array): unknown {
	if (!path.length) {
		if (value !== null) throw new TypeError("Invalid byte position.");
		return bytes;
	}
	let parent = value;
	for (const [index, part] of path.entries()) {
		if (!isRecord(parent) && !Array.isArray(parent)) throw new TypeError("Invalid byte position.");
		if (Array.isArray(parent) ? typeof part !== "number" : typeof part !== "string")
			throw new TypeError("Invalid byte path.");
		if (!Object.hasOwn(parent, part)) throw new TypeError("Missing byte position.");
		if (index === path.length - 1) {
			const descriptor = Object.getOwnPropertyDescriptor(parent, part);
			if (!descriptor || descriptor.value !== null) throw new TypeError("Invalid byte position.");
			Object.defineProperty(parent, part, { value: bytes, enumerable: true, writable: true, configurable: true });
		} else parent = Reflect.get(parent, part);
	}
	return value;
}

/** Detach finite object data without invoking accessors. Binary leaves still require a declared byte schema. */
export function copyObjectValue(value: unknown, maxBytes = defaultLimit): unknown {
	const captured = capture(value, maxBytes);
	let result: unknown = captured.value;
	for (const segment of captured.segments) result = restore(result, segment.path, segment.bytes);
	return result;
}

/** Validate declared byte leaves and apply the same defaults and normalization as JSON schemas. */
export function checkedValue<S extends TSchema>(schema: S, input: unknown): Static<S> {
	if (!hasBytes(schema)) return readJsonSchema(schema, input);
	const detached = copyObjectValue(input);
	function prepare(schema: TSchema, value: unknown, depth: number): unknown {
		if (depth > depthLimit) throw new TypeError("Object schema is too deeply nested.");
		if (!hasBytes(schema)) return readJsonSchema(schema, value);
		if (isBytes(schema)) {
			if (
				!(value instanceof Uint8Array) ||
				value.byteLength < schema[byteKey].minBytes ||
				value.byteLength > schema[byteKey].maxBytes
			)
				throw new TypeError("Invalid object bytes.");
			return value;
		}
		if (value === undefined) return undefined;
		if (Type.IsUnion(schema)) {
			for (const branch of schema.anyOf) {
				let candidate: unknown;
				try {
					candidate = prepare(branch, value, depth + 1);
				} catch {
					continue;
				}
				if (Check(branch, candidate)) return candidate;
			}
			throw new TypeError("Invalid object value.");
		}
		if (Type.IsArray(schema) && Array.isArray(value))
			return value.map((item) => prepare(schema.items, item, depth + 1));
		if (Type.IsTuple(schema) && Array.isArray(value))
			return value.map((item, i) => prepare(schema.items?.[i] ?? Type.Unknown(), item, depth + 1));
		if (Type.IsRecord(schema) && isRecord(value) && !(value instanceof Uint8Array)) {
			const [field] = Object.entries(schema.patternProperties);
			if (!field) throw new TypeError("Missing record key pattern.");
			const [pattern, entry] = field;
			const keyPattern = new RegExp(pattern);
			const extra = "additionalProperties" in schema ? schema.additionalProperties : undefined;
			return Object.fromEntries(
				Object.entries(value)
					.filter(([key]) => key !== "__proto__")
					.map(([key, item]) => {
						const child = keyPattern.test(key) ? entry : extra;
						return [key, isRecord(child) ? prepare(child, item, depth + 1) : copyJson(item)];
					}),
			);
		}
		const shapes = Type.IsObject(schema)
			? [schema]
			: Type.IsIntersect(schema) && schema.allOf.every(Type.IsObject)
				? schema.allOf
				: undefined;
		if (shapes && isRecord(value) && !(value instanceof Uint8Array)) {
			const fields = new Map<string, unknown>();
			for (const shape of shapes) {
				for (const [key, field] of Object.entries(shape.properties)) {
					if (Object.hasOwn(value, key)) fields.set(key, prepare(field, value[key], depth + 1));
					else if ("default" in field) fields.set(key, prepare(field, structuredClone(field.default), depth + 1));
				}
			}
			const extra = shapes.find((shape) => "additionalProperties" in shape);
			for (const [key, item] of Object.entries(value)) {
				if (fields.has(key)) continue;
				const next =
					extra && "additionalProperties" in extra && isRecord(extra.additionalProperties)
						? prepare(extra.additionalProperties, item, depth + 1)
						: copyJson(item);
				if (extra) fields.set(key, next);
			}
			return Object.fromEntries(fields);
		}
		if (Type.IsIntersect(schema)) {
			for (const branch of schema.allOf) prepare(branch, value, depth + 1);
			return value;
		}
		return copyJson(value);
	}
	const result = prepare(schema, detached, 0);
	if (!Check(schema, result)) throw new TypeError("Invalid object value.");
	return result;
}

const magic = 0x746f6d31;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

/** Encode JSON metadata followed by exact byte segments in one ordered socket message. */
export function encodeObjectFrame(frame: object, maxBytes: number): string | Uint8Array<ArrayBuffer> {
	const captured = capture(frame, maxBytes);
	if (!captured.segments.length) {
		const text = JSON.stringify(captured.value);
		if (encoder.encode(text).byteLength > maxBytes) throw new RangeError("Object frame limit exceeded.");
		return text;
	}
	const header = encoder.encode(
		JSON.stringify({
			value: captured.value,
			segments: captured.segments.map(({ path, bytes }) => ({ path, size: bytes.byteLength })),
		}),
	);
	const length = 8 + header.byteLength + captured.segments.reduce((size, part) => size + part.bytes.byteLength, 0);
	if (length > maxBytes) throw new RangeError("Object frame limit exceeded.");
	const output = new Uint8Array(length);
	const words = new DataView(output.buffer);
	words.setUint32(0, magic);
	words.setUint32(4, header.byteLength);
	output.set(header, 8);
	let offset = 8 + header.byteLength;
	for (const segment of captured.segments) {
		output.set(segment.bytes, offset);
		offset += segment.bytes.byteLength;
	}
	return output;
}

export function decodeObjectFrame(data: unknown, maxBytes: number): unknown {
	if (typeof data === "string") {
		if (data.length > maxBytes || encoder.encode(data).byteLength > maxBytes)
			throw new RangeError("Object frame limit exceeded.");
		return parseJson(data);
	}
	const buffer =
		data instanceof ArrayBuffer
			? new Uint8Array(data)
			: ArrayBuffer.isView(data)
				? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
				: undefined;
	if (!buffer || buffer.byteLength < 8 || buffer.byteLength > maxBytes) throw new TypeError("Invalid binary frame.");
	const words = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
	const head = words.getUint32(4);
	if (words.getUint32(0) !== magic || head > buffer.byteLength - 8) throw new TypeError("Invalid binary header.");
	const metadata = parseJson(decoder.decode(buffer.subarray(8, 8 + head)));
	if (
		!isRecord(metadata) ||
		!Array.isArray(metadata.segments) ||
		!metadata.segments.length ||
		metadata.segments.length > 1024 ||
		!Object.hasOwn(metadata, "value")
	)
		throw new TypeError("Invalid binary metadata.");
	let value: unknown = metadata.value;
	let offset = 8 + head;
	for (const segment of metadata.segments) {
		if (
			!isRecord(segment) ||
			!isPath(segment.path) ||
			typeof segment.size !== "number" ||
			!Number.isSafeInteger(segment.size) ||
			segment.size < 0 ||
			segment.size > buffer.byteLength - offset
		)
			throw new TypeError("Invalid binary segment.");
		value = restore(value, segment.path, new Uint8Array(buffer.subarray(offset, offset + segment.size)));
		offset += segment.size;
	}
	if (offset !== buffer.byteLength) throw new TypeError("Unexpected binary data.");
	return value;
}
