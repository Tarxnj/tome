import { setImmediate as tick } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";
import { Lexer } from "marked";
import { expect, it, vi } from "vitest";
import {
	clipTerminal,
	launchTerminal,
	terminalMarkdown,
	renderTerminalContent,
	terminalWidth,
	wrapTerminal,
} from "@tome/kit/terminal";
import { terminal } from "./fixtures/terminal.ts";

it("highlights language-specific code without losing punctuation, Unicode or quoted comment markers", () => {
	const code = terminalMarkdown(
		[
			"```ts",
			'const help = "https://example.test"; // online',
			"const count = 12;",
			"```",
			"~~~python",
			'def label(): return "家" # ready',
			"~~~",
		].join("\n"),
	);
	const plain = renderTerminalContent([code], 70);
	const color = renderTerminalContent([code], 70, { color: true });
	expect(color.map(stripVTControlCharacters)).toEqual(plain);
	expect(plain).toEqual([
		'  const help = "https://example.test"; // online',
		"  const count = 12;",
		'  def label(): return "家" # ready',
	]);
	expect(color[0]).toContain("\x1b[35mconst");
	expect(color[0]).toContain('\x1b[32m"https://example.test"');
	expect(color[0]).toContain("\x1b[2m// online");
	expect(color[1]).toContain("\x1b[33m12");
	expect(color[2]).toContain("\x1b[35mdef");
	expect(color[2]).toContain("\x1b[2m# ready");
});

it("preserves nested tasks, hanging indentation, block quotes and numbered lists", () => {
	const content = terminalMarkdown(
		"- [x] Done\n  - [ ] Pending\n\n3. A **third**\n4. Fourth\n\n> A *quote*\n>\n> > More",
	);
	const lines = renderTerminalContent([content], 40);
	expect(lines).toContain("• [x] Done");
	expect(lines).toContain("  • [ ] Pending");
	expect(lines).toContain("3. A third");
	expect(lines).toContain("4. Fourth");
	expect(lines).toContain("│ A quote");
	expect(lines).toContain("│ │ More");
	expect(renderTerminalContent([terminalMarkdown("- abcdefghij")], 7)).toEqual(["• abcde", "  fghij"]);
});

it("shows one checkbox per item in a list with multiple paragraphs", () => {
	const task = terminalMarkdown("- [x] Done\n\n  Details\n\n- [ ] Next");
	expect(renderTerminalContent([task], 40).map((line) => line.trimEnd())).toEqual([
		"• [x] Done",
		"",
		"  Details",
		"• [ ] Next",
	]);
});

it("renders nested text and image descriptions inside a link label", () => {
	const link = terminalMarkdown(
		"[**bold** words](https://example.test/)\n[![image](https://example.test/chart.png)](https://example.test/)",
	);
	expect(renderTerminalContent([link], 48)).toEqual([
		"bold words (https://example.test/)",
		"[Image: image] (https://example.test/)",
	]);
});

it("keeps the quote marker beside every table row without exceeding the available width", () => {
	const table = terminalMarkdown("> A | B\n> --- | ---\n> 1 | 2");
	const lines = renderTerminalContent([table], 20);
	expect(lines).toHaveLength(3);
	for (const line of lines) {
		expect(line.startsWith("│ ")).toBe(true);
		expect(terminalWidth(line)).toBeLessThanOrEqual(20);
	}
});

it("formats common code tags while preserving unknown fences as literal text", () => {
	const input = terminalMarkdown(
		'~~~sql\nSELECT title FROM notes -- report\n~~~\n~~~json\n{"enabled": true}\n~~~\n~~~other\nconst x = 4\n~~~',
	);
	const color = renderTerminalContent([input], 60, { color: true });
	expect(color[0]).toContain("\x1b[35mSELECT");
	expect(color[0]).toContain("\x1b[2m-- report");
	expect(color[1]).toContain('\x1b[32m"enabled"');
	expect(color[1]).toContain("\x1b[35mtrue");
	expect(color[2]).toContain("\x1b[36mconst x = 4");
});

it("keeps a frozen document readable when switching between interactive links and a plain snapshot", async () => {
	const doc = terminalMarkdown("[Guide](https://example.test/)");
	const app = {
		read: async () => ({ title: "Review", lines: [], content: [doc], status: "Ready" }),
		async submit() {},
	};
	const io = terminal();
	const capabilities = { links: "osc8" as const };
	const done = launchTerminal(app, { ...io, capabilities });
	try {
		await tick();
		expect(io.frames()).toContain("\x1b]8;;https://example.test/\x1b\\Guide");
		const plain = terminal();
		await launchTerminal(app, { ...plain, capabilities, mode: "plain" });
		expect(plain.frames()).toContain("Guide (https://example.test/)");
		expect(plain.frames()).not.toContain("\x1b");
	} finally {
		io.input.write("\x03");
		await done;
	}
	expect(renderTerminalContent([doc], 4, capabilities).join("")).toBe("Guide (https://example.test/)");
});

it("keeps unusually deep or long documents as bounded plain text", () => {
	for (const source of [`${"> ".repeat(33)}**deep**`, "*".repeat(8193)]) {
		const lines = renderTerminalContent([terminalMarkdown(`${source}\x1b[2J`)], 33, { color: true });
		expect(lines.join("")).toBe(source);
	}
	expect(() => renderTerminalContent([{ kind: "markdown", source: "x".repeat(262145) }], 40)).toThrow("too large");
});

it("leaves an HTML block as visible text and strips terminal controls from it", () => {
	const markup = terminalMarkdown("<pre>\n\x1b[2J**status**\n</pre>");
	expect(renderTerminalContent([markup], 30, { color: true })).toEqual(["<pre>", "**status**", "</pre>"]);
});

it("retains escaped pipes, aligns columns and wraps long values in a readable table", () => {
	const table = terminalMarkdown(
		"| Field | Score | Result |\n| :--- | :---: | ---: |\n| a\\|b | 7 | 22 |\n| row | 100 | 3 |",
	);
	const lines = renderTerminalContent([table], 32);
	expect(lines[2]).toContain("a|b");
	expect(lines[2]?.indexOf("7")).toBe((lines[3]?.indexOf("100") ?? 0) + 1);
	expect(lines[3]?.endsWith("  3")).toBe(true);
	const long = terminalMarkdown("Detail | ID\n--- | ---\nabcdefghijklmnop | ");
	expect(renderTerminalContent([long], 14).join("").replace(/\s/g, "")).toContain("abcdefghijklmnop");
	for (const width of [1, 3, 14, 80]) {
		for (const row of renderTerminalContent([table], width)) expect(terminalWidth(row)).toBeLessThanOrEqual(width);
	}
});

it("prints reference targets once, supports opt-in OSC 8 links and excludes control sequences and unsafe destinations", () => {
	const doc = terminalMarkdown(
		[
			"[Guide][a] and <https://example.test/>",
			"[hidden](javascript:alert(1))",
			"[secret](https://user:pass@example.test/)",
			"![chart](https://example.test/chart.png)",
			"\x1b[2Jclear",
			"",
			'[a]: https://example.test/help_(one) "help"',
		].join("\n"),
	);
	const text = renderTerminalContent([doc], 90).join("\n");
	expect(text).toContain("Guide (https://example.test/help_(one)) and https://example.test/");
	expect(text).toContain("[Image: chart]");
	expect(text).not.toContain("\x1b");
	expect(text).not.toMatch(/javascript|user:pass|chart\.png|\[a\]/);
	const links = renderTerminalContent([doc], 90, { links: "osc8" });
	expect(links.join("")).toContain("\x1b]8;;https://example.test/help_(one)\x1b\\Guide\x1b]8;;\x1b\\");
	expect(links.map((line) => clipTerminal(line, 90)).join("\n")).toBe(text);
	expect(links.join("")).not.toContain("\x1b[2J");
	expect(links.join("")).not.toMatch(/javascript|user:pass|chart\.png/);
});

it("measures, wraps and clips only visible link text across terminal string terminators", () => {
	for (const end of ["\x1b\\", "\x07", "\x9c"]) {
		const label = `A\x1b]8;;https://example.test/path_(1)${end}家\x1b]8;;${end}Z`;
		expect(terminalWidth(label)).toBe(4);
		expect(clipTerminal(label, 3)).toBe("A家");
		expect(wrapTerminal(label, 3)).toEqual(["A家", "Z"]);
	}
	expect(clipTerminal("title\x9d0;hidden\x9c end", 20)).toBe("title end");
	expect(clipTerminal("title\x1b]0;unfinished", 20)).toBe("title");
});

it("falls back to plain lines only when the Markdown parser exceeds its limits", () => {
	const read = vi.spyOn(Lexer, "lex");
	try {
		read.mockImplementationOnce(() => {
			throw new RangeError("nesting");
		});
		expect(renderTerminalContent([terminalMarkdown("**one**\x1b[2J\ntwo")], 20)).toEqual(["**one**", "two"]);
		read.mockImplementationOnce(() => {
			throw new Error("parser failed");
		});
		expect(() => renderTerminalContent([terminalMarkdown("bad")], 20)).toThrow("parser failed");
	} finally {
		read.mockRestore();
	}
});

it("preserves hard breaks, literal tags, indented code and over-deep spans without stale mutable renders", () => {
	const document = { kind: "markdown" as const, source: "one  \ntwo <tag>three</tag>\n\n   \n\n    x = 1" };
	const lines = () => renderTerminalContent([document], 128).join("\n");
	expect(lines()).toContain("one\ntwo <tag>three</tag>");
	expect(lines()).toContain("x = 1");
	document.source = `${"*a ".repeat(26)}inside${" x*".repeat(26)}`;
	expect(lines()).toContain("inside");
	expect(lines()).toContain("*a ");
	document.source = `${"> ".repeat(25)}last`;
	expect(lines()).toContain("last");
	document.source = "~~~js\nconst x = 42\n~~~";
	expect(lines().trim()).toBe("const x = 42");
});

it("drops quote padding before table data on two-column terminals", () => {
	const doc = terminalMarkdown("> |A|B|\n> |-|-|\n> |5|8|");
	const lines = renderTerminalContent([doc], 2);
	expect(lines.join("")).toMatch(/A.*5.*B.*8/);
	expect(lines.every((line) => terminalWidth(line) <= 2)).toBe(true);
});

it("keeps a block-level plain text token without inline tokens visible", () => {
	const tokens = Lexer.lex("");
	tokens.push({ type: "text", text: "Literal **draft**", raw: "Literal **draft**" });
	const read = vi.spyOn(Lexer, "lex").mockReturnValueOnce(tokens);
	try {
		expect(renderTerminalContent([terminalMarkdown("Literal **draft**")], 40)).toEqual(["Literal **draft**"]);
	} finally {
		read.mockRestore();
	}
});
