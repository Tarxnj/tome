import { Cancel01Icon, File02Icon, SparklesIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { mentionLimit } from "@tome/shared";
import type { RefObject } from "react";
import { Button } from "@/components/ui/primitives";
import { formatBytes } from "@/lib/display-format";
import { useLabels } from "@/lib/language";
import type { useMessageFields } from "./opening-input";

export const unknownCommand = "Unknown command.";

export function DraftContext({
	fields,
	textarea,
	dismissCommands,
}: {
	fields: ReturnType<typeof useMessageFields>;
	textarea: RefObject<HTMLTextAreaElement | null>;
	dismissCommands: () => void;
}) {
	const t = useLabels();
	const {
		text,
		mentions: references,
		attachments,
		setAttachments,
		skillSlug,
		setSkillSlug,
		setTemplateRevision,
		uploadError,
		literal,
		update,
	} = fields;
	if (!skillSlug && !attachments.length && !references.length && !uploadError) return null;
	return (
		<div className="flex max-h-[min(26dvh,12rem)] flex-wrap items-center gap-2 overflow-y-auto overscroll-contain px-3.5 pt-3">
			{skillSlug && (
				<span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-in-progress/12 px-2.5 py-1 text-xs font-medium text-in-progress">
					<HugeiconsIcon icon={SparklesIcon} size={12} />
					<span className="min-w-0 wrap-anywhere">/{skillSlug}</span>
					<button
						aria-label={t("Remove skill")}
						className="grid shrink-0 place-items-center rounded-full hover:bg-in-progress/20 p-0.5 pointer-coarse:size-7 cursor-pointer"
						onClick={() => {
							setSkillSlug(null);
							setTemplateRevision(undefined);
							textarea.current?.focus();
						}}
						type="button"
					>
						<HugeiconsIcon icon={Cancel01Icon} size={11} />
					</button>
				</span>
			)}
			{references.length > mentionLimit && (
				<p role="alert" className="text-xs text-destructive">
					{t("Keep up to {count} context references.", { count: mentionLimit })}
				</p>
			)}
			{references.map((ref) => (
				<span
					key={`${ref.kind}:${ref.start}`}
					className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-lg border border-border bg-secondary/60 px-2 py-1 text-xs"
				>
					<span className="truncate">
						{ref.name}
						{ref.kind === "Extension" && ` · ${ref.source}`}
					</span>
					<span className="shrink-0 text-muted-foreground">
						{ref.kind === "Chat"
							? t("Recent messages")
							: ref.kind === "Extension"
								? ref.includesImage
									? t("Text and image")
									: t("Text context")
								: ref.kind === "Board"
									? t("Board")
									: ref.kind === "Passage"
										? t("Passage")
										: ref.kind}
					</span>
					<button
						type="button"
						className="grid shrink-0 place-items-center rounded p-0.5 hover:bg-accent pointer-coarse:size-7"
						aria-label={t("Detach context for {name}", { name: ref.name })}
						onClick={() => {
							update((current) => ({
								...current,
								mentions: current.mentions.filter((item) => item !== ref),
								uploadError: null,
							}));
							textarea.current?.focus();
						}}
					>
						<HugeiconsIcon icon={Cancel01Icon} size={12} />
					</button>
				</span>
			))}
			{attachments.map((att) => (
				<span
					className="inline-flex max-w-full items-center gap-2 rounded-lg border border-border bg-secondary/60 px-2 py-1 text-xs text-foreground"
					key={att.id}
				>
					{att.modality === "image" ? (
						<img alt={att.filename} className="size-6 rounded object-cover" src={att.url} />
					) : (
						<HugeiconsIcon className="text-muted-foreground" icon={File02Icon} size={14} />
					)}
					<span className="max-w-[140px] truncate">{att.filename}</span>
					<span className="text-[10px] text-muted-foreground">{formatBytes(att.sizeBytes)}</span>
					<button
						aria-label={t("Remove {name}", { name: att.filename })}
						className="grid shrink-0 place-items-center rounded hover:bg-accent p-0.5 pointer-coarse:size-7 text-muted-foreground hover:text-foreground cursor-pointer"
						onClick={() => {
							setAttachments((prev) => prev.filter((item) => item.id !== att.id));
							textarea.current?.focus();
						}}
						type="button"
					>
						<HugeiconsIcon icon={Cancel01Icon} size={11} />
					</button>
				</span>
			))}
			{uploadError && (
				<span
					role="alert"
					className="order-first min-w-0 text-xs whitespace-pre-line text-destructive wrap-anywhere"
				>
					{uploadError === unknownCommand ? t(unknownCommand) : uploadError}
				</span>
			)}
			{uploadError === unknownCommand && text.startsWith("/") && !literal && (
				<Button
					type="button"
					size="sm"
					variant="ghost"
					title={t("Use as text (Esc)")}
					aria-keyshortcuts="Escape"
					onClick={() => {
						dismissCommands();
						textarea.current?.focus();
					}}
				>
					{t("Use as text")}
				</Button>
			)}
		</div>
	);
}
