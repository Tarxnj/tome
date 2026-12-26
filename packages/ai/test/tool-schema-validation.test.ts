import { expect, it } from "vitest";
import { getJsonSchemaToolParameters, makeStrictJsonSchema } from "../src/api/shared/constrained-sampling.ts";
import type { Tool } from "../src/types.ts";
import { StreamingJsonParser } from "../src/utils/streaming-json.ts";
import { validateToolArguments } from "../src/utils/tool-validation.ts";

it("withdraws an invalid partial scalar", () => {
	const parser = new StreamingJsonParser();
	parser.append('{"ok": tru');
	expect(parser.snapshot()).toEqual({ ok: true });
	parser.append(", ");
	expect(parser.snapshot()).toEqual({});
});

it("coerces a referenced field", () => {
	const refTool = {
		name: "count",
		description: "Count",
		parameters: {
			$defs: { NullableInt: { type: ["integer", "null"] } },
			type: "object",
			properties: { count: { $ref: "#/$defs/NullableInt" } },
		},
	} as unknown as Tool;
	expect(
		validateToolArguments(refTool, { type: "toolCall", id: "1", name: "count", arguments: { count: "42" } }),
	).toEqual({
		count: 42,
	});
});

it("rejects unsupported strict schemas", () => {
	expect(() =>
		makeStrictJsonSchema({
			type: "object",
			properties: { meta: { type: ["object", "null"] } },
		}),
	).toThrow();
	expect(() =>
		makeStrictJsonSchema({
			type: "object",
			properties: { list: { type: "array" } },
		}),
	).toThrow();
});

it("preserves property names that look like keywords and follows reference siblings", () => {
	const schemaTool: Tool = {
		name: "schema_edge",
		description: "edge",
		parameters: {
			type: "object",
			$defs: {
				Choice: { type: "string" },
				Base: { type: "object", properties: { label: { type: "string" } } },
			},
			properties: {
				enum: { $ref: "#/$defs/Choice" },
				const: { $ref: "#/$defs/Choice" },
				extended: {
					$ref: "#/$defs/Base",
					type: "object",
					properties: { count: { type: "number" } },
				},
			},
			required: ["enum", "const", "extended"],
		},
	};
	expect(
		validateToolArguments(schemaTool, {
			type: "toolCall",
			id: "t1",
			name: "schema_edge",
			arguments: { enum: "a", const: "b", extended: { label: "x", count: "42" } },
		}),
	).toEqual({ enum: "a", const: "b", extended: { label: "x", count: 42 } });
});

it("rejects a positional schema list before sending a provider request", () => {
	const tool: Tool = { name: "local", description: "", parameters: [] };
	expect(() => getJsonSchemaToolParameters(tool, false)).toThrow(/local.*schema object/);
});
