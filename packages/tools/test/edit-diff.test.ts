import { expect, test } from "vitest";
import { applyEdits, generateDiffString } from "../src/coding/edit-diff.ts";

const replace = (oldText: string, newText = "revised") => ({ oldText, newText });

test("refuses ambiguous text even when one match ends at whitespace", () => {
	for (const [source, needle] of [
		["a\rb\ra\r\nb", "a\nb"],
		["“hi” there\n“hi”  \n", '"hi" '],
		["“hi”\n“hi”", '"hi"'],
	] as const) {
		expect(() => applyEdits(source, [replace(needle)], "draft")).toThrow(/2 occurrences/);
	}
	expect(applyEdits("“hi” there\n“hi”\n", [replace('"hi" ', "hello ")], "draft")).toBe("hello there\n“hi”\n");
});

test("does not replace part of a normalized grapheme", () => {
	const source = "The ﬁle\n";
	expect(() => applyEdits(source, [replace("f")], "draft")).toThrow(/Could not find/);
	expect(() => applyEdits(source, [replace("ile")], "draft")).toThrow(/Could not find/);
	expect(applyEdits(source, [replace("file")], "draft")).toBe("The revised\n");
});

test("keeps original coordinates across disjoint edits and rejects ambiguous batches", () => {
	const source = "alpha\rbeta\rgamma\r";
	const change = (...items: ReturnType<typeof replace>[]) => applyEdits(source, items, "draft");
	expect(change(replace("gamma", "g"), replace("alpha\nbeta", "a\nb"))).toBe("a\rb\rg\r");
	expect(() => change(replace("beta"), replace("alpha\nbeta"))).toThrow(/overlap/);
	expect(() => change(replace("beta"), replace(""))).toThrow(/edits\[1\]/);
	expect(() => change(replace("beta"), replace("a"))).toThrow(/edits\[1\]/);
	expect(() => change(replace("beta"), replace("missing"))).toThrow(/edits\[1\]/);
	expect(() => change(replace("beta", "beta"), replace("alpha", "alpha"))).toThrow(/No changes/);
});

test("shows both sides of separate changes with correct numbering and bounded context", () => {
	const oldText = "a\nb\nc\nd\ne\nf\ng\nh\ni\nj\n";
	const newText = "a\nb\nC\nextra\nd\ne\nf\ng\nH\ni\nj\n";
	const { firstChangedLine, diff } = generateDiffString(oldText, newText, 1);
	expect(firstChangedLine).toBe(3);
	expect(diff).toMatch(/-\s*3 c/);
	expect(diff).toMatch(/\+\s*4 extra/);
	expect(diff).toMatch(/-\s*8 h/);
	expect(diff).toMatch(/\+\s*9 H/);
	expect(diff).not.toContain("5 e");
	expect(generateDiffString(oldText, newText, 0).diff).not.toContain("2 b");
	expect(generateDiffString(oldText, newText, 3).diff).toContain("5 e");
	expect(generateDiffString(oldText, oldText)).toEqual({ diff: "", firstChangedLine: undefined });
});

test.each(["\r\n", "\n", "\r", ""])("uses the preceding line ending %j for a multiline edit at EOF", (ending) => {
	const prefix = ending ? `header${ending}` : "";
	const changed = applyEdits(`${prefix}last`, [replace("last", "alpha\nbeta")], "draft");
	expect(changed).toBe(`${prefix}alpha${ending || "\n"}beta`);
});
