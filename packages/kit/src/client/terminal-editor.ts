import { cellAt, clipTerminal, columns, plain, promptWindow, splitInput, terminalWidth } from "./terminal-text.ts";

type Draft = { text: string; cursor: number; anchor: number | undefined };
type Move = "left" | "right" | "home" | "end" | "up" | "down";

/** A local draft. Offsets are grapheme boundaries, columns are display cells. Reset on submit or a change of owner. */
export class TerminalEditor {
	readonly multiline: boolean;
	readonly limit: number;
	#glyphs: string[] = [];
	#cursor = 0;
	#anchor: number | undefined;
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
	#range() {
		const anchor = this.#anchor ?? this.#cursor;
		return [Math.min(anchor, this.#cursor), Math.max(anchor, this.#cursor)] as const;
	}
	get selectedText() {
		return this.#glyphs.slice(...this.#range()).join("");
	}
	#draft(): Draft {
		return { text: this.text, cursor: this.#cursor, anchor: this.#anchor };
	}
	#restore(from: Draft[], to: Draft[]) {
		const previous = from.pop();
		if (!previous) return;
		to.push(this.#draft());
		this.#glyphs = splitInput(previous.text);
		this.#cursor = previous.cursor;
		this.#anchor = previous.anchor;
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
		this.#anchor = undefined;
		this.#overflow = false;
		this.#column = undefined;
	}
	#replace(start: number, end: number, insert = "") {
		this.#overflow = false;
		if (start === end && !insert) return;
		this.#past.push(this.#draft());
		this.#anchor = undefined;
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
		const [start, end] = this.#range();
		this.#replace(start === end ? Math.max(0, start - 1) : start, end);
	}
	delete() {
		const [start, end] = this.#range();
		this.#replace(start, start === end ? Math.min(this.#glyphs.length, end + 1) : end);
	}
	eraseWord() {
		let [start, end] = this.#range();
		if (start !== end) return this.#replace(start, end);
		while (start && /\s/u.test(cellAt(this.#glyphs, start - 1))) start--;
		while (start && !/\s/u.test(cellAt(this.#glyphs, start - 1))) start--;
		this.#replace(start, end);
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
		if (!value) return;
		if (this.text.length - this.selectedText.length + value.length > this.limit) {
			this.#overflow = true;
			return;
		}
		this.#replace(...this.#range(), value);
	}
	get completionPrefix() {
		return this.#overflow || !this.#cursor || this.#cursor !== this.#glyphs.length || this.selectedText
			? undefined
			: this.text;
	}
	/** Extend an unselected draft at its end by the shared prefix of the matching single-line choices. */
	complete(choices: readonly string[]): readonly string[] {
		const prefix = this.completionPrefix;
		if (!prefix) return [];
		const matches = [...new Set(choices)].filter(
			(choice) => choice.length <= this.limit && choice.startsWith(prefix) && plain(choice) === choice,
		);
		const common = splitInput(matches[0] ?? "");
		for (let i = 1; i < matches.length; i++) {
			const value = splitInput(cellAt(matches, i));
			let shared = 0;
			while (shared < common.length && common[shared] === value[shared]) shared++;
			common.length = shared;
		}
		this.insert(common.join("").slice(prefix.length));
		return matches;
	}
	#start(cursor: number) {
		return cursor ? this.#glyphs.lastIndexOf("\n", cursor - 1) + 1 : 0;
	}
	#end(cursor: number) {
		const i = this.#glyphs.indexOf("\n", cursor);
		return i < 0 ? this.#glyphs.length : i;
	}
	move(direction: Move, extendSelection = false) {
		const index = this.#cursor;
		if (extendSelection) this.#anchor ??= index;
		else if (this.#anchor !== undefined) {
			const [start, end] = this.#range();
			this.#anchor = undefined;
			if (start !== end && (direction === "left" || direction === "right")) {
				this.#column = undefined;
				this.#cursor = direction === "left" ? start : end;
				return;
			}
		}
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
	/** Set highlightSelection to emit inverse video around visible selected text. */
	render(width: number, rows: number, highlightSelection = false) {
		columns(width);
		columns(rows);
		const [from, to] = this.#range();
		function highlight(line: string, offset: number) {
			if (!highlightSelection || from === to || offset >= to) return line;
			const glyphs = splitInput(line);
			const first = Math.max(0, from - offset);
			if (first >= glyphs.length) return line;
			const last = to - offset;
			return (
				glyphs.slice(0, first).join("") +
				"\x1b[7m" +
				glyphs.slice(first, last).join("") +
				"\x1b[27m" +
				glyphs.slice(last).join("")
			);
		}
		const start = this.multiline ? this.#start(this.#cursor) : 0;
		let end = this.multiline ? this.#end(this.#cursor) : this.#glyphs.length;
		const current = promptWindow(
			this.multiline ? this.#glyphs.slice(start, end) : this.#glyphs,
			this.#cursor - start,
			width,
		);
		const lines = [highlight(current.text, start + current.start)];
		let head = start;
		while (head && lines.length < rows) {
			const next = this.#start(head - 1);
			lines.unshift(highlight(clipTerminal(this.#glyphs.slice(next, head - 1).join(""), width), next));
			head = next;
		}
		const row = lines.length - 1;
		while (end < this.#glyphs.length && lines.length < rows) {
			const next = this.#end(end + 1);
			lines.push(highlight(clipTerminal(this.#glyphs.slice(end + 1, next).join(""), width), end + 1));
			end = next;
		}
		return { lines, row, column: current.column };
	}
}
