import { useEffect, useRef, useState, type ReactNode } from "react";
import { Cancel01Icon, LayoutTwoColumnIcon, LayoutTwoRowIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@/components/ui/primitives";
import { useLayout } from "./layout";
import { type WorkspaceTab, dockPanel, type DockEdge, mapPanels, panels, type PanelGroup } from "./panel-layout";

function Split({
	first,
	second,
	percent,
	across,
	resize,
	label,
}: {
	first: ReactNode;
	second: ReactNode;
	percent: number;
	across: boolean;
	resize: (percent: number) => void;
	label: string;
}) {
	const root = useRef<HTMLDivElement>(null);
	function move(next: number) {
		resize(Math.min(75, Math.max(25, Math.round(next))));
	}
	return (
		<div ref={root} className={`flex min-h-0 min-w-0 flex-1 overflow-hidden ${across ? "flex-row" : "flex-col"}`}>
			<div
				className="flex min-h-0 min-w-0 flex-col overflow-hidden"
				style={{ flex: second ? `0 0 ${percent}%` : 1 }}
			>
				{first}
			</div>
			{second && (
				<>
					<hr
						tabIndex={0}
						aria-label={label}
						aria-orientation={across ? "vertical" : "horizontal"}
						aria-valuemin={25}
						aria-valuemax={75}
						aria-valuenow={percent}
						className={
							"m-0 shrink-0 touch-none border-0 bg-border/60 hover:bg-ring/40 focus-visible:bg-ring/50 " +
							(across ? "w-1.5 cursor-col-resize" : "h-1.5 cursor-row-resize")
						}
						onKeyDown={(event) => {
							const decrease = across ? "ArrowLeft" : "ArrowUp";
							const increase = across ? "ArrowRight" : "ArrowDown";
							if (event.key !== decrease && event.key !== increase) return;
							event.preventDefault();
							move(percent + (event.key === decrease ? -5 : 5));
						}}
						onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
						onPointerMove={(event) => {
							if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
							const box = root.current?.getBoundingClientRect();
							if (box?.width && box.height)
								move(
									100 *
										(across
											? (event.clientX - box.left) / box.width
											: (event.clientY - box.top) / box.height),
								);
						}}
					/>
					<div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">{second}</div>
				</>
			)}
		</div>
	);
}

export function SplitWorkspace({
	primary,
	second,
	across,
	options,
	select,
	render,
}: {
	primary: ReactNode;
	second: PanelGroup | null;
	across: boolean;
	options: { id: WorkspaceTab; label: string }[];
	select: (id: PanelGroup | null) => void;
	render: (tab: WorkspaceTab) => ReactNode;
}) {
	const {
		current: { splitPercent = 50 },
		update,
	} = useLayout();
	const [desktop, setDesktop] = useState(() => matchMedia("(min-width: 768px)").matches);
	useEffect(() => {
		const query = matchMedia("(min-width: 768px)");
		const resize = () => setDesktop(query.matches);
		query.addEventListener("change", resize);
		return () => query.removeEventListener("change", resize);
	}, []);
	const [moving, setMoving] = useState<PanelGroup | null>(null);
	useEffect(() => {
		if (!moving) return;
		const cancel = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.stopPropagation();
				setMoving(null);
			}
		};
		window.addEventListener("keydown", cancel, true);
		return () => window.removeEventListener("keydown", cancel, true);
	}, [moving]);
	const open = second ? panels(second) : [];
	const available = options.filter((item) => !open.includes(item.id));
	const next = available[0]?.id;
	function handle(group: PanelGroup) {
		const tabs = panels(group);
		const label =
			(tabs.length > 1 ? "Move group · " : "Move panel · ") +
			tabs.map((tab) => options.find((item) => item.id === tab)?.label).join(", ");
		return (
			<button
				type="button"
				key={label}
				draggable
				aria-pressed={moving === group}
				title={label}
				aria-label={label}
				className="cursor-grab rounded px-1 text-sm text-muted-foreground hover:bg-muted aria-pressed:bg-muted focus-visible:ring-2"
				onDragStart={(e) => {
					e.dataTransfer.setData("text/plain", label);
					e.dataTransfer.effectAllowed = "move";
					setMoving(group);
				}}
				onDragEnd={() => setMoving(null)}
				onClick={() => setMoving((current) => (current === group ? null : group))}
			>
				{tabs.length > 1 ? "▥" : "⠿"}
			</button>
		);
	}
	function branch(
		group: PanelGroup,
		change: (group: PanelGroup | null) => void,
		handles: ReactNode[] = [],
	): ReactNode {
		if (typeof group !== "string")
			return (
				<Split
					label="Resize nested split"
					percent={group.percent}
					across={group.across}
					resize={(percent) => change({ ...group, percent })}
					first={branch(
						group.first,
						(first) => change(first ? { ...group, first } : group.second),
						group === second ? handles : [...handles, handle(group)],
					)}
					second={branch(group.second, (second) => change(second ? { ...group, second } : group.first))}
				/>
			);
		const close = () => {
			setMoving(null);
			change(null);
		};
		const dock = (edge: DockEdge) => {
			if (second && moving) select(dockPanel(second, moving, group, edge));
			setMoving(null);
		};
		const name = options.find((item) => item.id === group)?.label;
		return (
			<>
				<div className="flex items-center gap-1 px-2 py-1 overflow-x-auto border-b border-border">
					{handles}
					{open.length > 1 && handle(group)}
					<select
						aria-label={open.length === 1 ? (across ? "Right panel" : "Lower panel") : `Panel · ${name}`}
						value={group}
						className="mr-auto min-w-14 rounded-md bg-background px-2 py-1 text-xs font-medium"
						onChange={(event) => {
							const to = options.find((item) => item.id === event.target.value)?.id;
							if (!to || to === group) return;
							setMoving(null);
							select(mapPanels(second, (tab) => (tab === group ? to : tab === to ? group : tab)));
						}}
					>
						{options.map(({ id, label }) => (
							<option key={id} value={id}>
								{label}
								{id !== group && open.includes(id) ? " (swap)" : ""}
							</option>
						))}
					</select>
					{next &&
						[true, false].map((side) => {
							const label = side ? "Split right" : "Split below";
							return (
								<Button
									type="button"
									size="icon-sm"
									variant="ghost"
									key={label}
									aria-label={`${label} · ${name}`}
									title={label}
									onClick={() => change({ first: group, second: next, across: side, percent: 50 })}
								>
									<HugeiconsIcon icon={side ? LayoutTwoColumnIcon : LayoutTwoRowIcon} size={15} />
								</Button>
							);
						})}
					<Button
						type="button"
						size="icon-sm"
						variant="ghost"
						aria-label={`Close panel · ${name}`}
						title="Close panel"
						onClick={close}
					>
						<HugeiconsIcon icon={Cancel01Icon} size={15} />
					</Button>
				</div>
				<div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
					{render(group)}
					{moving && !panels(moving).includes(group) && (
						<div className="absolute inset-0 z-20 grid grid-cols-2 grid-rows-3 gap-1 bg-background/80 p-1 backdrop-blur-sm">
							{(["above", "left", "right", "below"] as const).map((edge, i) => (
								<button
									key={edge}
									type="button"
									aria-label={`Dock ${edge} · ${name}`}
									className={
										"rounded-md border border-dashed border-ring text-lg hover:bg-muted focus-visible:bg-muted data-[over]:bg-muted " +
										(i === 0 || i === 3 ? "col-span-2" : "")
									}
									onDragOver={(e) => {
										e.preventDefault();
										e.stopPropagation();
										e.currentTarget.dataset.over = "";
									}}
									onDragLeave={(e) => {
										delete e.currentTarget.dataset.over;
									}}
									onDrop={(e) => {
										e.preventDefault();
										e.stopPropagation();
										dock(edge);
									}}
									onClick={() => dock(edge)}
								>
									{["↑", "←", "→", "↓"][i]}
								</button>
							))}
						</div>
					)}
				</div>
			</>
		);
	}
	return (
		<Split
			first={primary}
			second={desktop && second ? branch(second, select) : null}
			percent={splitPercent}
			across={across}
			resize={(percent) => update({ splitPercent: percent })}
			label="Resize split"
		/>
	);
}
