import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
	ArrowUpRight01Icon,
	CircleIcon,
	Cursor01Icon,
	EraserIcon,
	HandIcon,
	LineIcon,
	PencilIcon,
	ShapesIcon,
	Square01Icon,
	TextIcon,
} from "@hugeicons/core-free-icons";
import { useEffect, useRef, useState, type ComponentPropsWithoutRef } from "react";
import { useLabels } from "@/lib/language";
import { boardColors, type BoardColor } from "@tome/shared";
import { inks } from "../board-geometry";

import { keys, type Brush, type Tool } from "./brush";

const colors = {
	chalk: "Chalk",
	slate: "Slate",
	red: "Red",
	orange: "Orange",
	amber: "Amber",
	mint: "Mint",
	blue: "Blue",
	violet: "Violet",
} as const;
const weights = [
	[2, "Thin"],
	[4, "Medium"],
	[8, "Thick"],
] as const;
const fills = [
	["none", "Outline"],
	["tint", "Tint"],
	["solid", "Solid"],
] as const;
const tools = {
	select: [Cursor01Icon, "Select"],
	hand: [HandIcon, "Pan"],
	pen: [PencilIcon, "Pen"],
	erase: [EraserIcon, "Eraser"],
	text: [TextIcon, "Text"],
	box: [Square01Icon, "Rectangle"],
	ellipse: [CircleIcon, "Ellipse"],
	line: [LineIcon, "Line"],
	arrow: [ArrowUpRight01Icon, "Arrow"],
} as const;
export const boardToolLabel = (tool: Tool) => tools[tool][1];
const shapes = ["box", "ellipse", "line", "arrow"] as const;

type Action = Omit<ComponentPropsWithoutRef<"button">, "type"> & {
	label: string;
	icon?: IconSvgElement;
	shortcut?: string | undefined;
};
export function BoardButton({ label, shortcut, icon, children, className = "", ...props }: Action) {
	return (
		<button
			type="button"
			className={`drawing-button ${className}`}
			title={shortcut ? `${label} (${shortcut})` : label}
			aria-label={label}
			aria-keyshortcuts={shortcut}
			{...props}
		>
			{icon && <HugeiconsIcon icon={icon} size={17} strokeWidth={1.7} aria-hidden="true" />}
			{children}
		</button>
	);
}

function Swatch({ color, selected, pick }: { color: BoardColor; selected: boolean; pick: () => void }) {
	const t = useLabels();
	return (
		<BoardButton label={t(colors[color])} aria-pressed={selected} onClick={pick}>
			<span className="drawing-swatch" style={{ backgroundColor: inks[color] }} />
		</BoardButton>
	);
}
export function BoardTools({
	brush,
	setBrush,
	disabled,
}: {
	brush: Brush;
	setBrush: (value: Brush) => void;
	disabled: boolean;
}) {
	const t = useLabels();
	const root = useRef<HTMLDivElement>(null);
	const [popup, setPopup] = useState<"ink" | "shape">();
	useEffect(() => {
		if (!popup) return;
		function dismiss(e: PointerEvent) {
			if (e.target instanceof Node && !root.current?.contains(e.target)) setPopup(undefined);
		}
		function closeOnEscape(e: KeyboardEvent) {
			if (e.key === "Escape") {
				e.preventDefault();
				e.stopPropagation();
				root.current?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')?.focus();
				setPopup(undefined);
			}
		}
		window.addEventListener("pointerdown", dismiss, true);
		document.addEventListener("keydown", closeOnEscape, true);
		return () => {
			window.removeEventListener("pointerdown", dismiss, true);
			document.removeEventListener("keydown", closeOnEscape, true);
		};
	}, [popup]);
	const shape = shapes.find((s) => s === brush.tool);
	function tool(key: Tool) {
		const [icon, label] = tools[key];
		const keyName = Object.keys(keys).find((k) => keys[k] === key);
		return (
			<BoardButton
				key={key}
				label={t(label)}
				icon={icon}
				shortcut={keyName?.toUpperCase()}
				aria-pressed={brush.tool === key}
				disabled={disabled && key !== "hand"}
				onClick={() => {
					setBrush({ ...brush, tool: key });
					setPopup(undefined);
				}}
			/>
		);
	}
	return (
		<div className="drawing-tools" ref={root}>
			<div className="drawing-rail">
				{tool("select")}
				{tool("hand")}
				<span className="drawing-divider" />
				{tool("pen")}
				<BoardButton
					label={t("Shapes")}
					aria-expanded={popup === "shape"}
					aria-pressed={!!shape}
					icon={shape ? tools[shape][0] : ShapesIcon}
					disabled={disabled}
					onClick={() => setPopup(popup === "shape" ? undefined : "shape")}
				/>
				{tool("text")}
				{tool("erase")}
				<span className="drawing-divider" />
				<BoardButton
					label={t("Ink and style")}
					aria-expanded={popup === "ink"}
					disabled={disabled}
					onClick={() => setPopup(popup === "ink" ? undefined : "ink")}
				>
					<span className="drawing-swatch" style={{ backgroundColor: inks[brush.color] }} />
				</BoardButton>
			</div>
			{!disabled && popup === "shape" && <div className="drawing-rail drawing-pop">{shapes.map(tool)}</div>}
			{!disabled && popup === "ink" && (
				<div className="drawing-rail drawing-pop drawing-ink">
					<div className="drawing-swatches">
						{boardColors.map((color) => (
							<Swatch
								key={color}
								color={color}
								selected={color === brush.color}
								pick={() => setBrush({ ...brush, color })}
							/>
						))}
					</div>
					<div className="drawing-choices">
						{weights.map(([weight, label]) => (
							<BoardButton
								key={weight}
								label={t(label)}
								aria-pressed={brush.weight === weight}
								onClick={() => setBrush({ ...brush, weight })}
							>
								<span className="rounded-full bg-current w-6" style={{ height: weight }} />
							</BoardButton>
						))}
					</div>
					<div className="drawing-choices">
						{fills.map(([fill, label]) => (
							<BoardButton
								key={fill}
								label={t(label)}
								aria-pressed={brush.fill === fill}
								onClick={() => setBrush({ ...brush, fill })}
							>
								{t(label)}
							</BoardButton>
						))}
					</div>
				</div>
			)}
		</div>
	);
}
