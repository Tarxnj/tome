import { cellAt, clipTerminal, columns, plain, promptWindow, splitInput, terminalWidth } from "./terminal-text.ts";

type Draft = { text: string; cursor: number };
type Move = "left" | "right" | "home" | "end" | "up" | "down";

/** A local draft. Offsets are grapheme boundaries, columns are display cells. Reset on submit or a change of owner. */
export class TerminalEditor {
	readonly multiline: boolean;
	readonly limit: number;
	#glyphs: string[] = [];
	#cursor = 0;
	#overflow = false;
	#column: number | undefined;
	#past: Draft[] = [];
	#future: Draft[] = [];
	constructor({ multiline = false, limit = 32_000 }: { multiline?: boolean; limit?: number } = {}) {
		if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("Invalid draft size.");
		this.limit = limit;
		this.multiline = multiline;
	}
	get text() {
		return this.#glyphs.join("");
	}
	get overflow() {
		return this.#overflow;
	}
	#draft(): Draft {
		return { text: this.text, cursor: this.#cursor };
	}
	#restore(from: Draft[], to: Draft[]) {
		const previous = from.pop();
		if (!previous) return;
		to.push(this.#draft());
		this.#glyphs = splitInput(previous.text);
		this.#cursor = previous.cursor;
		this.#overflow = false;
		this.#column = undefined;
	}
	undo() {
		this.#restore(this.#past, this.#future);
	}
	redo() {
		this.#restore(this.#future, this.#past);
	}
	reset() {
		this.#past = [];
		this.#future = [];
		this.#glyphs = [];
		this.#cursor = 0;
		this.#overflow = false;
		this.#column = undefined;
	}
	#replace(start: number, end: number, insert = "") {
		this.#overflow = false;
		if (start === end && !insert) return;
		this.#past.push(this.#draft());
		if (this.#past.length > 48) this.#past.shift();
		this.#future = [];
		this.#column = undefined;
		// A new boundary can change every following pair of regional indicators.
		const before = Math.max(0, start - 1);
		const left = this.#glyphs.slice(before, start).join("") + insert;
		const combined = splitInput(left + this.#glyphs.slice(end).join(""));
		this.#glyphs = this.#glyphs.slice(0, before).concat(combined);
		this.#cursor = before + Math.min(combined.length, splitInput(left).length);
	}
	clear() {
		this.#replace(0, this.#glyphs.length);
	}
	backspace() {
		this.#replace(Math.max(0, this.#cursor - 1), this.#cursor);
	}
	delete() {
		this.#replace(this.#cursor, Math.min(this.#glyphs.length, this.#cursor + 1));
	}
	eraseWord() {
		let start = this.#cursor;
		while (start && /\s/u.test(cellAt(this.#glyphs, start - 1))) start--;
		while (start && !/\s/u.test(cellAt(this.#glyphs, start - 1))) start--;
		this.#replace(start, this.#cursor);
	}
	insert(input: string) {
		if (input.length > this.limit) {
			this.#overflow = true;
			return;
		}
		const value = this.multiline
			? input
					.split(/\r\n?|\n/)
					.map(plain)
					.join("\n")
			: plain(input);
		if (this.text.length + value.length > this.limit) {
			this.#overflow = true;
			return;
		}
		this.#replace(this.#cursor, this.#cursor, value);
	}
	#start(cursor: number) {
		return cursor ? this.#glyphs.lastIndexOf("\n", cursor - 1) + 1 : 0;
	}
	#end(cursor: number) {
		const i = this.#glyphs.indexOf("\n", cursor);
		return i < 0 ? this.#glyphs.length : i;
	}
	move(direction: Move) {
		const index = this.#cursor;
		if (direction === "up" || direction === "down") {
			const start = this.#start(index);
			const end = this.#end(index);
			if (direction === "up" ? !start : end === this.#glyphs.length) return;
			this.#column ??= terminalWidth(this.#glyphs.slice(start, index).join(""));
			const next = direction === "up" ? this.#start(start - 1) : end + 1;
			const row = this.#glyphs.slice(next, this.#end(next)).join("");
			this.#cursor = next + splitInput(clipTerminal(row, this.#column)).length;
			return;
		}
		this.#column = undefined;
		if (direction === "left") this.#cursor = Math.max(0, index - 1);
		if (direction === "right") this.#cursor = Math.min(this.#glyphs.length, index + 1);
		if (direction === "home") this.#cursor = this.#start(index);
		if (direction === "end") this.#cursor = this.#end(index);
	}
	render(width: number, rows: number) {
		columns(width);
		columns(rows);
		const start = this.multiline ? this.#start(this.#cursor) : 0;
		let end = this.multiline ? this.#end(this.#cursor) : this.#glyphs.length;
		const current = promptWindow(
			this.multiline ? this.#glyphs.slice(start, end) : this.#glyphs,
			this.#cursor - start,
			width,
		);
		const lines = [current.text];
		let head = start;
		while (head && lines.length < rows) {
			const next = this.#start(head - 1);
			lines.unshift(clipTerminal(this.#glyphs.slice(next, head - 1).join(""), width));
			head = next;
		}
		const row = lines.length - 1;
		while (end < this.#glyphs.length && lines.length < rows) {
			const next = this.#end(end + 1);
			lines.push(clipTerminal(this.#glyphs.slice(end + 1, next).join(""), width));
			end = next;
		}
		return { lines, row, column: current.column };
	}
}
