import { WorkspaceView } from "@/extensions/workspace-context";
import { useLabels } from "@/lib/language";
import {
	isCommandTool,
	trySchema,
	SharedFileSchema,
	DocumentLinkSchema,
	readToolName,
	summarizeToolSteps,
	toolDetailSummary,
	type TranscriptToolCall,
} from "@tome/shared";
import { ArrowRight01Icon, Download01Icon, File02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { memo, lazy, Suspense, useContext, useMemo, useState } from "react";
import { ActiveViews } from "@/extensions/conversation-views";
import { cn } from "@/lib/class-names";
import { formatBytes } from "@/lib/display-format";
import { DocumentPreview } from "../../attachments/web/document-preview";
import { CommandSource, CommandText, ToolText } from "./tool-text";
import { FileDraft } from "./file-draft";
import { Badge } from "@/components/ui/primitives";

const AppearanceProposalCard = lazy(async () => ({
	default: (await import("../../appearance/web/appearance-proposal")).AppearanceProposalCard,
}));
const ModelResult = lazy(() => import("../../providers/web/model-result"));
const FilePreview = lazy(() => import("../../attachments/web/file-preview"));

function ToolOutput({ text, path = "", live = false }: { text: string; path?: string; live?: boolean }) {
	return (
		<pre className="file-preview max-h-56 overflow-auto rounded-lg bg-background p-3 font-mono text-xs text-foreground whitespace-pre-wrap [overflow-wrap:anywhere]">
			{path ? <ToolText text={text} path={path} live={live} /> : <CommandText text={text} live={live} />}
		</pre>
	);
}

function PartialOutput({ bytes, lines }: NonNullable<TranscriptToolCall["omitted"]>) {
	const t = useLabels();

	const size = formatBytes(bytes);
	const missing = lines
		? lines === 1
			? t("1 line omitted ({size})", { size })
			: t("{count} lines omitted ({size})", { count: lines, size })
		: t("{size} omitted", { size });
	return (
		<div className="text-xs text-muted-foreground">
			{t("Partial output ·")} {missing}
		</div>
	);
}

function documentResult(tool: TranscriptToolCall) {
	return ["create_document", "edit_document", "create_board", "edit_board"].includes(tool.name);
}

function modelResult(tool: TranscriptToolCall) {
	return tool.name === "generate_image" || tool.name === "classify";
}

export function showResult(tool: TranscriptToolCall) {
	return tool.name === "propose_appearance" || tool.name === "send_file" || modelResult(tool) || documentResult(tool);
}

type ToolExpansion = "auto" | "active" | "all";

function isActive(tool: TranscriptToolCall) {
	return tool.status === "preparing" || tool.status === "running" || tool.status === "waiting_approval";
}

type RowProps = {
	expand?: ToolExpansion;
	defaultOpen?: boolean;
	tool: TranscriptToolCall;
	steps?: TranscriptToolCall[];
};

export const ToolRow = memo(function ToolRow(props: RowProps) {
	const row = <DefaultToolRow {...props} />;
	const value = { tool: props.tool, steps: props.steps ?? [] };
	return (
		<WorkspaceView slot="ToolCall" value={value}>
			{row}
		</WorkspaceView>
	);
});

// Only offer a link to a workspace-relative file. The host rechecks access when opening it.
function fileLocation(path: string, root: string) {
	const prefix = `${root.replaceAll("\\", "/").replace(/\/$/, "")}/`;
	const normalized = /^[a-z]:[\\/]/i.test(root) ? path.replaceAll("\\", "/") : path;
	const relative = normalized.startsWith(prefix) ? normalized.slice(prefix.length) : normalized;
	if (/^(?:[\\/~]|[a-z]:)/i.test(relative) || relative.includes("\\")) return;
	const parts = relative.split("/").filter((part) => part && part !== ".");
	if (!parts.length || parts.includes("..")) return;
	return { folder: parts.slice(0, -1).join("/") || ".", file: parts.join("/") };
}

function DefaultToolRow({ tool, steps = [], defaultOpen, expand = "auto" }: RowProps) {
	const t = useLabels();

	const active = tool.status === "running";
	const running = active && !tool.parked;
	const meta = readToolName(tool.name, false, t);
	const detail = toolDetailSummary(tool.name, tool.arguments);
	const script = tool.name === "codemode" && typeof tool.arguments.code === "string" ? tool.arguments.code : undefined;
	const [chosenOpen, setChosenOpen] = useState<boolean>();
	const hasResultCard = steps.some(showResult);
	const draft = tool.status === "preparing" || active ? tool.draft : undefined;
	const reading = tool.name === "read";
	const command = isCommandTool(tool.name);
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
			? t("Lines {first}–{last}", { first: String(first), last: String(first + count - 1) })
			: undefined;
	const expanded =
		chosenOpen ??
		defaultOpen ??
		(expand === "all" ||
			(expand === "active" && isActive(tool)) ||
			!!draft ||
			hasResultCard ||
			(active && (tool.name === "codemode" || command)));
	const output = running && !expanded ? tool.result?.trimEnd() : undefined;
	const progress = output?.slice(output.lastIndexOf("\n") + 1).trim();
	const readInHeader =
		expanded &&
		reading &&
		path &&
		path === detail &&
		Object.keys(tool.arguments).every(
			(name) => name === "path" || (range && (name === "offset" || name === "limit")),
		);
	const missingFile = reading && tool.status === "error" && tool.result?.startsWith("<runtime>\n[error] ENOENT:");
	const fileTool = tool.name === "write" || tool.name === "edit";
	const failed = steps.filter((step) => step.status === "error" || step.isError).length;
	const workspace = useContext(ActiveViews);
	const target =
		workspace?.files.root && (fileTool || reading) && tool.status === "done" && !tool.isError && path
			? fileLocation(path, workspace.files.root)
			: undefined;
	const view = workspace?.views.find((entry) => entry.tools.includes(tool.name));
	const card = useMemo(() => view?.card?.(tool, expanded), [view, tool, expanded]);
	const sharedAttachment =
		tool.name === "send_file" ? trySchema(SharedFileSchema, tool.details?.attachment).data : undefined;
	const savedDoc =
		documentResult(tool) && tool.status === "done" && !tool.isError
			? trySchema(DocumentLinkSchema, tool.details?.document).data
			: undefined;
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
			<div className="tool-line activity-line min-w-0" data-expanded={expanded}>
				<div className="tool-header relative">
					<button
						type="button"
						aria-expanded={expanded}
						aria-description={detail || undefined}
						className={cn("min-w-0 text-start after:absolute after:inset-0", expanded && reading && "shrink-0")}
						onClick={() => setChosenOpen(!expanded)}
					>
						<span
							className={cn(
								"block truncate",
								expanded && "text-foreground",
								running && "tool-line-running text-foreground",
							)}
						>
							{running
								? meta.runningLabel
								: tool.status === "done"
									? meta.label
									: meta.attemptLabel.replace(/^./, (letter) => letter.toUpperCase())}
						</span>
					</button>
					{steps.length > 0 && (
						<span className="shrink-0 text-muted-foreground tabular-nums">
							{steps.length === 1 ? t("1 call") : t("{count} calls", { count: steps.length })}
							{failed > 0 && (
								<span className="text-destructive"> · {t("{count} failed", { count: failed })}</span>
							)}
						</span>
					)}
					{meta.detail && (
						<span
							title={meta.detail}
							className={cn(
								"min-w-0 max-w-[40%] truncate text-muted-foreground",
								expanded && "whitespace-normal [overflow-wrap:anywhere]",
							)}
						>
							· {meta.detail}
						</span>
					)}
					{target && workspace ? (
						<button
							type="button"
							aria-label={t("Open {file} in Files", { file: target.file })}
							title={t("Open {file} in Files", { file: target.file })}
							className={cn(
								"relative min-h-6 min-w-0 cursor-pointer rounded-sm text-in-progress underline-offset-3 hover:underline focus-visible:underline",
								expanded ? "text-start whitespace-pre-wrap [overflow-wrap:anywhere]" : "truncate",
							)}
							onClick={() => {
								workspace.files.go(target);
								workspace.select("files");
							}}
						>
							{detail}
						</button>
					) : (
						detail &&
						!(expanded && command && (draft || card?.detail)) && (
							<span
								title={detail}
								className={cn(
									"file-preview min-w-0 font-mono text-xs",
									command && "flex-1",
									expanded && reading ? "whitespace-pre-wrap [overflow-wrap:anywhere]" : "truncate",
									fileTool && "text-foreground",
								)}
							>
								{command ? (
									<CommandSource name={tool.name} text={detail} live={tool.status === "preparing"} />
								) : (
									detail
								)}
							</span>
						)
					)}
					{range && (
						<span title={t("Requested lines")} className="text-xs tabular-nums text-muted-foreground shrink-0">
							{range}
						</span>
					)}
					{(tool.status === "preparing" || (running && meta.runningLabel === meta.label)) && (
						<span className="ms-auto inline-flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
							<span
								aria-hidden="true"
								className="size-1.5 rounded-full bg-in-progress motion-safe:animate-pulse"
							/>
							{running ? t("Running") : t("Preparing")}
						</span>
					)}
					{active && tool.parked && <span className="text-muted-foreground text-xs">{t("Waiting")}</span>}
					{tool.status === "waiting_approval" && <Badge variant="warning">{t("Waiting for approval")}</Badge>}
					{tool.status === "cancelled" && <Badge variant="warning">{t("Cancelled")}</Badge>}
					{tool.status === "denied" && <Badge variant="warning">{t("Declined")}</Badge>}
					{card?.badge}
					{card?.status ??
						((tool.status === "error" || (tool.isError && tool.status !== "cancelled")) && !failed ? (
							<Badge variant="destructive">{t("Error")}</Badge>
						) : null)}
					{expanded && tool.durationMs !== undefined && (
						<span className="tool-elapsed ms-auto hidden shrink-0 tabular-nums text-xs text-muted-foreground sm:inline">
							{tool.durationMs < 1000
								? `${Math.round(tool.durationMs)} ms`
								: `${(tool.durationMs / 1000).toFixed(1)} s`}
						</span>
					)}
					<HugeiconsIcon
						className="tool-line-chevron shrink-0 text-muted-foreground transition-transform duration-150"
						icon={ArrowRight01Icon}
						size={13}
					/>
				</div>
				{progress && (
					<p className="line-clamp-2 pb-0.5 text-xs leading-5 text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
						{progress}
					</p>
				)}
				{expanded && (
					<div className="tool-output space-y-2 pt-1 pb-2 text-xs">
						{tool.omitted && <PartialOutput {...tool.omitted} />}
						{tool.subject && tool.name !== "write" && tool.name !== "edit" && (
							<div className="break-all text-muted-foreground">
								{t("Target ·")} {JSON.stringify(tool.subject)}
							</div>
						)}
						{draft ? (
							<FileDraft path={path} draft={draft} preparing={tool.status === "preparing"} />
						) : (
							(card?.detail ?? (
								<>
									{scriptView ? (
										hasResultCard && tool.status === "done" && !failed ? (
											<details className="text-muted-foreground">
												<summary className="w-fit cursor-pointer py-1 text-xs">
													{t("Script source")}
												</summary>
												{scriptView}
											</details>
										) : (
											scriptView
										)
									) : (
										(tool.argumentPreview || (!readInHeader && Object.keys(tool.arguments).length > 0)) && (
											<pre className="file-preview max-h-36 overflow-auto rounded-md bg-secondary/50 p-2 font-mono text-[11px] text-muted-foreground whitespace-pre-wrap break-all">
												<ToolText
													path="args.json"
													text={tool.argumentPreview ?? JSON.stringify(tool.arguments, null, 2)}
													live={tool.status === "preparing"}
												/>
											</pre>
										)
									)}
									{tool.result &&
										steps.length === 0 &&
										(missingFile ? (
											<>
												<p className="text-sm">{t("File not found.")}</p>
												<details className="text-muted-foreground">
													<summary className="w-fit cursor-pointer py-1 text-xs">
														{t("Technical details")}
													</summary>
													<ToolOutput text={tool.result} />
												</details>
											</>
										) : (
											<ToolOutput
												text={tool.result}
												path={reading && !tool.isError ? path : ""}
												live={running}
											/>
										))}
								</>
							))
						)}
						{tool.parentCallId &&
							card?.detail &&
							tool.result &&
							(tool.name === "write" || tool.name === "edit") && (
								<details className="text-muted-foreground">
									<summary className="w-fit cursor-pointer py-1 text-xs">{t("Tool output")}</summary>
									<ToolOutput text={tool.result} />
								</details>
							)}
						{steps.length > 0 && (
							<fieldset aria-label={t("Script calls")} className="min-w-0 space-y-1 border-s border-border ps-2">
								{steps.map((step) => (
									<ToolRow key={step.id} tool={step} expand={expand} />
								))}
							</fieldset>
						)}
						{steps.length > 0 && tool.result && (
							<details className="text-muted-foreground">
								<summary className="w-fit cursor-pointer py-1 text-xs">{t("Script output")}</summary>
								<ToolOutput text={tool.result} />
							</details>
						)}
					</div>
				)}
			</div>
			{card?.after}
			{savedDoc && workspace?.documents && (
				<button
					type="button"
					className="inline-flex max-w-full items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm hover:bg-accent"
					aria-label={t("Open {title} in Notes", { title: savedDoc.title })}
					onClick={() => {
						workspace.documents?.choose(savedDoc.id);
						workspace.select("notes");
					}}
				>
					<HugeiconsIcon icon={File02Icon} size={16} aria-hidden="true" className="shrink-0" />
					<span className="min-w-0 truncate">{savedDoc.title}</span>
					<span className="shrink-0 text-xs text-muted-foreground">{t("Open in Notes")}</span>
				</button>
			)}
			{modelResult(tool) && tool.status === "done" && !tool.isError && (
				<Suspense fallback={<span className="text-muted-foreground text-xs">{t("Loading result…")}</span>}>
					<ModelResult tool={tool} />
				</Suspense>
			)}
			{tool.name === "propose_appearance" && tool.status === "done" && !tool.isError && (
				<Suspense fallback={<span className="text-muted-foreground text-xs">{t("Loading appearance…")}</span>}>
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

export const ToolGroup = memo(function ToolGroup({
	tools,
	expand = "auto",
}: {
	tools: TranscriptToolCall[];
	expand?: ToolExpansion;
}) {
	const labels = useLabels();
	const hasActive = tools.some(isActive);
	const [chosen, setChosen] = useState<boolean>();
	const open =
		chosen ??
		(expand === "all" || hasActive || tools.some((t) => showResult(t) || t.isError || t.status === "error"));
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
		return <ToolRow key={tool.id} tool={tool} expand={expand} {...(steps && { steps })} />;
	};
	if (rows.length === 1 && rows[0]) return render(rows[0]);
	const summary = summarizeToolSteps(tools, labels);

	return (
		<details
			className="tool-line activity-line space-y-1"
			onToggle={(e) => {
				if (e.currentTarget.open !== open) setChosen(e.currentTarget.open);
			}}
			open={open}
		>
			<summary className="w-fit max-w-full">
				<span className={cn(hasActive && !open && "tool-line-running text-foreground")}>
					{hasActive && open
						? rows.length === 1
							? labels("1 step")
							: labels("{count} steps", { count: rows.length })
						: summary}
				</span>
				<HugeiconsIcon
					className="tool-line-chevron shrink-0 transition-transform duration-150"
					icon={ArrowRight01Icon}
					size={13}
				/>
			</summary>
			{open && <div className="space-y-1">{rows.map(render)}</div>}
		</details>
	);
});
