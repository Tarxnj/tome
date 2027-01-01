import { useLabels } from "@/lib/language";
import { useEffect, useState, type ReactNode } from "react";
import type { StructuredPatchHunk } from "diff";
import { type DiffLine, type FileChanges, isCompactDiff, linePairs } from "./patches";
import { cn } from "@/lib/class-names";
import { CopyButton } from "@/components/copy-button";
import { highlightedLine, useCodeHighlight } from "../../attachments/web/file-preview";
import { Button, Modal } from "@/components/ui/primitives";

interface FileDiffLine {
	side: "old" | "new";
	line: number;
}
interface LineActions {
	onLineSelect?: ((line: FileDiffLine) => void) | undefined;
	commentCounts?: Readonly<Record<string, number>> | undefined;
	notes?: ReadonlyMap<string, ReactNode> | undefined;
}

function Hunk({
	hunk,
	split,
	path,
	digits,
	onLineSelect,
	commentCounts,
	notes,
}: {
	hunk: StructuredPatchHunk;
	split: boolean;
	path: string;
	digits: number;
} & LineActions) {
	const t = useLabels();

	const rows = linePairs(hunk, split);
	const source = (prefix: string) =>
		hunk.lines
			.filter((line) => line.startsWith(prefix) || line.startsWith(" "))
			.map((line) => line.slice(1))
			.join("\n");
	const oldTokens = useCodeHighlight(path, source("-"));
	const newTokens = useCodeHighlight(path, source("+"));
	function cell(line: DiffLine | undefined, side: "-" | "+", context = false) {
		if (!line) return <div className="bg-secondary/50" aria-hidden="true" />;
		const sign = context ? " " : side;
		const tokens = side === "-" ? oldTokens?.[line.number - hunk.oldStart] : newTokens?.[line.number - hunk.newStart];
		const raw = line.text;
		const text = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
		const anchor: FileDiffLine = { side: side === "-" ? "old" : "new", line: line.number };
		const count = commentCounts?.[`${anchor.side}:${anchor.line}`] ?? 0;
		return (
			<div className={cn("flex px-2 py-px", sign === "+" && "bg-success/15", sign === "-" && "bg-destructive/15")}>
				<span className="flex shrink-0 self-start items-center select-none text-right text-muted-foreground tabular-nums">
					{onLineSelect ? (
						<span className="relative inline-flex items-center">
							{count > 0 && (
								<span
									aria-hidden="true"
									className="pointer-events-none absolute left-0 min-w-3 rounded bg-primary/15 text-center text-[10px] leading-4 text-primary"
								>
									{count}
								</span>
							)}
							<button
								type="button"
								aria-description={count > 0 ? t("Review threads: {count}", { count }) : undefined}
								className="inline-flex h-6 min-w-6 shrink-0 items-center justify-end rounded text-primary hover:bg-primary/15 focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 pointer-coarse:min-w-11"
								style={{ width: `${digits}ch` }}
								aria-label={
									anchor.side === "old"
										? t("Comment on old line {line}", { line: line.number })
										: t("Comment on new line {line}", { line: line.number })
								}
								onClick={() => onLineSelect(anchor)}
							>
								{line.number}
							</button>
						</span>
					) : (
						<span style={{ width: `${digits}ch` }}>{line.number}</span>
					)}
					<span
						className={cn("w-6 text-center font-semibold", sign === "+" ? "text-success" : "text-destructive")}
					>
						{sign}
					</span>
				</span>
				<div
					className={cn(
						"min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere] [tab-size:2]",
						onLineSelect && "py-0.5 pointer-coarse:py-3",
					)}
				>
					<code>{tokens ? highlightedLine(tokens, text) : text}</code>
					{raw.endsWith("\r") && <span className="ml-2 select-none text-muted-foreground">CRLF</span>}
					{line.noNewline && (
						<span className="ml-2 select-none text-muted-foreground">{t("No final newline")}</span>
					)}
				</div>
			</div>
		);
	}
	return (
		<div className="file-preview font-mono text-[12.5px] leading-[1.6] text-foreground">
			{rows.map(({ left, right, context }) => (
				<div
					key={`${left?.number}/${right?.number}`}
					className={split ? "grid grid-cols-2 divide-x divide-border" : undefined}
				>
					{(split || !right) && cell(left, "-", context)}
					{(split || right) && cell(right, "+", context)}
					{left && notes?.get(`old:${left.number}`)}
					{right && notes?.get(`new:${right.number}`)}
				</div>
			))}
		</div>
	);
}

export default function FileDiff({
	changes,
	path,
	onLineSelect,
	commentCounts,
	notes,
}: { changes: FileChanges; path: string } & LineActions) {
	const t = useLabels();

	const [expanded, setExpanded] = useState(false);
	const [split, setSplit] = useState(false);
	useEffect(() => {
		if (!split) return;
		const narrow = window.matchMedia("(width < 48rem)");
		const unify = () => setSplit(false);
		if (narrow.matches) unify();
		narrow.addEventListener("change", unify);
		return () => narrow.removeEventListener("change", unify);
	}, [split]);
	const last = changes.hunks.at(-1);
	if (!last) return null;
	const digits = Math.max(
		2,
		String(Math.max(last.oldStart + last.oldLines, last.newStart + last.newLines) - 1).length,
	);
	const badge = onLineSelect
		? Object.values(commentCounts ?? {}).reduce((width, count) => Math.max(width, String(count).length + 1), 3)
		: 0;
	const modes = changes.patch.match(/^(?:old|new|new file|deleted file) mode [0-7]{6}$/gm);
	const modeHeader = modes && (
		<pre dir="ltr" className="bg-secondary/60 px-3 py-1 font-mono text-xs">
			{modes.join("\n")}
		</pre>
	);
	const lines = (sideBySide: boolean) =>
		changes.hunks.map((hunk) => (
			<div key={`${hunk.oldStart}/${hunk.newStart}`}>
				{changes.hunks.length > 1 && (
					<div className="select-none bg-secondary/60 px-3 py-1 font-mono text-xs text-muted-foreground">
						@@ -{hunk.oldStart},{hunk.oldLines} +{hunk.newStart},{hunk.newLines} @@
					</div>
				)}
				<Hunk
					path={isCompactDiff(changes) ? path : ""}
					hunk={hunk}
					split={sideBySide}
					digits={digits + badge}
					commentCounts={commentCounts}
					notes={notes}
					onLineSelect={
						onLineSelect
							? (line) => {
									setExpanded(false);
									onLineSelect(line);
								}
							: undefined
					}
				/>
			</div>
		));
	return (
		<section
			aria-label={t("File changes for {file}", { file: path })}
			className="file-diff overflow-hidden rounded-lg border border-border bg-background"
		>
			<div data-quote-source={path} className="max-h-72 overflow-auto py-1">
				{modeHeader}
				{lines(false)}
			</div>
			<div className="flex items-center justify-end gap-1 border-t border-border bg-card/60 p-1">
				<CopyButton compact text={changes.patch} label={t("Copy patch")} />
				<Button size="sm" variant="ghost" onClick={() => setExpanded(true)}>
					{t("Expand diff")}
				</Button>
			</div>
			{expanded && (
				<Modal
					open
					onOpenChange={setExpanded}
					title={path}
					maxWidth="max-w-6xl [&_h2]:[overflow-wrap:anywhere] max-md:p-3"
				>
					<div className="mb-2 flex items-center justify-between gap-2">
						<div className="flex items-center gap-1 max-md:hidden">
							{[t("Unified"), t("Split")].map((label, index) => (
								<Button
									key={label}
									size="sm"
									variant={split === (index === 1) ? "secondary" : "ghost"}
									aria-pressed={split === (index === 1)}
									onClick={() => setSplit(index === 1)}
								>
									{label}
								</Button>
							))}
						</div>
						<CopyButton text={changes.patch} label={t("Copy patch")} />
					</div>
					<div className="max-h-[60dvh] overflow-auto rounded-lg border border-border bg-background">
						{modeHeader}
						{split && (
							<div className="sticky top-0 grid grid-cols-2 divide-x divide-border bg-card text-xs font-medium">
								<div className="p-2">{t("Before")}</div>
								<div className="p-2">{t("After")}</div>
							</div>
						)}
						{lines(split)}
					</div>
				</Modal>
			)}
		</section>
	);
}
