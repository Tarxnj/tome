import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { applyPatch, createTwoFilesPatch, diffLines, FILE_HEADERS_ONLY } from "diff";
import { expect, test } from "vitest";
import { generateDiffString, generateUnifiedPatch } from "../src/coding/edit-diff.ts";
import { editDiffLines } from "../src/coding/edit-diff-lines.ts";

test.each(["exact", "multi-region", "line endings", "fuzzy"])(
	"prepares an %s edit in a large file with a 96 MiB heap",
	(mode) => {
		const worker = join(import.meta.dirname, "fixtures/edit-large-file.ts");
		const result = spawnSync(process.execPath, ["--max-old-space-size=96", "--conditions=source", worker, mode], {
			encoding: "utf8",
			timeout: 20_000,
		});
		expect(result.error).toBeUndefined();
		expect(result.status, result.stderr.slice(-1500)).toBe(0);
		expect(result.stdout).toBe("large edit details prepared\n");
	},
);

test.each([
	["", ""],
	["", "new"],
	["old", ""],
	["old\n", "new"],
	["same", "same"],
	["a\n", "a\nb\n"],
	["\n", "\n\n"],
	["\nA\nend", "\nB\nend"],
	["\n\na\n", "\n\nb\n"],
	["a\r\n", "a\n"],
	["a\rb", "a\rc"],
	["first\nmiddle\nlast", "FIRST\nmiddle\nLAST"],
	["one\ntwo\nthree\nfour\nlast", "ONE\ntwo\nthree\nfour\nLAST"],
])("keeps complete-file patch semantics for %j → %j", (original, updated) => {
	const changes = editDiffLines(original, updated);
	for (const context of [0, 1, 4]) {
		const patch = generateUnifiedPatch("a\t界.txt", changes, context);
		expect(patch).toBe(
			createTwoFilesPatch("a\t界.txt", "a\t界.txt", original, updated, undefined, undefined, {
				context,
				headerOptions: FILE_HEADERS_ONLY,
			}),
		);
		expect(applyPatch(original, patch)).toBe(updated);
		if (original === updated) expect(generateDiffString(changes, context)).toEqual({ diff: "" });
		else expect(generateDiffString(changes, context).firstChangedLine).toBeGreaterThan(0);
	}
});

test("keeps line alignment when repeated lines and multiple changes compete", () => {
	let seed = 81;
	const random = (limit: number) => {
		seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
		return seed % limit;
	};
	const content = () =>
		Array.from({ length: random(20) }, () => ["a\n", "b\r\n", "\n", "界\n", "a\r"][random(5)]).join("");
	for (let attempt = 0; attempt < 500; attempt++) {
		const original = content();
		const updated = content();
		const expected = original === updated ? [] : diffLines(original, updated);
		const changes = editDiffLines(original, updated);
		expect(changes).toEqual(expected);
		const patch = generateUnifiedPatch("notes.txt", changes, 1);
		expect(patch).toBe(
			createTwoFilesPatch("notes.txt", "notes.txt", original, updated, undefined, undefined, {
				context: 1,
				headerOptions: FILE_HEADERS_ONLY,
			}),
		);
		expect(applyPatch(original, patch)).toBe(updated);
	}
});

test("keeps patch coordinates and line-ending bytes across isolated and repeated edits", () => {
	let seed = 29;
	const random = (limit: number) => {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		return seed % limit;
	};
	for (let attempt = 0; attempt < 300; attempt++) {
		const lines = Array.from({ length: 40 + random(40) }, (_, index) => {
			const body = attempt % 2 ? `record ${index}` : `repeat ${random(4)}`;
			return body + (random(3) ? "\n" : "\r\n");
		});
		if (attempt % 3 === 0) lines[lines.length - 1] = "last without newline";
		const changed = [...lines];
		changed.splice(random(changed.length), random(4), `changed ${attempt}\n`, "extra\n");
		const original = lines.join("");
		const updated = changed.join("");
		const changes = editDiffLines(original, updated);
		for (const context of [0, 1, 4]) {
			const patch = generateUnifiedPatch("notes.txt", changes, context);
			expect(patch).toBe(
				createTwoFilesPatch("notes.txt", "notes.txt", original, updated, undefined, undefined, {
					context,
					headerOptions: FILE_HEADERS_ONLY,
				}),
			);
			expect(applyPatch(original, patch)).toBe(updated);
		}
	}
});

test("retains both ellipses and global numbering around an isolated change", () => {
	const lines = Array.from({ length: 100 }, (_, index) => `row ${index + 1}\n`);
	const original = lines.join("");
	lines[50] = "updated\n";
	expect(generateDiffString(editDiffLines(original, lines.join("")), 1)).toEqual({
		diff: ["     ...", "  50 row 50", "- 51 row 51", "+ 51 updated", "  52 row 52", "     ..."].join("\n"),
		firstChangedLine: 51,
	});
});
