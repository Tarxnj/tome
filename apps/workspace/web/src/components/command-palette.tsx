import { useShortcuts } from "@/lib/use-shortcuts";
import { isCompositionKey, shortcutDefinition } from "@tome/shared";
import { useLanguage } from "@/lib/language";
import { type Navigate, channelPath, channelIdFromPath, channelSettingsPath } from "../lib/workspace-routes";
import { useLayout } from "../../../plugins/workspace/web/layout";
import { helperParent } from "../../../plugins/subagents/web/thread-activity";
import { foldSearchText, type Agent, type ChannelSummary, type GlobalSearchResult } from "@tome/shared";
import { Dialog } from "@base-ui/react/dialog";
import {
	DashboardSquare01Icon,
	Add01Icon,
	Cancel01Icon,
	HelpCircleIcon,
	Message01Icon,
	Moon02Icon,
	Search01Icon,
	Settings01Icon,
	Sun03Icon,
} from "@hugeicons/core-free-icons";
import { type IconSvgElement, HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { api } from "../lib/workspace-api";
import { chatTitle } from "../lib/display-format";
import { useUiExtensions } from "../../../plugins/extension-manager/web/ui-extensions";
import { useTheme } from "../../../plugins/appearance/web/theme";
import { cn } from "../lib/class-names";
import { AgentMark } from "../../../plugins/agents/web/agent-mark";

interface PaletteItem {
	id: string;
	group: "Actions" | "Pages" | "Projects" | "Conversations" | "Messages" | "Tools" | "Notes" | "Skills";
	title: string;
	subtitle?: string;
	icon?: IconSvgElement;
	agentMark?: { name: string; seed: string };
	run: () => void;
}

function useHistorySearch(term: string, profileId: string) {
	const [reply, setReply] = useState<{ term: string; profileId: string; result: GlobalSearchResult | null }>();
	const enabled = term.length >= 2;
	useEffect(() => {
		setReply(undefined);
		if (!enabled) return;
		let cancelled = false;
		const timer = setTimeout(async () => {
			const result = await api.searchGlobal(term, profileId, 10).catch(() => null);
			if (!cancelled) setReply({ term, profileId, result });
		}, 180);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [term, enabled, profileId]);
	const result = reply?.term === term && reply.profileId === profileId ? reply.result : undefined;
	return { result, pending: enabled && result === undefined };
}

export function CommandPalette({
	pathname,
	profileId,
	onClose,
	projects,
	channels,
	onNavigate,
	onNewChat,
	onOpenShortcuts,
}: {
	profileId: string;
	pathname: string;
	onClose: () => void;
	projects: Agent[];
	channels: ChannelSummary[];
	onNavigate: Navigate;
	onNewChat: (agentId?: string) => void;
	onOpenShortcuts?: () => void;
}) {
	const { t, locale } = useLanguage();
	const resultTime = useMemo(
		() => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }),
		[locale],
	);
	const shortcuts = useShortcuts();

	const { panels } = useUiExtensions();
	const { pages, disabled } = useLayout();
	const [query, setQuery] = useState("");
	const [activeIndex, setActiveIndex] = useState(0);
	const term = query.trim();
	const { result: remoteResults, pending } = useHistorySearch(term, profileId);
	const inputRef = useRef<HTMLInputElement>(null);
	const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
	const closingViaActionRef = useRef(false);
	const listboxId = useId();
	const { resolvedTheme, setTheme } = useTheme();

	const items = useMemo<PaletteItem[]>(() => {
		const channel = channelIdFromPath(pathname);
		const project = projects.find((p) => pathname === `/projects/${encodeURIComponent(p.id)}`);
		const context = channel
			? channelSettingsPath(channel)
			: project && !disabled.includes("agents")
				? `/agent/${encodeURIComponent(project.id)}`
				: "/settings";
		const list: PaletteItem[] = [
			{
				id: "act-new-chat",
				group: "Actions",
				title: t("New conversation"),
				subtitle: t(shortcutDefinition("newChat").label),
				icon: Add01Icon,
				run: () => onNewChat(),
			},
			{
				id: "act-settings",
				group: "Actions",
				title: t("Open settings"),
				subtitle: channel
					? t("Chat settings")
					: project && context !== "/settings"
						? project.name
						: t("Workspace preferences"),
				icon: Settings01Icon,
				run: () => onNavigate(context),
			},
			{
				id: "act-theme",
				group: "Actions",
				title: resolvedTheme === "dark" ? t("Switch to light mode") : t("Switch to dark mode"),
				subtitle: t("Toggle interface theme"),
				icon: resolvedTheme === "dark" ? Sun03Icon : Moon02Icon,
				run: () => setTheme(resolvedTheme === "dark" ? "light" : "dark"),
			},
			...(onOpenShortcuts
				? [
						{
							id: "act-shortcuts",
							group: "Actions" as const,
							title: t("Keyboard shortcuts"),
							subtitle: [t(shortcutDefinition("shortcuts").label), shortcuts.text("shortcuts")]
								.filter(Boolean)
								.join(" · "),
							icon: HelpCircleIcon,
							run: () => onOpenShortcuts(),
						},
					]
				: []),
			...(disabled.includes("backups")
				? []
				: [
						{
							id: "nav-backup",
							group: "Pages" as const,
							title: t("Data & Backup"),
							subtitle: t("Create SQLite backups, export or import archives"),
							icon: Settings01Icon,
							run: () => onNavigate("/settings/data"),
						},
					]),
			{
				id: "nav-home",
				group: "Pages",
				title: t("Home"),
				subtitle: t("Start a task or return to recent chats"),
				icon: Message01Icon,
				run: () => onNavigate("/"),
			},
			...pages
				.filter((page) => page.render)
				.map(
					({ id, label, summary, icon, path }): PaletteItem => ({
						id: `nav-${id}`,
						group: "Pages",
						title: label,
						...(summary !== undefined && { subtitle: summary }),
						icon,
						run: () => onNavigate(path),
					}),
				),
			{
				id: "nav-layout",
				group: "Pages",
				title: t("Layout"),
				subtitle: t("Pin pages, order widgets and restore saved layouts"),
				icon: Settings01Icon,
				run: () => onNavigate("/settings/layout"),
			},
			{
				id: "nav-appearance",
				group: "Pages",
				title: t("Appearance"),
				subtitle: t("Choose a wallpaper or import a theme"),
				icon: Settings01Icon,
				run: () => onNavigate("/settings/appearance"),
			},
			{
				id: "nav-extensions",
				group: "Pages",
				title: t("Plugins"),
				subtitle: t("Install or manage panels and widgets"),
				icon: DashboardSquare01Icon,
				run: () => onNavigate("/settings/extensions"),
			},
			{
				id: "nav-providers",
				group: "Pages",
				title: t("AI Providers"),
				subtitle: t("Connect OAuth accounts, API keys, or local Ollama"),
				icon: Settings01Icon,
				run: () => onNavigate("/settings/providers"),
			},
		];

		for (const panel of panels)
			list.push({
				id: panel.key,
				group: "Pages",
				title: panel.name,
				subtitle: t("Extension panel"),
				icon: DashboardSquare01Icon,
				run: () => onNavigate(`/panels/${panel.key}`),
			});
		if (!disabled.includes("projects")) {
			for (const project of projects) {
				list.push({
					id: `project-${project.id}`,
					group: "Projects",
					title: project.name,
					subtitle: project.projectMachine || project.workspaceDir,
					run: () => onNavigate(`/projects/${project.id}`),
				});
			}
		}

		const q = foldSearchText(term) || term.toLowerCase();
		const localMatches = q
			? list.filter(
					(item) =>
						foldSearchText(item.title).includes(q) ||
						foldSearchText(item.subtitle ?? "").includes(q) ||
						foldSearchText(t(item.group)).includes(q),
				)
			: list;
		// Search the full profile before limiting results. A recent partial match must not hide an exact title.
		const exact: PaletteItem[] = [];
		const partial: PaletteItem[] = [];
		const matchGroup = foldSearchText(t("Conversations")).includes(q);
		const maxChats = 20;
		const untitled = t("Untitled chat");
		for (const ch of channels) {
			if (!q && helperParent(ch)) continue;
			const title = chatTitle(ch, untitled);
			const lower = foldSearchText(title);
			const same = lower === q;
			if (!same && partial.length >= maxChats) continue;
			const subtitle = ch.subagentRole ? `${ch.agentName} · ${ch.subagentRole}` : ch.agentName;
			if (!same && !matchGroup && !lower.includes(q) && !foldSearchText(subtitle).includes(q)) continue;
			(same ? exact : partial).push({
				id: `ch-${ch.id}`,
				group: "Conversations",
				title,
				subtitle,
				agentMark: { name: ch.agentName, seed: ch.agentAvatarSeed },
				run: () => onNavigate(channelPath(ch.id)),
			});
			if (exact.length === maxChats || (!q && partial.length >= maxChats)) break;
		}
		localMatches.push(...exact, ...partial.slice(0, maxChats - exact.length));
		if (!q) return localMatches.slice(0, 18);
		const remoteItems: PaletteItem[] = [];
		if (remoteResults) {
			if (!disabled.includes("skills"))
				for (const skill of remoteResults.skills ?? [])
					remoteItems.push({
						id: `skill-${skill.slug}`,
						group: "Skills",
						title: skill.title,
						subtitle: `/${skill.slug} · ${skill.summary}`,
						run: () => onNavigate("/skills"),
					});
			for (const msg of remoteResults.messages) {
				if (msg.role === "note" && disabled.includes("notes")) continue;
				const time = resultTime.format(new Date(msg.createdAt));
				remoteItems.push({
					id: `msg-${msg.channelId}-${msg.createdAt}-${remoteItems.length}`,
					group: msg.role === "tool" ? "Tools" : msg.role === "note" ? "Notes" : "Messages",
					title: msg.snippet,
					subtitle: `${time} · ${msg.channelTitle} · ${msg.agentName} (${msg.role})`,
					agentMark: { name: msg.agentName, seed: msg.agentAvatarSeed },
					run: () => onNavigate(channelPath(msg.channelId, msg.entryId)),
				});
			}
		}
		return [...localMatches, ...remoteItems];
	}, [
		t,
		resultTime,
		pathname,
		pages,
		disabled,
		panels,
		projects,
		channels,
		term,
		remoteResults,
		resolvedTheme,
		onNavigate,
		onNewChat,
		onOpenShortcuts,
		shortcuts,
		setTheme,
	]);

	const safeIndex = items.length > 0 ? Math.min(activeIndex, items.length - 1) : 0;

	useEffect(() => {
		itemRefs.current[safeIndex]?.scrollIntoView({ block: "nearest" });
	}, [safeIndex]);

	const runSelected = (item: PaletteItem | undefined) => {
		if (!item) return;
		closingViaActionRef.current = true;
		onClose();
		item.run();
	};

	const activeItem = items[safeIndex];

	return (
		<Dialog.Root
			onOpenChange={(nextOpen) => {
				if (!nextOpen) onClose();
			}}
			open
		>
			<Dialog.Portal>
				<Dialog.Backdrop className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px]" />
				<Dialog.Popup
					aria-label={t("Command palette")}
					aria-modal="true"
					className="fixed left-1/2 top-[14dvh] max-md:top-[max(1rem,env(safe-area-inset-top))] z-50 flex max-h-[82dvh] w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 flex-col overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-2xl outline-none"
					initialFocus={inputRef}
					finalFocus={() => !closingViaActionRef.current}
					onKeyDown={(e) => {
						if (e.target !== inputRef.current) return;
						if (isCompositionKey(e.nativeEvent)) return;
						if (e.key === "ArrowDown") {
							e.preventDefault();
							e.stopPropagation();
							setActiveIndex((i) => (items.length > 0 ? (i + 1) % items.length : 0));
						} else if (e.key === "ArrowUp") {
							e.preventDefault();
							e.stopPropagation();
							setActiveIndex((i) => (items.length > 0 ? (i - 1 + items.length) % items.length : 0));
						} else if (e.key === "Enter") {
							e.preventDefault();
							e.stopPropagation();
							runSelected(activeItem);
						}
					}}
				>
					<Dialog.Title className="sr-only">{t("Command palette")}</Dialog.Title>
					<div className="flex shrink-0 items-center gap-2.5 border-b border-border px-4 py-1 md:pointer-fine:py-3">
						<HugeiconsIcon className="shrink-0 text-muted-foreground" icon={Search01Icon} size={16} />
						<input
							aria-activedescendant={activeItem ? `${listboxId}-${activeItem.id}` : undefined}
							aria-controls={listboxId}
							aria-expanded
							aria-label={t("Search commands, projects, pages, and conversations")}
							className="h-11 min-w-0 w-full bg-transparent text-base md:pointer-fine:h-auto md:pointer-fine:text-sm text-foreground placeholder:text-muted-foreground outline-none"
							onChange={(e) => {
								setQuery(e.target.value);
								setActiveIndex(0);
							}}
							placeholder={t("Search workspace…")}
							ref={inputRef}
							role="combobox"
							value={query}
						/>
						<Dialog.Close
							aria-label={t("Close search")}
							className="-mr-2 grid size-11 shrink-0 cursor-pointer place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground md:pointer-fine:me-0 md:pointer-fine:size-auto"
						>
							<HugeiconsIcon icon={Cancel01Icon} size={17} className="md:pointer-fine:hidden" />
							<kbd className="hidden rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[10px] md:pointer-fine:block">
								Esc
							</kbd>
						</Dialog.Close>
					</div>

					{(remoteResults === null || !items.length) && (
						<div role="status" className="px-4 pt-4 pb-2 text-center text-sm text-muted-foreground">
							{remoteResults === null
								? t("Couldn’t search history. Local commands and recent chats are still available.")
								: pending
									? t("Searching history…")
									: t("No matches")}
						</div>
					)}
					<div
						className="max-h-[min(20rem,55dvh)] overflow-y-auto p-2 space-y-0.5"
						aria-label={t("Search results")}
						aria-busy={pending}
						id={listboxId}
						role="listbox"
					>
						{items.map((item, idx) => (
							<button
								aria-selected={idx === safeIndex}
								className={cn(
									"flex w-full items-center gap-3 rounded-xl px-3 py-2 max-md:min-h-12 text-start transition-colors cursor-pointer",
									idx === safeIndex ? "bg-accent text-foreground" : "text-foreground hover:bg-accent/60",
								)}
								id={`${listboxId}-${item.id}`}
								key={item.id}
								onClick={() => runSelected(item)}
								onMouseEnter={() => setActiveIndex(idx)}
								ref={(el) => {
									itemRefs.current[idx] = el;
								}}
								role="option"
								tabIndex={-1}
								type="button"
							>
								{item.agentMark ? (
									<AgentMark name={item.agentMark.name} seed={item.agentMark.seed} size={22} />
								) : item.icon ? (
									<span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-secondary text-muted-foreground">
										<HugeiconsIcon icon={item.icon} size={14} />
									</span>
								) : null}
								<div className="min-w-0 flex-1">
									<div className="truncate text-sm font-medium">{item.title}</div>
									{item.subtitle && (
										<div className="truncate text-xs text-muted-foreground">{item.subtitle}</div>
									)}
								</div>
								<span className="shrink-0 text-[10px] text-muted-foreground">{t(item.group)}</span>
							</button>
						))}
					</div>
				</Dialog.Popup>
			</Dialog.Portal>
		</Dialog.Root>
	);
}
