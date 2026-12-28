import { expect, it } from "vitest";
import { mcpToolBindings } from "@tome/mcp/client";

const names = [
	"read.issue",
	"read_issue",
	"read_x2e_issue",
	"read/issue",
	"read💾issue",
	"read_resource",
	"get_prompt",
	"list_resources",
];
const tools = names.map((name) => ({ name, inputSchema: { type: "object" } }));

it("keeps tool identity across refreshes and reserves built-in helper names", async () => {
	const bindings = await mcpToolBindings("", tools);
	expect(new Set(bindings.map((b) => b.name)).size).toBe(names.length);
	expect(bindings).toEqual((await mcpToolBindings("", tools.toReversed())).reverse());
	for (const { tool, name } of bindings) {
		expect(name).toMatch(/^[a-zA-Z0-9_-]+$/);
		expect(["read_resource", "get_prompt", "list_resources"]).not.toContain(name);
		expect(await mcpToolBindings("mcp__docs__", [tool])).toMatchObject([{ tool, name: `mcp__docs__${name}` }]);
	}
	await expect(mcpToolBindings("", [...tools, ...tools])).rejects.toThrow(/unique/);
	await expect(mcpToolBindings("x".repeat(46), tools)).rejects.toThrow(/prefix/);
});

it("preserves input constraints and lets an application require non-replayable execution", async () => {
	const inputSchema = { properties: { title: { type: "string" } }, required: ["title"] };
	const tool = { name: "lookup", inputSchema, annotations: { readOnlyHint: true } };
	expect((await mcpToolBindings("", [tool]))[0]).toMatchObject({
		name: "lookup",
		parameters: { ...inputSchema, type: "object" },
		replay: "safe",
	});
	expect((await mcpToolBindings("", [tool], "unsafe"))[0]?.replay).toBe("unsafe");
	expect((await mcpToolBindings("", [{ name: "edit", inputSchema }]))[0]?.replay).toBe("unsafe");
});

it("bounds escaped tool names without confusing them with literal names or near matches", async () => {
	const long = "a.b".repeat(22);
	const input = [long, `${long}b`, "界".repeat(12)].map((name) => ({ name, inputSchema: { type: "object" } }));
	const prefix = `mcp__${"s".repeat(32)}__`;
	const bound = await mcpToolBindings(prefix, input);
	expect(bound.every(({ name }) => name.length <= 64 && name.startsWith(prefix))).toBe(true);
	expect(new Set(bound.map(({ name }) => name)).size).toBe(input.length);
	const [first] = bound;
	if (!first) throw new Error("Missing binding");
	const [literal] = await mcpToolBindings(prefix, [{ name: first.name.slice(prefix.length), inputSchema: {} }]);
	expect(literal?.name).not.toBe(first.name);
	expect(await mcpToolBindings(prefix, [first.tool])).toEqual([first]);
});

it("rejects missing or duplicate identifiers before a loader can filter tools", async () => {
	await expect(mcpToolBindings("x", [{ name: "", inputSchema: {} }])).rejects.toThrow("non-empty");
	const repeated = { name: "name".repeat(24), inputSchema: {} };
	await expect(mcpToolBindings("x", [repeated, repeated])).rejects.toThrow("unique");
});
