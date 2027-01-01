import type { BoardItem, BoardRegion, BoardShape } from "@tome/shared";
import { boardPaper, inks, labelRows, markTransform, strokeAttributes } from "./board-geometry.js";

function escapeLabel(text: string) {
	return text
		.replace(/[^\t\n\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "�")
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;");
}
function paint(shape: BoardShape) {
	const transform = markTransform(shape);
	const rotate = transform ? ` transform="${transform}"` : "";
	if (shape.type === "text") {
		const { x, size = 22, color = "chalk" } = shape;
		const rows = labelRows(shape)
			.map(({ line, baseline }) => `<tspan x="${x}" y="${baseline}">${escapeLabel(line)}</tspan>`)
			.join("");
		return `<text${rotate} font-size="${size}" fill="${inks[color]}" xml:space="preserve">${rows}</text>`;
	}
	const { d, stroke, strokeWidth, fill, fillOpacity } = strokeAttributes(shape);
	return `<path${rotate} d="${d}" stroke="${stroke}" stroke-width="${strokeWidth}" fill="${fill}" fill-opacity="${fillOpacity}"/>`;
}

// Only validated primitives reach the rasterizer. Label text never enters attributes or links.
export function boardSvg(items: readonly BoardItem[], area: BoardRegion, edge: number) {
	const { x, y, width, height } = area;
	const ratio = edge / Math.max(width, height);
	const w = Math.max(1, Math.round(ratio * width)),
		h = Math.max(1, Math.round(ratio * height));
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${x} ${y} ${width} ${height}" stroke-linecap="round" stroke-linejoin="round" font-family="sans-serif"><rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${boardPaper}"/>${items.map(({ shape }) => (shape ? paint(shape) : "")).join("")}</svg>`;
}
