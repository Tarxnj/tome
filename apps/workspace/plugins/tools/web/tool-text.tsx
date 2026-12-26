import { lazy, memo, type ReactNode, Suspense } from "react";

const ColoredSource = lazy(async () => ({
	default: (await import("../../attachments/web/file-preview")).ColoredSource,
}));

function detectPath(text: string) {
	if (/^\s*(?:\{|\[\s*(?:["\d{}[\]-]|true|false|null))/.test(text)) return "data.json";
	if (/^```[\w.-]+[ \t]*\r?\n/.test(text)) return "message.md";
	if (/^(?:diff --git |--- [^\n]*\n\+\+\+ )/.test(text)) return "patch.diff";
	return "";
}

type ToolTextProps = {
	text: string;
	path?: string;
	live?: boolean;
	render?: (lines: ReactNode[]) => ReactNode;
};

// Keep the original text on screen while the language loads. Limit work on large or minified output.
export const ToolText = memo(function ToolText({ text, path = "", live = false, render }: ToolTextProps) {
	const plain = render ? render(text.split("\n")) : text;
	if (text.length > (live ? 8192 : 65536)) return plain;
	const languagePath = path || detectPath(text);
	if (!languagePath || (text.length > 4096 && text.split("\n").some((line) => line.length > 4096))) return plain;
	return (
		<Suspense fallback={plain}>
			<ColoredSource path={languagePath} content={text} live={live} {...(render && { render })} />
		</Suspense>
	);
});

export function CommandSource({ name, text, live }: { name: string; text: string; live: boolean }) {
	return <ToolText path={name === "powershell" ? "script.ps1" : "command.sh"} text={text} live={live} />;
}

const statusPattern = /^[ \t]*(?:PASS(?:ED)?|OK|SUCCESS|FAIL(?:ED)?|ERROR|FATAL|WARN(?:ING)?|SKIP(?:PED)?)\b/gim;

export function CommandText({ text, live }: { text: string; live: boolean }) {
	if (text.length > 65536) return text;
	const path = detectPath(text);
	if (path) return <ToolText text={text} path={path} live={live} />;
	let start = 0;
	const parts: ReactNode[] = [];
	for (const match of text.matchAll(statusPattern)) {
		const label = match[0];
		const color = /^\s*(?:PASS|OK|SUCCESS)/i.test(label)
			? "text-success"
			: /^\s*(?:FAIL|ERROR|FATAL)/i.test(label)
				? "text-destructive"
				: "text-warning";
		parts.push(
			text.slice(start, match.index),
			<span key={match.index} className={color}>
				{label}
			</span>,
		);
		start = match.index + label.length;
	}
	return start ? [...parts, text.slice(start)] : text;
}
