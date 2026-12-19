import { expect, test } from "vitest";
import type { Tool, ToolCall } from "../src/types.ts";
import { validateToolArguments } from "../src/utils/tool-validation.ts";

test.each<{
	name: string;
	parameters: Tool["parameters"];
	arguments: ToolCall["arguments"];
	messages: string[];
}>([
	{
		name: "identified schemas",
		parameters: {
			$id: "https://example.test/settings",
			type: "object",
			properties: { rate: { type: "integer" }, enabled: { type: "boolean" } },
			additionalProperties: false,
		},
		arguments: { rate: "bad", enabled: "bad" },
		messages: ["rate: expected integer, got string", "enabled: expected boolean, got string"],
	},
	{
		name: "repeated unknown fields",
		parameters: { type: "object", additionalProperties: false },
		arguments: { later: 1, earlier: 2 },
		messages: ["later: unknown field", "earlier: unknown field"],
	},
])("validation preserves diagnostic order for $name", ({ parameters, arguments: args, messages }) => {
	const tool: Tool = { name: "settings", description: "Update settings", parameters };
	const call: ToolCall = { type: "toolCall", id: "field-diagnostics", name: tool.name, arguments: args };
	const original = structuredClone(call);
	expect(() => validateToolArguments(tool, call)).toThrow(
		`Validation failed for tool "settings":\n${messages.map((message) => `  - ${message}`).join("\n")}\n\nReceived arguments:\n${JSON.stringify(args, null, 2)}`,
	);
	expect(call).toEqual(original);
});

test.each([
	{ branch: "then", condition: { type: "object" } },
	{ branch: "else", condition: { type: "string" } },
])("a boolean false $branch inside an alternative rejects its object input", ({ branch, condition }) => {
	const tool: Tool = {
		name: "conditional",
		description: "Read a conditional value",
		parameters: {
			type: "object",
			properties: { value: { anyOf: [{ if: condition, [branch]: false }, { type: "string" }] } },
			required: ["value"],
		},
	};
	const call: ToolCall = {
		type: "toolCall",
		id: "conditional",
		name: tool.name,
		arguments: { value: { count: 1 } },
	};
	const original = structuredClone({ tool, call });
	expect(() => validateToolArguments(tool, call)).toThrow(/^Validation failed for tool "conditional":/);
	expect({ tool, call }).toEqual(original);
	expect(validateToolArguments(tool, { ...call, arguments: { value: "accepted" } })).toEqual({ value: "accepted" });
	expect({ tool, call }).toEqual(original);
});

test("a false root reference rejects arguments even when its sibling property constraint accepts them", () => {
	const tool: Tool = {
		name: "denied-reference",
		description: "Reject all values through the root reference",
		parameters: {
			$defs: { denied: false },
			$ref: "#/$defs/denied",
			type: "object",
			properties: { value: { type: "string", pattern: "^allowed$" } },
		},
	};
	for (const value of ["allowed", "rejected"]) {
		const call: ToolCall = { type: "toolCall", id: "denied-reference", name: tool.name, arguments: { value } };
		const original = structuredClone({ tool, call });
		expect(() => validateToolArguments(tool, call)).toThrow(/^Validation failed for tool "denied-reference":/);
		expect({ tool, call }).toEqual(original);
	}
});

test("reports the field, actual size and overage for each oversized argument", () => {
	const tool: Tool = {
		name: "send",
		description: "Send a note",
		parameters: {
			type: "object",
			properties: {
				subject: { type: "string", maxLength: 2 },
				tags: { type: "array", maxItems: 2 },
				labels: { type: "object", maxProperties: 2 },
			},
		},
	};
	const call: ToolCall = {
		type: "toolCall",
		id: "bounds",
		name: tool.name,
		arguments: { subject: "a🐣bc", tags: [1, 2, 3], labels: { a: 1, b: 2, c: 3, d: 4, e: 5 } },
	};
	const validate = () => validateToolArguments(tool, call);
	expect(validate).toThrow("subject: expected at most 2 characters, got 4 (2 over)");
	expect(validate).toThrow("tags: expected at most 2 items, got 3 (1 over)");
	expect(validate).toThrow("labels: expected at most 2 properties, got 5 (3 over)");
});
