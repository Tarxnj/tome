import { describe, expect, it } from "vitest";
import {
	expandPositionalPrompt,
	parsePromptArguments,
	previewPromptTemplate,
	PromptTemplateError,
	renderPromptTemplate,
} from "../../src/prompts.ts";

describe("positional templates", () => {
	it("preserves unused words, raw assignments and empty fallback values without expanding nested substitutions", () => {
		const render = (text: string, args: string) => expandPositionalPrompt(text, args).text;
		expect(render("Release $2", "at=home now other")).toBe("Release now\nat=home other");
		expect(render("$3 - ${1:-daily} - ${@:2:2}", '"" tags $1 "next week"')).toBe("$1 - daily - tags $1\nnext week");
		expect(render("$@ × $ARGUMENTS", "today's file")).toBe("today's file × today's file");
		expect(render("$1${@:-empty}", "")).toBe("empty");
		expect(render("${@:0}", "x y")).toBe("x y");
		expect(render("$1", '"unfinished text')).toBe('"unfinished\ntext');
		expect(render("$1", "a\\ b")).toBe("a\\\nb");
		expect(render("$1", "''")).toBe("");
		expect(render("$1", '"" a')).toBe("\na");
		expect(render("$1 $2", "'x\\'y' z")).toBe("x'y z");
		expect(render("$2", 'value ""')).toBe("\nvalue");
		expect(render("$HOME and ${secret}", "value")).toBe("$HOME and ${secret}\nvalue");
	});

	it("tracks the first rendered position of each exact selection across repeats, quotes and leftovers", () => {
		const a = "@src/a b.ts";
		const b = "🖼 Team's notes";
		const input = `re:${a} files "${b}"`;
		const literals = [a, b].map((text) => ({ start: input.indexOf(text), text }));
		const expanded = expandPositionalPrompt("See $3 and $3", input, literals);
		expect(expanded.text).toBe(`See ${b} and ${b}\nre:${a} files`);
		expect(expanded.positions).toEqual([expanded.text.indexOf(a), expanded.text.indexOf(b)]);
		expect(() => expandPositionalPrompt("$@", input, literals.reverse())).toThrow(/selected text/);
		expect(() => expandPositionalPrompt("$@".repeat(1000), "a".repeat(1000))).toThrow(/32,768/);
		expect(() => expandPositionalPrompt("a".repeat(16385), "")).toThrow(/16,384/);
	});
});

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

it("reports unused values by argument identity in input order and keeps the string API", () => {
	const input = 'checkout audience="two teams" checkout --when=now tests tests';
	const template = "Review {{1}} for {{team|us}} with {{3..4}} and {{3}}.";
	const text = "Review checkout for us with tests tests and tests.";
	expect(renderPromptTemplate(template, input)).toBe(text);
	expect(previewPromptTemplate(template, input)).toEqual({
		text,
		unused: [
			{ kind: "named", name: "audience", value: "two teams" },
			{ kind: "positional", index: 2, value: "checkout" },
			{ kind: "named", name: "when", value: "now" },
		],
	});
	expect(previewPromptTemplate(template, input, "include").text).toEqual(
		`${text} audience=two teams checkout when=now`,
	);
	expect(previewPromptTemplate("{{*}}", '"" "" value=""').unused).toEqual([
		{ kind: "named", name: "value", value: "" },
	]);
	expect(previewPromptTemplate("{{1}}", 'book "two words" {{literal}}', "include").text).toBe(
		"book two words {{literal}}",
	);
});

it("never rolls omitted selections or oversized extras into a prompt", () => {
	const parsed = parsePromptArguments("checkout notes.txt", [{ start: 9, text: "notes.txt" }]);
	expect(() => previewPromptTemplate("{{1}}", parsed, "include")).toThrowError(/omits.*notes.txt/);
	expect(() => previewPromptTemplate("{{1}}{{1}}.", `${"x".repeat(16380)} abc`, "include")).not.toThrow();
	expect(() => previewPromptTemplate("{{1}}{{1}}....", `${"x".repeat(16381)} ab`, "include")).toThrowError(
		/rendered prompt/,
	);
});

it("keeps names distinct from positional indices even when a name parses as a number", () => {
	expect(previewPromptTemplate("Test", "Infinity=here", "include")).toEqual({
		text: "Test Infinity=here",
		unused: [{ kind: "named", name: "Infinity", value: "here" }],
	});
});

it("retains empty arguments and rejects an order that would silently drop or repeat an input", () => {
	const input = { positional: ["", "later"], named: { who: "Ada" } };
	expect(() =>
		previewPromptTemplate("{{1}}", { positional: ["today"], named: { "1": "discarded" } }, "include"),
	).toThrow(/name/);
	expect(previewPromptTemplate("", input, "include").text).toBe('"" later who=Ada');
	for (const order of [
		["1", "2"],
		["1", "who", "who"],
		["1", "who", "other"],
	]) {
		expect(() => previewPromptTemplate("{{1}}", { ...input, order }, "include")).toThrow(/order/);
	}
});
