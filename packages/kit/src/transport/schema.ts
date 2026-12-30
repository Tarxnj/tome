import { Type, type Static, type TSchema, type TOptional } from "typebox";
import { Check, Errors, Pointer } from "typebox/value";
import { copyJson, isRecord } from "../json.ts";
import { readMembers } from "./schema-members.ts";

const unmatchedUnion = Symbol("unmatched union");

function normalize(schema: TSchema, input: unknown): unknown {
	const value = input === undefined && "default" in schema ? structuredClone(schema.default) : input;
	if (Type.IsString(schema) && "trim" in schema && schema.trim === true && typeof value === "string")
		return value.trim();
	if (Type.IsUnion(schema)) {
		for (const branch of schema.anyOf) {
			if (
				Type.IsObject(branch) &&
				isRecord(value) &&
				Type.IsLiteral(branch.properties.type) &&
				branch.properties.type.const !== value.type
			)
				continue;
			const candidate = normalize(branch, value);
			if (Check(branch, candidate)) return candidate;
		}
		return unmatchedUnion;
	}
	return readMembers(schema, value, normalize) ?? value;
}

type SchemaResult<Value> = { success: true; data: Value } | { success: false; data?: never; error: Error };

export function trySchema<S extends TSchema>(schema: TOptional<S>, input: unknown): SchemaResult<Static<S> | undefined>;
export function trySchema<S extends TSchema>(schema: S, input: unknown): SchemaResult<Static<S>>;
export function trySchema(schema: TSchema, input: unknown): SchemaResult<unknown> {
	if (Type.IsOptional(schema) && input === undefined && !("default" in schema))
		return { success: true, data: undefined };
	const data = normalize(schema, input);
	if (Check(schema, data)) return { success: true, data };
	const first = Errors(schema, data)[0];
	const path = first?.instancePath.slice(1).replaceAll("/", ".") || "input";
	const field = first?.keyword === "pattern" ? Pointer.Get(schema, first.schemaPath.slice(1)) : undefined;
	const message = isRecord(field) && typeof field.errorMessage === "string" ? field.errorMessage : first?.message;
	return { success: false, error: new Error(`${path}: ${message ?? "Invalid value."}`) };
}

export function readSchema<S extends TSchema>(schema: TOptional<S>, input: unknown): Static<S> | undefined;
export function readSchema<S extends TSchema>(schema: S, input: unknown): Static<S>;
export function readSchema(schema: TSchema, input: unknown): unknown {
	const result = trySchema(schema, input);
	if (!result.success) throw result.error;
	return result.data;
}

/** Validate detached, finite JSON and discard absent optional properties. */
export function readJsonSchema<S extends TSchema>(schema: S, value: unknown): Static<S> {
	return readSchema(schema, copyJson(value, { omitUndefinedProperties: true }));
}
