import { Lexer, type MarkedToken, type Token } from "marked";
import { codeBlock } from "./terminal-code.ts";
import { terminalTable, type TerminalColumn } from "./terminal-layout.ts";
import { plain, splitInput, terminalWidth } from "./terminal-text.ts";

export interface TerminalMarkdown {
	readonly kind: "markdown";
	readonly source: string;
}

const limit = 262144;
const styles = {
	strong: "1",
	emphasis: "3",
	code: "36",
	muted: "2",
	link: "4",
	heading: "1",
	strike: "9",
	keyword: "35",
	number: "33",
	string: "32",
};
type Style = keyof typeof styles;
type Span = { text: string; style?: Style; href?: string };
type Block =
	| { spans: Span[]; continuation: string }
	| { headers: TerminalColumn[]; rows: string[][]; first: string; rest: string };
const cache = new WeakMap<TerminalMarkdown, Block[]>();

/** Create a bounded Markdown document. The terminal never downloads linked content. */
export function terminalMarkdown(source: string): TerminalMarkdown {
	if (typeof source !== "string" || source.length > limit) throw new RangeError("Terminal Markdown is too large.");
	return Object.freeze({ kind: "markdown", source });
}

// Only built-in lexer tokens are enabled. No parser plugins or HTML renderer run.
function is<K extends MarkedToken["type"]>(token: Token, kind: K): token is Extract<MarkedToken, { type: K }> {
	return token.type === kind;
}

function linkTarget(raw: string) {
	if (raw.length > 2048 || !/^(https?:\/\/|mailto:)/i.test(raw) || /[\s\p{Cc}\p{Cf}]/u.test(raw)) return;
	const url = URL.parse(raw);
	if (!url || url.username || url.password) return;
	return url.href;
}

function parse(source: string): Block[] {
	const input = source.split(/\r?\n/);
	if (input.length > 8192) throw new RangeError("Terminal Markdown has too many lines.");
	const lines = input.map((line) => plain(line.replace(/\t/g, "    ")));
	const raw = (): Block[] => lines.map((text) => ({ spans: [{ text }], continuation: "" }));
	// GFM pads every table row to the width of its header. Bound that expansion before lexing.
	if (
		lines.some(
			(line) =>
				line.length > 8192 || /^\s*(?:>\s*){33}/.test(line) || (line.split("|").length - 1) * lines.length > 65536,
		)
	)
		return raw();
	const blocks: Block[] = [];
	let budget = limit;
	function inline(tokens: Token[], style?: Style, depth = 0): Span[] {
		const spans: Span[] = [];
		for (const token of tokens) {
			if (is(token, "checkbox")) continue;
			if (depth >= 24) spans.push({ text: token.raw });
			else if (is(token, "br")) spans.push({ text: "\n" });
			else if (is(token, "image")) spans.push({ text: `[Image: ${token.text}]`, style: "muted" });
			else if (is(token, "link")) {
				const text = inlineText(token.tokens, depth + 1);
				const href = linkTarget(token.href);
				if (!href || href.length > budget) spans.push({ text });
				else {
					budget -= href.length;
					spans.push({ text, href, style: "link" });
					if (text !== token.href && text !== href && `mailto:${text}` !== href)
						spans.push({ text: ` (${href})`, style: "muted" });
				}
			} else if (is(token, "codespan")) spans.push({ text: token.text, style: "code" });
			else if (is(token, "strong") || is(token, "em") || is(token, "del")) {
				const nested = inline(
					token.tokens,
					token.type === "strong" ? "strong" : token.type === "em" ? "emphasis" : "strike",
					depth + 1,
				);
				for (const item of nested) spans.push(item);
			} else
				spans.push({
					text: is(token, "escape") || is(token, "text") ? token.text : token.raw,
					...(style && { style }),
				});
		}
		return spans;
	}
	function inlineText(tokens: Token[], depth = 0) {
		return inline(tokens, undefined, depth)
			.map((item) => item.text)
			.join("");
	}
	function walk(tokens: Token[], first = "", rest = first, depth = 0) {
		function line(spans: Span[], indent = "") {
			const prefix = first + indent;
			if (prefix) spans.unshift({ text: prefix });
			blocks.push({ spans, continuation: rest + indent });
			first = rest;
		}
		for (const token of tokens) {
			if (depth >= 24) line([{ text: token.raw }]);
			else if (is(token, "space")) {
				for (let i = 1; i < token.raw.length; i++) if (token.raw[i] === "\n") line([]);
			} else if (is(token, "code")) {
				for (const spans of codeBlock(token.text, token.lang)) line(spans, "  ");
			} else if (is(token, "heading")) line(inline(token.tokens, "heading"));
			else if (is(token, "hr")) line([{ text: "────────", style: "muted" }]);
			else if (is(token, "blockquote")) {
				walk(token.tokens, `${first}│ `, `${rest}│ `, depth + 1);
				first = rest;
			} else if (is(token, "list")) {
				for (const [index, item] of token.items.entries()) {
					const marker = token.ordered ? `${Number(token.start) + index}. ` : "• ";
					const task = item.task ? (item.checked ? "[x] " : "[ ] ") : "";
					const children = item.tokens.filter((child) => child.type !== "checkbox");
					walk(children, first + marker + task, rest + " ".repeat(marker.length), depth + 1);
					first = rest;
				}
			} else if (is(token, "table")) {
				const headers = token.header.map((column) => ({
					title: inlineText(column.tokens),
					align: column.align ?? "left",
				}));
				const expansion =
					headers.reduce((sum, column) => sum + column.title.length + 3, 0) * (token.rows.length + 2);
				if (headers.length > 64 || expansion > budget) line([{ text: token.raw.trimEnd() }]);
				else {
					budget -= expansion;
					blocks.push({
						headers,
						rows: token.rows.map((row) => row.map((cell) => inlineText(cell.tokens))),
						first,
						rest,
					});
					first = rest;
				}
			} else if (is(token, "paragraph") || is(token, "text"))
				line(token.tokens ? inline(token.tokens) : [{ text: token.text }]);
			else if (!is(token, "def")) line([{ text: token.raw.trimEnd() }]);
		}
	}
	try {
		walk(Lexer.lex(lines.join("\n"), { gfm: true }));
	} catch (error) {
		if (error instanceof RangeError) return raw();
		throw error;
	}
	return blocks;
}

export function parseMarkdown(document: TerminalMarkdown) {
	const prior = Object.isFrozen(document) && cache.get(document);
	if (prior) return prior;
	if (document.source.length > limit) throw new RangeError("Terminal Markdown is too large.");
	const blocks = parse(document.source);
	if (Object.isFrozen(document)) cache.set(document, blocks);
	return blocks;
}

export function markdownRows(document: TerminalMarkdown, width: number, color: boolean, links?: "osc8") {
	const rows: { text: string; styled: string }[] = [];
	for (const block of parseMarkdown(document)) {
		if ("headers" in block) {
			const table = terminalTable(block.headers, block.rows, { wrap: true });
			const indent = Math.max(terminalWidth(block.first), terminalWidth(block.rest));
			const space = indent < width ? width - indent : width;
			for (const [i, line] of table(Math.min(1024, space)).entries()) {
				const text = indent < width ? (i ? block.rest : block.first) + line : line;
				rows.push({ text, styled: text });
			}
			continue;
		}
		const continuation = terminalWidth(block.continuation) <= width - 2 ? block.continuation : "";
		let text = "",
			styled = "",
			used = 0;
		function flush() {
			rows.push({ text, styled });
			text = styled = continuation;
			used = terminalWidth(continuation);
		}
		for (const span of block.spans) {
			const code = color && span.style ? styles[span.style] : undefined;
			const href =
				links === "osc8" && span.href && !span.text.includes("\n") && terminalWidth(span.text) <= width - used
					? span.href
					: undefined;
			let run = "";
			function write() {
				if (!run) return;
				text += run;
				const value = code ? `\x1b[${code}m${run}\x1b[0m` : run;
				styled += href ? `\x1b]8;;${href}\x1b\\${value}\x1b]8;;\x1b\\` : value;
				run = "";
			}
			for (const [i, line] of span.text.split("\n").entries()) {
				if (i) {
					write();
					flush();
				}
				for (const glyph of splitInput(plain(line))) {
					const count = terminalWidth(glyph);
					if (used && used + count > width) {
						write();
						flush();
					}
					run += count > width ? "…" : glyph;
					used += Math.min(count, width);
				}
			}
			write();
		}
		flush();
	}
	return rows;
}
