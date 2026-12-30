import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, test } from "vitest";
import { renderDeclarations, resolveSchemaRef, schemaToType } from "../src/declarations.ts";

test("local references preserve empty keys at the root and within a pointer", () => {
	const leaf = { type: "string" };
	const schema = { "": leaf, $defs: { "": { "": leaf } } };
	expect(resolveSchemaRef("#", schema)).toBe(schema);
	expect(resolveSchemaRef("#/", schema)).toBe(leaf);
	expect(resolveSchemaRef("#/$defs/", schema)).toBe(schema.$defs[""]);
	expect(resolveSchemaRef("#/$defs//", schema)).toBe(leaf);
	expect(schemaToType({ ...schema, $ref: "#/$defs//" })).toBe("string");
	expect(resolveSchemaRef("#/", {})).toBeUndefined();
});

test("bounds long chains of local references and starts each declaration with a fresh budget", () => {
	function referenceChain(leaf: number) {
		const defs: Record<string, unknown> = { [leaf]: { type: "string" } };
		for (let i = 1; i < leaf; i++) defs[i] = { $ref: `#/$defs/${i + 1}` };
		return { $defs: defs, $ref: "#/$defs/1" };
	}
	expect(schemaToType(referenceChain(33))).toBe("unknown");
	expect(schemaToType(referenceChain(32))).toBe("string");
});

test("generated declarations type tuple positions and extra fields alongside named properties", async () => {
	const declarations = renderDeclarations({
		tools: [
			{
				name: "sales-report",
				inputSchema: {
					type: "object",
					properties: { region: { type: "string" }, orders: { type: "number" } },
					required: ["region", "total"],
					additionalProperties: { type: "number" },
				},
				execute() {},
			},
			{
				name: "closed",
				inputSchema: {
					type: "array",
					prefixItems: [{ type: "string" }, { type: "integer" }],
					items: false,
					minItems: 2,
				},
				execute() {},
			},
			{
				name: "open",
				inputSchema: { type: "array", prefixItems: [{ type: "string" }], items: { type: "number" }, minItems: 1 },
				execute() {},
			},
			{
				name: "optional",
				inputSchema: {
					type: "array",
					prefixItems: [{ type: "string" }, { type: ["integer", "null"] }],
					items: false,
					minItems: 1,
				},
				execute() {},
			},
			{
				name: "unconstrained",
				inputSchema: { type: "array", prefixItems: [{ type: "string" }] },
				execute() {},
			},
		],
	});
	expect(declarations).toContain("closed(args: [string, number])");
	expect(declarations).toContain("open(args: [string, ...Array<number>])");
	const directory = await mkdtemp(join(tmpdir(), "tome-schema-declarations-"));
	try {
		await writeFile(
			join(directory, "tsconfig.json"),
			JSON.stringify({
				compilerOptions: { target: "ES2024", module: "NodeNext", strict: true, skipLibCheck: false, noEmit: true },
				include: ["consumer.mts"],
			}),
		);
		await writeFile(
			join(directory, "consumer.mts"),
			`${declarations}
tools.sales_report({ region: "west", total: 21, tax: 1 });
const report: Parameters<typeof tools.sales_report>[0] = { region: "west", total: 20, orders: 2 };
const total: number = report.total;
tools.closed(["row", 7]);
tools.open(["row"]);
tools.open(["row", 7, 8]);
tools.optional(["row"]);
tools.optional(["row", null]);
tools.unconstrained([]);
tools.unconstrained(["row", true, 7]);
// @ts-expect-error The required tuple prefix is a string.
tools.open([7]);
// @ts-expect-error Closed tuples do not accept more items.
tools.closed(["row", 7, 8]);
// @ts-expect-error Closed tuples require both positions.
tools.closed(["row"]);
// @ts-expect-error A typed remaining item must be numeric.
tools.open(["row", true]);
// @ts-expect-error Optional tuple positions retain their type.
tools.optional(["row", false]);
`,
		);
		const compiler = fileURLToPath(new URL("../../../node_modules/typescript/bin/tsc", import.meta.url));
		const result = await promisify(execFile)(process.execPath, [compiler, "-p", directory], { timeout: 15_000 });
		expect(result).toMatchObject({ stdout: "", stderr: "" });
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
