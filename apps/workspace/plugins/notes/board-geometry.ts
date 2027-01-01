import type { BoardColor, BoardItem, BoardRegion, BoardShape } from "@tome/shared";

export const boardPaper = "#141516";
export const inks: Record<BoardColor, string> = {
	chalk: "#efefed",
	slate: "#a3aab6",
	red: "#fe8277",
	orange: "#fca567",
	amber: "#f5d164",
	mint: "#70d6b3",
	blue: "#7babf9",
	violet: "#bb9aff",
};
export const labelSpacing = 1.24;
const glyphs = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const advance = 0.68;
type Label = Extract<BoardShape, { type: "text" }>;
type Stroke = Exclude<BoardShape, Label>;
function wrapLabel({ text, width, size = 22 }: Label) {
	const lines = text.split("\n");
	if (!width) return lines;
	const columns = Math.max(1, Math.floor(width / (size * advance)));
	const result: string[] = [];
	for (const line of lines) {
		const letters = Array.from(glyphs.segment(line), (g) => g.segment);
		let start = 0;
		while (letters.length - start > columns) {
			let end = start + columns;
			while (end > start && !/\s/u.test(letters[end - 1] ?? "")) end--;
			if (end === start) end += columns;
			result.push(letters.slice(start, end).join(""));
			start = end;
		}
		result.push(letters.slice(start).join(""));
	}
	return result;
}
export function labelRows(shape: Label) {
	return wrapLabel(shape).map((line, index) => ({
		line,
		baseline: shape.y + (shape.size ?? 22) * (1 + labelSpacing * index),
	}));
}

export function overlaps(a: BoardRegion, b: BoardRegion) {
	return a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y;
}

function rectangle(x: number, y: number, x2: number, y2: number): BoardRegion {
	return { x: Math.min(x, x2), y: Math.min(y, y2), width: Math.abs(x - x2), height: Math.abs(y - y2) };
}
export function padded(area: BoardRegion, by: number): BoardRegion {
	return { x: area.x - by, y: area.y - by, width: area.width + 2 * by, height: area.height + 2 * by };
}
function combine(areas: BoardRegion[]): BoardRegion {
	if (!areas.length) return { x: 0, y: 0, width: 800, height: 500 };
	return areas.reduce((a, b) =>
		rectangle(
			Math.min(a.x, b.x),
			Math.min(a.y, b.y),
			Math.max(a.x + a.width, b.x + b.width),
			Math.max(a.y + a.height, b.y + b.height),
		),
	);
}
function innerFrame(shape: BoardShape): BoardRegion {
	if (shape.type === "pen") {
		let x = Infinity,
			y = Infinity,
			right = -Infinity,
			bottom = -Infinity;
		for (const [u, v] of shape.points) {
			x = Math.min(x, u);
			y = Math.min(y, v);
			right = Math.max(right, u);
			bottom = Math.max(bottom, v);
		}
		return rectangle(x, y, right, bottom);
	}
	if ("endX" in shape) return rectangle(shape.x, shape.y, shape.endX, shape.endY);
	const { x, y } = shape;
	if (shape.type === "text") {
		const size = shape.size ?? 22;
		const lines = wrapLabel(shape);
		return {
			x,
			y,
			width: shape.width ?? Math.max(...lines.map((line) => line.length)) * size * advance,
			height: size * labelSpacing * lines.length,
		};
	}
	return { x, y, width: shape.width, height: shape.height };
}

export function markFrame(shape: BoardShape): BoardRegion {
	const area = innerFrame(shape);
	if ("rotation" in shape && shape.rotation) {
		const a = Math.abs(Math.cos((shape.rotation * Math.PI) / 180)),
			b = Math.abs(Math.sin((shape.rotation * Math.PI) / 180));
		const width = a * area.width + b * area.height,
			height = b * area.width + a * area.height;
		return { x: area.x + (area.width - width) / 2, y: area.y + (area.height - height) / 2, width, height };
	}
	return area;
}
export function markTransform(shape: BoardShape) {
	if ("rotation" in shape && shape.rotation) {
		const { x, y, width, height } = innerFrame(shape);
		return `rotate(${shape.rotation} ${x + width / 2} ${y + height / 2})`;
	}
	return "";
}
export function drawingFrame(items: readonly BoardItem[]) {
	return combine(items.flatMap((item) => (item.shape ? [markFrame(item.shape)] : [])));
}

function head(x: number, y: number, fromX: number, fromY: number, weight: number) {
	const angle = Math.atan2(y - fromY, x - fromX);
	const length = Math.min(9 + 2 * weight, Math.hypot(y - fromY, x - fromX) * 0.4);
	const tip = (a: number) => `${x - length * Math.cos(a)} ${y - length * Math.sin(a)}`;
	return `M${tip(angle - 0.5)}L${x} ${y}L${tip(angle + 0.5)}`;
}

export function strokeAttributes(shape: Stroke) {
	const stroke = inks[shape.color ?? "chalk"];
	const strokeWidth = shape.weight ?? 3;
	const tint = "fill" in shape && shape.fill;
	const fill = tint && tint !== "none" ? stroke : "none";
	const fillOpacity = tint === "tint" ? 0.18 : 1;
	let d: string;
	if (shape.type === "pen") {
		d = `M${shape.points.join("L")}${shape.points.length === 1 ? "l0.01 0" : ""}`;
	} else if ("endX" in shape) {
		const { x, y, endX, endY } = shape;
		d = `M${x} ${y}L${endX} ${endY}`;
		if (shape.type === "arrow") {
			d += head(endX, endY, x, y, strokeWidth);
			if (shape.both) d += head(x, y, endX, endY, strokeWidth);
		}
	} else {
		const { x, y, width: w, height: h } = shape;
		d =
			shape.type === "box"
				? `M${x} ${y}h${w}v${h}h-${w}Z`
				: `M${x} ${y + h / 2}a${w / 2} ${h / 2} 0 1 0 ${w} 0a${w / 2} ${h / 2} 0 1 0 -${w} 0`;
	}
	return { stroke, strokeWidth, fill, fillOpacity, d };
}
