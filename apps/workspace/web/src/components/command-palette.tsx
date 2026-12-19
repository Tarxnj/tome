import { type Navigate, channelPath } from "../lib/workspace-routes";
import { useLayout } from "../../../plugins/workspace/web/layout";
import type { Agent, ChannelSummary, GlobalSearchResult } from "@tome/shared";
import { Dialog } from "@base-ui/react/dialog";
import {
	DashboardSquare01Icon,
	Add01Icon,
	HelpCircleIcon,
	Message01Icon,
	Moon02Icon,
	Search01Icon,
	Settings01Icon,
	Sun03Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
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
	icon?: typeof Search01Icon;
	agentMark?: { name: string; seed: string };
	run: () => void;
}

export function CommandPalette({
	profileId,
	open,
	onClose,
	projects,
	channels,
	onNavigate,
	onNewChat,
	onOpenShortcuts,
}: {
	profileId: string;
	open: boolean;
	onClose: () => void;
	projects: Agent[];
	channels: ChannelSummary[];
	onNavigate: Navigate;
	onNewChat: (agentId?: string) => void;
	onOpenShortcuts?: () => void;
}) {
	const { panels } = useUiExtensions();
	const { pages, disabled } = useLayout();
	const [query, setQuery] = useState("");
	const [activeIndex, setActiveIndex] = useState(0);
	const [remoteResults, setRemoteResults] = useState<GlobalSearchResult | null>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
	const closingViaActionRef = useRef(false);
	const listboxId = useId();
	const { resolvedTheme, setTheme } = useTheme();

	useEffect(() => {
		if (open) {
			closingViaActionRef.current = false;
			setQuery("");
			setActiveIndex(0);
			setRemoteResults(null);
			requestAnimationFrame(() => inputRef.current?.focus());
		}
	}, [open]);

	useEffect(() => {
		const trimmed = query.trim();
		if (!open || trimmed.length < 2) {
			setRemoteResults(null);
			return;
		}
		let cancelled = false;
		const timer = setTimeout(() => {
			void api
				.searchGlobal(trimmed, profileId, 10)
				.then((res) => {
					if (!cancelled) setRemoteResults(res);
				})
				.catch(() => {
					if (!cancelled) setRemoteResults(null);
				});
		}, 180);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [open, query, profileId]);

	const items = useMemo<PaletteItem[]>(() => {
		const list: PaletteItem[] = [
			{
				id: "act-new-chat",
				group: "Actions",
				title: "New conversation",
				subtitle: "Start a new conversation",
				icon: Add01Icon,
				run: () => onNewChat(),
			},
			{
				id: "act-theme",
				group: "Actions",
				title: resolvedTheme === "dark" ? "Switch to light mode" : "Switch to dark mode",
				subtitle: "Toggle interface theme",
				icon: resolvedTheme === "dark" ? Sun03Icon : Moon02Icon,
				run: () => setTheme(resolvedTheme === "dark" ? "light" : "dark"),
			},
			...(onOpenShortcuts
				? [
						{
							id: "act-shortcuts",
							group: "Actions" as const,
							title: "Keyboard shortcuts",
							subtitle: "View navigation and approval hotkeys (?)",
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
							title: "Data & Backup",
							subtitle: "Create SQLite backups, export or import archives",
							icon: Settings01Icon,
							run: () => onNavigate("/settings/data"),
						},
					]),
			{
				id: "nav-home",
				group: "Pages",
				title: "Home",
				subtitle: "Start a task or return to recent chats",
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
				title: "Layout",
				subtitle: "Pin pages, order widgets and restore saved layouts",
				icon: Settings01Icon,
				run: () => onNavigate("/settings/layout"),
			},
			{
				id: "nav-appearance",
				group: "Pages",
				title: "Appearance",
				subtitle: "Choose a wallpaper or import a theme",
				icon: Settings01Icon,
				run: () => onNavigate("/settings/appearance"),
			},
			{
				id: "nav-extensions",
				group: "Pages",
				title: "Plugins",
				subtitle: "Install or manage panels and widgets",
				icon: DashboardSquare01Icon,
				run: () => onNavigate("/settings/extensions"),
			},
			{
				id: "nav-providers",
				group: "Pages",
				title: "AI Providers",
				subtitle: "Connect OAuth accounts, API keys, or local Ollama",
				icon: Settings01Icon,
				run: () => onNavigate("/settings/providers"),
			},
		];

		for (const panel of panels)
			list.push({
				id: panel.key,
				group: "Pages",
				title: panel.name,
				subtitle: "Extension panel",
				icon: DashboardSquare01Icon,
				run: () => onNavigate(`/panels/${panel.key}`),
			});
		if (!disabled.includes("projects")) {
			for (const project of projects) {
				list.push({
					id: `project-${project.id}`,
					group: "Projects",
					title: project.name,
					subtitle: project.workspaceDir,
					run: () => onNavigate(`/projects/${project.id}`),
				});
			}
		}

		for (const ch of channels.slice(0, 20)) {
			list.push({
				id: `ch-${ch.id}`,
				group: "Conversations",
				title: chatTitle(ch),
				subtitle: ch.subagentRole ? `${ch.agentName} · ${ch.subagentRole}` : ch.agentName,
				agentMark: { name: ch.agentName, seed: ch.agentAvatarSeed },
				run: () => onNavigate(channelPath(ch.id)),
			});
		}

		const q = query.trim().toLowerCase();
		if (!q) return list.slice(0, 18);
		const localMatches = list.filter(
			(item) =>
				item.title.toLowerCase().includes(q) ||
				(item.subtitle ?? "").toLowerCase().includes(q) ||
				item.group.toLowerCase().includes(q),
		);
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
				remoteItems.push({
					id: `msg-${msg.channelId}-${msg.createdAt}-${remoteItems.length}`,
					group: msg.role === "tool" ? "Tools" : msg.role === "note" ? "Notes" : "Messages",
					title: msg.snippet,
					subtitle: `${msg.channelTitle} · ${msg.agentName} (${msg.role})`,
					agentMark: { name: msg.agentName, seed: msg.agentAvatarSeed },
					run: () => onNavigate(channelPath(msg.channelId)),
				});
			}
		}
		return [...localMatches, ...remoteItems];
	}, [
		pages,
		disabled,
		panels,
		projects,
		channels,
		query,
		remoteResults,
		resolvedTheme,
		onNavigate,
		onNewChat,
		onOpenShortcuts,
		setTheme,
	]);

	const safeIndex = items.length > 0 ? Math.min(activeIndex, items.length - 1) : 0;

	useEffect(() => {
		if (!open) return;
		itemRefs.current[safeIndex]?.scrollIntoView({ block: "nearest" });
	}, [open, safeIndex]);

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
			open={open}
		>
			<Dialog.Portal>
				<Dialog.Backdrop className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px]" />
				<Dialog.Popup
					aria-label="Command palette"
					className="fixed left-1/2 top-[14vh] z-50 w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-2xl outline-none"
					finalFocus={() => !closingViaActionRef.current}
					onKeyDown={(e) => {
						if (e.key === "ArrowDown") {
							e.preventDefault();
							e.stopPropagation();
							setActiveIndex((i) => (items.length > 0 ? (i + 1) % items.length : 0));
						} else if (e.key === "ArrowUp") {
							e.preventDefault();
							e.stopPropagation();
							setActiveIndex((i) => (items.length > 0 ? (i - 1 + items.length) % items.length : 0));
						} else if (e.key === "Enter" && document.activeElement === inputRef.current) {
							e.preventDefault();
							e.stopPropagation();
							runSelected(activeItem);
						}
					}}
				>
					<Dialog.Title className="sr-only">Command palette</Dialog.Title>
					<div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
						<HugeiconsIcon className="shrink-0 text-muted-foreground" icon={Search01Icon} size={16} />
						<input
							aria-activedescendant={activeItem ? `${listboxId}-${activeItem.id}` : undefined}
							aria-controls={listboxId}
							aria-expanded={open}
							aria-label="Search commands, projects, pages, and conversations"
							className="w-full bg-transparent text-sm text-foreground placeholder:text-muted-foreground outline-none"
							onChange={(e) => {
								setQuery(e.target.value);
								setActiveIndex(0);
							}}
							placeholder="Search messages, notes, skills, tools and projects…"
							ref={inputRef}
							role="combobox"
							value={query}
						/>
						<kbd className="rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
							ESC
						</kbd>
					</div>

					<div className="max-h-80 overflow-y-auto p-2 space-y-0.5" id={listboxId} role="listbox">
						{items.length === 0 ? (
							<div className="px-4 py-8 text-center text-xs text-muted-foreground">No matches for "{query}"</div>
						) : (
							items.map((item, idx) => (
								<button
									aria-selected={idx === safeIndex}
									className={cn(
										"flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors cursor-pointer",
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
										<div className="truncate text-xs font-medium">{item.title}</div>
										{item.subtitle && (
											<div className="truncate text-[11px] text-muted-foreground">{item.subtitle}</div>
										)}
									</div>
									<span className="shrink-0 text-[10px] text-muted-foreground">{item.group}</span>
								</button>
							))
						)}
					</div>
				</Dialog.Popup>
			</Dialog.Portal>
		</Dialog.Root>
	);
}
