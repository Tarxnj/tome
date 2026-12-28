import { describe, expect, it } from "vitest";
import {
	InlineCodemodeSandbox,
	loadQuickJSWasm,
	parseCodemodeSource,
	resolveSchemaRef,
	schemaToType,
} from "../src/index.ts";

describe("script and schema parsing", () => {
	it("rejects wrapper breakout syntax and built-in ES global name collisions", async () => {
		let sideEffectCalled = false;
		const sandbox = new InlineCodemodeSandbox({
			wasm: loadQuickJSWasm(),
			tools: [
				{
					name: "sideEffect",
					execute() {
						sideEffectCalled = true;
						return "ran";
					},
				},
			],
		});
		try {
			const res = await sandbox.execute("}); tools.sideEffect(); (() => 42); var _ = ({");
			expect(res.ok).toBe(false);
			if (!res.ok) expect(res.error).toMatchObject({ kind: "script", name: "SyntaxError" });
			expect(sideEffectCalled).toBe(false);
		} finally {
			await sandbox.close();
		}

		expect(
			() =>
				new InlineCodemodeSandbox({
					wasm: loadQuickJSWasm(),
					globals: [{ name: "Date.now", execute: () => 0 }],
				}),
		).toThrow(/Invalid global name/);
	});

	it("resolves array JSON pointers and blocks prototype traversal in resolveSchemaRef", () => {
		expect(resolveSchemaRef("#/__proto__", {})).toBeUndefined();
		const tuple = new Array<unknown>(1);
		Object.setPrototypeOf(tuple, [{ type: "string" }]);
		expect(resolveSchemaRef("#/items/0", { items: tuple })).toBeUndefined();
		expect(resolveSchemaRef("#/items/01", { items: [true, false] })).toBeUndefined();
		expect(schemaToType({ anyOf: [{ type: "string" }, { $ref: "#/anyOf/0" }] })).toBe("string");
	});

	it("lexes regex literals after control-flow headers and division after keyword property names", () => {
		expect(() =>
			parseCodemodeSource('if (ok) /a`b/.test(x);\nconst s = `\n// @options: {"timeout_ms": 1000}\n`;'),
		).not.toThrow();
		expect(() => parseCodemodeSource('const x = a.in / b; /* ` */\n// @options: {"timeout_ms": 1000}')).toThrow(
			/must be the first line/,
		);
	});
});

it("distinguishes a directive in nested template text from a misplaced directive in code", () => {
	const directive = '// @options: {"timeout_ms": 1000}';
	const source = ["const pattern = /[/]a/;", 'const s = `escape \\` ${({letter:"a"}).letter}', directive, "`;"].join(
		"\n",
	);
	expect(parseCodemodeSource(source)).toEqual({ code: source, options: {} });
	for (const invalid of ['"unfinished', "/unfinished", '"continued\\\r\nline"']) {
		expect(() => parseCodemodeSource(`${invalid}\n${directive}`)).toThrow(/must be the first line/);
	}
	expect(() => parseCodemodeSource(`${source}\n${directive}`)).toThrow(/must be the first line/);
});

it("keeps incomplete escapes for the script compiler and counts Windows line endings", () => {
	for (const code of ["'unfinished\\", "/unfinished\\", "/unfinished\\\n", "let i = 2;\r\ni--;"]) {
		expect(parseCodemodeSource(code).code).toBe(code);
	}
	expect(() => parseCodemodeSource("let i = 2;\r\ni--;\r\n// @options: {}")).toThrow(/line 3/);
});
