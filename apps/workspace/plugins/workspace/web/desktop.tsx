import { channelIdFromPath } from "../../../web/src/lib/workspace-routes";
import { readPreference, writePreference } from "@/lib/device-preferences";
import { TomeMenu } from "../../agents/web/tome-menu";
import { useWorkspaceScope } from "../../agents/web/workspace-scope";
import { ThreadList } from "./thread-list";
import type { Agent, ChannelSummary, DiscussionSummary } from "@tome/shared";
import {
	MoreHorizontalIcon,
	Folder01Icon,
	FilterHorizontalIcon,
	PencilEdit02Icon,
	HelpCircleIcon,
	Search01Icon,
	Settings01Icon,
	SidebarLeft01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type ReactNode, useState } from "react";
import { useLayout } from "./layout";
import { cn } from "@/lib/class-names";

import { TomeMark } from "@/components/tome-mark";
import { Button, Modal } from "@/components/ui/primitives";
import { MobileNavigation, SessionMenu } from "./mobile-navigation";

export type SidebarPanelMode = "chats" | null;

export function Desktop({
	pathname,
	navigate,
	discussions,
	pendingApprovalCount,
	panel,
	onPanelChange,
	onOpenPalette,
	onOpenShortcuts,
	onNewChat,
	onTogglePinChannel,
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
	onOpenShortcuts?: () => void;
	onNewChat: (agentId?: string) => void;
	onTogglePinChannel: (channel: ChannelSummary) => void;
	onDeleteChannel: (channelId: string) => void;
	children: ReactNode;
}) {
	const { pinned, more, disabled } = useLayout();
	const selection = useWorkspaceScope();
	const projects = disabled.includes("projects") ? [] : selection.projects;
	const [showMore, setShowMore] = useState(false);
	const [filter, setFilter] = useState("");
	const project = projects.find((a) => a.id === filter);
	const [width, setWidth] = useState(() => {
		const saved = Number(readPreference("tome.sidebar-width"));
		return saved >= 232 && saved <= 430 ? saved : 254;
	});
	function resize(next: number, save: boolean) {
		const value = Math.min(430, Math.max(232, next));
		setWidth(value);
		if (save) writePreference("tome.sidebar-width", String(value));
	}
	const navItems = [...pinned, ...more].map((item) => ({
		...item,
		active:
			item.id === "chats"
				? pathname.startsWith("/channel/") || (pathname === "/" && panel === "chats")
				: item.id === "panels"
					? pathname.startsWith("/panels/") && !pinned.some((p) => p.id !== "panels" && p.path === pathname)
					: pathname === item.path || pathname.startsWith(`${item.path}/`),
		...(item.id === "chats" && { badge: pendingApprovalCount }),
		onClick: () => {
			if (item.id === "chats") {
				onPanelChange(panel === "chats" ? null : "chats");
				return;
			}
			navigate(item.path);
		},
	}));
	const primary = navItems.filter((item, index) => index < pinned.length || item.badge);
	const overflow = more.length ? navItems.filter((item) => !primary.includes(item) && item.id !== "projects") : [];
	const closePanelOnMobile = () => {
		if (window.innerWidth < 768) onPanelChange(null);
	};

	const mobile = {
		items: navItems,
		pinnedCount: pinned.length,
		home: pathname === "/" && panel === null,
		openHome: () => navigate("/"),
		openSettings: () => navigate("/settings/general"),
		openSearch: onOpenPalette,
	};
	const session = channelIdFromPath(pathname) !== undefined;
	const route = (path: string) => {
		navigate(path);
		closePanelOnMobile();
	};
	return (
		<div
			data-surface="navigation"
			className="relative flex h-dvh w-full flex-col overflow-hidden bg-background text-sidebar-foreground md:flex-row"
		>
			{!session && <MobileNavigation {...mobile} />}

			{!panel && (
				<button
					type="button"
					aria-label="Show sidebar"
					title="Show sidebar"
					className="mx-1.5 mt-2 hidden size-9 shrink-0 cursor-pointer items-center justify-center self-start rounded-lg text-muted-foreground hover:bg-sidebar-accent hover:text-foreground md:flex"
					onClick={() => onPanelChange("chats")}
				>
					<HugeiconsIcon icon={SidebarLeft01Icon} size={17} />
				</button>
			)}
			<Modal title="More" open={showMore} onOpenChange={setShowMore}>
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
							Keyboard shortcuts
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
					Customize layout
				</Button>
			</Modal>
			{panel !== null && (
				<>
					<div
						aria-hidden="true"
						className="fixed inset-0 z-20 bg-black/35 md:hidden"
						onClick={() => onPanelChange(null)}
					/>
					<aside
						data-surface="sidebar"
						aria-label="Threads"
						style={{ width }}
						className="fixed inset-y-0 left-0 z-30 flex max-w-[90vw] shrink-0 flex-col border-r border-sidebar-border/55 bg-sidebar px-2.5 pb-2 pt-2 shadow-xl md:relative md:z-auto md:max-w-[42vw] md:shadow-none"
					>
						<hr
							aria-label="Resize sidebar"
							aria-orientation="vertical"
							aria-valuenow={width}
							aria-valuemin={232}
							aria-valuemax={430}
							className="absolute top-0 -right-0.5 z-10 m-0 hidden h-full w-1 cursor-col-resize touch-none border-0 hover:bg-ring/35 focus-visible:bg-ring/50 md:block"
							tabIndex={0}
							onKeyDown={(e) => {
								if (e.key === "ArrowRight" || e.key === "ArrowLeft")
									resize(width + (e.key === "ArrowRight" ? 16 : -16), true);
							}}
							onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
							onPointerMove={(e) => {
								if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(e.clientX, false);
							}}
							onPointerUp={(e) => {
								if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(e.clientX, true);
							}}
							onDoubleClick={() => resize(254, true)}
						/>
						<div className="mb-4 flex items-center gap-0.5">
							<button
								type="button"
								aria-label="Home"
								title="Home"
								onClick={() => route("/")}
								className="grid size-9 shrink-0 place-items-center rounded-lg hover:bg-sidebar-accent"
							>
								<TomeMark size={22} />
							</button>
							<TomeMenu navigate={route} />
							<div className="flex-1" />
							<Button
								aria-label="Collapse sidebar"
								onClick={() => onPanelChange(null)}
								size="icon-sm"
								variant="ghost"
							>
								<HugeiconsIcon icon={SidebarLeft01Icon} size={16} />
							</Button>
						</div>
						<nav aria-label="Primary navigation" className="mb-5 flex flex-col gap-0.5">
							<button
								type="button"
								className="nav-action"
								aria-keyshortcuts="Alt+N"
								onClick={() => {
									onNewChat(project?.id);
									closePanelOnMobile();
								}}
							>
								<HugeiconsIcon icon={PencilEdit02Icon} size={17} />
								New chat
								<kbd aria-hidden className="ml-auto hidden text-[11px] text-muted-foreground lg:inline">
									{navigator.platform.includes("Mac") ? "⌥ N" : "Alt N"}
								</kbd>
							</button>
							<button
								type="button"
								className="nav-action"
								aria-keyshortcuts={navigator.platform.includes("Mac") ? "Meta+K" : "Control+K"}
								onClick={onOpenPalette}
							>
								<HugeiconsIcon icon={Search01Icon} size={17} /> Search
								<kbd aria-hidden className="ml-auto hidden text-[11px] text-muted-foreground lg:inline">
									{navigator.platform.includes("Mac") ? "⌘ K" : "Ctrl K"}
								</kbd>
							</button>
							{!disabled.includes("projects") && (
								<div className="flex items-center gap-1">
									<button type="button" className="nav-action flex-1" onClick={() => route("/projects")}>
										<HugeiconsIcon icon={Folder01Icon} size={17} />
										Projects
									</button>
									{projects.length > 0 && (
										<label
											className={cn(
												"relative grid size-7 place-items-center rounded-lg hover:bg-sidebar-accent",
												project && "text-primary",
											)}
											title="Filter by project"
										>
											<HugeiconsIcon icon={FilterHorizontalIcon} size={16} />
											<select
												aria-label="Filter by project"
												className="absolute inset-0 w-full cursor-pointer opacity-0"
												value={project?.id ?? ""}
												onChange={(e) => setFilter(e.target.value)}
											>
												<option value="">All projects</option>
												{projects.map((a) => (
													<option key={a.id} value={a.id}>
														{a.name}
													</option>
												))}
											</select>
										</label>
									)}
								</div>
							)}
						</nav>
						<div className="flex-1 overflow-y-auto space-y-4">
							{project && (
								<button type="button" className="dock-row text-primary" onClick={() => setFilter("")}>
									<HugeiconsIcon icon={Folder01Icon} size={15} />
									<span className="flex-1 truncate text-left">{project.name}</span>×
								</button>
							)}
							<ThreadList
								{...(project !== undefined && { project })}
								{...(discussions !== undefined && { discussions })}
								pathname={pathname}
								navigate={route}
								onTogglePinChannel={onTogglePinChannel}
								onDeleteChannel={onDeleteChannel}
							/>
						</div>
						<footer className="mt-2 flex flex-wrap items-center gap-1 border-t border-sidebar-border/65 pt-2">
							<Button
								title="Settings"
								variant="ghost"
								size="sm"
								className="h-9 text-sm font-normal"
								onClick={() => route("/settings/general")}
							>
								<HugeiconsIcon icon={Settings01Icon} size={16} /> Settings
							</Button>
							<div className="flex-1" />
							{primary
								.filter((item) => item.id !== "chats" && item.id !== "projects")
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
								title="More"
								aria-label="More"
								size="icon-sm"
								variant="ghost"
								onClick={() => setShowMore(true)}
							>
								<HugeiconsIcon icon={MoreHorizontalIcon} size={17} />
							</Button>
						</footer>
					</aside>
				</>
			)}

			<main data-surface="page" className="flex min-h-0 min-w-0 flex-1">
				<div className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-background text-foreground">
					{!panel && pathname === "/" && (
						<div className="flex w-fit max-w-[85%] shrink-0 items-center gap-1 pl-3 pt-2 md:pl-0">
							<span className="grid size-8 place-items-center md:hidden">
								<TomeMark size={21} />
							</span>
							<TomeMenu navigate={route} />
						</div>
					)}
					<SessionMenu.Provider value={session ? mobile : null}>{children}</SessionMenu.Provider>
				</div>
			</main>
		</div>
	);
}
