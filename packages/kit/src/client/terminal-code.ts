type CodeSpan = { text: string; style: "keyword" | "number" | "string" | "muted" | "code" };

const words = new Set(
	"as async await break case catch class const continue def default do elif else enum except export extends false finally fn for from func function if import in interface let match new none null of pass pub raise return self static struct switch this throw true try type undefined var while with yield".split(
		" ",
	),
);
const sql = new Set(
	"and as asc by case count delete desc distinct end from group having insert into join left limit not null on or order right select set then update values when where".split(
		" ",
	),
);

function lineComment(language: string) {
	if (/^(?:py|python|sh|shell|bash|zsh|yaml|yml)$/.test(language)) return "#";
	if (/^(?:js|jsx|javascript|ts|tsx|typescript|c|cpp|csharp|cs|java|go|rs|rust|jsonc)$/.test(language)) return "//";
	if (language === "sql") return "--";
	return undefined;
}

function tokenStyle(token: string, comment: string | undefined, keywords: Set<string>) {
	if (token === comment) return "muted";
	if (/^["'`]/.test(token)) return "string";
	if (/^\d/.test(token)) return "number";
	return keywords.has(token.toLowerCase()) ? "keyword" : undefined;
}

/** Color only recognized language families. A renderer never executes or imports the named language. */
export function codeBlock(text: string, info = ""): CodeSpan[][] {
	const language = info.trim().replace(/\s.*/s, "").toLowerCase();
	const comment = lineComment(language);
	const keywords = language === "sql" ? sql : words;
	return text.split("\n").map((line): CodeSpan[] => {
		if ((!comment && language !== "json") || line.length > 8192) return [{ text: line, style: "code" }];
		const spans: CodeSpan[] = [];
		const tokens =
			/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\/|--|#|[A-Za-z_$][\w$]*|\b(?:0x[\da-f]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?)\b/gi;
		let end = 0;
		for (const { 0: token, index } of line.matchAll(tokens)) {
			const style = tokenStyle(token, comment, keywords);
			if (!style) continue;
			if (index > end) spans.push({ text: line.slice(end, index), style: "code" });
			if (style === "muted") {
				spans.push({ text: line.slice(index), style });
				return spans;
			}
			spans.push({ text: token, style });
			end = index + token.length;
		}
		if (end < line.length) spans.push({ text: line.slice(end), style: "code" });
		return spans;
	});
}
