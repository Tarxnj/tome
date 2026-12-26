import { workspaceControl } from "@/extensions/workspace-context";
import { useLabels, useLanguage } from "@/lib/language";
import { isRecord } from "@tome/spine/json";
import { Menu } from "@base-ui/react/menu";
import { channelPath, channelSettingsPath } from "../../../web/src/lib/workspace-routes";
import { readPreference, writePreference } from "@/lib/device-preferences";
import type { Agent, ChannelSummary, DiscussionSummary } from "@tome/shared";
import { type ReactNode, type Ref, useMemo, useState, useLayoutEffect, useRef } from "react";
import { Button, Modal } from "@/components/ui/primitives";
import {
	MoreHorizontalIcon,
	Folder01Icon,
	Archive01Icon,
	Delete02Icon,
	PinIcon,
	Settings01Icon,
} from "@hugeicons/core-free-icons";
import { type IconSvgElement, HugeiconsIcon } from "@hugeicons/react";
import { unreadReplyAt } from "../../chat/web/live-reply";
import { useWorkspaceScope } from "../../agents/web/workspace-scope";
import { cn } from "@/lib/class-names";
import { chatTitle, formatRelativeTime } from "@/lib/display-format";

export type ThreadMenuProps = {
	channel: ChannelSummary;
	actions: Record<"settings" | "pin" | "archive" | "remove", ReactNode>;
};
const ThreadMenu = workspaceControl("ThreadMenu", ({ actions }: ThreadMenuProps) => (
	<>
		{actions.settings}
		{actions.pin}
		{actions.archive}
		{actions.remove}
	</>
));

export function ThreadList({
	drawer,
	projectHeading,
	project,
	discussions,
	pathname,
	navigate,
	onTogglePinChannel,
	onDeleteChannel,
}: {
	drawer: boolean;
	projectHeading: ReactNode;
	project?: Agent;
	discussions?: Record<string, DiscussionSummary>;
	pathname: string;
	navigate: (path: string) => void;
	onTogglePinChannel: (chat: ChannelSummary) => void;
	onDeleteChannel: (id: string) => void;
}) {
	const language = useLanguage();
	const { t } = language;

	const [menu] = useState(() => Menu.createHandle<string>());
	const { id: personalId, tree, chats: channels, enabled, isolateWorkspaces } = useWorkspaceScope();
	const [target, setTarget] = useState<{ id: string; action: "menu" | "delete" }>();
	const actionMenu = drawer || window.matchMedia("(any-pointer: coarse), (hover: none)").matches;
	const selected =
		target && (actionMenu || target.action === "delete") ? channels.find((ch) => ch.id === target.id) : undefined;
	const [archived, setArchived] = useState<Record<string, string>>(() => {
		try {
			const saved: unknown = JSON.parse(readPreference("tome.archived") ?? "{}");
			if (!isRecord(saved)) return {};
			return Object.fromEntries(
				Object.entries(saved).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
			);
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
		const projects: ChannelSummary[] = [];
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
			else if (!project && channel.agentId !== personalId) projects.push(channel);
			else recent.push(channel);
		}
		return [
			{ label: "Needs you", items: waiting },
			{ label: "Working", items: working },
			{ label: "Pinned", items: pinned },
			{ label: "Shared discussions", items: shared },
			{ label: "Projects", items: projects },
			{
				label: project ? "Recent" : discussions && Object.keys(discussions).length ? "Private" : "Chats",
				items: recent,
			},
			{ label: "Archived", items: done },
		] as const;
	}, [channels, discussions, project, archived, tree, personalId]);

	function actions(ch: ChannelSummary) {
		const busy = ch.busy || tree.working.has(ch.id) || ch.waitingApproval || tree.waiting.has(ch.id);
		const pinned = ch.pinned ? t("Unpin conversation") : t("Pin conversation");
		const archive = archived[ch.id] === ch.updatedAt ? t("Restore thread") : t("Archive thread");
		function item(label: string, icon: IconSvgElement, run: () => void, danger = false) {
			const content = (
				<>
					<HugeiconsIcon icon={icon} size={16} />
					{label}
				</>
			);
			const row = cn(
				"flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 text-sm outline-none",
				danger
					? "hover:bg-destructive/15 data-highlighted:bg-destructive/15 text-destructive"
					: "hover:bg-accent data-highlighted:bg-accent",
			);
			if (!actionMenu)
				return (
					<Menu.Item className={cn(row, "min-h-9")} onClick={run}>
						{content}
					</Menu.Item>
				);
			return (
				<button
					type="button"
					className={cn(row, "min-h-11")}
					onClick={() => {
						setTarget(undefined);
						run();
					}}
				>
					{content}
				</button>
			);
		}
		return (
			<ThreadMenu
				channel={ch}
				actions={{
					settings: item(t("Chat settings"), Settings01Icon, () => navigate(channelSettingsPath(ch.id))),
					pin: item(pinned, PinIcon, () => onTogglePinChannel(ch)),
					archive: !busy && item(archive, Archive01Icon, () => toggleArchive(ch)),
					remove: item(
						t("Delete conversation"),
						Delete02Icon,
						() => setTarget({ id: ch.id, action: "delete" }),
						true,
					),
				}}
			/>
		);
	}

	const renderChannelRow = (ch: ChannelSummary, focus?: Ref<HTMLButtonElement>) => {
		const isCurrent = pathname.startsWith("/channel/") && tree.selected === ch.id;
		const waiting = ch.waitingApproval || tree.waiting.has(ch.id);
		const working = ch.busy || tree.working.has(ch.id);
		const title = chatTitle(ch, t("Untitled chat"));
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
						ref={focus}
						aria-current={isCurrent ? "page" : undefined}
						className={cn(
							"flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-1.5 py-1 text-left cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
							actionMenu && "min-h-11",
						)}
						onClick={() => {
							navigate(channelPath(ch.id));
						}}
						type="button"
					>
						{unreadReplyAt(ch) && (
							<span
								role="img"
								aria-label={t("Unread reply")}
								className="size-1.5 shrink-0 rounded-full bg-primary"
							/>
						)}
						{(working || waiting) && (
							<span
								className={cn(
									"size-1.5 shrink-0 rounded-full",
									waiting ? "bg-warning" : "bg-primary motion-safe:animate-pulse",
								)}
								role="status"
								aria-label={waiting ? t("Needs approval") : t("Working")}
							/>
						)}
						<span
							className="min-w-0 flex-1 truncate text-[14px] leading-6"
							title={folder ? `${folder} · ${title}` : title}
						>
							{title}
						</span>
						{discussions?.[ch.id]?.lastGuest ? (
							<span className="truncate text-xs text-primary">
								{discussions[ch.id]?.lastGuest} {t("replied")}
							</span>
						) : (
							<time
								dateTime={ch.lastMessageAt ?? ch.updatedAt}
								className={cn(
									"shrink-0 text-xs tabular-nums text-muted-foreground",
									!actionMenu && "group-hover:invisible group-focus-within:invisible",
								)}
							>
								{formatRelativeTime(ch.lastMessageAt ?? ch.updatedAt, language, true)}
							</time>
						)}
					</button>
					{actionMenu ? (
						<button
							type="button"
							aria-label={t("Actions for {name}", { name: title })}
							aria-haspopup="dialog"
							className="grid size-11 shrink-0 place-items-center rounded-xl text-muted-foreground hover:bg-accent"
							onClick={() => setTarget({ id: ch.id, action: "menu" })}
						>
							<HugeiconsIcon icon={MoreHorizontalIcon} size={17} />
						</button>
					) : (
						<Menu.Trigger
							handle={menu}
							payload={ch.id}
							aria-label={t("Actions for {name}", { name: title })}
							className="absolute right-1 grid size-7 place-items-center rounded-md bg-sidebar text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-foreground group-hover:opacity-100 group-focus-within:opacity-100 data-popup-open:opacity-100"
						>
							<HugeiconsIcon icon={MoreHorizontalIcon} size={16} />
						</Menu.Trigger>
					)}
				</div>
			</div>
		);
	};

	function rowsFor(items: ChannelSummary[], label: string) {
		return <ThreadRows items={items} label={label} selected={tree.selected} render={renderChannelRow} />;
	}

	function projectThreads(items: ChannelSummary[]) {
		const folders = new Map<string, ChannelSummary[]>();
		for (const item of items) {
			const key = item.agentId;
			const group = folders.get(key);
			if (group) group.push(item);
			else folders.set(key, [item]);
		}
		return Array.from(folders, ([id, rows]) => (
			<details key={id} open className="group/folder relative mb-1">
				<summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg pl-2 pr-9 py-1.5 text-sm text-sidebar-foreground/90 hover:bg-sidebar-accent max-md:min-h-11">
					<HugeiconsIcon icon={Folder01Icon} size={15} className="shrink-0 text-muted-foreground" />
					<span className="truncate">{rows[0]?.agentName}</span>
					<span className="ml-auto text-xs text-muted-foreground group-open/folder:hidden">{rows.length}</span>
				</summary>
				{enabled && !isolateWorkspaces && (
					<button
						type="button"
						aria-label={t("Settings for {name}", { name: rows[0]?.agentName ?? "" })}
						className="absolute top-0 right-0 grid size-11 place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground md:size-8 md:opacity-0 group-hover/folder:opacity-100 group-focus-within/folder:opacity-100"
						onClick={() => navigate(`/agent/${encodeURIComponent(id)}`)}
					>
						<HugeiconsIcon icon={Settings01Icon} size={15} />
					</button>
				)}
				<div className="pl-6">{rowsFor(rows, rows[0]?.agentName ?? t("Projects"))}</div>
			</details>
		));
	}
	return (
		<>
			{!actionMenu && (
				<Menu.Root handle={menu}>
					{({ payload }) => {
						const chat = channels.find((ch) => ch.id === payload);
						return (
							chat && (
								<Menu.Portal>
									<Menu.Positioner align="start" sideOffset={4} className="z-50">
										<Menu.Popup
											aria-label={t("Chat actions")}
											className="w-56 max-h-[var(--available-height)] overflow-y-auto rounded-xl border border-border bg-popover p-1.5 shadow-xl outline-none"
										>
											{actions(chat)}
										</Menu.Popup>
									</Menu.Positioner>
								</Menu.Portal>
							)
						);
					}}
				</Menu.Root>
			)}
			{selected && (
				<Modal
					open
					maxWidth="max-w-sm"
					title={target?.action === "delete" ? t("Delete conversation?") : chatTitle(selected, t("Untitled chat"))}
					onOpenChange={(open) => {
						if (!open) setTarget(undefined);
					}}
				>
					{target?.action === "delete" ? (
						<>
							<p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
								{t("This will remove")}{" "}
								<strong className="font-medium text-foreground">
									“{chatTitle(selected, t("Untitled chat"))}”
								</strong>{" "}
								{t("from this workspace and stop any work in the chat. You can’t undo this.")}
							</p>
							<div className="mt-5 flex items-center justify-end gap-2">
								<Button variant="outline" onClick={() => setTarget(undefined)}>
									{t("Cancel")}
								</Button>
								<Button
									variant="destructive"
									onClick={() => {
										setTarget(undefined);
										onDeleteChannel(selected.id);
									}}
								>
									{t("Delete")}
								</Button>
							</div>
						</>
					) : (
						actions(selected)
					)}
				</Modal>
			)}
			{groups.map((group) =>
				group.label === "Projects" ? (
					(projectHeading || group.items.length > 0) && (
						<section key={group.label}>
							{projectHeading}
							{projectThreads(group.items)}
						</section>
					)
				) : !group.items.length ? null : group.label === "Archived" ? (
					<details key={group.label}>
						<summary className="cursor-pointer px-2 py-2 text-xs text-muted-foreground">
							{t("Archived ·")} {group.items.length}
						</summary>
						{rowsFor(group.items, t(group.label))}
					</details>
				) : (
					<section key={group.label} className="space-y-0.5">
						<h3 className="px-2 pb-1.5 text-[12px] font-medium text-muted-foreground">
							{t(group.label)}
							{group.label === "Needs you" && <span className="ml-2 text-warning">{group.items.length}</span>}
						</h3>
						{rowsFor(group.items, t(group.label))}
					</section>
				),
			)}
			{!groups.some((group) => group.items.length) && (
				<p className="px-3 py-8 text-center text-xs text-muted-foreground">{t("Your chats will appear here.")}</p>
			)}
		</>
	);
}

function ThreadRows({
	items,
	label,
	selected,
	render,
}: {
	items: ChannelSummary[];
	label: string;
	selected: string;
	render: (chat: ChannelSummary, focus?: Ref<HTMLButtonElement>) => ReactNode;
}) {
	const t = useLabels();
	// Two screens of rows on a typical laptop. Keep the open chat reachable even outside the first page.
	const batchSize = 48;
	const [limit, setLimit] = useState(batchSize);
	const firstMore = useRef<HTMLButtonElement>(null);
	useLayoutEffect(() => {
		if (limit > batchSize) firstMore.current?.focus();
	}, [limit]);
	const rows = items.slice(0, limit);
	if (items.length > limit && selected) {
		const current = items.findIndex((item) => item.id === selected);
		const extra = current >= limit ? items[current] : undefined;
		if (extra) rows.push(extra);
	}
	const remaining = items.length - rows.length;
	const start = limit - batchSize;
	const firstNew = rows[start]?.id === selected ? start + 1 : start;
	return (
		<>
			{rows.map((item, index) => render(item, index === firstNew ? firstMore : undefined))}
			{remaining > 0 && (
				<button
					type="button"
					className="flex min-h-8 w-full items-center justify-between gap-2 px-3 text-xs text-muted-foreground cursor-pointer rounded-lg hover:bg-sidebar-accent hover:text-foreground max-md:min-h-11"
					aria-label={t("Show more chats in {name}", { name: label })}
					onClick={() => setLimit(limit + batchSize)}
				>
					{t("Show more chats")}
					<span className="tabular-nums">{remaining}</span>
				</button>
			)}
		</>
	);
}
