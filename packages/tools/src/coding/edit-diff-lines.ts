import { type Change, Diff } from "diff";

function countLineBreaks(text: string): number {
	let count = 0;
	for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) count++;
	return count;
}

class LineIndex {
	readonly text: string;
	readonly count: number;
	private readonly boundaries: DataView;
	constructor(text: string) {
		this.text = text;
		this.count = text.length === 0 ? 0 : countLineBreaks(text) + Number(!text.endsWith("\n"));
		this.boundaries = new DataView(new ArrayBuffer((this.count + 1) * 4));
		let line = 0;
		for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1))
			this.boundaries.setUint32(++line * 4, at + 1);
		this.boundaries.setUint32(this.count * 4, text.length);
	}
	from(line: number): number {
		return this.boundaries.getUint32(line * 4);
	}
	line(line: number): string {
		return this.text.slice(this.from(line), this.from(line + 1));
	}
}

class IndexedLineDiff extends Diff<number, number[]> {
	private readonly oldLines: LineIndex;
	private readonly newLines: LineIndex;
	constructor(oldLines: LineIndex, newLines: LineIndex) {
		super();
		this.oldLines = oldLines;
		this.newLines = newLines;
	}
	override tokenize(value: number[]): number[] {
		return value;
	}
	override removeEmpty(value: number[]): number[] {
		return value;
	}
	override join(value: number[]): number[] {
		return value;
	}
	override equals(oldLine: number, newLine: number): boolean {
		return this.newLines.line(newLine) === this.oldLines.line(oldLine);
	}
}

export function editDiffLines(oldText: string, newText: string): Change[] {
	if (oldText === newText) return [];
	const oldLines = new LineIndex(oldText);
	const newLines = new LineIndex(newText);
	const changes = new IndexedLineDiff(oldLines, newLines).diff(
		Array.from({ length: oldLines.count }, (_, index) => index),
		Array.from({ length: newLines.count }, (_, index) => index),
	);
	let oldLine = 0;
	let newLine = 0;
	return changes.map(({ count, added, removed }) => {
		const source = removed ? oldLines : newLines;
		const from = removed ? oldLine : newLine;
		const value = source.text.slice(source.from(from), source.from(from + count));
		if (!added) oldLine += count;
		if (!removed) newLine += count;
		return { count, added, removed, value };
	});
}

export function splitDiffLines(text: string): string[] {
	const lines = text.split("\n");
	if (lines.at(-1) === "") lines.pop();
	return lines;
}

export function edgeDiffLines(text: string, count: number, tail: boolean): string[] {
	if (count === 0) return [];
	let at = tail ? text.length - Number(text.endsWith("\n")) : 0;
	for (let kept = 0; kept < count; kept++) {
		if (tail && at === 0) return splitDiffLines(text);
		const next = tail ? text.lastIndexOf("\n", at - 1) : text.indexOf("\n", at);
		if (next < 0) return splitDiffLines(text);
		at = tail ? next : next + 1;
	}
	return splitDiffLines(tail ? text.slice(at + 1) : text.slice(0, at));
}
