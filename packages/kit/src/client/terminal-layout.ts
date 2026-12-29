import { cellAt, clipTerminal, columns, plain, terminalWidth, wrapTerminal } from "./terminal-text.ts";

/** A reusable view measured in terminal cells. Render it again after a resize. */
export type TerminalBlock = (width: number) => readonly string[];
export type TerminalAlignment = "left" | "center" | "right";
export type TerminalColumn = { readonly title: string; readonly align?: TerminalAlignment };

function fit(value: string, width: number, align: TerminalAlignment = "left") {
	const text = clipTerminal(value, width);
	const extra = width - terminalWidth(text);
	const before = align === "left" ? 0 : align === "center" ? Math.floor(extra / 2) : extra;
	return " ".repeat(before) + text + " ".repeat(extra - before);
}

export function terminalText(text: string, options: { wrap?: boolean; align?: TerminalAlignment } = {}): TerminalBlock {
	return (width) => {
		const rows =
			options.wrap === false
				? text.split(/\r?\n/).map((row) => clipTerminal(row, width))
				: wrapTerminal(text, width);
		return options.align ? rows.map((row) => fit(row, width, options.align)) : rows;
	};
}

export function terminalStack(...blocks: readonly TerminalBlock[]): TerminalBlock {
	return (width) => blocks.flatMap((block) => block(width));
}

/** Share space between columns. Move them below each other when the minimum no longer fits. */
export function terminalColumns(
	blocks: readonly TerminalBlock[],
	options: { minWidth?: number; gap?: number } = {},
): TerminalBlock {
	const gap = columns(options.gap ?? 2);
	const minimum = Math.max(1, columns(options.minWidth ?? 16));
	const stacked = terminalStack(...blocks);
	return (width) => {
		if (!columns(width) || !blocks.length) return [];
		const available = width - (blocks.length - 1) * gap;
		const share = Math.floor(available / blocks.length);
		if (share < minimum) return stacked(width);
		const panels = blocks.map((block, index) => {
			const size = share + Number(index < available % blocks.length);
			return { size, lines: block(size) };
		});
		const height = panels.reduce((max, p) => Math.max(max, p.lines.length), 0);
		return Array.from({ length: height }, (_, row) =>
			panels.map((p) => fit(p.lines[row] ?? "", p.size)).join(" ".repeat(gap)),
		);
	};
}

export function terminalBox(title: string, body: TerminalBlock): TerminalBlock {
	return (width) => {
		if (columns(width) < 5) return [clipTerminal(title, width), ...body(width)];
		const inner = width - 4;
		const label = clipTerminal(title, inner);
		return [
			`╭ ${label} ${"─".repeat(inner - terminalWidth(label))}╮`,
			...body(inner).map((line) => `│ ${fit(line, inner)} │`),
			`╰${"─".repeat(width - 2)}╯`,
		];
	};
}

/** Render aligned cells, switching to a labeled list when a row cannot fit. */
export function terminalTable(
	headers: readonly TerminalColumn[],
	rows: readonly (readonly (string | number | boolean | null)[])[],
	options: { wrap?: boolean } = {},
): TerminalBlock {
	if (!headers.length || rows.some((row) => row.length !== headers.length))
		throw new Error("Match the table columns to each row.");
	const titles = Array.from(headers, (header) => plain(header.title));
	const data = rows.map((row) => row.map((cell) => plain(String(cell ?? "–"))));
	const preferred = titles.map((title, i) =>
		data.reduce((widest, row) => Math.max(widest, terminalWidth(cellAt(row, i))), terminalWidth(title)),
	);
	return (width) => {
		if (!columns(width)) return [];
		const room = width - 2 * (headers.length - 1);
		function stacked() {
			if (!data.length) return wrapTerminal(titles.join("  "), width);
			return data.flatMap((row, index) => [
				...(index ? [""] : []),
				...row.flatMap((cell, i) => wrapTerminal(`${titles[i]}  ${cell}`, width)),
			]);
		}
		if (room < headers.length * 4) return stacked();
		const sizes = preferred.map(() => 4);
		let extra = room - sizes.length * 4;
		// Fit the shorter columns first. One long title cannot crowd out every count and status.
		const order = preferred.map((width, index) => ({ width, index })).sort((a, b) => a.width - b.width);
		for (const [i, { width, index }] of order.entries()) {
			const amount = Math.min(Math.max(0, width - 4), Math.floor(extra / (sizes.length - i)));
			sizes[index] = 4 + amount;
			extra -= amount;
		}
		sizes[0] = cellAt(sizes, 0) + extra;
		const format = (line: string[]) =>
			line.map((cell, index) => fit(cell, cellAt(sizes, index), headers[index]?.align)).join("  ");
		const divider = sizes.map((size) => "─".repeat(size)).join("  ");
		if (!options.wrap) return [format(titles), divider, ...data.map(format)];
		const lines: string[] = [];
		for (const record of [titles, ...data]) {
			const cells = record.map((value, index) => wrapTerminal(value, cellAt(sizes, index)));
			const height = cells.reduce((max, cell) => Math.max(max, cell.length), 0);
			// Don't let a single long cell generate a page of padding on every wrapped line.
			if ((lines.length + height) * width > 262144) return stacked();
			for (let row = 0; row < height; row++) lines.push(format(cells.map((cell) => cell[row] ?? "")));
			if (record === titles) lines.push(divider);
		}
		return lines;
	};
}

export function terminalTabs(labels: readonly string[], selected: number): TerminalBlock {
	return terminalText(
		labels.map((label, index) => (index === selected ? `[${plain(label)}]` : plain(label))).join("  "),
	);
}

export function terminalProgress(fraction: number): TerminalBlock {
	if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1)
		throw new RangeError("Progress must be between 0 and 1.");
	return (width) => {
		const percent = `${String(Math.round(100 * fraction))}%`;
		if (columns(width) < 6) return [clipTerminal(percent, width)];
		const size = width - 5;
		const filled = Math.floor(size * fraction);
		return [`${"█".repeat(filled) + "░".repeat(size - filled)} ${percent.padStart(4)}`];
	};
}
