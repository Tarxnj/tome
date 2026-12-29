import { describe, expect, it } from "vitest";
import { parsePromptArguments, PromptTemplateError, renderPromptTemplate } from "../../src/prompts.ts";

describe("prompt templates", () => {
	it("renders quoted positional arguments, named arguments, defaults, and slices", () => {
		expect(
			renderPromptTemplate(
				"Review {{1}} for {{audience|the team}}. Include {{2..3}}. {{note|No note}}",
				'"release notes" risks tests audience="new colleagues"',
			),
		).toBe("Review release notes for new colleagues. Include risks tests. No note");
		expect(renderPromptTemplate("{{*}} / {{2..}}", "one 'two words' three")).toBe(
			"one two words three / two words three",
		);
	});

	it("keeps apostrophes in ordinary words and named values without losing quoted arguments", () => {
		expect(renderPromptTemplate("{{1}}: {{2}} ({{by}})", "don't overwrite by=O'Keefe")).toBe(
			"don't: overwrite (O'Keefe)",
		);
		expect(renderPromptTemplate("{{*}}", "it's Sam's notes")).toBe("it's Sam's notes");
		expect(renderPromptTemplate("{{1}} / {{2}} / {{name}}", "'two words' editors' name='product team'")).toBe(
			"two words / editors' / product team",
		);
		expect(() => parsePromptArguments("summary='unclosed")).toThrowError(/Close the quoted argument/);
	});

	it("treats literal text selections as parts of one value, including quotes, spaces and equals signs", () => {
		const personal = "owner=Kim's notes";
		const project = 'Path \\ "release"';
		const input = `📄 ${personal} team="${project} Q2"`;
		const parsed = parsePromptArguments(input, [
			{ start: input.indexOf(personal), text: personal },
			{ start: input.indexOf(project), text: project },
		]);
		expect(parsed).toEqual({
			positional: ["📄", personal],
			named: { team: `${project} Q2` },
			selected: { 2: personal, team: project },
		});
		expect(renderPromptTemplate("{{team}} / {{2}}", parsed)).toBe(`${project} Q2 / ${personal}`);
	});

	it("requires the selected parameter even if identical words appear elsewhere", () => {
		const text = "blue sky";
		const parsed = parsePromptArguments(`"blue sky" ${text} tag=${text}`, [
			{ start: 11, text },
			{ start: 24, text },
		]);
		for (const template of ["{{1}} {{tag}}", "blue sky {{2}}", "{{*}}", "{{tag}} {{1..1}}"])
			expect(() => renderPromptTemplate(template, parsed)).toThrowError(/omits.*blue sky/);
		expect(renderPromptTemplate("{{tag}} {{2..}}", parsed)).toBe("blue sky blue sky");
		expect(renderPromptTemplate("{{*}} {{tag}}", parsed)).toBe("blue sky blue sky blue sky");
	});

	it("rejects stale, empty, overlapping or out-of-order text selections", () => {
		for (const selections of [
			[{ start: 0, text: "changed" }],
			[{ start: 0, text: "" }],
			[{ start: 9, text: "x" }],
			[{ start: -1, text: "x" }],
			[
				{ start: 0, text: "abc" },
				{ start: 1, text: "bc" },
			],
			[
				{ start: 2, text: "c" },
				{ start: 0, text: "ab" },
			],
		])
			expect(() => parsePromptArguments("abc", selections)).toThrowError(PromptTemplateError);
	});

	it("keeps template replacement literal and never reads environment variables or executes text", () => {
		expect(renderPromptTemplate("{{1}} {{value}}", "'$(touch hidden)' value='{{another}}'")).toBe(
			"$(touch hidden) {{another}}",
		);
		expect(renderPromptTemplate(String.raw`Use \{{name}} and {{name|a default}}.`, "")).toBe(
			"Use {{name}} and a default.",
		);
		expect(renderPromptTemplate("{{HOME}}", "HOME=provided")).toBe("provided");
		const selection = parsePromptArguments("\\User name", [{ start: 1, text: "User name" }]);
		expect(renderPromptTemplate("{{1}} {{2..|default}}", selection)).toBe("User name default");
		expect(() => renderPromptTemplate("{{HOME}}", "")).toThrowError(PromptTemplateError);
	});

	it("reports missing, malformed, duplicate, and unclosed arguments before rendering", () => {
		for (const args of ['"open', "dangling\\", "a=1 a=2", "--bad-name=one --bad-name=two"])
			expect(() => parsePromptArguments(args)).toThrowError(PromptTemplateError);
		for (const text of ["{{missing}}", "{{0}}", "{{3..1}}", "{{unclosed", "{{}}"])
			expect(() => renderPromptTemplate(text, "one")).toThrowError(PromptTemplateError);
		try {
			renderPromptTemplate("{{purpose}}", "");
		} catch (error) {
			expect(error).toMatchObject({ code: "missing-argument", parameter: "purpose" });
		}
	});

	it("preserves empty quoted values, escaped spaces, and explicitly empty named arguments", () => {
		expect(parsePromptArguments(String.raw`"" a\ b mode="" --target='a=b'`)).toEqual({
			positional: ["", "a b"],
			named: { mode: "", target: "a=b" },
		});
		expect(renderPromptTemplate("{{mode|fallback}}/{{2|fallback}}", 'mode="" ""')).toBe("/fallback");
	});

	it("bounds the input, number of arguments, and rendered output", () => {
		expect(() => parsePromptArguments("x".repeat(16_385))).toThrowError(PromptTemplateError);
		expect(() => parsePromptArguments(Array.from({ length: 65 }, () => "x").join(" "))).toThrowError(
			PromptTemplateError,
		);
		expect(() => renderPromptTemplate("x".repeat(16_385), "")).toThrowError(PromptTemplateError);
		const maximum = "a".repeat(16_384);
		expect(renderPromptTemplate("{{1}}{{1}}", maximum)).toHaveLength(32_768);
		expect(() => renderPromptTemplate("{{1}}{{1}}.", maximum)).toThrowError(/rendered prompt/);
		expect(() => renderPromptTemplate("{{1}}{{1}}{{1}}", `"${"x".repeat(12_000)}"`)).toThrowError(
			PromptTemplateError,
		);
	});
});
