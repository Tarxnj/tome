import { parsePatch, type StructuredPatchHunk } from "diff";

// Only the header comes from the display path. Hunk bytes must survive copying unchanged.
export function portablePatch(patch: string, path: string) {
	const parts = path
		.replaceAll("\\", "/")
		.split("/")
		.filter((part) => part && part !== ".");
	const name = (/^(?:[\\/]|\w+:|~)/.test(path) || parts.includes("..") ? parts.at(-1) : parts.join("/"))?.replace(
		/[\r\n\t]/g,
		"_",
	);
	if (!name || name === "..") return patch;
	return patch.replace(
		/^--- ([^\n]*)\n\+\+\+ [^\n]*\n/,
		(_, old: string) => `--- ${old === "/dev/null" ? old : `a/${name}`}\n+++ b/${name}\n`,
	);
}

export interface FileChanges {
	patch: string;
	hunks: StructuredPatchHunk[];
	added: number;
	removed: number;
}

export function isCompactDiff(changes: FileChanges): boolean {
	return changes.patch.length < 32000 && changes.hunks.length <= 15;
}

export function fileChanges(patch: string): FileChanges | undefined {
	if (!patch || patch.length > 512 * 1024) return;
	try {
		const files = parsePatch(patch);
		const hunks = files[0]?.hunks;
		if (files.length !== 1 || !hunks?.length) return;
		let added = 0,
			removed = 0,
			lines = 0;
		for (const hunk of hunks) {
			lines += hunk.lines.length;
			if (lines > 6000) return;
			for (const line of hunk.lines) {
				if (line.startsWith("+")) added++;
				if (line.startsWith("-")) removed++;
			}
		}
		if (added || removed) return { patch, hunks, added, removed };
	} catch {
		// Old or incomplete results still have a plain-text view.
	}
	return undefined;
}

export interface DiffLine {
	number: number;
	text: string;
	noNewline?: boolean;
}

export function linePairs(hunk: StructuredPatchHunk, split: boolean) {
	const rows: { left?: DiffLine; right?: DiffLine; context?: boolean }[] = [];
	let left = hunk.oldStart,
		right = hunk.newStart;
	let previous: DiffLine | undefined;
	let pending = 0;
	for (const raw of hunk.lines) {
		const text = raw.slice(1);
		switch (raw[0]) {
			case "-":
				previous = { number: left++, text };
				rows.push({ left: previous });
				pending++;
				break;
			case "+": {
				previous = { number: right++, text };
				if (split && pending > 0) {
					const pair = rows[rows.length - pending];
					if (!pair) throw new Error("Unmatched line in split diff.");
					pair.right = previous;
					pending--;
				} else rows.push({ right: previous });
				break;
			}
			case " ":
				previous = { number: right++, text };
				rows.push({ left: { number: left++, text }, right: previous, context: true });
				pending = 0;
				break;
			case "\\":
				if (previous) {
					previous.noNewline = true;
					const row = rows.at(-1);
					if (row?.context && row.left) row.left.noNewline = true;
				}
		}
	}
	return rows;
}
