import { type JsonValue, isJsonValue } from "@tome/core/json";
import { Type, type Static } from "typebox";
import * as Schema from "typebox/schema";

export const resultSchema = Type.Optional(
	Type.Union([Type.Boolean(), Type.Record(Type.String(), Type.Unknown())], {
		description: "JSON Schema for a required reply. Wait for the helper.",
	}),
);
export const repair = Type.Optional(
	Type.Boolean({ description: "Allow one extra model reply to correct invalid JSON, without tools." }),
);
export type Requirement = {
	repair?: boolean;
	resultSchema?: Static<typeof resultSchema>;
	resultFields?: Record<string, "string" | "boolean" | "number">;
	wait?: boolean;
};

export function reviewOf({ resultSchema, resultFields, repair }: Requirement): Requirement | undefined {
	if (!repair) return;
	if (resultSchema !== undefined) return { resultSchema };
	if (!resultFields) throw new Error("A repair requires a structured reply.");
	return { resultFields };
}
export function assignment(text: string, { resultSchema: schema, resultFields: fields, wait }: Requirement) {
	if (schema === undefined && !fields) return text.trim();
	if (wait === false) throw new Error("Structured answers require waiting.");
	if (fields && schema !== undefined) throw new Error("Select resultFields or resultSchema.");
	if (schema !== undefined) {
		const encoded = JSON.stringify(schema);
		if (encoded.length > 16000 || !Schema.Check(Schema.Meta["https://json-schema.org/draft/2020-12/schema"], schema))
			throw new Error("Provide a valid JSON Schema of up to 16000 characters.");
		return `${text.trim()}\nReply with JSON only, matching this JSON Schema: ${encoded}`;
	}
	return `${text.trim()}\nReply with a JSON object only. Required field types: ${JSON.stringify(fields)}`;
}

export function answer(text: string, { resultSchema: schema, resultFields: fields }: Requirement): JsonValue {
	const value: unknown = JSON.parse(text);
	if (!isJsonValue(value)) throw new Error("Expected a JSON answer.");
	if (schema !== undefined) {
		if (!Schema.Check(schema, value)) throw new Error("Helper reply does not match resultSchema.");
		return value;
	}
	if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected a structured answer.");
	const result: Record<string, JsonValue> = {};
	for (const [key, type] of Object.entries(fields ?? {})) {
		const field = value[key];
		if (!Object.hasOwn(value, key) || field === undefined || typeof field !== type)
			throw new Error(`Invalid answer field: ${key}`);
		result[key] = field;
	}
	return result;
}
