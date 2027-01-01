import { parsePatch, type StructuredPatch, type StructuredPatchHunk } from "diff";

// A partial patch can still be shown as text, but has no reliable line anchors.
export function patchHunks(patch: string): StructuredPatchHunk[] {
	let files: StructuredPatch[];
	try {
		files = parsePatch(patch);
	} catch {
		return [];
	}
	const hunks = files[0]?.hunks;
	if (files.length !== 1 || !hunks?.length) return [];

	// Some parsers repair a missing one-line side into an empty side. Require
	// the declared counts, including when an omitted count means one line.
	const headers = patch.matchAll(/(?:^|\n)@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/g);
	for (const hunk of hunks) {
		const header = headers.next().value;
		if (!header || Number(header[1] ?? 1) !== hunk.oldLines || Number(header[2] ?? 1) !== hunk.newLines) return [];
	}
	return headers.next().done ? hunks : [];
}
