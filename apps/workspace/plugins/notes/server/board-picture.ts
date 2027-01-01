import type { BoardItem, BoardRegion } from "@tome/shared";
import { raceWithAbort } from "@tome/kit/platform";
import { boardSvg } from "../board-svg.js";

// Choose grid spacing in board units with room for negative coordinates at either zoom extreme.
function ticks(origin: number, length: number, step: number, scale: number) {
	const result = [];
	for (let i = Math.ceil(origin / step); i * step < origin + length; i++) {
		result.push({ value: Number((i * step).toFixed(2)), offset: (i * step - origin) * scale });
	}
	return result;
}

export function drawingWithScale(items: BoardItem[], area: BoardRegion) {
	const edge = 884;
	const scale = edge / Math.max(area.width, area.height);
	const width = Math.max(1, Math.round(area.width * scale));
	const height = Math.max(1, Math.round(area.height * scale));
	const unit = 10 ** Math.floor(Math.log10(106 / scale));
	const step = unit * ([1, 2, 5].find((n) => n * unit * scale >= 106) ?? 10);
	const x = ticks(area.x, area.width, step, scale);
	const y = ticks(area.y, area.height, step, scale);
	const grid = [...x.map((t) => `M${t.offset} 0v${height}`), ...y.map((t) => `M0 ${t.offset}h${width}`)].join("");
	const labels = [
		...x.map((t) => `<text x="${t.offset}" y="-9" text-anchor="middle">${t.value}</text>`),
		...y.map((t) => `<text x="-9" y="${t.offset + 4}" text-anchor="end">${t.value}</text>`),
	].join("");
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${width + 140}" height="${height + 40}" font-family="sans-serif" font-size="12">
		<rect width="100%" height="100%" fill="#272a2d"/>
		<g transform="translate(94 28)">
			${boardSvg(items, area, edge)}
			<path fill="none" d="${grid}" stroke="#94b8d8" opacity="0.18"/>
			<g fill="#d6e9f9">${labels}</g>
		</g>
	</svg>`;
}

export async function picture(items: BoardItem[], region: BoardRegion, signal: AbortSignal) {
	// Bound native rendering independently of the page of JSON supplied to the model.
	let budget = 40_000;
	const render: BoardItem[] = [];
	for (const item of items) {
		const shape = item.shape;
		const cost = shape?.type === "text" ? shape.text.length : shape?.type === "pen" ? shape.points.length : 20;
		if (cost > budget) break;
		render.push(item);
		budget -= cost;
	}
	signal.throwIfAborted();
	const { default: sharp } = await import("sharp");
	signal.throwIfAborted();
	// Shape mixed scripts with the system font resolver. Only our own SVG primitives reach it.
	const image = sharp(Buffer.from(drawingWithScale(render, region)))
		.png()
		.toBuffer();
	const png = await raceWithAbort(image, signal);
	return { png, omitted: items.length - render.length };
}
