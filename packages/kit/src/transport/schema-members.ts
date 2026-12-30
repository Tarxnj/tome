import { Type, type TSchema } from "typebox";
import { isRecord } from "../json.ts";

type Read = (field: TSchema, item: unknown) => unknown;

export function readMembers(schema: TSchema, value: unknown, read: Read, checkExtra?: (item: unknown) => unknown) {
	const undeclared = checkExtra ?? ((item: unknown) => item);
	if (Array.isArray(value)) {
		if (Type.IsArray(schema)) return value.map((item) => read(schema.items, item));
		if (Type.IsTuple(schema)) return value.map((item, index) => read(schema.items?.[index] ?? Type.Unknown(), item));
		return;
	}
	if (!isRecord(value) || value instanceof Uint8Array) return;
	if (Type.IsRecord(schema)) {
		const [field] = Object.entries(schema.patternProperties);
		if (!field) return;
		const [pattern, entry] = field;
		const keys = new RegExp(pattern);
		const extra = "additionalProperties" in schema ? schema.additionalProperties : undefined;
		return Object.fromEntries(
			Object.entries(value)
				.filter(([key]) => key !== "__proto__")
				.map(([key, item]) => {
					const child = keys.test(key) ? entry : extra;
					return [key, isRecord(child) ? read(child, item) : undeclared(item)];
				}),
		);
	}
	const shapes = Type.IsObject(schema)
		? [schema]
		: Type.IsIntersect(schema) && schema.allOf.every(Type.IsObject)
			? schema.allOf
			: undefined;
	if (!shapes) return;
	// A saved record can use its serialized order as part of its revision.
	const extra = shapes.find((shape) => "additionalProperties" in shape);
	const fields = new Map<string, unknown>(extra && Object.entries(value));
	for (const shape of shapes) {
		for (const [key, field] of Object.entries(shape.properties)) {
			if (Object.hasOwn(value, key)) fields.set(key, read(field, value[key]));
			else if ("default" in field) fields.set(key, read(field, structuredClone(field.default)));
		}
	}
	const rule = extra?.additionalProperties;
	if (isRecord(rule) || checkExtra) {
		for (const [key, item] of extra ? fields : Object.entries(value)) {
			if (shapes.some((shape) => Object.hasOwn(shape.properties, key))) continue;
			const next = isRecord(rule) ? read(rule, item) : undeclared(item);
			if (extra) fields.set(key, next);
		}
	}
	return Object.fromEntries(fields);
}
