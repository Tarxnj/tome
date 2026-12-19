import { channelPath } from "../../../web/src/lib/workspace-routes";
import { readPreference, writePreference } from "@/lib/device-preferences";
import type { Agent, ChannelSummary, DiscussionSummary } from "@tome/shared";
import { useMemo, useState } from "react";
import { Folder01Icon, Archive01Icon, Delete02Icon, PinIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { unreadReplyAt } from "../../chat/web/live-reply";
import { useWorkspaceScope } from "../../agents/web/workspace-scope";
import { cn } from "@/lib/class-names";
import { chatTitle, formatRelativeTime } from "@/lib/display-format";

export function ThreadList({
	project,
	discussions,
	pathname,
	navigate,
	onTogglePinChannel,
	onDeleteChannel,
}: {
	project?: Agent;
	discussions?: Record<string, DiscussionSummary>;
	pathname: string;
	navigate: (path: string) => void;
	onTogglePinChannel: (chat: ChannelSummary) => void;
	onDeleteChannel: (id: string) => void;
}) {
	const { id: personalId, tree, chats: channels } = useWorkspaceScope();
	const [archived, setArchived] = useState<Record<string, string>>(() => {
		try {
			const saved = JSON.parse(readPreference("tome.archived") ?? "{}");
			return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
		} catch {
			return {};
		}
	});
	function toggleArchive(ch: ChannelSummary) {
		const next = { ...archived };
		if (next[ch.id] === ch.updatedAt) delete next[ch.id];
		else next[ch.id] = ch.updatedAt;
		setArchived(next);
		writePreference("tome.archived", JSON.stringify(next));
	}

	const groups = useMemo(() => {
		const waiting: ChannelSummary[] = [];
		const pinned: ChannelSummary[] = [];
		const shared: ChannelSummary[] = [];
		const recent: ChannelSummary[] = [];
		const working: ChannelSummary[] = [];
		const done: ChannelSummary[] = [];
		for (const channel of channels) {
			if (project && project.id !== channel.agentId) continue;
			if (tree.children.has(channel.id)) continue;
			if (channel.waitingApproval || tree.waiting.has(channel.id)) waiting.push(channel);
			else if (channel.busy || tree.working.has(channel.id)) working.push(channel);
			else if (archived[channel.id] === channel.updatedAt) done.push(channel);
			else if (channel.pinned) pinned.push(channel);
			else if (discussions && Object.hasOwn(discussions, channel.id)) shared.push(channel);
			else recent.push(channel);
		}
		return [
			{ label: "Needs you", items: waiting },
			{ label: "Working", items: working },
			{ label: "Pinned", items: pinned },
			{ label: "Shared discussions", items: shared },
			{ label: discussions && Object.keys(discussions).length ? "Private" : "Recent", items: recent },
			{ label: "Archived", items: done },
		].filter((group) => group.items.length);
	}, [channels, discussions, project, archived, tree]);

	const renderChannelRow = (ch: ChannelSummary) => {
		const isCurrent = pathname.startsWith("/channel/") && tree.selected === ch.id;
		const waiting = ch.waitingApproval || tree.waiting.has(ch.id);
		const working = ch.busy || tree.working.has(ch.id);
		const title = chatTitle(ch);
		const archiveLabel = archived[ch.id] === ch.updatedAt ? "Restore thread" : "Archive thread";
		const folder = ch.agentId === personalId ? undefined : ch.agentName;

		return (
			<div key={ch.id}>
				<div
					className={cn(
						"group relative flex items-center gap-1 rounded-lg px-1 py-0.5 transition-colors",
						isCurrent
							? "bg-sidebar-accent text-foreground font-medium"
							: "text-sidebar-foreground/90 hover:bg-sidebar-accent/55 hover:text-sidebar-foreground",
					)}
				>
					<button
						aria-current={isCurrent ? "page" : undefined}
						className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-1.5 py-1 text-left cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
						onClick={() => {
							navigate(channelPath(ch.id));
						}}
						type="button"
					>
						{unreadReplyAt(ch) && (
							<span role="img" aria-label="Unread reply" className="size-1.5 shrink-0 rounded-full bg-primary" />
						)}
						{(working || waiting) && (
							<span
								className={cn(
									"size-1.5 shrink-0 rounded-full",
									waiting ? "bg-warning" : "bg-primary motion-safe:animate-pulse",
								)}
								role="status"
								aria-label={waiting ? "Needs approval" : "Working"}
							/>
						)}
						<span
							className="min-w-0 flex-1 truncate text-[14px] leading-6"
							title={folder ? `${folder} · ${title}` : title}
						>
							{title}
						</span>
						{discussions?.[ch.id]?.lastGuest ? (
							<span className="truncate text-xs text-primary">{discussions[ch.id]?.lastGuest} replied</span>
						) : (
							<time
								dateTime={ch.lastMessageAt ?? ch.updatedAt}
								className="shrink-0 text-[11px] tabular-nums text-muted-foreground md:group-hover:invisible md:group-focus-within:invisible"
							>
								{formatRelativeTime(ch.lastMessageAt ?? ch.updatedAt)
									.replace("just now", "now")
									.replace(" ago", "")}
							</time>
						)}
					</button>
					<div className="flex shrink-0 items-center gap-0.5 opacity-100 md:absolute md:right-1 md:top-1 md:bg-sidebar md:rounded-lg transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
						<button
							aria-label={ch.pinned ? "Unpin conversation" : "Pin conversation"}
							className={cn(
								"inline-flex size-6 items-center justify-center rounded-md hover:bg-background/80 cursor-pointer",
								ch.pinned ? "text-foreground" : "text-muted-foreground",
							)}
							onClick={() => onTogglePinChannel(ch)}
							title={ch.pinned ? "Unpin" : "Pin"}
							type="button"
						>
							<HugeiconsIcon icon={PinIcon} size={13} />
						</button>
						{!working && !waiting && (
							<button
								type="button"
								aria-label={archiveLabel}
								title={archiveLabel}
								className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-background/80 cursor-pointer"
								onClick={() => toggleArchive(ch)}
							>
								<HugeiconsIcon icon={Archive01Icon} size={13} />
							</button>
						)}
						<button
							aria-label="Delete conversation"
							className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/15 hover:text-destructive cursor-pointer"
							onClick={() => onDeleteChannel(ch.id)}
							title="Delete"
							type="button"
						>
							<HugeiconsIcon icon={Delete02Icon} size={13} />
						</button>
					</div>
				</div>
			</div>
		);
	};

	function recentThreads(items: ChannelSummary[]) {
		if (project) return items.map(renderChannelRow);
		const folders = new Map<string, ChannelSummary[]>();
		for (const item of items) {
			const key = item.agentId;
			const group = folders.get(key);
			if (group) group.push(item);
			else folders.set(key, [item]);
		}
		return Array.from(folders, ([id, rows]) =>
			id === personalId ? (
				rows.map(renderChannelRow)
			) : (
				<details key={id} open className="group/folder mb-2">
					<summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] font-medium hover:bg-sidebar-accent">
						<HugeiconsIcon icon={Folder01Icon} size={15} className="shrink-0 text-muted-foreground" />
						<span className="truncate">{rows[0]?.agentName}</span>
						<span className="ml-auto text-xs text-muted-foreground group-open/folder:hidden">{rows.length}</span>
					</summary>
					<div className="ml-3 border-l border-sidebar-border pl-1.5">{rows.map(renderChannelRow)}</div>
				</details>
			),
		);
	}
	return (
		<>
			{" "}
			{groups.map((group) =>
				group.label === "Archived" ? (
					<details key={group.label}>
						<summary className="cursor-pointer px-2 py-2 text-xs text-muted-foreground">
							Archived · {group.items.length}
						</summary>
						{group.items.map(renderChannelRow)}
					</details>
				) : (
					<section key={group.label} className="space-y-0.5">
						<h3 className="px-2 pb-1.5 text-[12px] font-medium text-muted-foreground">
							{group.label}
							{group.label === "Needs you" && <span className="ml-2 text-warning">{group.items.length}</span>}
						</h3>
						{group.label === "Recent" || group.label === "Private"
							? recentThreads(group.items)
							: group.items.map(renderChannelRow)}
					</section>
				),
			)}
			{!groups.length && (
				<p className="px-3 py-8 text-center text-xs text-muted-foreground">Your chats will appear here.</p>
			)}
		</>
	);
}
