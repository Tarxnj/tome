import { boardExtent, type BoardItem, type BoardPoint, type BoardRegion, type BoardShape } from "@tome/shared";
import { drawingFrame, markFrame } from "../board-geometry.js";

export type Camera = { x: number; y: number; zoom: number };
export type Size = { width: number; height: number };

const clamp = (v: number, limit: number) => Math.max(-limit, Math.min(limit, v));
export function camera(x: number, y: number, zoom: number): Camera {
	return { x: clamp(x, boardExtent), y: clamp(y, boardExtent), zoom: Math.min(12, Math.max(1 / 65536, zoom)) };
}
export function onScreen(p: BoardPoint, view: Camera, size: Size) {
	return { x: (p.x - view.x) * view.zoom + size.width / 2, y: (p.y - view.y) * view.zoom + size.height / 2 };
}
export function onBoard(p: BoardPoint, view: Camera, size: Size) {
	const round = (n: number) => clamp(Math.round(n * 100) / 100, boardExtent);
	return {
		x: round(view.x + (p.x - size.width / 2) / view.zoom),
		y: round(view.y + (p.y - size.height / 2) / view.zoom),
	};
}
export function visibleRegion(view: Camera, size: Size): BoardRegion {
	const width = Math.max(1, Math.min(2 * boardExtent, size.width / view.zoom));
	const height = Math.max(1, Math.min(2 * boardExtent, size.height / view.zoom));
	return { x: view.x - width / 2, y: view.y - height / 2, width, height };
}
export function fit(area: BoardRegion, size: Size) {
	return camera(
		area.x + area.width / 2,
		area.y + area.height / 2,
		Math.min(size.width / Math.max(1, area.width), size.height / Math.max(1, area.height)),
	);
}
export function centerMarks(items: BoardItem[], size: Size) {
	if (!items.length) return camera(0, 0, 1);
	// Leave the top and bottom toolbars clear without squeezing a short pane below one touch target.
	const fitted = fit(drawingFrame(items), {
		width: Math.max(44, size.width - 56),
		height: Math.max(44, size.height - 148),
	});
	return { ...fitted, zoom: Math.min(fitted.zoom, 2) };
}
export function zoomAt(view: Camera, size: Size, point: BoardPoint, factor: number) {
	const { zoom } = camera(0, 0, view.zoom * factor);
	return camera(
		view.x + (point.x - size.width / 2) * (1 / view.zoom - 1 / zoom),
		view.y + (point.y - size.height / 2) * (1 / view.zoom - 1 / zoom),
		zoom,
	);
}
export function translate(shape: BoardShape, dx: number, dy: number): BoardShape {
	const bounds = markFrame(shape);
	const moveX = Math.max(-boardExtent - bounds.x, Math.min(dx, boardExtent - bounds.x - bounds.width));
	const moveY = Math.max(-boardExtent - bounds.y, Math.min(dy, boardExtent - bounds.y - bounds.height));
	const x = (n: number) => clamp(n + moveX, boardExtent);
	const y = (n: number) => clamp(n + moveY, boardExtent);
	if (shape.type === "pen") return { ...shape, points: shape.points.map(([u, v]) => [x(u), y(v)]) };
	if ("endX" in shape) return { ...shape, x: x(shape.x), y: y(shape.y), endX: x(shape.endX), endY: y(shape.endY) };
	return { ...shape, x: x(shape.x), y: y(shape.y) };
}

export function startCamera(id: string) {
	try {
		const saved: unknown = JSON.parse(sessionStorage.getItem(`tome.board.${id}`) ?? "null");
		if (Array.isArray(saved) && saved.length === 3 && saved.every(Number.isFinite))
			return camera(saved[0], saved[1], saved[2]);
		return undefined;
	} catch {
		// Camera storage is optional in private browsing.
		return undefined;
	}
}
export function saveCamera(id: string, { x, y, zoom }: Camera) {
	try {
		sessionStorage.setItem(`tome.board.${id}`, JSON.stringify([x, y, zoom]));
	} catch {
		return false;
	}
	return true;
}
