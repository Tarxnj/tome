import { readPreference, writePreference } from "@/lib/device-preferences";
import { isPairedDevice } from "@/lib/session-token";
import type { Agent, PreviewDraft } from "@tome/shared";
import {
	Note01Icon,
	MoreHorizontalIcon,
	Cancel01Icon,
	LayoutTwoRowIcon,
	LayoutTwoColumnIcon,
	Maximize01Icon,
	Minimize01Icon,
	Activity01Icon,
	File02Icon,
	CommandLineIcon,
	ComputerIcon,
	Folder01Icon,
	UserGroupIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type ReactNode, lazy, Suspense, useEffect, useRef, useState } from "react";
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
const LivePreview = lazy(() => import("../../preview/web/live-preview"));
const Notes = lazy(() => import("../../notes/web/notes"));
const SharingPanel = lazy(() => import("../../sharing/web/access-panel"));
const icons = {
	preview: File02Icon,
	activity: Activity01Icon,
	files: Folder01Icon,
	screen: ComputerIcon,
	terminal: CommandLineIcon,
	sharing: UserGroupIcon,
	notes: Note01Icon,
	subagents: UserGroupIcon,
};
const tabs = {
	preview: "Preview",
	activity: "Activity",
	files: "Files",
	screen: "Screen",
	terminal: "Terminal",
	sharing: "Discussion",
	notes: "Notes",
	subagents: "Subagents",
};

export function WorkspacePane({
	userConversation,
	channelId,
	tab,
	select,
	agent,
	preview,
	onChangeDraft,
	busy,
	panes,
	sharing,
	subagents,
}: {
	userConversation: boolean;
	tab: WorkspaceTab;
	select: (tab: WorkspaceTab | null) => void;
	agent: Agent;
	channelId: string;
	preview: PreviewFile | PreviewDraft | null;
	onChangeDraft: (problem?: string) => void;
	busy: boolean;
	panes: SessionPane[];
	sharing?: SharingPanelProps;
	subagents?: ReactNode;
}) {
	const {
		current: { width, panelSide },
		disabled,
		update,
	} = useLayout();
	const left = panelSide === "left";
	const swipe = useRef<{ x: number; y: number } | null>(null);
	const divider = useRef<{ x: number; width: number } | null>(null);
	const close = useRef<HTMLButtonElement>(null);
	const panel = useRef<HTMLDivElement>(null);
	const initial = useRef(tab);
	const overflow = useRef<HTMLDetailsElement>(null);
	const dismiss = useRef(() => select(null));
	dismiss.current = () => select(null);
	useEffect(() => {
		const previous = document.activeElement;
		if (window.innerWidth < 768 || (!isComputerTab(initial.current) && initial.current !== "preview"))
			close.current?.focus({ preventScroll: true });
		function dismissOnEscape(event: KeyboardEvent) {
			if (
				event.key !== "Escape" ||
				event.defaultPrevented ||
				event.shiftKey ||
				document.querySelector('[aria-modal="true"]')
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
		window.addEventListener("keydown", dismissOnEscape);
		return () => {
			window.removeEventListener("keydown", dismissOnEscape);
			if (previous instanceof HTMLElement && previous.isConnected && panel.current?.contains(document.activeElement))
				previous.focus({ preventScroll: true });
		};
	}, []);
	function resize(w: number) {
		update({ width: Math.max(340, Math.min(720, Math.floor(window.innerWidth * 0.52), w)) });
	}
	const [wide, setWide] = useState(false);
	function render(selected: WorkspaceTab) {
		const pane = panes.find((item) => item.tab === selected);
		return (
			<Suspense
				fallback={
					<p role="status" className="p-4 text-sm text-muted-foreground">
						Opening workspace…
					</p>
				}
			>
				{selected === "subagents" ? (
					<div className="min-h-0 flex-1 overflow-y-auto p-3">{subagents}</div>
				) : selected === "notes" ? (
					<Notes
						key={channelId}
						path={`/api/channels/${encodeURIComponent(channelId)}/notes`}
						sharing={!!sharing}
					/>
				) : selected === "sharing" ? (
					sharing && <SharingPanel {...sharing} />
				) : selected === "preview" ? (
					(!preview || ("revision" in preview && preview.entry)) && !disabled.includes("preview") ? (
						<AppPreview
							key={channelId}
							channelId={channelId}
							{...(agent.projectMachine !== undefined && { machine: agent.projectMachine })}
							{...(preview && "revision" in preview && preview.entry !== undefined && { entry: preview.entry })}
							onError={onChangeDraft}
						>
							{preview && "revision" in preview && preview.filename !== "package.json" && (
								<LivePreview
									key={channelId + preview.filename}
									draft={preview}
									channelId={channelId}
									onChange={onChangeDraft}
									busy={busy}
								/>
							)}
						</AppPreview>
					) : (
						preview &&
						("revision" in preview ? (
							<LivePreview
								key={channelId + preview.filename}
								draft={preview}
								channelId={channelId}
								onChange={onChangeDraft}
								busy={busy}
							/>
						) : (
							<div className="min-h-0 flex-1 overflow-auto bg-muted/20 p-4">
								<h2 className="mb-4 truncate text-sm font-semibold">{preview.filename}</h2>
								<DocumentContent key={preview.id} file={preview} />
							</div>
						))
					)
				) : isComputerTab(selected) ? (
					<ComputerPanel channelId={channelId} agent={agent} tab={selected} />
				) : (
					<>
						{selected === "view:changes" &&
							agent.projectMachine === "" &&
							!disabled.includes("git") &&
							!disabled.includes("projects") &&
							!isPairedDevice() && <ChangeStatus project={agent.id} channel={channelId} busy={busy} />}
						{pane?.view.pane?.(pane.calls, (tool) => (
							<ToolRow key={tool.id} tool={tool} />
						))}
					</>
				)}
			</Suspense>
		);
	}
	const active = panes.find((pane) => pane.tab === tab);
	const name =
		tab === "subagents"
			? "subagents"
			: tab === "preview"
				? "document"
				: tab === "notes"
					? "notes"
					: tab === "sharing"
						? "discussion"
						: (active?.view.name.toLowerCase() ?? "computer");
	const buttons: { id: WorkspaceTab; label: string; icon?: typeof Activity01Icon }[] = [
		...(Object.keys(tabs) as (keyof typeof tabs)[]).map((id) => ({ id, label: tabs[id], icon: icons[id] })),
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
	const priority: WorkspaceTab[] = ["preview", "view:changes", "files", "terminal", "subagents"];
	const order = (id: WorkspaceTab) =>
		priority.includes(id) ? priority.indexOf(id) : id === tab ? priority.length : priority.length + 1;

	const primary = visible
		.filter(({ id }) => priority.includes(id) || id === tab)
		.sort((a, b) => order(a.id) - order(b.id));
	const extra = visible.filter(({ id }) => !priority.includes(id) && id !== tab);
	function choose(id: WorkspaceTab) {
		if (overflow.current) overflow.current.open = false;
		setSplit(mapPanels(second, (current) => (current === id ? tab : current)));
		select(id);
	}
	const choices = visible.filter(({ id }) => id !== tab);
	const key = `tome.panels.${channelId}`;
	const [layout, setLayout] = useState(() => {
		return restoreSplit(
			readPreference(key),
			choices.map(({ id }) => id),
		);
	});
	const across = layout?.across ?? false;
	function setSplit(split: PanelGroup | null, side = across) {
		const next = split ? { split, across: side } : null;
		setLayout(next);
		writePreference(key, next ? JSON.stringify(next) : null);
	}
	const second = mapPanels(layout?.split ?? null, (tab) => (choices.some((item) => item.id === tab) ? tab : null));
	const defaultSplit = choices.find(({ id }) => id === "files" || id === "activity") ?? choices[0];
	return (
		<>
			<hr
				style={{ order: left ? -1 : undefined }}
				aria-label={`Resize ${name} panel`}
				aria-orientation="vertical"
				aria-valuemax={720}
				aria-valuemin={340}
				aria-valuenow={width}
				hidden={wide}
				className="m-0 hidden h-full w-1 shrink-0 cursor-col-resize touch-none border-0 bg-transparent transition-colors outline-none hover:bg-ring/35 focus-visible:bg-ring/50 md:block"
				onKeyDown={(e) => {
					if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
						e.preventDefault();
						resize(width + ((e.key === "ArrowRight") === left ? 24 : -24));
					}
				}}
				onPointerDown={(e) => {
					e.currentTarget.setPointerCapture(e.pointerId);
					divider.current = { x: e.clientX, width };
				}}
				onPointerMove={(e) => {
					const d = divider.current;
					if (d) resize(d.width + (left ? 1 : -1) * (e.clientX - d.x));
				}}
				onLostPointerCapture={() => {
					divider.current = null;
				}}
				tabIndex={0}
			/>
			<aside
				ref={panel}
				data-workspace-pane={wide ? "expanded" : "split"}
				aria-label={tab === "preview" ? "Document preview" : "Workspace"}
				className={
					"absolute inset-0 z-20 @container/pane flex h-full flex-col border-border bg-background max-md:w-full! md:shrink-0 " +
					(wide ? "md:w-full! " : "md:static md:z-auto md:max-w-[52%] ") +
					(left ? "md:border-r" : "md:border-l")
				}
				style={{ width, order: left ? -2 : undefined }}
				onTouchStart={(e) => {
					const t = e.touches[0];
					swipe.current = t && t.clientX < 32 && e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
				}}
				onTouchEnd={(e) => {
					const start = swipe.current;
					swipe.current = null;
					const t = e.changedTouches[0];
					if (start && t && t.clientX - start.x > 90 && Math.abs(start.y - t.clientY) < 36) select(null);
				}}
			>
				<div className="workspace-tabs flex min-h-13 shrink-0 items-center gap-1 px-2 py-2">
					<div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">
						{primary.map(({ id, label, icon }) => {
							return (
								<button
									type="button"
									key={id}
									aria-pressed={tab === id}
									aria-label={label}
									title={label}
									data-primary-tab={priority.includes(id) || undefined}
									className="inline-flex h-9 shrink-0 items-center justify-center rounded-lg px-2 py-2 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-muted aria-pressed:bg-secondary aria-pressed:text-foreground"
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
					{extra.length > 0 && (
						<details
							ref={overflow}
							className="relative shrink-0"
							onBlur={(e) => {
								if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false;
							}}
						>
							<summary
								aria-label="More panels"
								title="More panels"
								className="grid size-9 cursor-pointer list-none place-items-center rounded-lg text-muted-foreground hover:bg-secondary"
							>
								<HugeiconsIcon icon={MoreHorizontalIcon} size={17} />
							</summary>
							<div className="absolute top-10 right-0 z-30 max-h-[55dvh] w-40 overflow-y-auto rounded-xl border border-border bg-popover p-1.5 shadow-xl">
								{extra.map(({ id, label, icon }) => (
									<button
										key={id}
										className="dock-row"
										type="button"
										onPointerDown={(e) => e.preventDefault()}
										onClick={() => choose(id)}
									>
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
							aria-label={across ? "Stack panels" : "Side by side"}
							title={across ? "Stack panels" : "Side by side"}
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
							aria-label={second ? "Close split" : "Split workspace"}
							title={second ? "Close split" : "Split workspace"}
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
						aria-label={wide ? "Restore workspace" : "Expand workspace"}
						title={wide ? "Restore workspace" : "Expand workspace"}
						onClick={() => setWide(!wide)}
					>
						<HugeiconsIcon icon={wide ? Minimize01Icon : Maximize01Icon} size={16} />
					</Button>
					<Button
						ref={close}
						size="icon-sm"
						variant="ghost"
						aria-label={tab === "preview" ? "Close preview" : `Close ${name} panel`}
						onClick={() => select(null)}
					>
						<HugeiconsIcon icon={Cancel01Icon} size={16} />
					</Button>
				</div>
				<SplitWorkspace
					primary={render(tab)}
					second={second}
					across={across}
					options={choices}
					select={setSplit}
					render={render}
				/>
			</aside>
		</>
	);
}
