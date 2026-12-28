import { strict as assert } from "node:assert";
import { editDiffLines } from "../../src/coding/edit-diff-lines.ts";
import { applyEdits, generateDiffString, generateUnifiedPatch } from "../../src/coding/edit-diff.ts";

const mode = process.argv[2];
if (mode === "line endings" || mode === "fuzzy") {
	const lf = mode === "line endings";
	const side = (lf ? "unchanged text before and after\r\n" : "ordinary unchanged text  \n").repeat(175_000);
	const before = lf ? "START\r\nTARGET\r\n" : "START  \n\uFB01nish\n";
	const oldText = lf ? "START\nTARGET" : "START\nfinish";
	const after = lf ? "START\r\nDONE\r\n" : "START\nDONE\n";
	const updated = applyEdits(side + before + side, [{ oldText, newText: "START\nDONE" }], "notes.txt");
	assert.ok(updated === side + after + side);
} else {
	const side = "stable unchanged text\n".repeat(500_000);
	const original = `${side}target\n${side}`;
	const updated = applyEdits(original, [{ oldText: "target", newText: "updated" }], "notes.txt");
	const changes = editDiffLines(original, updated);
	const display = generateDiffString(changes);
	const patch = generateUnifiedPatch("notes.txt", changes);
	assert.equal(display.firstChangedLine, 500_001);
	assert.match(display.diff, /-\s*500001 target/);
	assert.match(display.diff, /\+\s*500001 updated/);
	assert.match(patch, /-target\n\+updated\n/);
	assert.ok(display.diff.length < 1024);
	assert.ok(patch.length < 1024);
}
process.stdout.write("large edit details prepared\n");
