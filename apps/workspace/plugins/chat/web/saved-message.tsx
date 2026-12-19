import { ReasoningSummary } from "./reasoning-summary";
import type { TranscriptMessage } from "@tome/shared";
import {
	Alert02Icon,
	MoreHorizontalIcon,
	GitBranchIcon,
	PencilEdit01Icon,
	RefreshIcon,
	ArrowRight01Icon,
	File02Icon,
	SparklesIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useWorkspace } from "@/extensions/workspace-context";
import { type ReactNode, Suspense, memo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ToolGroup } from "../../tools/web/tool-steps";
import { cn } from "@/lib/class-names";

import { CopyButton } from "@/components/copy-button";
import { DocumentPreview } from "../../attachments/web/document-preview";
import { Button, Textarea } from "@/components/ui/primitives";

function RichMessage({ content, isAnimating }: { content: string; isAnimating: boolean }) {
	const { data: RichText } = useQuery({
		queryKey: ["message-markdown"],
		queryFn: async () => (await import("./message-markdown")).default,
		staleTime: "static",
		throwOnError: true,
	});
	const pending = <div className="text-conversation whitespace-pre-wrap break-words">{content}</div>;
	return RichText ? (
		<Suspense fallback={pending}>
			<RichText content={content} isAnimating={isAnimating} />
		</Suspense>
	) : (
		pending
	);
}

export function MessageContent({ children }: { children: ReactNode }) {
	return children;
}

export function MessageMarkdown({ content, isAnimating }: { content: string; isAnimating?: boolean }) {
	if (!isAnimating && /^\p{L}[\p{L}\p{N} ,!?…'’-]*\.?$/u.test(content)) {
		return (
			<div className="typeset-reply" data-reply-prose="">
				<p>{content}</p>
			</div>
		);
	}
	return <RichMessage content={content} isAnimating={isAnimating ?? false} />;
}

function SecondaryActions({ children }: { children: ReactNode }) {
	const [visible, setVisible] = useState(false);
	return (
		<>
			<button
				type="button"
				className="grid size-9 place-items-center rounded-lg hover:bg-secondary md:hidden"
				aria-label="Message actions"
				aria-expanded={visible}
				onClick={() => setVisible(!visible)}
			>
				<HugeiconsIcon icon={MoreHorizontalIcon} size={17} />
			</button>
			<span className={cn("items-center gap-0.5 md:flex", visible ? "flex" : "hidden")}>{children}</span>
		</>
	);
}

export interface MessageActions<EditResult = Promise<void>> {
	onRetry?: () => void;
	onRegenerate?: (index: number) => void;
	onEditAndFork?: (index: number, content: string) => EditResult;
	onForkFromEntry?: (entryId: number) => void;
}
export type MessageEdit = { id: string; content: string } | null;

export const SavedMessage = memo(function SavedMessage({
	msg,
	index,
	busy,
	hiddenCalls,
	edit,
	setEdit,
	onRetry,
	onEditAndFork,
	onRegenerate,
	onForkFromEntry,
}: MessageActions<void> & {
	msg: TranscriptMessage;
	index: number;
	busy: boolean;
	hiddenCalls: ReadonlySet<string> | undefined;
	edit: MessageEdit;
	setEdit: (next: MessageEdit) => void;
}) {
	const { Message = MessageContent } = useWorkspace();
	const entryId = msg.forkEntryId;
	const fork = onForkFromEntry && entryId !== undefined && (
		<Button
			size="icon"
			title="Fork here"
			aria-label="Fork here"
			variant="ghost"
			disabled={busy}
			onClick={() => onForkFromEntry(entryId)}
		>
			<HugeiconsIcon icon={GitBranchIcon} size={15} />
		</Button>
	);
	if (msg.role === "user") {
		return (
			<div data-message="" className="flex flex-col items-end gap-1.5">
				{msg.skillSlug && (
					<span className="inline-flex items-center gap-1 rounded-full bg-in-progress/12 px-2.5 py-0.5 text-[11px] font-medium text-in-progress">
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
				{msg.content && (
					<Message author="user" text={msg.content} streaming={false}>
						<div
							data-chat-message="user"
							className="max-w-[82%] rounded-2xl bg-accent px-4 py-2.5 text-conversation leading-relaxed text-foreground whitespace-pre-wrap break-words"
						>
							{msg.guest && (
								<strong className="block mb-1 text-xs text-muted-foreground">
									{msg.guest.name} · {msg.guest.delivery === "steer" ? "Steer" : "Follow-up"}
								</strong>
							)}
							{msg.content}
						</div>
					</Message>
				)}
				{edit?.id === msg.id && onEditAndFork ? (
					<form
						className="w-full max-w-xl space-y-2"
						onSubmit={(event) => {
							event.preventDefault();
							const content = edit.content.trim();
							if (content) {
								setEdit(null);
								void onEditAndFork(index, content);
							}
						}}
					>
						<Textarea
							aria-label="Edited message"
							value={edit.content}
							onChange={(event) => setEdit({ id: msg.id, content: event.target.value })}
						/>
						<Button type="submit" size="sm" disabled={!edit.content.trim() || busy}>
							Send as new branch
						</Button>
						<Button type="button" size="sm" variant="ghost" onClick={() => setEdit(null)}>
							Cancel
						</Button>
					</form>
				) : (
					<div data-message-actions="" className="flex gap-0.5 text-muted-foreground">
						<SecondaryActions>
							{onEditAndFork && (
								<Button
									size="icon"
									title="Edit and fork"
									aria-label="Edit and fork"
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
				)}
			</div>
		);
	}

	if (msg.isCompaction) {
		return (
			<details className="tool-line rounded-xl border border-border bg-secondary/35 px-3.5 py-2.5 text-xs">
				<summary className="flex cursor-pointer list-none items-center gap-2 font-medium text-muted-foreground hover:text-foreground select-none">
					<HugeiconsIcon
						className="tool-line-chevron transition-transform duration-150"
						icon={ArrowRight01Icon}
						size={12}
					/>
					<span>Context compacted</span>
				</summary>
				<div className="mt-2 border-t border-border pt-2 text-xs leading-relaxed text-muted-foreground whitespace-pre-wrap">
					{msg.content}
				</div>
			</details>
		);
	}

	const calls = hiddenCalls ? msg.toolCalls?.filter((tool) => !hiddenCalls.has(tool.id)) : msg.toolCalls;
	if (msg.toolCalls?.length && !calls?.length && !msg.content && !msg.thinking && !msg.errorMessage) return null;
	return (
		<div data-message="" className="group space-y-2.5">
			{msg.thinking && <ReasoningSummary summary={msg.thinking} />}

			{calls && calls.length > 0 && (
				<div className="flex items-start gap-1">
					<div className="min-w-0 flex-1">
						<ToolGroup tools={calls} />
					</div>
					{!msg.content && fork && (
						<div data-message-actions="" className="text-muted-foreground">
							<SecondaryActions>{fork}</SecondaryActions>
						</div>
					)}
				</div>
			)}

			{msg.content && (
				<Message author="assistant" text={msg.content} streaming={false}>
					<MessageMarkdown content={msg.content} />
				</Message>
			)}
			{msg.content && (
				<div
					data-message-actions=""
					data-reply-actions=""
					className="flex items-center gap-0.5 text-muted-foreground"
				>
					<CopyButton compact label="Copy reply" text={msg.content} />
					<SecondaryActions>
						{onRegenerate && (
							<Button
								size="icon"
								variant="ghost"
								aria-label="Regenerate"
								title="Regenerate"
								disabled={busy}
								onClick={() => onRegenerate(index)}
							>
								<HugeiconsIcon icon={RefreshIcon} size={15} />
							</Button>
						)}
						{fork}
					</SecondaryActions>
				</div>
			)}
			{msg.errorMessage && (
				<div className="flex items-start justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/8 p-3.5 text-sm">
					<div className="flex items-start gap-2.5">
						<HugeiconsIcon className="mt-0.5 shrink-0 text-destructive" icon={Alert02Icon} size={16} />
						<div className="space-y-0.5">
							<div className="font-medium text-foreground">Stopped</div>
							<div className="text-xs text-muted-foreground">{msg.errorMessage}</div>
						</div>
					</div>
					{onRetry && (
						<Button onClick={onRetry} size="sm" variant="outline">
							Retry
						</Button>
					)}
				</div>
			)}
		</div>
	);
});
