import { expectPresent } from "../../../../../test/expect-present.ts";
import { describe, expect, it } from "vitest";
import { fileChanges, linePairs, portablePatch } from "../web/patches.js";
const header = "--- test.ts\n+++ test.ts\n";
describe("changed lines", () => {
	it("copies portable headers without modifying the patch contents", () => {
		const body = "@@ -2,1 +2,1 @@\n-old\r\n+new\n";
		expect(portablePatch(`--- /home/me/file\n+++ /home/me/file\n${body}`, "./src/a.ts")).toBe(
			`--- a/src/a.ts\n+++ b/src/a.ts\n${body}`,
		);
		expect(portablePatch(`--- /dev/null\n+++ new.txt\n${body}`, "/home/me/new.txt")).toBe(
			`--- /dev/null\n+++ b/new.txt\n${body}`,
		);
	});
	it("counts text that resembles patch headers and preserves gaps between edits", () => {
		const changes = fileChanges(
			`${header}@@ -2,3 +2,2 @@\n--- label\n-b\n+++ label\n same\n@@ -24,1 +23,2 @@\n last\n+end\n`,
		);
		expect(changes).toMatchObject({ added: 2, removed: 2 });
		const pairs = expectPresent(changes).hunks.flatMap((h) => linePairs(h, true));
		expect(pairs.map(({ left, right }) => [left?.number, right?.number])).toEqual([
			[2, 2],
			[3, undefined],
			[4, 3],
			[24, 23],
			[undefined, 24],
		]);
		expect(pairs[0]?.left?.text).toBe("-- label");
		expect(pairs[0]?.right?.text).toBe("++ label");
	});
	it("pairs replacements even when only the original lacks the final line break", () => {
		const change = expectPresent(fileChanges(`${header}@@ -1,1 +1,1 @@\n-old\n\\ No newline at end of file\n+new\n`));
		const pairs = linePairs(expectPresent(change.hunks[0]), true);
		expect(pairs).toHaveLength(1);
		expect(pairs[0]?.left?.noNewline).toBe(true);
		expect(pairs[0]?.right?.noNewline).toBeFalsy();
	});
	it("does not invent a diff for absent, invalid or multiple patches", () => {
		for (const text of [
			"",
			"unknown",
			"--- test.ts\n",
			`${header}@@ -11,3 +11,3 @@\n first\n-before\n+after\n`,
			`${header}@@ -1,1 +1,1 @@\n-malformed\n`,
			`${header}@@ -1 +1 @@\n+malformed\n`,
			`${header}@@ -1,1 +1,1 @@\n-x\n+y\n`.repeat(2),
		])
			expect(fileChanges(text)).toBeUndefined();
	});
});
