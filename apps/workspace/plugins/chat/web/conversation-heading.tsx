import { isCompositionKey, type ChannelDetail } from "@tome/shared";
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useLayoutEffect, useRef, useState } from "react";
import { Badge, Button } from "@/components/ui/primitives";
import { useLabels } from "@/lib/language";
import { type Navigate, channelPath } from "@/lib/workspace-routes";

export function ConversationHeading({
	detail,
	displayTitle,
	project,
	onNavigate,
	onRename,
}: {
	detail: ChannelDetail;
	displayTitle: string;
	project: boolean;
	onNavigate: Navigate;
	onRename: (title: string) => void;
}) {
	const t = useLabels();
	const { channel, agent, pendingApprovals, streaming } = detail;
	const { parentChannelId } = channel;
	const [editingTitle, setEditingTitle] = useState(false);
	const [titleDraft, setTitleDraft] = useState("");
	const titleInputRef = useRef<HTMLInputElement>(null);
	const titleButtonRef = useRef<HTMLButtonElement>(null);
	const restoreTitleFocus = useRef(false);
	useLayoutEffect(() => {
		if (editingTitle) titleInputRef.current?.focus();
		else if (restoreTitleFocus.current) {
			restoreTitleFocus.current = false;
			titleButtonRef.current?.focus();
		}
	}, [editingTitle]);

	const saveTitle = () => {
		setEditingTitle(false);
		const trimmed = titleDraft.trim();
		if (trimmed && trimmed !== displayTitle) onRename(trimmed);
	};

	return (
		<>
			{parentChannelId && (
				<Button
					aria-label={t("Back to parent conversation")}
					onClick={() => onNavigate(channelPath(parentChannelId))}
					size="icon-sm"
					title={t("Back to parent conversation")}
					variant="ghost"
				>
					<HugeiconsIcon icon={ArrowLeft01Icon} className="rtl:-scale-x-100" size={15} />
				</Button>
			)}
			{(pendingApprovals.length > 0 || channel.busy || streaming.active) && (
				<span
					className={
						"size-2 shrink-0 rounded-full " +
						(pendingApprovals.length ? "bg-warning" : "motion-safe:animate-pulse bg-primary")
					}
					role="status"
					aria-label={pendingApprovals.length ? t("Waiting for approval") : t("Working")}
				/>
			)}
			<div className={editingTitle ? "chat-title flex-1" : "chat-title"}>
				<h1 className={editingTitle ? "min-w-0 flex-1" : "min-w-0 max-w-full"}>
					{editingTitle ? (
						<input
							aria-label={t("Conversation name")}
							className="w-full max-w-md rounded border border-ring bg-card px-1.5 py-0.5 text-sm font-medium text-foreground outline-none"
							onBlur={saveTitle}
							onChange={(e) => setTitleDraft(e.target.value)}
							onKeyDown={(e) => {
								if (isCompositionKey(e.nativeEvent)) return;
								if (e.key !== "Enter" && e.key !== "Escape") return;
								e.preventDefault();
								if (e.key === "Enter") e.currentTarget.blur();
								else setEditingTitle(false);
								restoreTitleFocus.current = true;
							}}
							ref={titleInputRef}
							value={titleDraft}
						/>
					) : (
						<button
							className="block min-h-8 w-full truncate text-start text-[14px] font-semibold tracking-[-0.01em] text-foreground hover:underline cursor-pointer"
							onClick={() => {
								setTitleDraft(displayTitle);
								setEditingTitle(true);
							}}
							ref={titleButtonRef}
							title={t("Rename conversation")}
							type="button"
						>
							{displayTitle}
						</button>
					)}
				</h1>
				<div className="chat-context flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground empty:hidden">
					{project && (
						<button
							className="min-h-9 min-w-0 cursor-pointer truncate rounded-sm text-start hover:text-foreground hover:underline"
							type="button"
							title={agent.name}
							aria-label={t("Back to {name} project", { name: agent.name })}
							onClick={() => onNavigate(`/projects/${agent.id}`)}
						>
							{agent.name}
						</button>
					)}
					{!project && !agent.builtIn && channel.startedBy !== "subagent" && (
						<span className="truncate" title={agent.name}>
							{agent.name}
						</span>
					)}
					{channel.startedBy === "subagent" && (
						<Badge className="block min-w-0 truncate" variant="in-progress">
							{channel.subagentRole || t("Subagent")}
						</Badge>
					)}
					{channel.startedBy === "a2a" && (
						<Badge className="block min-w-0 truncate" variant="secondary">
							A2A
						</Badge>
					)}
				</div>
			</div>
		</>
	);
}
