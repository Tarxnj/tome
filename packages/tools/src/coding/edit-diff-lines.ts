import { type Change, diffLines } from "diff";
import { countLines } from "@tome/kit/output";

interface Run {
	oldEnd: number;
	newEnd: number;
	matched: number;
	before: Run | undefined;
}

function nextLine(text: string, at: number) {
	const end = text.indexOf("\n", at);
	return end < 0 ? text.length : end + 1;
}

function changes(tail: Run, oldText: string, newText: string) {
	const parts: Change[] = [];
	for (let run: Run | undefined = tail; run; run = run.before) {
		const { oldEnd, newEnd, matched, before } = run;
		if (matched) {
			const value = newText.slice(newEnd - matched, newEnd);
			parts.push({ count: countLines(value), added: false, removed: false, value });
		}
		if (!before) break;
		const added = oldEnd - matched === before.oldEnd;
		const value = added
			? newText.slice(before.newEnd, newEnd - matched)
			: oldText.slice(before.oldEnd, oldEnd - matched);
		const last = parts.at(-1);
		if (last && last.added === added && last.removed === !added) {
			last.value = value + last.value;
			last.count++;
		} else parts.push({ count: 1, added, removed: !added, value });
	}
	return parts.reverse();
}

export function editDiffLines(oldText: string, newText: string): Change[] {
	if (oldText === newText) return [];

	// Most edits change only a few lines. A Myers frontier over string offsets
	// avoids tokenizing a million unchanged lines for a one-line replacement.
	function advance(oldAt: number, newAt: number, before?: Run): Run {
		let i = 0;
		let matched = 0;
		while (oldAt + i < oldText.length && oldText.charCodeAt(oldAt + i) === newText.charCodeAt(newAt + i)) {
			i++;
			if (oldText[oldAt + i - 1] === "\n") matched = i;
		}
		if (oldAt + i === oldText.length && newAt + i === newText.length) matched = i;
		return { oldEnd: oldAt + matched, newEnd: newAt + matched, matched, before };
	}
	let paths: (Run | undefined)[] = [advance(0, 0)];
	const lines = countLines(oldText) + countLines(newText);
	// For broad rewrites, switch to the general differ before the search
	// builds more path records than the number of input lines.
	for (let edits = 1; (edits + 1) * (edits + 2) <= 2 * lines; edits++) {
		const next: (Run | undefined)[] = [];
		for (let deleted = 0; deleted <= edits; deleted++) {
			const remove = paths[deleted - 1];
			const add = paths[deleted];
			let run: Run;
			if (remove && remove.oldEnd < oldText.length && (!add || remove.oldEnd >= add.oldEnd))
				run = advance(nextLine(oldText, remove.oldEnd), remove.newEnd, remove);
			else if (add && add.newEnd < newText.length) run = advance(add.oldEnd, nextLine(newText, add.newEnd), add);
			else continue;
			if (run.oldEnd === oldText.length && run.newEnd === newText.length) return changes(run, oldText, newText);
			next[deleted] = run;
		}
		paths = next;
	}
	return diffLines(oldText, newText);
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
