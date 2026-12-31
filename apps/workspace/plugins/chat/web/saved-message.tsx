import { WorkspaceView } from "@/extensions/workspace-context";
import { useLabels } from "@/lib/language";
import { AssistantReply } from "./reply-stream";
import { plainReply } from "./answers/answer-fence";
import { modelTimeout } from "../model-timeout";
import { ReplyTimeout } from "./reply-timeout";
import { ReasoningSummary } from "./reasoning-summary";
import { CompactionSummary } from "./compaction";
import type { TranscriptMessage, TranscriptToolCall } from "@tome/shared";
import {
	Alert02Icon,
	MoreHorizontalIcon,
	GitBranchIcon,
	PencilEdit01Icon,
	RefreshIcon,
	MessageSquareQuoteIcon,
	File02Icon,
	SparklesIcon,
	TimelineIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type ReactNode, memo, useState, lazy, Suspense } from "react";
import { ToolGroup } from "../../tools/web/tool-steps";
import { cn } from "@/lib/class-names";

import { CopyButton } from "@/components/copy-button";
import { DocumentPreview } from "../../attachments/web/document-preview";
import { PromptReview, type PromptReviewInput } from "./prompt-review";
import { Button, Textarea } from "@/components/ui/primitives";

function SecondaryActions({ children, label }: { children: ReactNode; label?: string }) {
	const t = useLabels();

	const [visible, setVisible] = useState(false);
	return (
		<>
			<button
				type="button"
				className="grid size-10 place-items-center rounded-lg hover:bg-secondary md:hidden"
				aria-label={label ?? t("Message actions")}
				aria-expanded={visible}
				onClick={() => setVisible(!visible)}
			>
				<HugeiconsIcon icon={MoreHorizontalIcon} size={17} />
			</button>
			<span className={cn("items-center gap-0.5 md:flex", visible ? "flex" : "hidden")}>{children}</span>
		</>
	);
}

const ReportProposal = lazy(() => import("../../reports/web/proposal"));

type EditResult = Promise<undefined | PromptReviewInput>;
export interface MessageActions<Result = EditResult> {
	onQuote?: (body: string) => void;
	onShowSteps?: (id: string) => void;
	onRetry?: (index: number) => void;
	onRegenerate?: (index: number) => void;
	onEditAndFork?: (
		original: TranscriptMessage,
		previous: TranscriptMessage | undefined,
		content: string,
		extras?: TranscriptMessage["templateExtras"],
	) => Result;
	onForkFromEntry?: (entryId: number) => void;
}
export type MessageEdit = {
	id: string;
	content: string;
	saving?: boolean;
	error?: string;
	review?: PromptReviewInput;
} | null;

export const SavedMessage = memo(function SavedMessage({
	msg,
	previous,
	showSummary,
	expandTools,
	index,
	busy,
	hiddenCalls,
	latest,
	edit,
	setEdit,
	onQuote,
	onRetry,
	onEditAndFork,
	onRegenerate,
	onShowSteps,
	onForkFromEntry,
}: MessageActions<EditResult | undefined> & {
	msg: TranscriptMessage;
	previous: TranscriptMessage | undefined;
	showSummary: boolean;
	expandTools: boolean;
	index: number;
	busy: boolean;
	hiddenCalls: ReadonlyMap<string, TranscriptToolCall> | undefined;
	latest: boolean;
	edit: MessageEdit;
	setEdit: (next: MessageEdit) => void;
}) {
	const t = useLabels();
	const entryId = msg.forkEntryId;
	const fork = onForkFromEntry && entryId !== undefined && (
		<Button
			size="icon"
			title={t("Fork here")}
			aria-label={t("Fork here")}
			variant="ghost"
			disabled={busy}
			onClick={() => onForkFromEntry(entryId)}
		>
			<HugeiconsIcon icon={GitBranchIcon} size={15} />
		</Button>
	);
	async function sendEdit(extras?: TranscriptMessage["templateExtras"]) {
		const content = edit?.content.trim();
		if (!edit || !content || busy || !onEditAndFork) return;
		const draft = { id: msg.id, content: edit.content };
		setEdit({ ...draft, saving: true });
		try {
			const review = await onEditAndFork(msg, previous, content, extras);
			setEdit(review ? { ...draft, review } : null);
		} catch (error) {
			setEdit({ ...draft, error: error instanceof Error ? error.message : String(error) });
		}
	}
	if (msg.role === "user") {
		return (
			<div data-message="" className="flex flex-col items-end gap-1.5">
				{msg.skillSlug && (
					<span className="inline-flex max-w-full items-center gap-1 rounded-full bg-in-progress/12 px-2.5 py-0.5 text-[11px] font-medium text-in-progress [overflow-wrap:anywhere]">
						<HugeiconsIcon icon={SparklesIcon} size={11} />/{msg.skillSlug}
					</span>
				)}
				{msg.attachments && msg.attachments.length > 0 && (
					<div className="flex max-w-full flex-wrap justify-end gap-2">
						{msg.attachments.map((att) =>
							att.modality === "image" ? (
								<a className="max-w-full" href={att.url} key={att.id} rel="noreferrer" target="_blank">
									<img
										alt={att.filename}
										className="max-h-48 max-w-full rounded-xl border border-border object-cover"
										src={att.url}
									/>
								</a>
							) : (
								<span key={att.id} className="inline-flex min-w-0 max-w-full items-center">
									<a
										className="inline-flex min-w-0 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs text-foreground hover:border-ring/50"
										download={att.filename}
										href={att.url}
									>
										<HugeiconsIcon className="shrink-0" icon={File02Icon} size={14} />
										<span className="truncate" title={att.filename}>
											{att.filename}
										</span>
									</a>
									<DocumentPreview file={att} />
								</span>
							),
						)}
					</div>
				)}
				{msg.mentions?.length ? (
					<p className="max-w-[82%] truncate text-xs text-muted-foreground">
						{t("Attached context")} · {msg.mentions.map((ref) => ref.name).join(", ")}
					</p>
				) : null}
				{msg.renderedPrompt && (
					<details className="max-w-full text-xs text-muted-foreground">
						<summary className="cursor-pointer">{t("Sent prompt")}</summary>
						<pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted p-3 text-foreground">
							{msg.renderedPrompt}
						</pre>
					</details>
				)}
				{msg.content && (
					<WorkspaceView slot="Message" value={{ author: "user", text: msg.content, streaming: false }}>
						<div
							data-chat-message="user"
							dir="auto"
							className="max-w-[82%] rounded-2xl bg-accent px-4 py-2.5 text-conversation leading-relaxed text-foreground whitespace-pre-wrap break-words"
						>
							{msg.guest && (
								<strong className="block mb-1 text-xs text-muted-foreground">
									{msg.guest.name} · {t(msg.guest.delivery === "steer" ? "Steer" : "Follow-up")}
								</strong>
							)}
							{msg.content}
						</div>
					</WorkspaceView>
				)}
				{edit?.id === msg.id && onEditAndFork ? (
					<form
						className="w-full max-w-xl space-y-2"
						onSubmit={(event) => {
							event.preventDefault();
							void sendEdit();
						}}
					>
						{edit.review && (
							<PromptReview
								{...edit.review}
								action={t("Send as new branch")}
								confirm={(choice) => void sendEdit(choice)}
								close={() => setEdit({ id: msg.id, content: edit.content })}
							/>
						)}
						<Textarea
							aria-label={t("Edited message")}
							readOnly={edit.saving}
							value={edit.content}
							onChange={(event) => setEdit({ id: msg.id, content: event.target.value })}
						/>
						{edit.error && (
							<p className="text-sm text-destructive [overflow-wrap:anywhere]" role="alert">
								{edit.error}
							</p>
						)}
						<Button type="submit" size="sm" disabled={!edit.content.trim() || busy}>
							{t("Send as new branch")}
						</Button>
						<Button type="button" size="sm" variant="ghost" disabled={edit.saving} onClick={() => setEdit(null)}>
							{t("Cancel")}
						</Button>
					</form>
				) : (
					(onEditAndFork || fork) && (
						<div
							data-message-actions=""
							className="flex flex-row-reverse items-center gap-0.5 text-muted-foreground md:flex-row"
						>
							<SecondaryActions label={t("Your message actions")}>
								{onEditAndFork && (
									<Button
										size="icon"
										title={t("Edit and fork")}
										aria-label={t("Edit and fork")}
										variant="ghost"
										disabled={busy}
										onClick={() => setEdit({ id: msg.id, content: msg.content })}
									>
										<HugeiconsIcon icon={PencilEdit01Icon} size={15} />
									</Button>
								)}
								{fork}
							</SecondaryActions>
						</div>
					)
				)}
			</div>
		);
	}

	if (msg.isCompaction) return <CompactionSummary text={msg.content} />;

	const timeout = modelTimeout(msg.errorMessage);
	const calls = hiddenCalls ? msg.toolCalls?.filter((tool) => !hiddenCalls.has(tool.id)) : msg.toolCalls;
	if (msg.toolCalls?.length && !calls?.length && !msg.content && !msg.thinking && !msg.errorMessage) return null;
	return (
		<div data-message="" className="group space-y-2.5">
			{msg.thinking && <ReasoningSummary summary={msg.thinking} defaultOpen={showSummary} />}

			{calls && calls.length > 0 && (
				<div className="flex items-start gap-1">
					<div className="min-w-0 flex-1">
						<ToolGroup tools={calls} expand={expandTools ? "all" : "auto"} />
					</div>
					{!msg.content && fork && (
						<div data-message-actions="" className="text-muted-foreground">
							{fork}
						</div>
					)}
				</div>
			)}

			{msg.content && (
				<AssistantReply
					content={msg.content}
					turn={previous?.id ?? ""}
					stage={latest ? "latest" : "history"}
					canAddToDraft={!msg.errorMessage && (!msg.toolCalls?.length || msg.isToolAnswer === true)}
				>
					<div
						data-message-actions=""
						data-reply-actions=""
						className="flex items-center gap-0.5 text-muted-foreground"
					>
						<CopyButton compact label={t("Copy reply")} text={msg.content} />
						{(onQuote || onRegenerate || onShowSteps || fork) && (
							<SecondaryActions>
								{onQuote && (
									<Button
										size="icon"
										variant="ghost"
										aria-label={t("Quote reply")}
										title={t("Quote reply")}
										onClick={() => onQuote(plainReply(msg.content))}
									>
										<HugeiconsIcon icon={MessageSquareQuoteIcon} size={15} />
									</Button>
								)}
								{onShowSteps && (
									<Button
										size="icon"
										variant="ghost"
										aria-label={t("Steps for this reply")}
										title={t("Steps for this reply")}
										onClick={() => onShowSteps(msg.id)}
									>
										<HugeiconsIcon icon={TimelineIcon} size={15} />
									</Button>
								)}
								{onRegenerate && (
									<Button
										size="icon"
										variant="ghost"
										aria-label={t("Regenerate")}
										title={t("Regenerate")}
										disabled={busy}
										onClick={() => onRegenerate(index)}
									>
										<HugeiconsIcon icon={RefreshIcon} size={15} />
									</Button>
								)}
								{fork}
							</SecondaryActions>
						)}
					</div>
				</AssistantReply>
			)}
			{msg.content?.includes("```tome-report") && (
				<Suspense fallback={null}>
					<ReportProposal content={msg.content} />
				</Suspense>
			)}
			{timeout ? (
				<ReplyTimeout timeout={timeout} />
			) : (
				msg.errorMessage && (
					<div className="flex items-start justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/8 p-3.5 text-sm">
						<div className="flex items-start gap-2.5">
							<HugeiconsIcon className="mt-0.5 shrink-0 text-destructive" icon={Alert02Icon} size={16} />
							<div className="space-y-0.5">
								<div className="font-medium text-foreground">{t("Stopped")}</div>
								<div className="max-h-40 overflow-y-auto text-xs text-muted-foreground [overflow-wrap:anywhere]">
									{msg.errorMessage}
								</div>
							</div>
						</div>
						{onRetry && (
							<Button disabled={busy} onClick={() => onRetry(index)} size="sm" variant="outline">
								{t("Retry")}
							</Button>
						)}
					</div>
				)
			)}
		</div>
	);
});
