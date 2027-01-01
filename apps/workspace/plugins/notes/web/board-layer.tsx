import { memo, useEffect, useState } from "react";
import type { BoardItem, BoardPeer, BoardPoint, BoardShape } from "@tome/shared";
import { inks, labelRows, markFrame, markTransform, padded, strokeAttributes } from "../board-geometry";
import { peerColor } from "./peer-color";

export function Paint({ shape, hit = false }: { shape: BoardShape; hit?: boolean }) {
	const transform = markTransform(shape);
	if (shape.type === "text") {
		const { x, size = 22, color = "chalk" } = shape;
		return (
			<g transform={transform}>
				{hit && <rect {...markFrame({ ...shape, rotation: 0 })} fill="transparent" />}
				<text fontSize={size} fill={inks[color]} xmlSpace="preserve">
					{labelRows(shape).map(({ line, baseline }) => (
						<tspan x={x} y={baseline} key={baseline}>
							{line}
						</tspan>
					))}
				</text>
			</g>
		);
	}
	const style = strokeAttributes(shape);
	return (
		<g transform={transform}>
			{hit && (
				<path
					d={style.d}
					fill={"width" in shape ? "transparent" : "none"}
					stroke="transparent"
					strokeWidth={16}
					vectorEffect="non-scaling-stroke"
				/>
			)}
			<path {...style} />
		</g>
	);
}

interface LayerProps {
	items: BoardItem[];
	first: number;
	hidden: ReadonlySet<string>;
	hit: boolean;
}
const Mark = memo(function Mark({
	item,
	hit,
	hidden,
	animate,
}: {
	item: BoardItem;
	hit: boolean;
	hidden: boolean;
	animate: boolean;
}) {
	if (!item.shape) return null;
	return (
		<g
			data-mark={item.id}
			visibility={hidden ? "hidden" : undefined}
			className={animate ? "drawing-arrival" : undefined}
		>
			<Paint shape={item.shape} hit={hit} />
		</g>
	);
});

export const Marks = memo(function Marks({ items, first, hidden, hit }: LayerProps) {
	return (
		<g>
			{items.map((item) => (
				<Mark
					key={`${item.id}:${item.version}`}
					item={item}
					hit={hit}
					hidden={hidden.has(item.id)}
					animate={!!item.byAgent && item.version > first}
				/>
			))}
		</g>
	);
});

export function Selected({ shape, zoom }: { shape: BoardShape; zoom: number }) {
	const bounds = padded(markFrame(shape), 5 / zoom);
	const handle =
		"endX" in shape ? { x: shape.endX, y: shape.endY } : { x: bounds.x + bounds.width, y: bounds.y + bounds.height };
	return (
		<g fill="none" stroke="#a6cffc" strokeWidth={1.5 / zoom}>
			<rect {...bounds} rx={3 / zoom} pointerEvents="none" />
			{shape.type !== "pen" && (
				<g data-stretch="" style={{ cursor: "nwse-resize" }}>
					<circle cx={handle.x} cy={handle.y} r={12 / zoom} stroke="none" fill="transparent" />
					<circle cx={handle.x} cy={handle.y} r={4.5 / zoom} fill="#193e61" />
				</g>
			)}
		</g>
	);
}

type CursorProps = BoardPoint & { name: string; color: string | undefined; zoom: number };
function Cursor({ x, y, name, color, zoom }: CursorProps) {
	return (
		<g transform={`translate(${x} ${y}) scale(${1 / zoom})`}>
			<circle r="4" fill={color} stroke="#121213" strokeWidth="1" />
			<text
				fontWeight="600"
				x="10"
				y="4"
				strokeWidth="4"
				paintOrder="stroke"
				stroke="#141516"
				fill={color}
				fontSize="12"
			>
				{name.slice(0, 24)}
			</text>
		</g>
	);
}

function agentPosition(shape: BoardShape) {
	if ("endX" in shape) return { x: shape.endX, y: shape.endY };
	const frame = markFrame(shape);
	return { x: frame.x + frame.width, y: frame.y };
}

// Start at the first committed mark. Show at most 20 stops over 1.6 seconds without delaying a save.
export function AgentTrail({ items, version, zoom }: { items: BoardItem[]; version: number; zoom: number }) {
	const [stops] = useState(() => {
		const marks = items.filter((item) => item.byAgent && item.version === version).slice(0, 20);
		const minimal = matchMedia("(prefers-reduced-motion: reduce)").matches;
		return (minimal ? marks.slice(-1) : marks).flatMap((m) => (m.shape ? [agentPosition(m.shape)] : []));
	});
	const [current, advance] = useState(0);
	const point = stops[current];
	useEffect(() => {
		if (!point) return;
		const timer = setTimeout(() => advance(current + 1), 1600 / stops.length);
		return () => clearTimeout(timer);
	}, [point, current, stops.length]);
	return (
		point && (
			<g className="drawing-agent" pointerEvents="none">
				<Cursor {...point} name="tome" color={inks.mint} zoom={zoom} />
			</g>
		)
	);
}

export function Collaborators({ peers, zoom }: { peers: BoardPeer[]; zoom: number }) {
	return (
		<g pointerEvents="none">
			{peers.map((p) => {
				const color = peerColor(p);
				return (
					<g key={p.clientID}>
						{p.draft && (
							<g opacity={0.6}>
								<Paint shape={p.draft} />
							</g>
						)}
						{p.pointer && <Cursor {...p.pointer} color={color} zoom={zoom} name={p.name} />}
					</g>
				);
			})}
		</g>
	);
}
