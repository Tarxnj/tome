import { useLanguage } from "@/lib/language";
import { type Navigate, channelPath } from "../../../web/src/lib/workspace-routes";
import { Message01Icon, Folder01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { Agent, ChannelSummary } from "@tome/shared";
import { chatTitle, formatRelativeTime } from "@/lib/display-format";
import { Badge } from "@/components/ui/primitives";
import { unreadReplyAt } from "./live-reply";

export function ChatList({
	title,
	projects,
	chats,
	onNavigate,
}: {
	title: string;
	projects?: readonly Agent[];
	chats: ChannelSummary[];
	onNavigate: Navigate;
}) {
	const language = useLanguage();
	const { t } = language;

	return (
		<section aria-label={title}>
			<h2 className="mb-1.5 flex items-center gap-2 px-2 text-[13px] font-medium text-muted-foreground">
				{title}
				{chats[0]?.busy || chats[0]?.waitingApproval ? <Badge variant="outline">{chats.length}</Badge> : null}
			</h2>
			<div className="max-h-64 overflow-y-auto rounded-2xl bg-card/80 p-1 backdrop-blur-lg">
				{chats.map((chat) => {
					const project = projects?.find((p) => p.id === chat.agentId);
					return (
						<button
							key={chat.id}
							type="button"
							className="group flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-start transition-colors hover:bg-accent/60 focus-visible:outline-inset"
							onClick={() => onNavigate(channelPath(chat.id))}
						>
							<HugeiconsIcon
								className="shrink-0 text-muted-foreground"
								size={16}
								icon={project ? Folder01Icon : Message01Icon}
							/>
							<span className="min-w-0 flex-1 truncate text-sm font-medium">
								{chatTitle(chat, t("Untitled chat"))}
							</span>
							{project && (
								<span className="hidden max-w-[26%] truncate text-xs text-muted-foreground sm:inline">
									{project.name}
								</span>
							)}
							{unreadReplyAt(chat) && (
								<span
									role="img"
									aria-label={t("Unread reply")}
									className="size-1.5 shrink-0 rounded-full bg-primary"
								/>
							)}
							{chat.waitingApproval || chat.busy ? (
								<Badge variant={chat.waitingApproval ? "warning" : "in-progress"}>
									{chat.waitingApproval ? t("Needs approval") : t("Working")}
								</Badge>
							) : (
								<span className="text-xs text-muted-foreground">
									{formatRelativeTime(chat.lastMessageAt, language)}
								</span>
							)}
						</button>
					);
				})}
			</div>
		</section>
	);
}
