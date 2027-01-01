import { expect, it, vi } from "vitest";
import { boardExtent, boardPointLimit, type BoardShape } from "@tome/shared";
import { drawingFrame, labelRows, markFrame, markTransform, strokeAttributes } from "../board-geometry.js";
import { drawingWithScale, picture } from "../server/board-picture.js";
import { boardSvg } from "../board-svg.js";
import { sketch, scaleGesture, startPinch, type Drag, type Writing } from "../web/board-gestures.js";
import {
	camera,
	centerMarks,
	onBoard,
	onScreen,
	saveCamera,
	startCamera,
	translate,
	visibleRegion,
	zoomAt,
} from "../web/board-view.js";

const size = { width: 290, height: 410 };
const view = camera(320, 70, 0.75);
const a = { x: 30, y: 80 },
	b = { x: 140, y: 60 };
const dot: BoardShape = { type: "pen", points: [[10, 20]] };
const label: Writing = {
	type: "text",
	text: "north 雪\ná 👨‍👩‍👧‍👦 and 🚆",
	size: 22,
	x: 200,
	y: 80,
	width: 42,
	rotation: 15,
};
const edge: BoardShape = { type: "arrow", x: 1, y: 2, endX: 10, endY: 12, both: true };

it("shares line breaks and rotation between SVG export, hit areas and pictures, preserving graphemes", () => {
	const rows = labelRows(label);
	expect(rows.length).toBeGreaterThan(3);
	expect(rows.map((r) => r.line).join("")).toBe(label.text.replaceAll("\n", ""));
	expect(rows.some((r) => r.line.includes("👨‍👩‍👧‍👦"))).toBe(true);
	expect(markFrame({ ...label, rotation: 0 }).width).toBe(42);
	expect(markFrame(label).height).toBeGreaterThan(80);
	const path = strokeAttributes(edge);
	expect(path.d.match(/M/g)).toHaveLength(3);
	expect(strokeAttributes(dot).d).toContain("l");
	const text = { ...label, text: "<&>\u0001\ud800" };
	const svg = boardSvg([{ id: "1", order: 1, version: 1, shape: text }], { ...a, width: 320, height: 400 }, 800);
	expect(svg).toContain('width="640" height="800"');
	expect(svg).toContain(markTransform(text));
	expect(svg).toContain("&lt;");
	expect(svg).toContain("&amp;");
	expect(svg).not.toContain("\ud800");
	expect(svg).not.toContain("\x01");
	expect(markTransform(dot)).toBe("");
});

it("renders mixed scripts and honours cancellation and the drawing budget", async () => {
	const area = { x: -10, y: -10, width: 380, height: 120 };
	const mark = {
		id: "one",
		order: 1,
		version: 1,
		shape: { type: "text" as const, x: 4, y: 10, text: "Desk مرحبا → 中文\nПривет  •  한국어" },
	};
	const abort = new AbortController();
	const first = await picture([mark], area, abort.signal);
	expect(first.omitted).toBe(0);
	expect(first.png.readUInt32BE(16)).toBe(1024);
	const stroke = { type: "pen" as const, points: Array<[number, number]>(2000).fill([4, 7]) };
	const batch = Array.from({ length: 21 }, (_, i) => ({ ...mark, id: String(i), shape: stroke }));
	expect((await picture(batch, area, abort.signal)).omitted).toBe(1);
	abort.abort(new Error("Closed drawing"));
	await expect(picture([mark], area, abort.signal)).rejects.toThrow("Closed drawing");
});

it("gives the model a scale in board units without putting rulers in downloads", () => {
	const area = { x: -400, y: -180, width: 800, height: 360 };
	const preview = drawingWithScale([], area);
	expect(preview).toContain(">0</text>");
	expect(preview).toContain(">-100</text>");
	expect(preview).toContain(">100</text>");
	expect(preview).toContain('viewBox="-400 -180 800 360"');
	expect(preview).not.toContain("NaN");
	expect(boardSvg([], area, 1200)).not.toContain("</text>");
	for (const width of [1, 4_000_000]) {
		const result = drawingWithScale([], { x: 1_999_999.25, y: 3, width, height: 1 });
		expect(result.match(/<text /g)?.length).toBeLessThan(25);
		expect(result).not.toMatch(/NaN|Infinity/);
	}
});

it("keeps a fixed point under a wheel or two fingers, then fits the whole scene on a phone", () => {
	const anchor = onBoard(a, view, size);
	expect(onBoard(a, zoomAt(view, size, a, 2), size)).toEqual(anchor);
	const start = startPinch(a, b, view, size);
	if (start.type !== "pinch") throw new Error("Expected pinch");
	const center = { x: 85, y: 70 };
	const result = scaleGesture(start, { x: -25, y: 90 }, { x: 195, y: 50 }, size);
	expect(result.zoom).toBeCloseTo(2 * view.zoom);
	expect(onBoard(center, result, size)).toEqual(onBoard(center, view, size));
	const huge: BoardShape = {
		type: "pen",
		points: [
			[-boardExtent, 0],
			[boardExtent, 12],
		],
	};
	const marks = [{ id: "1", shape: huge, version: 1, order: 1 }];
	const visible = visibleRegion(centerMarks(marks, size), size);
	expect(visible.width).toEqual(drawingFrame(marks).width);
	expect(onScreen({ x: boardExtent, y: 12 }, centerMarks(marks, size), size).x).toBeLessThan(size.width);
	expect(onBoard({ x: 99999999, y: 0 }, view, size).x).toBe(boardExtent);
});

it("recovers the last view or opens fresh when storage is missing, corrupt or denied", () => {
	const data = new Map<string, string>();
	try {
		vi.stubGlobal("sessionStorage", {
			setItem: (k: string, v: string) => data.set(k, v),
			getItem: (k: string) => data.get(k),
		});
		expect(startCamera("new")).toBeUndefined();
		expect(saveCamera("new", view)).toBe(true);
		expect(startCamera("new")).toEqual(view);
		data.set("tome.board.new", "broken");
		expect(startCamera("new")).toBeUndefined();
		vi.stubGlobal("sessionStorage", undefined);
		expect(saveCamera("new", view)).toBe(false);
		expect(startCamera("new")).toBeUndefined();
	} finally {
		vi.unstubAllGlobals();
	}
});

it("keeps points, arrow endpoints and shape dimensions valid across edits and very long strokes", () => {
	expect(translate(edge, 12, -1)).toMatchObject({ x: 13, y: 1, endX: 22, endY: 11 });
	expect(translate(dot, 0, 4)).toMatchObject({ points: [[10, 24]] });
	expect(translate(label, -2, 0)).toMatchObject({ x: 198 });
	const resize = (shape: BoardShape) =>
		sketch({ type: "resize", start: a, mark: { id: "a", order: 1, shape, version: 1 } }, b, 1);
	expect(resize(edge)).toMatchObject({ endX: b.x, endY: b.y });
	expect(resize(dot)).toBeUndefined();
	expect(resize(label)).toMatchObject({ size: 8, width: 42 });
	expect(resize({ type: "box", ...a, width: 80, height: 19 })).toMatchObject({ width: 190, height: 1 });
	const pen: Extract<Drag, { type: "draw" }> = {
		type: "draw",
		start: a,
		brush: { tool: "pen", color: "slate", weight: 2, fill: "none" },
		points: [],
	};
	for (let x = 0; x < boardPointLimit + 100; x++) sketch(pen, { x, y: 50 }, 2);
	expect(pen.points.length).toBeLessThanOrEqual(boardPointLimit);
	expect(pen.points[0]).toEqual([0, 50]);
	expect(pen.points.at(-1)).toEqual([boardPointLimit + 99, 50]);
	const arrow = { ...pen, brush: { ...pen.brush, tool: "arrow" as const } };
	expect(sketch(arrow, a, 1, true)).toBeUndefined();
	expect(sketch(arrow, b, 1, true)).toMatchObject({ type: "arrow", ...a, endX: b.x, endY: b.y });
});
