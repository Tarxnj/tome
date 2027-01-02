import { useShortcuts } from "@/lib/use-shortcuts";
import { useUpdateNotice } from "../../installation/web/source-updates";
import { WorkspaceOutlet } from "@/extensions/workspace-parts";
import { useLabels } from "@/lib/language";
import { isModalOpen, useDismissOnEscape, useViewport } from "@/lib/use-viewport";
import { ResizeHandle } from "./resize-handle";
import { channelIdFromPath, settingsTabFromPath } from "../../../web/src/lib/workspace-routes";
import { readPreference, writePreference } from "@/lib/device-preferences";
import { TomeMenu } from "../../agents/web/tome-menu";
import { useWorkspaceScope } from "../../agents/web/workspace-scope";
import { Automations, schedulingAvailable } from "../../inbox/web/automations";
import { ThreadList } from "./thread-list";
import type { Agent, ChannelSummary, DiscussionSummary } from "@tome/shared";
import {
	MoreHorizontalIcon,
	Clock01Icon,
	PuzzleIcon,
	Folder01Icon,
	FilterHorizontalIcon,
	PencilEdit02Icon,
	HelpCircleIcon,
	Search01Icon,
	Settings01Icon,
	SidebarLeft01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type ReactNode, useState, useLayoutEffect, useRef } from "react";
import { useLayout } from "./layout";
import { cn } from "@/lib/class-names";

import { TomeMark } from "@/components/tome-mark";
import { Button, Modal } from "@/components/ui/primitives";
import { MobileNavigation, OpenNavigation, NavigationMenu } from "./mobile-navigation";

export type SidebarPanelMode = "chats" | null;

export function Desktop({
	pathname,
	navigate,
	discussions,
	pendingApprovalCount,
	panel,
	onPanelChange,
	onOpenPalette,
	onCloseSettings,
	onOpenShortcuts,
	onNewChat,
	onTogglePinChannel,
	onToggleArchive,
	onDeleteChannel,
	children,
}: {
	pathname: string;
	navigate: (to: string) => void;
	agents: Agent[];
	channels: ChannelSummary[];
	discussions?: Record<string, DiscussionSummary>;
	pendingApprovalCount: number;
	panel: SidebarPanelMode;
	onPanelChange: (next: SidebarPanelMode) => void;
	onOpenPalette: () => void;
	onCloseSettings?: () => void;
	onOpenShortcuts?: () => void;
	onNewChat: (agentId?: string) => void;
	onTogglePinChannel: (channel: ChannelSummary) => void;
	onToggleArchive: (chat: ChannelSummary) => void;
	onDeleteChannel: (channelId: string) => void;
	children: ReactNode;
}) {
	const t = useLabels();
	const shortcuts = useShortcuts();
	const update = useUpdateNotice();

	const { pinned, more, disabled, administration } = useLayout();
	const selection = useWorkspaceScope();
	const projects = disabled.includes("projects") ? [] : selection.projects;
	const [automations, setAutomations] = useState(false);
	const [showMore, setShowMore] = useState(false);
	const { filteredProject: project, setProjectFilter } = selection;
	const [width, setWidth] = useState(() => {
		const saved = Number(readPreference("tome.sidebar-width"));
		return saved >= 232 && saved <= 430 ? saved : 254;
	});
	function resize(value: number, save: boolean) {
		setWidth(value);
		if (save) writePreference("tome.sidebar-width", String(value));
	}
	const session = channelIdFromPath(pathname) !== undefined;
	const navItems = [...pinned, ...more].map((item) => ({
		...item,
		active:
			item.id === "chats"
				? session || pathname === "/"
				: item.id === "panels"
					? pathname.startsWith("/panels/") && !pinned.some((p) => p.id !== "panels" && p.path === pathname)
					: pathname === item.path || pathname.startsWith(`${item.path}/`),
		...(item.id === "chats" && { badge: pendingApprovalCount }),
		onClick: () => {
			if (item.id === "chats") {
				if (!session) navigate("/");
				return;
			}
			navigate(item.path);
		},
	}));
	const primary = navItems.filter((item, index) => index < pinned.length || item.badge);
	const overflow = navItems.filter((item) => !primary.includes(item));
	const [target, setTarget] = useState<HTMLDivElement | null>(null);
	const toggle = useRef<HTMLButtonElement>(null);
	const menu = useRef<HTMLButtonElement>(null);
	const page = useRef<HTMLElement>(null);
	const restoreFocus = useRef(false);
	const phone = useViewport() === "phone";
	const drawer = Boolean(panel && phone);
	const sidebar = useDismissOnEscape(drawer ? () => onPanelChange(null) : undefined);
	const mobilePage = phone ? pathname : null;
	function toggleSidebar() {
		restoreFocus.current = true;
		onPanelChange(panel ? null : "chats");
	}
	useLayoutEffect(() => {
		const requested = restoreFocus.current;
		restoreFocus.current = drawer;
		if (isModalOpen()) return;
		if (mobilePage && !panel) {
			if (document.activeElement === document.body) (menu.current ?? page.current)?.focus({ preventScroll: true });
		} else if (requested) toggle.current?.focus({ preventScroll: true });
	}, [drawer, mobilePage, panel]);
	const closePanelOnMobile = () => {
		if (phone) onPanelChange(null);
	};
	const mobile = {
		items: navItems,
		pinnedCount: pinned.length,
		target,
		expanded: drawer,
		button: menu,
		open: toggleSidebar,
		close: closePanelOnMobile,
	};
	const settingsOpen = settingsTabFromPath(pathname) !== undefined;
	const ownHeader = session || settingsOpen;
	const route = (path: string) => {
		navigate(path);
		closePanelOnMobile();
	};
	return (
		<div
			data-surface="navigation"
			className="relative flex h-dvh w-full pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] flex-col overflow-hidden bg-background text-sidebar-foreground md:flex-row"
		>
			{!session && <MobileNavigation {...mobile} />}

			{!panel && !settingsOpen && (
				<button
					type="button"
					ref={toggle}
					aria-label={t("Show sidebar")}
					title={t("Show sidebar")}
					className="mx-1.5 mt-2 hidden size-9 shrink-0 cursor-pointer items-center justify-center self-start rounded-lg text-muted-foreground hover:bg-sidebar-accent hover:text-foreground md:flex"
					onClick={toggleSidebar}
				>
					<HugeiconsIcon icon={SidebarLeft01Icon} className="rtl:-scale-x-100" size={17} />
				</button>
			)}
			{automations && schedulingAvailable(disabled, administration) && (
				<Automations
					key={selection.id}
					close={() => setAutomations(false)}
					newChat={() => onNewChat(project?.id)}
				/>
			)}
			<Modal title={t("More")} open={showMore} onOpenChange={setShowMore}>
				<div className="grid grid-cols-2 gap-2">
					{onOpenShortcuts && (
						<Button
							className="justify-start"
							variant="outline"
							onClick={() => {
								setShowMore(false);
								onOpenShortcuts();
							}}
						>
							<HugeiconsIcon icon={HelpCircleIcon} size={16} />
							{t("Keyboard shortcuts")}
						</Button>
					)}
					{overflow.map((item) => (
						<Button
							className="justify-start"
							key={item.id}
							variant="outline"
							onClick={() => {
								setShowMore(false);
								item.onClick();
								closePanelOnMobile();
							}}
						>
							<HugeiconsIcon icon={item.icon} size={16} />
							<span className="truncate">{item.label}</span>
						</Button>
					))}
				</div>
				<Button
					className="mt-4"
					variant="secondary"
					onClick={() => {
						setShowMore(false);
						navigate("/settings/layout");
					}}
				>
					{t("Customize layout")}
				</Button>
			</Modal>
			{panel !== null && (!settingsOpen || phone) && (
				<>
					{drawer && (
						<div
							aria-hidden="true"
							className="fixed inset-0 z-20 bg-black/35 md:hidden motion-safe:animate-in fade-in-0 duration-150"
							onClick={() => onPanelChange(null)}
						/>
					)}
					<aside
						data-surface="sidebar"
						ref={sidebar}
						aria-label={t("Threads")}
						style={{ width }}
						className={cn(
							!drawer && "max-md:hidden",
							"fixed inset-y-0 start-0 z-30 flex max-md:w-[min(21rem,90vw)]! max-md:pt-[max(env(safe-area-inset-top),0.5rem)] max-md:pb-[max(env(safe-area-inset-bottom),0.5rem)] shrink-0 flex-col border-e border-sidebar-border/55 bg-sidebar px-2.5 pb-2 pt-2 shadow-xl md:relative md:z-auto md:max-w-[42vw] md:shadow-none max-md:motion-safe:animate-in ltr:slide-in-from-left-6 rtl:slide-in-from-right-6 fade-in-0 max-md:motion-safe:duration-150",
						)}
					>
						<ResizeHandle
							kind="sidebar"
							reset={254}
							label={t("Resize sidebar")}
							value={width}
							min={232}
							max={430}
							step={16}
							onResize={resize}
						/>
						<div className="mb-2 flex items-center gap-0.5">
							<button
								type="button"
								aria-label={t("Home")}
								title={t("Home")}
								onClick={() => route("/")}
								className="grid size-9 shrink-0 place-items-center rounded-lg hover:bg-sidebar-accent"
							>
								<TomeMark size={22} />
							</button>
							<TomeMenu navigate={route} />
							<div className="flex-1" />
							<Button
								ref={toggle}
								aria-label={t("Collapse sidebar")}
								className="max-md:size-11"
								onClick={toggleSidebar}
								size="icon-sm"
								variant="ghost"
							>
								<HugeiconsIcon icon={SidebarLeft01Icon} className="rtl:-scale-x-100" size={16} />
							</Button>
						</div>
						<nav aria-label={t("Primary navigation")} className="mb-2 flex flex-col md:mb-4">
							<button
								type="button"
								className="nav-action group"
								aria-keyshortcuts={shortcuts.aria("newChat")}
								title={shortcuts.text("newChat") || undefined}
								onClick={() => {
									onNewChat(project?.id);
									closePanelOnMobile();
								}}
							>
								<HugeiconsIcon icon={PencilEdit02Icon} size={17} />
								{t("New chat")}
								<kbd
									aria-hidden
									dir="ltr"
									className="ms-auto hidden min-w-0 max-w-[55%] truncate text-[11px] text-muted-foreground lg:group-hover:inline lg:group-focus-visible:inline"
								>
									{shortcuts.hint("newChat")}
								</kbd>
							</button>
							<button
								type="button"
								className="nav-action group"
								aria-keyshortcuts={shortcuts.aria("palette")}
								title={shortcuts.text("palette") || undefined}
								onClick={() => {
									closePanelOnMobile();
									onOpenPalette();
								}}
							>
								<HugeiconsIcon icon={Search01Icon} size={17} /> {t("Search")}
								<kbd
									aria-hidden
									dir="ltr"
									className="ms-auto hidden min-w-0 max-w-[55%] truncate text-[11px] text-muted-foreground lg:group-hover:inline lg:group-focus-visible:inline"
								>
									{shortcuts.hint("palette")}
								</kbd>
							</button>
							<button
								type="button"
								className="nav-action"
								aria-label={t("Open plugins")}
								onClick={() => route("/settings/extensions")}
							>
								<HugeiconsIcon icon={PuzzleIcon} size={17} /> {t("Plugins")}
							</button>
							{schedulingAvailable(disabled, administration) && (
								<button
									type="button"
									className="nav-action"
									aria-haspopup="dialog"
									onClick={() => {
										setAutomations(true);
										closePanelOnMobile();
									}}
								>
									<HugeiconsIcon icon={Clock01Icon} size={17} /> {t("Automations")}
								</button>
							)}
							<WorkspaceOutlet slot="Sidebar" value={{ navigate: route }} />
						</nav>
						<div className="thread-scroller min-h-0 flex-1 overflow-y-auto space-y-4">
							<div ref={setTarget} className="md:hidden" />
							{project && (
								<button
									type="button"
									aria-label={t("Clear project filter for {name}", { name: project.name })}
									className="dock-row text-primary"
									onClick={() => setProjectFilter("")}
								>
									<HugeiconsIcon icon={Folder01Icon} size={15} />
									<span className="flex-1 truncate text-start">{project.name}</span>×
								</button>
							)}
							<ThreadList
								key={JSON.stringify([selection.id, project?.id])}
								projectHeading={
									!disabled.includes("projects") && (
										<div className="flex items-center gap-1 px-1">
											<button
												type="button"
												className="flex h-8 flex-1 cursor-pointer items-center gap-1.5 rounded-lg px-1 text-xs font-medium text-muted-foreground hover:text-foreground max-md:h-11"
												onClick={() => route("/projects")}
											>
												{t("Projects")} <HugeiconsIcon className="ms-auto" icon={Folder01Icon} size={15} />
											</button>
											{projects.length > 0 && (
												<label
													className={cn(
														"relative grid size-7 max-md:size-11 pointer-coarse:size-11 place-items-center rounded-lg hover:bg-sidebar-accent focus-within:ring-2 focus-within:ring-ring",
														project && "text-primary",
													)}
													title={t("Filter by project")}
												>
													<HugeiconsIcon icon={FilterHorizontalIcon} size={16} />
													<select
														aria-label={t("Filter by project")}
														className="absolute inset-0 w-full cursor-pointer opacity-0"
														value={project?.id ?? ""}
														onChange={(e) => setProjectFilter(e.target.value)}
													>
														<option value="">{t("All projects")}</option>
														{projects.map((a) => (
															<option key={a.id} value={a.id}>
																{a.name}
															</option>
														))}
													</select>
												</label>
											)}
										</div>
									)
								}
								drawer={drawer}
								{...(project !== undefined && { project })}
								{...(discussions !== undefined && { discussions })}
								pathname={pathname}
								navigate={route}
								onTogglePinChannel={onTogglePinChannel}
								onToggleArchive={onToggleArchive}
								onDeleteChannel={onDeleteChannel}
							/>
						</div>
						{update && (
							<button
								type="button"
								className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-start text-sm hover:bg-sidebar-accent"
								onClick={() => route("/settings/general")}
							>
								<span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
								{update}
							</button>
						)}
						<footer className="mt-2 flex flex-wrap items-center gap-1 border-t border-sidebar-border/65 pt-2">
							<Button
								title={t("Settings")}
								aria-pressed={settingsOpen}
								variant={settingsOpen ? "secondary" : "ghost"}
								size="sm"
								className="h-9 max-md:h-11 text-sm font-normal"
								onClick={() => {
									if (settingsOpen && onCloseSettings) {
										closePanelOnMobile();
										onCloseSettings();
									} else route("/settings");
								}}
							>
								<HugeiconsIcon icon={Settings01Icon} size={16} /> {t("Settings")}
							</Button>
							<div className="flex-1" />
							<div className="hidden md:contents">
								{primary
									.filter((item) => item.id !== "chats")
									.map((item) => (
										<Button
											key={item.id}
											title={item.label}
											aria-label={item.label}
											size="icon-sm"
											variant={item.active ? "secondary" : "ghost"}
											onClick={() => {
												item.onClick();
												closePanelOnMobile();
											}}
										>
											<HugeiconsIcon icon={item.icon} size={16} />
										</Button>
									))}
								<Button
									title={t("More")}
									aria-label={t("More")}
									size="icon-sm"
									variant="ghost"
									onClick={() => setShowMore(true)}
								>
									<HugeiconsIcon icon={MoreHorizontalIcon} size={17} />
								</Button>
							</div>
						</footer>
					</aside>
				</>
			)}

			<main
				ref={page}
				tabIndex={-1}
				aria-hidden={drawer || undefined}
				inert={drawer}
				data-surface="page"
				className="isolate flex min-h-0 min-w-0 flex-1"
			>
				<div className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-background text-foreground">
					{!ownHeader && (
						<header className="flex h-13 items-center gap-1 px-1.5 shrink-0 md:hidden">
							<OpenNavigation menu={mobile} />
							<TomeMenu navigate={route} />
							<div className="flex-1" />
							<button
								type="button"
								className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-muted"
								aria-label={t("Search")}
								onClick={onOpenPalette}
							>
								<HugeiconsIcon icon={Search01Icon} size={19} />
							</button>
							<button
								type="button"
								className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-muted"
								aria-label={t("New chat")}
								onClick={() => onNewChat(project?.id)}
							>
								<HugeiconsIcon icon={PencilEdit02Icon} size={20} />
							</button>
						</header>
					)}
					{pathname === "/" && (
						<header className="hidden h-13 shrink-0 items-center gap-3 px-5 text-sm font-semibold md:flex">
							{!panel && <TomeMenu navigate={route} />}
							{t("New chat")}
						</header>
					)}
					<NavigationMenu.Provider value={ownHeader ? mobile : null}>{children}</NavigationMenu.Provider>
				</div>
			</main>
		</div>
	);
}
