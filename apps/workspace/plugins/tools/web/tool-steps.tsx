import {
	trySchema,
	SharedFileSchema,
	readToolName,
	summarizeToolSteps,
	toolDetailSummary,
	type TranscriptToolCall,
} from "@tome/shared";
import {
	ArrowRight01Icon,
	CommandLineIcon,
	PencilEdit01Icon,
	Download01Icon,
	File02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { memo, lazy, Suspense, useContext, useMemo, useState } from "react";
import { useWorkspace } from "@/extensions/workspace-context";
import { ActiveViews } from "@/extensions/conversation-views";
import { cn } from "@/lib/class-names";
import { formatBytes } from "@/lib/display-format";
import { DocumentPreview } from "../../attachments/web/document-preview";
import { CommandText, ToolText } from "./tool-text";
import { FileDraft } from "./file-draft";
import { Badge } from "@/components/ui/primitives";

const AppearanceProposalCard = lazy(async () => ({
	default: (await import("../../appearance/web/appearance-proposal")).AppearanceProposalCard,
}));
const FilePreview = lazy(() => import("../../attachments/web/file-preview"));

function ToolOutput({ text, path = "", live = false }: { text: string; path?: string; live?: boolean }) {
	return (
		<pre className="file-preview max-h-56 overflow-auto rounded-lg bg-background p-3 font-mono text-xs text-foreground whitespace-pre-wrap [overflow-wrap:anywhere]">
			{path ? <ToolText text={text} path={path} live={live} /> : <CommandText text={text} live={live} />}
		</pre>
	);
}

function PartialOutput({ bytes, lines }: NonNullable<TranscriptToolCall["omitted"]>) {
	const size = formatBytes(bytes);
	const missing = lines
		? `${lines.toLocaleString()} ${lines === 1 ? "line" : "lines"} omitted (${size})`
		: `${size} omitted`;
	return <div className="text-xs text-muted-foreground">Partial output · {missing}</div>;
}

function showResult(tool: TranscriptToolCall) {
	return tool.name === "propose_appearance" || tool.name === "send_file";
}

type RowProps = {
	tool: TranscriptToolCall;
	steps?: TranscriptToolCall[];
};

export const ToolRow = memo(function ToolRow(props: RowProps) {
	const { ToolCall } = useWorkspace();
	const row = <DefaultToolRow {...props} />;
	return ToolCall ? (
		<ToolCall tool={props.tool} steps={props.steps ?? []}>
			{row}
		</ToolCall>
	) : (
		row
	);
});

function DefaultToolRow({ tool, steps = [] }: RowProps) {
	const running = tool.status === "running";
	const meta = readToolName(tool.name, running);
	const progress = running ? tool.result?.slice(-240).trim().split("\n").at(-1) : undefined;
	const detail = toolDetailSummary(tool.name, tool.arguments);
	const script = tool.name === "codemode" && typeof tool.arguments.code === "string" ? tool.arguments.code : undefined;
	const [chosenOpen, setChosenOpen] = useState<boolean>();
	const hasResultCard = steps.some(showResult);
	const draft = tool.status === "preparing" || running ? tool.draft : undefined;
	const reading = tool.name === "read";
	const path = typeof tool.arguments.path === "string" ? tool.arguments.path : "";
	const first = typeof tool.arguments.offset === "number" ? tool.arguments.offset : 1;
	const count = tool.arguments.limit;
	const range =
		reading &&
		typeof count === "number" &&
		count > 0 &&
		first >= 1 &&
		Number.isSafeInteger(count) &&
		Number.isSafeInteger(first + count - 1)
			? `Lines ${first}–${first + count - 1}`
			: undefined;
	const expanded =
		chosenOpen ?? (!!draft || hasResultCard || (running && (tool.name === "codemode" || tool.name === "bash")));
	const conciseCommand =
		tool.name === "bash" && !expanded && tool.status === "done" && !tool.isError && tool.details?.exitCode === 0;
	const fileTool = tool.name === "write" || tool.name === "edit";
	const glyph = fileTool
		? PencilEdit01Icon
		: tool.name === "bash" || tool.name === "codemode"
			? CommandLineIcon
			: tool.name === "read"
				? File02Icon
				: undefined;
	const failed = steps.filter((step) => step.status === "error" || step.isError).length;
	const view = useContext(ActiveViews)?.views.find((entry) => entry.tools.includes(tool.name));
	const card = useMemo(() => view?.card?.(tool, expanded), [view, tool, expanded]);
	const sharedAttachment =
		tool.name === "send_file" ? trySchema(SharedFileSchema, tool.details?.attachment).data : undefined;
	const downloadUrl = sharedAttachment ? `/api/attachments/${encodeURIComponent(sharedAttachment.id)}` : undefined;

	const scriptView = script !== undefined && expanded && (
		<div className="max-h-48 overflow-auto rounded-md bg-secondary/50 p-2 max-sm:[&_pre]:min-w-0 max-sm:[&_pre]:whitespace-pre-wrap max-sm:[&_pre]:[overflow-wrap:anywhere]">
			<Suspense fallback={<pre>{script}</pre>}>
				<FilePreview path="script.js" content={script} truncated={false} />
			</Suspense>
		</div>
	);
	return (
		<div className="space-y-2">
			<details
				open={expanded}
				onToggle={(e) => {
					if (e.currentTarget.open !== expanded) setChosenOpen(e.currentTarget.open);
				}}
				className="tool-line group min-w-0 rounded-xl border border-transparent open:border-border open:bg-card/55 transition-colors"
			>
				<summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-2 py-1.5 text-[13px] text-muted-foreground hover:bg-secondary/60 select-none group-open:px-3 group-open:py-2">
					{glyph && <HugeiconsIcon className="shrink-0" icon={glyph} size={15} />}
					<span
						className={cn(
							"min-w-0 truncate font-medium group-open:text-foreground",
							running && "tool-line-running",
						)}
					>
						{tool.status === "done" || running
							? meta.label
							: meta.attemptLabel.replace(/^./, (letter) => letter.toUpperCase())}
					</span>
					{steps.length > 0 && (
						<span className="shrink-0 text-muted-foreground tabular-nums">
							{steps.length} {steps.length === 1 ? "call" : "calls"}
							{failed > 0 && <span className="text-destructive"> · {failed} failed</span>}
						</span>
					)}
					{tool.durationMs !== undefined && (
						<span className="ml-auto hidden shrink-0 tabular-nums text-xs text-muted-foreground group-open:sm:inline">
							{tool.durationMs < 1000
								? `${Math.round(tool.durationMs)} ms`
								: `${(tool.durationMs / 1000).toFixed(1)} s`}
						</span>
					)}
					{meta.detail && <span className="text-muted-foreground">· {meta.detail}</span>}
					{detail && !conciseCommand && !(expanded && running && tool.name === "bash") && (
						<span
							title={detail}
							className={cn("file-preview min-w-0 truncate font-mono text-xs", fileTool && "text-foreground")}
						>
							{tool.name === "bash" ? (
								<ToolText path="command.sh" text={detail} live={tool.status === "preparing"} />
							) : (
								detail
							)}
						</span>
					)}
					{range && (
						<span title="Requested lines" className="text-xs tabular-nums text-muted-foreground shrink-0">
							{range}
						</span>
					)}
					{(tool.status === "preparing" || (running && tool.name !== "codemode")) && (
						<span className="ml-auto inline-flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
							<span
								aria-hidden="true"
								className="size-1.5 rounded-full bg-in-progress motion-safe:animate-pulse"
							/>
							{running ? "Running" : "Preparing"}
						</span>
					)}
					{progress && !expanded && (
						<span className="min-w-0 max-w-[40%] truncate text-[11px] text-muted-foreground group-open:hidden">
							{progress}
						</span>
					)}
					{tool.status === "waiting_approval" && <Badge variant="warning">Waiting approval</Badge>}
					{tool.status === "cancelled" && <Badge variant="warning">Cancelled</Badge>}
					{tool.status === "denied" && <Badge variant="warning">Declined</Badge>}
					{card?.badge}
					{card?.status ??
						((tool.status === "error" || tool.isError) && !failed ? (
							<Badge variant="destructive">Error</Badge>
						) : null)}
					<HugeiconsIcon
						className="tool-line-chevron shrink-0 text-muted-foreground transition-transform duration-150"
						icon={ArrowRight01Icon}
						size={13}
					/>
				</summary>
				{expanded && (
					<div className="space-y-2 px-3 pb-3 pt-1 text-xs">
						{tool.omitted && <PartialOutput {...tool.omitted} />}
						{tool.subject && tool.name !== "write" && tool.name !== "edit" && (
							<div className="break-all text-muted-foreground">Target · {JSON.stringify(tool.subject)}</div>
						)}
						{draft ? (
							<FileDraft path={path} draft={draft} preparing={tool.status === "preparing"} />
						) : (
							(card?.detail ?? (
								<>
									{scriptView ? (
										hasResultCard && tool.status === "done" && !failed ? (
											<details className="text-muted-foreground">
												<summary className="w-fit cursor-pointer py-1 text-xs">Script source</summary>
												{scriptView}
											</details>
										) : (
											scriptView
										)
									) : (
										(tool.argumentPreview || Object.keys(tool.arguments).length > 0) && (
											<pre className="file-preview max-h-36 overflow-auto rounded-md bg-secondary/50 p-2 font-mono text-[11px] text-muted-foreground whitespace-pre-wrap break-all">
												<ToolText
													path="args.json"
													text={tool.argumentPreview ?? JSON.stringify(tool.arguments, null, 2)}
													live={tool.status === "preparing"}
												/>
											</pre>
										)
									)}
									{tool.result && steps.length === 0 && (
										<ToolOutput text={tool.result} path={reading ? path : ""} live={running} />
									)}
								</>
							))
						)}
						{tool.parentCallId &&
							card?.detail &&
							tool.result &&
							(tool.name === "write" || tool.name === "edit") && (
								<details className="text-muted-foreground">
									<summary className="w-fit cursor-pointer py-1 text-xs">Tool output</summary>
									<ToolOutput text={tool.result} />
								</details>
							)}
						{steps.length > 0 && (
							<fieldset aria-label="Script calls" className="min-w-0 space-y-1 border-l border-border pl-2">
								{steps.map((step) => (
									<ToolRow key={step.id} tool={step} />
								))}
							</fieldset>
						)}
						{steps.length > 0 && tool.result && (
							<details className="text-muted-foreground">
								<summary className="w-fit cursor-pointer py-1 text-xs">Script output</summary>
								<ToolOutput text={tool.result} />
							</details>
						)}
					</div>
				)}
			</details>
			{card?.after}
			{tool.name === "propose_appearance" && tool.status === "done" && !tool.isError && (
				<Suspense fallback={<span className="text-muted-foreground text-xs">Loading appearance…</span>}>
					<AppearanceProposalCard value={tool.details?.appearance} />
				</Suspense>
			)}
			{sharedAttachment && (
				<>
					<a
						className="flex max-w-sm items-center gap-3 rounded-xl border border-border bg-card p-3 hover:border-ring/50 transition-colors"
						download={sharedAttachment.filename}
						href={downloadUrl}
					>
						{sharedAttachment.modality === "image" ? (
							<img
								alt={sharedAttachment.filename}
								className="size-11 rounded-lg object-cover border border-border"
								src={downloadUrl}
							/>
						) : (
							<div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-secondary text-muted-foreground">
								<HugeiconsIcon icon={File02Icon} size={18} />
							</div>
						)}
						<div className="min-w-0 flex-1">
							<div className="truncate text-sm font-medium text-foreground">{sharedAttachment.filename}</div>
							<div className="text-xs text-muted-foreground">{formatBytes(sharedAttachment.sizeBytes)}</div>
						</div>
						<HugeiconsIcon className="shrink-0 text-muted-foreground" icon={Download01Icon} size={16} />
					</a>
					<DocumentPreview file={sharedAttachment} />
				</>
			)}
		</div>
	);
}

export function ToolGroup({ tools }: { tools: TranscriptToolCall[] }) {
	const hasActive = tools.some(
		(t) => t.status === "preparing" || t.status === "running" || t.status === "waiting_approval",
	);
	const [chosen, setChosen] = useState<boolean>();
	const open = chosen ?? (hasActive || tools.some((t) => showResult(t) || t.isError || t.status === "error"));
	const scripts = new Map<string, TranscriptToolCall[]>();
	for (const tool of tools) if (tool.name === "codemode") scripts.set(tool.id, []);
	const rows = tools.filter((tool) => {
		const parent = tool.parentCallId && scripts.get(tool.parentCallId);
		if (!parent) return true;
		parent.push(tool);
		return false;
	});
	const render = (tool: TranscriptToolCall) => {
		const steps = scripts.get(tool.id);
		return <ToolRow key={tool.id} tool={tool} {...(steps && { steps })} />;
	};
	if (rows.length === 1 && rows[0]) return render(rows[0]);
	const summary = summarizeToolSteps(tools);

	return (
		<details
			className="tool-line space-y-1"
			onToggle={(e) => {
				if (e.currentTarget.open !== open) setChosen(e.currentTarget.open);
			}}
			open={open}
		>
			<summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-md px-2 py-1 text-[13px] font-medium text-muted-foreground hover:bg-secondary/60 hover:text-foreground select-none">
				<HugeiconsIcon
					className="tool-line-chevron transition-transform duration-150"
					icon={ArrowRight01Icon}
					size={12}
				/>
				<span className={cn(hasActive && "tool-line-running text-foreground")}>{summary}</span>
			</summary>
			{open && <div className="ml-2 border-l border-border pl-2 space-y-1">{rows.map(render)}</div>}
		</details>
	);
}
