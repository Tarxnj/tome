import {
	contentRows,
	imageProtocol,
	type TerminalCapabilities,
	type ContentRow,
	type TerminalContent,
} from "./terminal-content.ts";
import { choiceWindow, choiceRows, visibleChoices } from "./terminal-picker.ts";
import { cellAt, columns, clipTerminal, terminalWidth, wrapTerminal } from "./terminal-text.ts";
import type { TerminalScreen, TerminalSize } from "./terminal-runner.ts";

const renderedRows = new WeakMap<object, { key: string; rows: ContentRow[] }>();
function rowsFor(item: TerminalContent[number], width: number, capabilities: TerminalCapabilities) {
	if (typeof item === "string" || !Object.isFrozen(item)) return contentRows([item], width, capabilities);
	const key = `${width}/${capabilities.color}/${capabilities.images}/${capabilities.links}`;
	const cached = renderedRows.get(item);
	if (cached?.key === key) return cached.rows;
	const rows = contentRows([item], width, capabilities);
	renderedRows.set(item, { key, rows });
	return rows;
}

export function viewport(screen: TerminalScreen, size: TerminalSize) {
	const overlay = screen.overlay;
	const width = columns(size.columns);
	const height = columns(size.rows);
	if (!overlay) return { ...size, left: 0, top: 0 };
	const cols = Math.min(width, Math.max(5, columns(overlay.width ?? Math.min(64, width))));
	const rows = Math.min(height, Math.max(4, columns(overlay.height ?? Math.min(12, height))));
	return { columns: cols, rows, left: Math.floor((width - cols) / 2), top: Math.floor((height - rows) / 2) };
}

export function terminalFrame(
	screen: TerminalScreen,
	size: TerminalSize,
	offset: number,
	filter = "",
	focus?: string,
	capabilities: TerminalCapabilities = { color: false, images: "none" },
) {
	const width = Math.max(1, columns(size.columns) - 1);
	const choices = new Map<number, string>();
	const images: { row: number; sequence: string; id: number }[] = [];
	if (columns(size.rows) < 3)
		return { rows: size.rows === 2 ? [clipTerminal(screen.status, width)] : [], offset: 0, choices, images };
	const height = size.rows - 3;
	const { picker } = screen;
	const options = picker ? visibleChoices(picker, filter) : [];
	const maxText = picker ? Math.max(0, height - Math.min(options.length || 1, 2)) : height;
	const scroll = picker || !Number.isFinite(offset) ? 0 : Math.max(0, Math.trunc(offset));
	const rows: ContentRow[] = [];
	const confirmation = picker?.confirmation !== undefined;
	const end = maxText + (confirmation ? 1 : scroll);
	// Only wrap the visible tail of a long transcript.
	const content = screen.content ?? [];
	for (let i = content.length - 1; i >= 0 && rows.length < end; i--) {
		const rendered = rowsFor(cellAt(content, i), width, capabilities);
		for (let j = rendered.length - 1; j >= 0 && rows.length < end; j--) rows.push(cellAt(rendered, j));
	}
	for (let i = screen.lines.length - 1; i >= 0 && rows.length < end; i--) {
		const lines = wrapTerminal(cellAt(screen.lines, i), width);
		for (let j = lines.length - 1; j >= 0 && rows.length < end; j--) {
			const text = cellAt(lines, j);
			rows.push({ text, styled: text });
		}
	}
	if (
		confirmation &&
		(rows.length + options.length > height ||
			terminalWidth(screen.title) > width ||
			options.some(({ label }) => terminalWidth(label) + 2 > width))
	) {
		return {
			rows: [
				clipTerminal("Resize to review", width),
				...Array<string>(height).fill(""),
				clipTerminal("Esc to cancel", width),
			],
			offset: 0,
			choices,
			images,
		};
	}
	const start = Math.min(scroll, Math.max(0, rows.length - maxText));
	const visible = rows.slice(start, start + maxText).reverse();
	const result = visible.map(({ styled, image }, index) => {
		if (!image) return styled;
		if (image.part !== 0 && index !== 0) return "";
		if (image.part !== 0 || index + image.height > visible.length)
			return clipTerminal(`[Image: ${image.value.alt}]`, width);
		const id = images.length + 1;
		images.push({
			row: index + 1,
			id,
			sequence: imageProtocol(image, id),
		});
		return "";
	});
	if (picker) {
		const remaining = height - result.length;
		const picked = choiceWindow(options, focus, remaining);
		for (const [i, item] of picked.items.entries()) choices.set(result.length + 1 + i, item.id);
		result.push(...choiceRows(options, picker.empty, focus, remaining, width));
	}
	while (result.length < height) result.push("");
	return {
		rows: [clipTerminal(screen.title, width), ...result, clipTerminal(screen.status, width)],
		offset: start,
		choices,
		images,
	};
}
