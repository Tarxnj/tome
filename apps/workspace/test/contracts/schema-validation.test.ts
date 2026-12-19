import { expect, it } from "vitest";
import { Type } from "typebox";
import { readSchema, trySchema } from "../../src/contracts/schema-validation.ts";
import { CreateSkillSchema } from "../../plugins/skills/contract.ts";

it("normalizes a request without mutating it and gives each request its own defaults", () => {
	const input = { slug: "  proof ", title: "  Demo  ", instructions: " Do it ", extra: 1 };
	const first = readSchema(CreateSkillSchema, input);
	expect(first).toEqual({ slug: "proof", title: "Demo", instructions: "Do it", summary: "", agentIds: [] });
	first.agentIds.push("one");
	expect(readSchema(CreateSkillSchema, input).agentIds).toEqual([]);
	expect(input.title).toBe("  Demo  ");
	expect(() => readSchema(CreateSkillSchema, { ...input, slug: "BAD" })).toThrow(
		"Use lowercase letters, numbers, and hyphens.",
	);
});

it("checks the trimmed branch of a nullable field and distinguishes omitted optional values", () => {
	const name = Type.Union([Type.String({ trim: true, minLength: 1 }), Type.Null()]);
	expect(readSchema(name, " Alice ")).toBe("Alice");
	expect(readSchema(name, null)).toBeNull();
	expect(trySchema(name, "   ").success).toBe(false);
	expect(readSchema(Type.Optional(Type.String()), undefined)).toBeUndefined();
	expect(trySchema(Type.String(), undefined).success).toBe(false);
});

it("rejects additional keys on strict requests and preserves them on open responses", () => {
	const fields = { id: Type.String() };
	const input = { id: "one", extra: { nested: true } };
	expect(trySchema(Type.Object(fields, { additionalProperties: false }), input).success).toBe(false);
	expect(readSchema(Type.Object(fields, { additionalProperties: true }), input)).toEqual(input);
	expect(readSchema(Type.Object(fields), input)).toEqual({ id: "one" });
});
