import { useLabels } from "@/lib/language";
import { ResizeHandle } from "./resize-handle";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Cancel01Icon, LayoutTwoColumnIcon, LayoutTwoRowIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@/components/ui/primitives";
import { useLayout } from "./layout";
import {
	type WorkspaceTab,
	dockPanel,
	type DockEdge,
	findPanelGroup,
	mapPanels,
	panels,
	type PanelGroup,
} from "./panel-layout";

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
	return (
		<div
			className={`flex min-h-0 min-w-0 flex-1 overflow-hidden ${across ? "flex-row rtl:flex-row-reverse" : "flex-col"}`}
		>
			<div
				className="flex min-h-0 min-w-0 flex-col overflow-hidden"
				style={{ flex: second ? `0 0 ${percent}%` : 1 }}
			>
				{first}
			</div>
			{second && (
				<>
					<ResizeHandle
						kind="split"
						across={across}
						label={label}
						min={25}
						max={75}
						step={5}
						value={percent}
						onResize={resize}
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
	const t = useLabels();

	const {
		current: { splitPercent = 50 },
		update,
	} = useLayout();
	const focus = useRef<WorkspaceTab | undefined>(undefined);
	const [movingTabs, setMoving] = useState<WorkspaceTab[] | null>(null);
	const moving = second && movingTabs ? findPanelGroup(second, movingTabs) : null;
	const canMove = moving !== null && moving !== second;
	useEffect(() => {
		if (!movingTabs) return;
		if (!canMove) return setMoving(null);
		const cancel = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.stopPropagation();
				setMoving(null);
			}
		};
		window.addEventListener("keydown", cancel, true);
		return () => window.removeEventListener("keydown", cancel, true);
	}, [canMove, movingTabs]);
	const open = second ? panels(second) : [];
	const available = options.filter((item) => !open.includes(item.id));
	const next = available[0]?.id;
	function handle(group: PanelGroup) {
		const tabs = panels(group);
		const label = `${t(tabs.length > 1 ? "Move group ·" : "Move panel ·")} ${tabs.map((tab) => options.find((item) => item.id === tab)?.label).join(", ")}`;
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
					setMoving(tabs);
				}}
				onDragEnd={() => setMoving(null)}
				onClick={() => setMoving(moving === group ? null : tabs)}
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
					label={t("Resize nested split")}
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
			const index = open.indexOf(group);
			focus.current = open[index + 1] ?? open[index - 1];
			setMoving(null);
			change(null);
		};
		const dock = (edge: DockEdge) => {
			if (second && moving) select(dockPanel(second, moving, group, edge));
			setMoving(null);
		};
		const name = options.find((item) => item.id === group)?.label ?? group;
		return (
			<>
				<div className="flex items-center gap-1 px-2 py-1 overflow-x-auto border-b border-border">
					{handles}
					{open.length > 1 && handle(group)}
					<select
						ref={(node) => {
							if (!node || focus.current !== group) return;
							focus.current = undefined;
							node.focus({ preventScroll: true });
						}}
						aria-label={
							open.length === 1 ? (across ? t("Right panel") : t("Lower panel")) : t("Panel · {name}", { name })
						}
						value={group}
						className="me-auto min-w-14 rounded-md bg-background px-2 py-1 text-xs font-medium"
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
							const label = side ? t("Split right") : t("Split below");
							return (
								<Button
									type="button"
									size="icon-sm"
									variant="ghost"
									key={label}
									aria-label={`${label} · ${name}`}
									title={label}
									onClick={() => {
										focus.current = next;
										change({ first: group, second: next, across: side, percent: 50 });
									}}
								>
									<HugeiconsIcon icon={side ? LayoutTwoColumnIcon : LayoutTwoRowIcon} size={15} />
								</Button>
							);
						})}
					<Button
						type="button"
						size="icon-sm"
						variant="ghost"
						aria-label={t("Close panel · {name}", { name })}
						title={t("Close panel")}
						onClick={close}
					>
						<HugeiconsIcon icon={Cancel01Icon} size={15} />
					</Button>
				</div>
				<div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
					{render(group)}
					{canMove && !movingTabs?.includes(group) && (
						<div className="absolute inset-0 z-20 grid grid-cols-2 grid-rows-3 gap-1 bg-background/80 p-1 backdrop-blur-sm">
							{(["above", "left", "right", "below"] as const).map((edge, i) => (
								<button
									key={edge}
									type="button"
									aria-label={t(
										(
											{
												above: "Dock above · {name}",
												below: "Dock below · {name}",
												left: "Dock left · {name}",
												right: "Dock right · {name}",
											} as const
										)[edge],
										{ name },
									)}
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
			second={second ? branch(second, select) : null}
			percent={splitPercent}
			across={across}
			resize={(percent) => update({ splitPercent: percent })}
			label={t("Resize split")}
		/>
	);
}
