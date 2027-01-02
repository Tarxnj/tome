import { useLanguage } from "@/lib/language";
import { WorkspaceOutlet } from "@/extensions/workspace-parts";
import { ActiveViews } from "@/extensions/conversation-views";
import { isModalOpen, useViewport } from "@/lib/use-viewport";
import { PanelPlacement, stackedPanels } from "./panel-placement";
import { ResizeHandle } from "./resize-handle";
import { OpenNavigation, NavigationMenu } from "./mobile-navigation";
import { readPreference, writePreference } from "@/lib/device-preferences";
import { isCompositionKey, type Agent, type PreviewDraft } from "@tome/shared";
import {
	Settings01Icon,
	TimelineIcon,
	Note01Icon,
	MoreHorizontalIcon,
	Cancel01Icon,
	LayoutTwoRowIcon,
	LayoutTwoColumnIcon,
	ArrowExpandDiagonal02Icon,
	ArrowShrink02Icon,
	Activity01Icon,
	File02Icon,
	CommandLineIcon,
	ComputerIcon,
	Folder01Icon,
	UserGroupIcon,
} from "@hugeicons/core-free-icons";
import { type IconSvgElement, HugeiconsIcon } from "@hugeicons/react";
import { type ReactNode, lazy, Suspense, useContext, useLayoutEffect, useRef, useState } from "react";
import { mapPanels, restoreSplit, type PanelGroup, isComputerTab, type WorkspaceTab } from "./panel-layout";
import { SplitWorkspace } from "./split-workspace";
import { useLayout } from "./layout";
import type { SessionPane } from "@/extensions/session-panes";
import type { SharingPanelProps } from "../../sharing/web/access-panel";
import { ToolRow } from "../../tools/web/tool-steps";
import { DocumentContent, type PreviewFile } from "../../attachments/web/document-preview";
import { Button } from "@/components/ui/primitives";

const ChangeStatus = lazy(() => import("../../git/web/verification"));
const ComputerPanel = lazy(async () => ({
	default: (await import("../../computer/web/computer-panel")).ComputerPanel,
}));
const AppPreview = lazy(() => import("../../preview/web/app-preview"));
const Notes = lazy(() => import("../../notes/web/notes"));
const SharingPanel = lazy(() => import("../../sharing/web/access-panel"));
const tabs = [
	{ id: "preview", label: "Preview", icon: File02Icon },
	{ id: "activity", label: "Activity", icon: Activity01Icon },
	{ id: "steps", label: "Steps", icon: TimelineIcon },
	{ id: "files", label: "Files", icon: Folder01Icon },
	{ id: "screen", label: "Screen", icon: ComputerIcon },
	{ id: "terminal", label: "Terminal", icon: CommandLineIcon },
	{ id: "sharing", label: "Discussion", icon: UserGroupIcon },
	{ id: "notes", label: "Notes", icon: Note01Icon },
	{ id: "subagents", label: "Subagents", icon: UserGroupIcon },
	{ id: "settings", label: "Chat settings", icon: Settings01Icon },
] as const;

function revealTab(tab: HTMLButtonElement | null) {
	const strip = tab?.parentElement;
	if (!tab || !strip) return;
	const show = () => {
		const bounds = strip.getBoundingClientRect();
		const item = tab.getBoundingClientRect();
		if (item.right > bounds.right) strip.scrollLeft += Math.ceil(item.right - bounds.right);
		else if (item.left < bounds.left) strip.scrollLeft -= Math.ceil(bounds.left - item.left);
	};
	show();
	const observer = new ResizeObserver(show);
	observer.observe(strip);
	observer.observe(tab);
	return () => observer.disconnect();
}

export function WorkspacePane({
	userConversation,
	hidden,
	wide,
	setWide,
	channelId,
	tab,
	select,
	agent,
	preview,
	automatic,
	onChangeDraft,
	busy,
	panes,
	sharing,
	subagents,
	settings,
	steps,
}: {
	userConversation: boolean;
	hidden: boolean;
	wide: boolean;
	setWide: (wide: boolean) => void;
	tab: WorkspaceTab;
	select: (tab: WorkspaceTab | null) => void;
	agent: Agent;
	channelId: string;
	preview: PreviewFile | PreviewDraft | null;
	automatic: boolean;
	onChangeDraft: (problem?: string) => void;
	busy: boolean;
	panes: SessionPane[];
	sharing?: SharingPanelProps;
	subagents?: ReactNode;
	settings: ReactNode;
	steps: ReactNode;
}) {
	const { t, direction } = useLanguage();
	const rtl = direction === "rtl";

	const {
		administration,
		current: { width, panelSide, heightPercent = 45 },
		disabled,
		update,
	} = useLayout();
	const stacked = stackedPanels(panelSide);
	const atStart = stacked ? panelSide === "top" : (panelSide === "left") !== rtl;
	const paneStyle = {
		"--pane-size": stacked ? `${heightPercent}%` : `${width}px`,
		order: atStart ? -2 : undefined,
	};
	const selection = useContext(ActiveViews)?.documents;
	const mobile = useContext(NavigationMenu);
	const menu = mobile?.button;
	const phone = useViewport() === "phone";
	const swipe = useRef<{ x: number; y: number } | null>(null);
	const close = useRef<HTMLButtonElement>(null);
	const splitToggle = useRef<HTMLButtonElement>(null);
	const panel = useRef<HTMLDivElement>(null);
	const initial = useRef(automatic ? null : tab);
	const overflow = useRef<HTMLDetailsElement>(null);
	const dismiss = useRef(() => select(null));
	dismiss.current = () => select(null);
	useLayoutEffect(() => {
		const previous = document.activeElement;
		if (initial.current && !isComputerTab(initial.current) && initial.current !== "preview")
			close.current?.focus({ preventScroll: true });
		function dismissOnEscape(event: KeyboardEvent) {
			if (
				event.key !== "Escape" ||
				event.defaultPrevented ||
				isCompositionKey(event) ||
				panel.current?.closest("[inert]") ||
				event.shiftKey ||
				isModalOpen()
			)
				return;
			if (overflow.current?.open) {
				overflow.current.open = false;
				overflow.current.querySelector("summary")?.focus();
				return;
			}
			if (event.target instanceof Element && event.target.closest("canvas, .xterm")) return;
			dismiss.current();
		}
		function dismissOutsideMenu(event: Event) {
			const menu = overflow.current;
			if (menu?.open && !event.composedPath().includes(menu)) menu.open = false;
		}
		document.addEventListener("pointerdown", dismissOutsideMenu, true);
		document.addEventListener("focusin", dismissOutsideMenu, true);
		window.addEventListener("keydown", dismissOnEscape);
		return () => {
			document.removeEventListener("pointerdown", dismissOutsideMenu, true);
			document.removeEventListener("focusin", dismissOutsideMenu, true);
			window.removeEventListener("keydown", dismissOnEscape);
			queueMicrotask(() => {
				if (document.activeElement !== document.body) return;
				const target =
					previous instanceof HTMLElement && previous.isConnected && previous !== document.body
						? previous
						: menu?.current;
				target?.focus({ preventScroll: true });
			});
		};
	}, [menu]);
	useLayoutEffect(() => {
		if (
			hidden ||
			!phone ||
			(panel.current?.contains(document.activeElement) && document.activeElement?.getClientRects().length)
		)
			return;
		queueMicrotask(() => {
			if (!isModalOpen()) close.current?.focus({ preventScroll: true });
		});
	}, [phone, hidden]);
	function render(selected: WorkspaceTab) {
		const pane = panes.find((item) => item.tab === selected);
		return (
			<Suspense
				fallback={
					<p role="status" className="p-4 text-sm text-muted-foreground">
						{t("Opening workspace…")}
					</p>
				}
			>
				{selected === "settings" ? (
					settings
				) : selected === "steps" ? (
					steps
				) : selected === "subagents" ? (
					<div className="min-h-0 flex-1 overflow-y-auto p-3">{subagents}</div>
				) : selected === "notes" ? (
					<Notes
						selection={selection}
						key={channelId}
						path={`/api/channels/${encodeURIComponent(channelId)}/notes`}
						sharing={!!sharing}
					/>
				) : selected === "sharing" ? (
					sharing && <SharingPanel {...sharing} />
				) : selected === "preview" ? (
					preview && !("revision" in preview) ? (
						<div className="flex min-h-0 flex-1 flex-col overflow-auto bg-muted/20 p-4">
							<DocumentContent key={preview.id} file={preview} />
						</div>
					) : (
						<AppPreview
							key={channelId}
							channelId={channelId}
							{...(agent.projectMachine !== undefined && { machine: agent.projectMachine })}
							draft={preview}
							busy={busy}
							onChange={onChangeDraft}
						/>
					)
				) : isComputerTab(selected) ? (
					<ComputerPanel
						key={JSON.stringify([agent.id, channelId])}
						channelId={channelId}
						agent={agent}
						tab={selected}
					/>
				) : (
					<>
						{selected === "view:changes" &&
							agent.projectMachine === "" &&
							!disabled.includes("git") &&
							!disabled.includes("projects") &&
							administration && <ChangeStatus project={agent.id} channel={channelId} busy={busy} />}
						{pane?.view.pane?.(pane.calls, (tool, defaultOpen = false) => (
							<ToolRow key={tool.id} tool={tool} defaultOpen={defaultOpen} />
						))}
					</>
				)}
			</Suspense>
		);
	}
	const active = panes.find((pane) => pane.tab === tab);
	const name =
		tab === "settings"
			? "chat settings"
			: tab === "steps"
				? t("steps")
				: tab === "subagents"
					? "subagents"
					: tab === "preview"
						? "document"
						: tab === "notes"
							? "notes"
							: tab === "sharing"
								? "discussion"
								: (active?.view.name.toLowerCase() ?? "computer");
	const buttons: { id: WorkspaceTab; label: string; icon?: IconSvgElement }[] = [
		...tabs.map((item) => ({ ...item, label: t(item.label) })),
		...panes.map(({ view, tab }) => ({
			id: tab,
			label: view.name,
			...(view.icon !== undefined && { icon: view.icon }),
		})),
	];
	const visible = buttons.filter(({ id }) => {
		if (isComputerTab(id)) return !disabled.includes("computer");
		if (id === "preview") return !!preview || (!disabled.includes("preview") && !disabled.includes("computer"));
		if (id === "subagents") return !!subagents;
		if (id === "notes") return userConversation && !disabled.includes("notes");
		if (id === "sharing") return !!sharing;
		return true;
	});
	const priority: WorkspaceTab[] = phone ? [] : ["preview", "view:changes", "files", "terminal", "subagents"];
	const order = (id: WorkspaceTab) =>
		priority.includes(id) ? priority.indexOf(id) : id === tab ? priority.length : priority.length + 1;

	const primary = visible
		.filter(({ id }) => priority.includes(id) || id === tab)
		.sort((a, b) => order(a.id) - order(b.id));
	const extra = visible.filter(({ id }) => !priority.includes(id) && id !== tab);
	function choose(id: WorkspaceTab) {
		const menu = overflow.current;
		if (menu?.open) {
			if (menu.contains(document.activeElement)) menu.querySelector("summary")?.focus({ preventScroll: true });
			menu.open = false;
		}
		setSplit(mapPanels(second, (current) => (current === id ? tab : current)));
		select(id);
	}
	const choices = visible.filter(({ id }) => id !== tab);
	const key = `tome.panels.${channelId}`;
	const [layout, setLayout] = useState(() => {
		return restoreSplit(
			readPreference(key),
			choices.filter(({ id }) => !automatic || (id !== "terminal" && id !== "screen")).map(({ id }) => id),
		);
	});
	const across = layout?.across ?? false;
	function setSplit(split: PanelGroup | null, side = across) {
		if (!split && layout) splitToggle.current?.focus({ preventScroll: true });
		const next = split ? { split, across: side } : null;
		setLayout(next);
		writePreference(key, next ? JSON.stringify(next) : null);
	}
	const second = mapPanels(layout?.split ?? null, (tab) => (choices.some((item) => item.id === tab) ? tab : null));
	const defaultSplit = choices.find(({ id }) => id === "files" || id === "activity") ?? choices[0];
	const contributions = {
		channelId,
		active: tab,
		panels: visible.map(({ id, label }) => ({ id, label })),
		show: (id: string) => {
			const panel = visible.find((item) => item.id === id);
			if (panel) choose(panel.id);
		},
	};
	return (
		<>
			{!wide && !hidden && (
				<ResizeHandle
					key={panelSide}
					stacked={stacked}
					kind="pane"
					atStart={atStart}
					label={t("Resize {name} panel", { name: name })}
					min={stacked ? 25 : 340}
					max={stacked ? 65 : 720}
					step={stacked ? 5 : 24}
					value={stacked ? heightPercent : width}
					onResize={(size) => update(stacked ? { heightPercent: size } : { width: size })}
				/>
			)}
			<aside
				ref={panel}
				inert={hidden}
				data-workspace-pane={hidden ? undefined : wide ? "expanded" : "split"}
				aria-label={tab === "preview" ? t("Document preview") : t("Workspace")}
				className={
					"absolute inset-0 z-20 h-full w-full @container/pane flex-col border-border bg-background md:shrink-0 " +
					(hidden ? "hidden " : "flex ") +
					(wide
						? ""
						: stacked
							? `md:static md:z-auto md:h-[var(--pane-size)] ${atStart ? "md:border-b" : "md:border-t"}`
							: `md:static md:z-auto md:w-[var(--pane-size)] md:max-w-[52%] ${atStart ? "md:border-e" : "md:border-s"}`)
				}
				style={wide ? undefined : paneStyle}
				onTouchStart={(e) => {
					const t = e.touches[0];
					swipe.current =
						t && (rtl ? window.innerWidth - t.clientX : t.clientX) < 32 && e.touches.length === 1
							? { x: t.clientX, y: t.clientY }
							: null;
				}}
				onTouchEnd={(e) => {
					const start = swipe.current;
					swipe.current = null;
					const t = e.changedTouches[0];
					if (
						start &&
						t &&
						(rtl ? start.x - t.clientX : t.clientX - start.x) > 90 &&
						Math.abs(start.y - t.clientY) < 36
					)
						select(null);
				}}
			>
				<div className="workspace-tabs flex min-h-13 shrink-0 items-center gap-1 px-1 py-1 md:px-2 md:py-2">
					{mobile && <OpenNavigation menu={mobile} />}
					<div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">
						{primary.map(({ id, label, icon }) => {
							return (
								<button
									type="button"
									key={id}
									ref={tab === id ? revealTab : undefined}
									aria-pressed={tab === id}
									aria-label={label}
									title={label}
									data-primary-tab={priority.includes(id) || undefined}
									className="inline-flex h-9 max-md:max-w-full shrink-0 items-center justify-center rounded-lg px-2 py-2 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-muted aria-pressed:bg-secondary aria-pressed:text-foreground"
									onClick={() => choose(id)}
								>
									{icon && <HugeiconsIcon className="shrink-0" icon={icon} size={16} />}
									<span className={tab === id || !icon ? "max-w-40 truncate" : "tab-label hidden"}>
										{label}
									</span>
								</button>
							);
						})}
					</div>
					{(extra.length > 0 || (!phone && !wide)) && (
						<details ref={overflow} className="relative shrink-0">
							<summary
								aria-label={t("More panels")}
								title={t("More panels")}
								className="grid size-9 cursor-pointer list-none place-items-center rounded-lg text-muted-foreground hover:bg-secondary"
							>
								<HugeiconsIcon icon={MoreHorizontalIcon} size={17} />
							</summary>
							<div
								className={
									"absolute end-0 z-30 w-40 overflow-y-auto rounded-xl border border-border bg-popover p-1.5 shadow-xl " +
									(panelSide === "bottom" && !phone && !wide
										? `${heightPercent < 55 ? "bottom-10" : "top-10"} max-h-[calc(45dvh-3rem)]`
										: "top-10 max-h-[55dvh]")
								}
							>
								{!phone && !wide && (
									<PanelPlacement
										compact
										side={panelSide}
										place={(side) => {
											update({ panelSide: side });
											if (overflow.current) {
												overflow.current.open = false;
												overflow.current.querySelector("summary")?.focus();
											}
										}}
									/>
								)}
								{extra.map(({ id, label, icon }) => (
									<button key={id} className="dock-row" type="button" onClick={() => choose(id)}>
										{icon && <HugeiconsIcon icon={icon} size={15} />}
										<span className="truncate">{label}</span>
									</button>
								))}
							</div>
						</details>
					)}
					{second && (
						<Button
							className="hidden md:inline-flex"
							size="icon-sm"
							variant="ghost"
							aria-label={across ? t("Stack panels") : t("Side by side")}
							title={across ? t("Stack panels") : t("Side by side")}
							onClick={() => setSplit(second, !across)}
						>
							<HugeiconsIcon icon={across ? LayoutTwoRowIcon : LayoutTwoColumnIcon} size={16} />
						</Button>
					)}
					{defaultSplit && (
						<Button
							className="hidden md:inline-flex"
							size="icon-sm"
							variant="ghost"
							ref={splitToggle}
							aria-label={second ? t("Close split") : t("Split workspace")}
							title={second ? t("Close split") : t("Split workspace")}
							aria-pressed={!!second}
							onClick={() => {
								setSplit(second ? null : defaultSplit.id, false);
							}}
						>
							<HugeiconsIcon icon={LayoutTwoRowIcon} size={16} />
						</Button>
					)}
					<Button
						className="hidden md:inline-flex"
						size="icon-sm"
						variant="ghost"
						aria-label={wide ? t("Restore workspace") : t("Expand workspace")}
						title={wide ? t("Restore workspace") : t("Expand workspace")}
						onClick={() => setWide(!wide)}
					>
						<HugeiconsIcon icon={wide ? ArrowShrink02Icon : ArrowExpandDiagonal02Icon} size={16} />
					</Button>
					<Button
						ref={close}
						size="icon-sm"
						variant="ghost"
						aria-label={tab === "preview" ? t("Close preview") : t("Close {name} panel", { name: name })}
						onClick={() => select(null)}
					>
						<HugeiconsIcon icon={Cancel01Icon} size={16} />
					</Button>
				</div>
				<div className="flex min-w-0 max-h-32 shrink-0 flex-wrap items-center gap-2 overflow-auto px-2 py-1 empty:hidden">
					<WorkspaceOutlet slot="PanelActions" value={contributions} />
				</div>
				<div className="min-w-0 max-h-32 shrink-0 overflow-auto px-3 empty:hidden">
					<WorkspaceOutlet slot="PanelHeader" value={contributions} />
				</div>
				<SplitWorkspace
					primary={render(tab)}
					second={phone ? null : second}
					across={across}
					options={choices}
					select={setSplit}
					render={render}
				/>
			</aside>
		</>
	);
}
