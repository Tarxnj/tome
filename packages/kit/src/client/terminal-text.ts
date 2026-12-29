import assert from "node:assert/strict";
import { stripVTControlCharacters } from "node:util";
import { eastAsianWidth } from "get-east-asian-width";

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const ascii = /^[\u0020-\u007e]*$/;

// Node 22 and 24 leave part of an OSC 8 target in stripVTControlCharacters output.
function withoutOsc(value: string) {
	if (!value.includes("\x1b]") && !value.includes("\x9d")) return value;
	let start = 0;
	const pieces: string[] = [];
	for (let i = 0; i < value.length; i++) {
		if (value[i] !== "\x9d" && !value.startsWith("\x1b]", i)) continue;
		pieces.push(value.slice(start, i));
		i += value[i] === "\x9d" ? 1 : 2;
		while (i < value.length && value[i] !== "\x07" && value[i] !== "\x9c" && !value.startsWith("\x1b\\", i)) i++;
		if (value[i] === "\x1b") i++;
		start = i + 1;
	}
	pieces.push(value.slice(start));
	return pieces.join("");
}

export function plain(text: string) {
	return ascii.test(text)
		? text
		: stripVTControlCharacters(withoutOsc(text.toWellFormed())).replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, " ");
}
export function splitInput(text: string) {
	return ascii.test(text) ? text.split("") : Array.from(graphemes.segment(text), (part) => part.segment);
}
/** Terminal rows and grapheme buffers are dense. Missing cells shift the cursor. */
export function cellAt<T>(values: readonly T[], index: number): T {
	const cell = values[index];
	if (cell === undefined) throw new RangeError("Missing terminal cell.");
	return cell;
}
function cells(glyph: string) {
	if (/^[\p{Mark}\p{Cf}]+$/u.test(glyph)) return 0;
	if (/\p{Emoji_Presentation}|\ufe0f|\u20e3/u.test(glyph)) return 2;
	const point = glyph.codePointAt(0);
	assert(point !== undefined, "Expected a grapheme.");
	return eastAsianWidth(point);
}
export function columns(value: number) {
	if (!Number.isSafeInteger(value) || value < 0 || value > 65536) throw new RangeError("Invalid terminal dimension.");
	return value;
}

/** Count terminal cells. Combining sequences stay together. Ambiguous-width characters use one cell. */
export function terminalWidth(text: string) {
	const value = plain(text);
	if (ascii.test(value)) return value.length;
	let total = 0;
	for (const { segment } of graphemes.segment(value)) total += cells(segment);
	return total;
}

/** Return a plain prefix that fits without cutting a grapheme. */
export function clipTerminal(text: string, width: number) {
	const value = plain(text);
	if (!columns(width) || ascii.test(value)) return value.slice(0, width);
	let remaining = width;
	for (const { segment, index } of graphemes.segment(value)) {
		remaining -= cells(segment);
		if (remaining < 0) return value.slice(0, index);
	}
	return value;
}

/** Wrap at cell boundaries and honor explicit line breaks, including empty lines. */
export function wrapTerminal(text: string, width: number): string[] {
	if (!columns(width)) return [];
	const result: string[] = [];
	for (const part of text.split(/\r?\n/)) {
		const line = plain(part);
		if (ascii.test(line)) {
			for (let i = 0; i < line.length || i === 0; i += width) result.push(line.slice(i, i + width));
			continue;
		}
		let buffer = "";
		let used = 0;
		for (const { segment } of graphemes.segment(line)) {
			const count = cells(segment);
			if (used && used + count > width) {
				result.push(buffer);
				buffer = "";
				used = 0;
			}
			buffer += count > width ? "…" : segment;
			used += Math.min(width, count);
		}
		result.push(buffer);
	}
	return result;
}

export function promptWindow(input: readonly string[], cursor: number, width: number) {
	let start = cursor,
		used = 0;
	while (start > 0) {
		const count = cells(cellAt(input, start - 1));
		if (used + count > width) break;
		used += count;
		start--;
	}
	return { text: clipTerminal(input.slice(start, cursor + width).join(""), width), column: used, start };
}
