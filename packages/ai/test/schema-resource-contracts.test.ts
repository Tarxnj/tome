import { expect, test } from "vitest";
import type { Tool, ToolCall } from "../src/types.ts";
import { validateToolArguments } from "../src/utils/tool-validation.ts";

test("a named schema reports the failing field without changing the transcript", () => {
	const tool: Tool = {
		name: "count",
		description: "Read a positive count",
		parameters: {
			$id: "count-input",
			type: "object",
			properties: { count: { type: "integer", minimum: 1 } },
			required: ["count"],
		},
	};
	const call: ToolCall = { type: "toolCall", id: "count-1", name: "count", arguments: { count: "0" } };
	expect(() => validateToolArguments(tool, call)).toThrow(
		'Validation failed for tool "count":\n  - count: expected >= 1',
	);
	expect(call.arguments).toEqual({ count: "0" });
	expect(validateToolArguments(tool, { ...call, arguments: { count: "4" } })).toEqual({ count: 4 });
});

test("an invalid alternative pattern cannot accept a call or poison a repaired definition", () => {
	const alternative = { type: "string", pattern: "[" };
	const tool: Tool = {
		name: "read",
		description: "Read text or a number",
		parameters: {
			type: "object",
			required: ["value"],
			properties: { value: { anyOf: [alternative, { type: "integer" }] } },
		},
	};
	const call: ToolCall = { type: "toolCall", id: "alternative-1", name: "read", arguments: { value: 7 } };
	expect(() => validateToolArguments(tool, call)).toThrow(SyntaxError);
	expect(call.arguments).toEqual({ value: 7 });
	alternative.pattern = "^accepted$";
	expect(validateToolArguments(tool, call)).toEqual({ value: 7 });
	expect(validateToolArguments(tool, { ...call, arguments: { value: "accepted" } })).toEqual({ value: "accepted" });
});

test("a serialized bigint alternative preserves a value matching its string alternative", () => {
	const tool: Tool = {
		name: "extended",
		description: "Read extended values",
		parameters: {
			type: "object",
			required: ["value"],
			properties: { value: { type: ["bigint", "string"] } },
		},
	};
	const call: ToolCall = { type: "toolCall", id: "extended-1", name: "extended", arguments: { value: "42" } };
	expect(validateToolArguments(tool, call)).toEqual({ value: "42" });
	expect(call.arguments).toEqual({ value: "42" });
});

function read(parameters: Tool["parameters"], args: ToolCall["arguments"]) {
	const tool: Tool = { name: "read", description: "Read a quantity", parameters };
	return validateToolArguments(tool, { type: "toolCall", id: "quantity", name: tool.name, arguments: args });
}

test("reports an unresolved optional reference even when a sibling alternative can coerce the value", () => {
	const parameters = {
		type: "object",
		properties: {
			count: { $ref: "quantity", anyOf: [{ type: "string", pattern: "[" }, { type: "integer" }] },
		},
	};
	expect(read(parameters, {})).toEqual({});
	const args = { count: "7" };
	expect(() => read(parameters, args)).toThrow("count: unresolved reference quantity");
	expect(() => read(parameters, { count: {} })).toThrow("count: unresolved reference quantity");
	expect(args).toEqual({ count: "7" });
});

test("an anchor resolves in its own resource for conversion, validation and diagnostics", () => {
	const parameters = {
		type: "object",
		$defs: { units: { $anchor: "qty", type: "integer", minimum: 2 } },
		properties: {
			count: { $ref: "#qty" },
			note: {
				$id: "urn:tool:note",
				$defs: { label: { $anchor: "qty", type: "string" } },
				$ref: "#qty",
			},
		},
	};
	const args = { count: "7", note: 7 };
	const original = structuredClone({ parameters, args });
	expect(read(parameters, args)).toEqual({ count: 7, note: "7" });
	expect(() => read(parameters, { count: "1" })).toThrow("count: expected >= 2");
	expect({ parameters, args }).toEqual(original);
});

test("relative references use the enclosing identifier when following a link to a sibling", () => {
	const parameters = {
		$id: "https://example.test/catalog/order",
		type: "object",
		properties: {
			count: { $ref: "stock/quantity" },
			pack: { $ref: "stock/pack" },
		},
		$defs: {
			count: { $id: "https://example.test/catalog/stock/quantity", type: "integer", minimum: 2 },
			pack: { $id: "stock/pack", $ref: "./quantity", maximum: 12 },
		},
	};
	expect(read(parameters, { count: "3", pack: "5" })).toEqual({ count: 3, pack: 5 });
	expect(() => read(parameters, { pack: "1" })).toThrow("pack: expected >= 2");
	expect(() => read(parameters, { pack: "15" })).toThrow("pack: expected <= 12");
});

test("metadata cannot define or override a referenced schema in either key order", () => {
	const declaration = {
		type: "object",
		$defs: { units: { $id: "quantity", type: "integer", minimum: 2 } },
		properties: { count: { $ref: "quantity" }, missing: { $ref: "other" } },
	};
	const metadata = {
		"x-metadata": { $id: "quantity", type: "boolean" },
		examples: [{ $id: "other", type: "integer" }],
	};
	for (const parameters of [
		{ ...metadata, ...declaration },
		{ ...declaration, ...metadata },
	]) {
		expect(read(parameters, { count: "7" })).toEqual({ count: 7 });
		expect(() => read(parameters, { count: true })).toThrow("count: expected >= 2");
		expect(() => read(parameters, { missing: 7 })).toThrow("missing: unresolved reference other");
	}
});

test("a reference chain applies fields and dependencies beside an intermediate reference", () => {
	const parameters = {
		type: "object",
		$defs: {
			product: { $id: "product", type: "object", properties: { label: { type: "string" } } },
			line: {
				$id: "line",
				$ref: "product",
				type: "object",
				properties: { count: { type: "integer" } },
				dependencies: { count: ["label"] },
			},
		},
		properties: { item: { $ref: "line" } },
	};
	expect(read(parameters, { item: { count: "7", label: 5 } })).toEqual({ item: { count: 7, label: "5" } });
	expect(() => read(parameters, { item: { count: 7 } })).toThrow("item.label: required when count is present");
});
