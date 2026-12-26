import { useLabels } from "@/lib/language";
import type { ReactNode } from "react";
import { ToolText } from "./tool-text";
import type { TranscriptToolCall } from "@tome/shared";

type ToolDraft = NonNullable<TranscriptToolCall["draft"]>;

function Excerpt({
	path,
	text,
	context,
	adding,
	active,
}: {
	path: string;
	text: string;
	context: ToolDraft["afterContext"];
	adding: boolean;
	active: boolean;
}) {
	function render(source: ReactNode[]) {
		const lines = context ? source.slice(1) : source;
		const tail = lines
			.slice(-5)
			.map((line, offset) => ({ line, number: Math.max(0, lines.length - 5) + offset + 1 }));
		return (
			<div className={adding ? "bg-success/8" : "bg-destructive/8"}>
				{lines.length > 5 && <div className="px-3 text-muted-foreground">…</div>}
				{tail.map(({ line, number }) => (
					<div key={number} className="grid grid-cols-[1.8rem_1fr] pr-2">
						<span
							aria-hidden="true"
							className={adding ? "text-center text-success" : "text-center text-destructive"}
						>
							{adding ? "+" : "−"}
						</span>
						<span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
							{line}
							{active && number === lines.length && (
								<span
									aria-hidden="true"
									className="ml-1 inline-block h-3 w-1.5 translate-y-px bg-in-progress motion-safe:animate-pulse"
								/>
							)}
						</span>
					</div>
				))}
			</div>
		);
	}
	return <ToolText path={path} text={context ? `<${context}>\n${text}` : text} live render={render} />;
}

export function FileDraft({ path, draft, preparing }: { path: string; draft: ToolDraft; preparing: boolean }) {
	const t = useLabels();

	return (
		<section
			aria-label={t("Draft changes")}
			className="overflow-hidden rounded-lg border border-border bg-background"
		>
			<div className="flex items-center justify-between gap-2 px-3 py-2 text-xs text-muted-foreground">
				<span>{draft.change ? t("Replacement {number}", { number: draft.change }) : t("New content")}</span>
				<span>{preparing ? t("Drafting…") : t("Proposed change")}</span>
			</div>
			<div className="file-preview font-mono text-xs leading-5">
				{draft.before !== undefined && (
					<Excerpt
						path={path}
						text={draft.before}
						context={draft.beforeContext}
						adding={false}
						active={preparing && draft.after === undefined}
					/>
				)}
				{draft.after !== undefined && (
					<Excerpt path={path} text={draft.after} context={draft.afterContext} adding active={preparing} />
				)}
			</div>
		</section>
	);
}
