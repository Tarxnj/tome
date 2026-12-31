import type { HighlightResult } from "@streamdown/code";
import { code } from "@/lib/code-highlight";
import { Fragment, type ReactNode, useEffect, useState } from "react";

const languages = new Map(code.getSupportedLanguages().map((name) => [String(name), name]));
languages.set("htm", "html");
languages.set("svg", "xml");

export function useCodeHighlight(path: string, content: string, live = false) {
	const suffix = path.split(/[\\/]/).pop()?.split(".").pop()?.toLowerCase();
	const language = !suffix ? undefined : languages.get(suffix);
	const [highlight, setHighlight] = useState<{ source: string; language: string; lines: HighlightResult["tokens"] }>();
	useEffect(() => {
		if (!language || !content) return;
		let active = true;
		const show = (result: HighlightResult) => {
			if (active) setHighlight({ source: content, language, lines: result.tokens });
		};
		const result = code.highlight({ code: content, language, themes: code.getThemes(), isIncomplete: live }, show);
		if (result) show(result);
		return () => {
			active = false;
		};
	}, [language, content, live]);
	if (!highlight || highlight.language !== language) return;
	// Keep an unchanged prefix colored while the highlighter processes the next chunk.
	if (highlight.source === content || (live && content.startsWith(highlight.source))) return highlight.lines;
	if (!live) return;
	// A rolling excerpt moves earlier rows. Reuse colors only for unchanged text.
	const rows = new Map(highlight.lines.map((line) => [line.map((token) => token.content).join(""), line]));
	return content.split("\n").map((line) => rows.get(line) ?? []);
}

export function highlightedLine(line: HighlightResult["tokens"][number], raw: string) {
	const prefix = line.map((token) => token.content).join("");
	if (!raw.startsWith(prefix)) return raw;
	// Light syntax colors need extra contrast on tinted additions and deletions.
	const spans = line.map(({ offset, content, htmlStyle }) => {
		const color = htmlStyle?.color;
		return (
			<span
				key={offset}
				style={color ? { ...htmlStyle, color: `color-mix(in srgb, ${color} 78%, black)` } : htmlStyle}
			>
				{content}
			</span>
		);
	});
	return prefix.length === raw.length ? (
		spans
	) : (
		<>
			{spans}
			{raw.slice(prefix.length)}
		</>
	);
}

export function ColoredSource({
	path,
	content,
	live = false,
	render,
}: {
	path: string;
	content: string;
	live?: boolean;
	render?: (lines: ReactNode[]) => ReactNode;
}) {
	const tokens = useCodeHighlight(path, content, live);
	if (!tokens && !render) return content;
	const lines = content.split("\n").map((raw, i) => {
		const line = tokens?.[i];
		return line ? highlightedLine(line, raw) : raw;
	});
	if (render) return render(lines);
	return lines.map((value, i) => (
		<Fragment key={tokens?.[i]?.[0]?.offset ?? `line-${i}`}>
			{i > 0 ? "\n" : ""}
			{value}
		</Fragment>
	));
}

export default function FilePreview({
	path,
	content,
	truncated,
}: {
	path: string;
	content: string;
	truncated: boolean;
}) {
	return (
		<pre className="file-preview min-w-fit font-mono text-xs leading-relaxed text-foreground">
			<code>{truncated ? content : <ColoredSource path={path} content={content} />}</code>
		</pre>
	);
}
