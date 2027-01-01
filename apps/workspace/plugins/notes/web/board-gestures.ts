import { boardPointLimit, type BoardShape, type BoardItem, type BoardPoint } from "@tome/shared";
import { labelSpacing } from "../board-geometry.js";
import type { Brush } from "./brush.js";
import { translate, camera, onBoard, type Camera, type Size } from "./board-view.js";

export type Writing = Extract<BoardShape, { type: "text" }>;
export type Marked = BoardItem & { shape: BoardShape };
type MarkDrag = { type: "move" | "resize"; start: BoardPoint; mark: Marked };
type Drawing = {
	type: "draw";
	start: BoardPoint;
	brush: Brush & { tool: Exclude<Brush["tool"], "text" | "erase" | "select" | "hand"> };
	points: [number, number][];
};
export type Drag =
	| Drawing
	| MarkDrag
	| { type: "pan"; start: BoardPoint; view: Camera }
	| { type: "erase"; marks: Map<string, BoardItem> }
	| { type: "type"; start: BoardPoint }
	| { type: "pinch"; start: BoardPoint; gap: number; zoom: number };

function pinch(a: BoardPoint, b: BoardPoint) {
	return { center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, gap: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
}
export function scaleGesture(drag: Extract<Drag, { type: "pinch" }>, a: BoardPoint, b: BoardPoint, size: Size) {
	const { center, gap } = pinch(a, b);
	const zoom = camera(0, 0, (drag.zoom * gap) / drag.gap).zoom;
	return camera(
		drag.start.x - (center.x - size.width / 2) / zoom,
		drag.start.y - (center.y - size.height / 2) / zoom,
		zoom,
	);
}
export function startPinch(a: BoardPoint, b: BoardPoint, view: Camera, size: Size): Drag {
	const { center, gap } = pinch(a, b);
	return { type: "pinch", start: onBoard(center, view, size), gap, zoom: view.zoom };
}

const length = (v: number) => Math.min(20_000, Math.max(1, v));
export function sketch(drag: Drawing | MarkDrag, at: BoardPoint, zoom: number, finish = false): BoardShape | undefined {
	const { start } = drag;
	const dx = at.x - start.x,
		dy = at.y - start.y;
	if (drag.type !== "draw") {
		const shape = drag.mark.shape;
		if (!dx && !dy) return;
		if (drag.type === "move") return translate(shape, dx, dy);
		if (shape.type === "text")
			return { ...shape, size: Math.min(256, Math.max(8, (shape.size ?? 22) + dy / labelSpacing)) };
		if ("width" in shape) return { ...shape, width: length(shape.width + dx), height: length(shape.height + dy) };
		if ("endX" in shape) return { ...shape, endX: at.x, endY: at.y };
		return;
	}
	const {
		brush: { tool, color, weight, fill },
		points,
	} = drag;
	if (tool === "pen") {
		const last = points.at(-1);
		if (!last || Math.hypot(last[0] - at.x, last[1] - at.y) * zoom > Math.max(0.65, (weight * zoom) / 5)) {
			// Decimate long paths in place. Preserve the initial point and the current end.
			if (points.length >= boardPointLimit) drag.points = points.filter((_p, i) => !(i % 2));
			drag.points.push([at.x, at.y]);
		}
		return { type: "pen", points: drag.points, color, weight };
	}
	if (finish && Math.hypot(dx, dy) * zoom < 2) return;
	if (tool === "line" || tool === "arrow") return { type: tool, ...start, endX: at.x, endY: at.y, color, weight };
	const width = length(Math.abs(dx)),
		height = length(Math.abs(dy));
	return {
		type: tool,
		x: dx < 0 ? start.x - width : start.x,
		y: dy < 0 ? start.y - height : start.y,
		width,
		height,
		color,
		weight,
		fill,
	};
}
