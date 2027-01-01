import { Type } from "typebox";
import { Value } from "typebox/value";
import { isRecord } from "./is-record.ts";
import {
	checkSubschema,
	patternExpression,
	resolve,
	type PreparedSchema,
	type Schema,
	type SchemaNode,
} from "./input-schema.ts";

const conversions = new Map<string, object>([
	["string", Type.String()],
	["number", Type.Number()],
	["integer", Type.Integer()],
	["boolean", Type.Boolean()],
	["bigint", Type.BigInt()],
	["undefined", Type.Undefined()],
	["null", Type.Null()],
	["array", Type.Array(Type.Unknown())],
]);
function matches(value: unknown, type: string): boolean {
	switch (type) {
		case "number":
			return typeof value === "number";
		case "integer":
			return typeof value === "number" && Number.isInteger(value);
		case "boolean":
			return typeof value === "boolean";
		case "string":
			return typeof value === "string";
		case "null":
			return value === null;
		case "array":
			return Array.isArray(value);
		case "object":
			return typeof value === "object" && value !== null && !Array.isArray(value);
		default:
			return false;
	}
}
function primitive(value: unknown, type: string): unknown {
	if (type === "string")
		return value === null ? "" : typeof value === "number" || typeof value === "boolean" ? String(value) : value;
	if (type === "null") return value === "" || value === 0 || value === false ? null : value;
	if (type === "boolean") {
		if (value === null || value === 0 || value === "false") return false;
		if (value === 1 || value === "true") return true;
		return value;
	}
	if (type === "number" || type === "integer") {
		if (value === null) return 0;
		if (typeof value === "boolean") return Number(value);
		if (typeof value === "string" && value.trim()) {
			const parsed = Number(value);
			if (type === "integer" ? Number.isInteger(parsed) : Number.isFinite(parsed)) return parsed;
		}
	}
	return value;
}
type Transform = (value: unknown, schema: Schema) => unknown;
function arrayMembers(value: unknown[], schema: SchemaNode, transform: Transform): unknown[] {
	let result = value;
	for (let index = 0; index < value.length; index++) {
		const item = Array.isArray(schema.items)
			? (schema.items[index] ?? (typeof schema.additionalItems === "object" ? schema.additionalItems : undefined))
			: (schema.prefixItems?.[index] ?? schema.items);
		if (item && typeof item === "object") {
			const next = transform(value[index], item);
			if (!Object.is(next, result[index])) {
				if (result === value) result = value.slice();
				result[index] = next;
			}
		}
	}
	return result;
}
function objectMembers(value: unknown, schema: SchemaNode, transform: Transform): unknown {
	if (!isRecord(value)) return value;
	let object = value;
	const set = (key: string, next: unknown) => {
		if (Object.is(object[key], next)) return;
		if (object === value) object = Object.assign(Object.create(Object.getPrototypeOf(object)), object);
		Object.defineProperty(object, key, { value: next, enumerable: true, writable: true, configurable: true });
	};
	for (const [key, property] of Object.entries(schema.properties ?? {}))
		if (Object.hasOwn(object, key) && object[key] !== undefined) set(key, transform(object[key], property));
	const patterns = Object.entries(schema.patternProperties ?? {}).map(
		([pattern, property]) => [patternExpression(pattern), property] as const,
	);
	if (patterns.length || typeof schema.additionalProperties === "object")
		for (const key of Object.keys(object)) {
			if (object[key] === undefined) continue;
			let matched = Object.hasOwn(schema.properties ?? {}, key);
			for (const [pattern, property] of patterns)
				if (pattern.test(key)) {
					matched = true;
					set(key, transform(object[key], property));
				}
			if (!matched && schema.additionalProperties && typeof schema.additionalProperties === "object")
				set(key, transform(object[key], schema.additionalProperties));
		}
	return object;
}
function literal(value: unknown, expected: unknown): unknown {
	const target = conversions.get(typeof expected);
	if (!target) return value;
	const next = Value.Convert(target, value);
	return next === expected ? next : value;
}
type Conversion = { state: "active" } | { state: "complete"; value: unknown };
interface ConversionContext {
	values: Map<Schema, Map<unknown, Conversion>>;
	cycles: number;
}
function transformValues(
	value: unknown,
	schema: Schema,
	root: PreparedSchema,
	step: typeof convertNode,
	context: ConversionContext = { values: new Map(), cycles: 0 },
): unknown {
	if (typeof schema === "boolean") return value;
	let values = context.values.get(schema);
	if (!values) {
		values = new Map();
		context.values.set(schema, values);
	}
	const previous = values.get(value);
	if (previous?.state === "complete") return previous.value;
	if (previous?.state === "active") {
		context.cycles++;
		return value;
	}
	values.set(value, { state: "active" });
	const cycles = context.cycles;
	try {
		const result = step(value, schema, root, (input, target) => transformValues(input, target, root, step, context));
		// A result reached through an active cycle depends on that call stack and must not enter the cache.
		if (context.cycles === cycles) values.set(value, { state: "complete", value: result });
		return result;
	} finally {
		if (values.get(value)?.state === "active") values.delete(value);
	}
}
function convertNode(value: unknown, schema: SchemaNode, root: PreparedSchema, visit: Transform): unknown {
	if (typeof schema.$ref === "string") {
		const target = resolve(schema, root);
		return target === schema ? value : visit(value, target);
	}
	if (Object.hasOwn(schema, "const")) return literal(value, schema.const);
	if (Array.isArray(schema.enum)) {
		if (schema.enum.includes(value)) return value;
		for (const member of schema.enum) {
			const next = literal(value, member);
			if (next === member && checkSubschema(next, schema, root)) return next;
		}
		return value;
	}
	const branches = schema.anyOf ?? schema.oneOf;
	if (Array.isArray(branches)) {
		if (branches.some((branch) => checkSubschema(value, branch, root))) return objectMembers(value, schema, visit);
		for (const branch of branches) {
			const next = objectMembers(visit(value, branch), schema, visit);
			if (checkSubschema(next, schema, root)) return next;
		}
		return objectMembers(value, schema, visit);
	}
	if (Array.isArray(schema.allOf)) {
		for (const branch of schema.allOf) value = visit(value, branch);
		return objectMembers(value, schema, visit);
	}
	const type =
		schema.type ??
		(schema.properties || schema.patternProperties
			? "object"
			: schema.items !== undefined || schema.prefixItems
				? "array"
				: undefined);
	if (type === "object") return objectMembers(value, schema, visit);
	if (type === "array") {
		if (Array.isArray(value)) return arrayMembers(value, schema, visit);
		if (schema.prefixItems || Array.isArray(schema.items)) return value;
		return [schema.items && typeof schema.items === "object" ? visit(value, schema.items) : value];
	}
	const target = typeof type === "string" ? conversions.get(type) : undefined;
	return target ? Value.Convert(target, value) : value;
}
function coerceNode(value: unknown, schema: SchemaNode, root: PreparedSchema, visit: Transform): unknown {
	let nextValue = value;
	const target = root.links.get(schema)?.target;
	if (target !== undefined) nextValue = visit(nextValue, target);
	if (Array.isArray(schema.allOf)) for (const branch of schema.allOf) nextValue = visit(nextValue, branch);
	for (const branches of [schema.anyOf, schema.oneOf]) {
		if (!Array.isArray(branches) || branches.some((branch) => checkSubschema(nextValue, branch, root))) continue;
		for (const branch of branches) {
			const next = visit(nextValue, branch);
			if (checkSubschema(next, branch, root)) {
				nextValue = next;
				break;
			}
		}
	}
	const types = typeof schema.type === "string" ? [schema.type] : (schema.type ?? []);
	if (!(types.length > 1 && types.some((type) => matches(nextValue, type))))
		for (const type of types) {
			const next = primitive(nextValue, type);
			if (next !== nextValue) {
				nextValue = next;
				break;
			}
		}
	if (types.includes("array") && Array.isArray(nextValue)) nextValue = arrayMembers(nextValue, schema, visit);
	else if (types.includes("object")) nextValue = objectMembers(nextValue, schema, visit);
	return nextValue;
}
function omitOptionalNulls(value: unknown, schema: Schema, root: PreparedSchema): unknown {
	if (!schema || typeof schema !== "object") return value;
	const visit: Transform = (input, target) => omitOptionalNulls(input, target, root);
	if (Array.isArray(value)) return arrayMembers(value, schema, visit);
	if (!isRecord(value)) return value;
	const object = value;
	for (const [key, property] of Object.entries(schema.properties ?? {}))
		if (
			Object.hasOwn(object, key) &&
			object[key] === null &&
			!schema.required?.includes(key) &&
			(typeof property !== "object" || typeof property.$ref !== "string") &&
			checkSubschema(null, property, root) === false
		)
			delete object[key];
	return objectMembers(value, schema, visit);
}

export function coerceInput(value: unknown, root: PreparedSchema) {
	const { schema } = root;
	const converted = transformValues(omitOptionalNulls(value, schema, root), schema, root, convertNode);
	return transformValues(converted, schema, root, coerceNode);
}
