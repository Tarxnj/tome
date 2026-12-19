import { errorMessage } from "./errors.ts";

export const CODEMODE_OPTIONS_PREFIX = "// @options:";
export const CODEMODE_SOURCE_GRAMMAR = String.raw`
start: options_source | plain_source
options_source: OPTIONS_LINE NEWLINE SOURCE
plain_source: SOURCE

OPTIONS_LINE: /[ \t]*\/\/ @options:[^\r\n]*/
NEWLINE: /\r?\n/
SOURCE: /[\s\S]+/
`;
export interface CodemodeSourceOptions {
	maxOutputTokens?: number;
	timeoutMs?: number;
}
export interface ParsedCodemodeSource {
	code: string;
	options: CodemodeSourceOptions;
}
export class CodemodeSourceError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "CodemodeSourceError";
	}
}
const fields = "`max_output_tokens` and `timeout_ms`";
function readOptions(text: string): CodemodeSourceOptions {
	let parsed: unknown;
	if (!text) throw new CodemodeSourceError(`@options must be a JSON object with supported fields ${fields}`);
	try {
		parsed = JSON.parse(text);
	} catch (error) {
		throw new CodemodeSourceError(
			`@options must be valid JSON with supported fields ${fields}: ${errorMessage(error)}`,
		);
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
		throw new CodemodeSourceError(`@options must be a JSON object with supported fields ${fields}`);
	for (const key of Object.keys(parsed))
		if (key !== "max_output_tokens" && key !== "timeout_ms")
			throw new CodemodeSourceError(`@options only supports ${fields}; got \`${key}\``);
	const result: CodemodeSourceOptions = {};
	const { max_output_tokens, timeout_ms } = parsed as Record<string, unknown>;
	if (max_output_tokens !== undefined) {
		if (typeof max_output_tokens !== "number" || !Number.isSafeInteger(max_output_tokens) || max_output_tokens < 0)
			throw new CodemodeSourceError("@options field `max_output_tokens` must be a non-negative safe integer");
		result.maxOutputTokens = max_output_tokens;
	}
	if (timeout_ms !== undefined) {
		if (
			typeof timeout_ms !== "number" ||
			!Number.isSafeInteger(timeout_ms) ||
			timeout_ms < 1 ||
			timeout_ms > 2147483647
		)
			throw new CodemodeSourceError("@options field `timeout_ms` must be a positive integer up to 2147483647");
		result.timeoutMs = timeout_ms;
	}
	return result;
}
const REGEX_PRECEDING_KEYWORDS = new Set([
	"return",
	"throw",
	"case",
	"in",
	"instanceof",
	"typeof",
	"void",
	"delete",
	"new",
	"yield",
	"await",
	"of",
	"else",
	"do",
]);

function isIdentifierStart(ch: string): boolean {
	return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_" || ch === "$";
}

function isIdentifierPart(ch: string): boolean {
	return isIdentifierStart(ch) || (ch >= "0" && ch <= "9");
}

function findMisplacedOptionsCommentLine(input: string): number | undefined {
	type LexState =
		| { readonly kind: "code"; templateDepth?: number }
		| { readonly kind: "string"; readonly quote: "'" | '"' }
		| { readonly kind: "template" }
		| { readonly kind: "block_comment" }
		| { readonly kind: "regex"; inClass: boolean };
	const stack: LexState[] = [{ kind: "code" }];

	const parenStack: boolean[] = [];
	let line = 1;
	let lineStartWhitespace = true;
	let expectRegex = true;
	let afterDot = false;
	let lastControlKeyword = false;
	let lastForKeyword = false;

	const advanceEscape = (index: number): number => {
		const nextChar = input[index + 1];
		if (nextChar === "\r" && input[index + 2] === "\n") {
			line++;
			return index + 2;
		}
		if (nextChar === "\n") {
			line++;
			return index + 1;
		}
		return nextChar !== undefined ? index + 1 : index;
	};

	for (let i = 0; i < input.length; i++) {
		const ch = input.charAt(i);
		const next = input[i + 1];
		const top = stack.at(-1);
		if (!top) throw new SyntaxError("Unbalanced source context");

		if (ch === "\n") {
			if (top.kind === "string" || top.kind === "regex") {
				stack.pop();
				expectRegex = true;
			}
			line++;
			lineStartWhitespace = true;
			continue;
		}
		if (ch === "\r") continue;

		if (top.kind === "block_comment") {
			if (ch === "*" && next === "/") {
				stack.pop();
				i++;
			}
			lineStartWhitespace = false;
			continue;
		}
		if (top.kind === "regex") {
			if (ch === "\\") {
				if (next !== undefined && next !== "\n" && next !== "\r") i++;
			} else if (top.inClass) {
				if (ch === "]") top.inClass = false;
			} else if (ch === "[") {
				top.inClass = true;
			} else if (ch === "/") {
				stack.pop();
				expectRegex = false;
			}
			lineStartWhitespace = false;
			continue;
		}
		if (top.kind === "string") {
			if (ch === "\\") {
				i = advanceEscape(i);
			} else if (ch === top.quote) {
				stack.pop();
				expectRegex = false;
			}
			lineStartWhitespace = false;
			continue;
		}
		if (top.kind === "template") {
			if (ch === "\\") {
				i = advanceEscape(i);
			} else if (ch === "`") {
				stack.pop();
				expectRegex = false;
			} else if (ch === "$" && next === "{") {
				stack.push({ kind: "code", templateDepth: 0 });
				expectRegex = true;
				afterDot = false;
				lastControlKeyword = false;
				lastForKeyword = false;
				i++;
			}
			lineStartWhitespace = false;
			continue;
		}

		if (ch === " " || ch === "\t") {
			continue;
		}
		if (ch === "/" && next === "/") {
			const endOfLine = input.indexOf("\n", i);
			const slice = (endOfLine < 0 ? input.slice(i) : input.slice(i, endOfLine)).replace(/\r$/, "");
			if (line > 1 && lineStartWhitespace && slice.startsWith(CODEMODE_OPTIONS_PREFIX)) {
				return line;
			}
			if (endOfLine < 0) break;
			i = endOfLine - 1;
			continue;
		}
		if (ch === "/" && next === "*") {
			stack.push({ kind: "block_comment" });
			i++;
			lineStartWhitespace = false;
			continue;
		}
		if (ch === "/" && expectRegex) {
			stack.push({ kind: "regex", inClass: false });
			lineStartWhitespace = false;
			afterDot = false;
			lastControlKeyword = false;
			lastForKeyword = false;
			continue;
		}
		if (ch === "'" || ch === '"') {
			stack.push({ kind: "string", quote: ch });
			afterDot = false;
			lastControlKeyword = false;
			lastForKeyword = false;
		} else if (ch === "`") {
			stack.push({ kind: "template" });
			afterDot = false;
			lastControlKeyword = false;
			lastForKeyword = false;
		} else if (isIdentifierStart(ch)) {
			let end = i + 1;
			while (end < input.length && isIdentifierPart(input.charAt(end))) end++;
			const word = input.slice(i, end);
			const isForAwait = lastForKeyword && word === "await";
			expectRegex = !afterDot && REGEX_PRECEDING_KEYWORDS.has(word);
			lastControlKeyword =
				!afterDot && (word === "if" || word === "while" || word === "for" || word === "with" || isForAwait);
			lastForKeyword = !afterDot && word === "for";
			afterDot = false;
			i = end - 1;
		} else if (ch >= "0" && ch <= "9") {
			expectRegex = false;
			afterDot = false;
			lastControlKeyword = false;
			lastForKeyword = false;
		} else if (ch === "(") {
			parenStack.push(lastControlKeyword);
			expectRegex = true;
			afterDot = false;
			lastControlKeyword = false;
			lastForKeyword = false;
		} else if (ch === ")") {
			expectRegex = parenStack.pop() === true;
			afterDot = false;
			lastControlKeyword = false;
			lastForKeyword = false;
		} else if (ch === "{" && top.templateDepth !== undefined) {
			top.templateDepth++;
			expectRegex = true;
			afterDot = false;
			lastControlKeyword = false;
			lastForKeyword = false;
		} else if (ch === "}" && top.templateDepth !== undefined) {
			if (top.templateDepth === 0) {
				stack.pop();
			} else {
				top.templateDepth--;
				expectRegex = true;
			}
			afterDot = false;
			lastControlKeyword = false;
			lastForKeyword = false;
		} else if (ch === "]") {
			expectRegex = false;
			afterDot = false;
			lastControlKeyword = false;
			lastForKeyword = false;
		} else if ((ch === "+" && next === "+") || (ch === "-" && next === "-")) {
			i++;
			expectRegex = false;
			afterDot = false;
			lastControlKeyword = false;
			lastForKeyword = false;
		} else if (ch === "." && next === "." && input[i + 2] === ".") {
			i += 2;
			expectRegex = true;
			afterDot = false;
			lastControlKeyword = false;
			lastForKeyword = false;
		} else if (ch === ".") {
			expectRegex = false;
			afterDot = true;
			lastControlKeyword = false;
			lastForKeyword = false;
		} else {
			expectRegex = true;
			afterDot = false;
			lastControlKeyword = false;
			lastForKeyword = false;
		}
		lineStartWhitespace = false;
	}
	return undefined;
}

export function parseCodemodeSource(input: string): ParsedCodemodeSource {
	if (!input.trim())
		throw new CodemodeSourceError(
			'Expected JavaScript source text (non-empty). Provide JS only, optionally with a first line `// @options: {"max_output_tokens": 1000}`.',
		);
	const misplacedLine = findMisplacedOptionsCommentLine(input);
	if (misplacedLine !== undefined)
		throw new CodemodeSourceError(
			`The // @options: line must be the first line of the input; found one on line ${misplacedLine}`,
		);
	const firstEnd = input.indexOf("\n");
	const first = (firstEnd < 0 ? input : input.slice(0, firstEnd)).trimStart().replace(/\r$/, "");
	if (!first.startsWith(CODEMODE_OPTIONS_PREFIX)) return { code: input, options: {} };
	const code = firstEnd < 0 ? "" : input.slice(firstEnd);
	if (!code.trim())
		throw new CodemodeSourceError("The @options line must be followed by JavaScript source on subsequent lines");
	return { code, options: readOptions(first.slice(CODEMODE_OPTIONS_PREFIX.length).trim()) };
}
