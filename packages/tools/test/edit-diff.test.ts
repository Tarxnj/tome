import { expect, test } from "vitest";
import { editDiffLines } from "../src/coding/edit-diff-lines.ts";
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

test("rejects empty, identical and overlapping replacements at a Windows line boundary", () => {
	const change = (...edits: ReturnType<typeof replace>[]) => applyEdits("x\r\ny", edits, "windows");
	expect(() => change(replace(""))).toThrow(/must not be empty/);
	expect(() => change(replace("y", "y"))).toThrow(/No changes/);
	expect(() => change(replace("x\r"), replace("\ny"))).toThrow(/overlap/);
	expect(change(replace("\n", ""))).toBe("xy");
	expect(change(replace("\ny", "\n🙂\nz"))).toBe("x\r\n🙂\r\nz");
});

test("keeps distinct line breaks when edits bring a lone CR and an LF together", () => {
	expect.soft(applyEdits("a\rb\nc", [replace("b", "")], "mixed")).toBe("a\r\n\nc");
	expect.soft(applyEdits("a\rbc\nd", [replace("c", ""), replace("b", "")], "mixed")).toBe("a\r\n\nd");
	expect.soft(applyEdits("a\rb\nc", [replace("b", "\nx")], "mixed")).toBe("a\r\n\nx\nc");
	expect.soft(applyEdits("a\rb\nc", [replace("a\nb", "x\n")], "mixed")).toBe("x\r\n\nc");
	expect(applyEdits("a\rb\nc", [replace("b", ""), replace("\nc", "z")], "mixed")).toBe("a\rz");
});

test("uses the preceding local line ending when appending at the end of a line", () => {
	for (const eol of ["\r", "\n", "\r\n"]) {
		expect(applyEdits(`a${eol}end at b`, [replace("b", "b\nc")], "draft")).toBe(`a${eol}end at b${eol}c`);
	}
});

test("keeps literal CR and LF conversions", () => {
	expect(applyEdits("a\nb", [replace("a", "a\r")], "unix")).toBe("a\r\nb");
	expect(applyEdits("a\r\nb", [replace("a\r", "a")], "windows")).toBe("a\nb");
	expect(applyEdits("a\r\nb", [replace("a\r", "A\r")], "windows")).toBe("A\r\nb");
});

test("shows both sides of separate changes with correct numbering and bounded context", () => {
	const oldText = "a\nb\nc\nd\ne\nf\ng\nh\ni\nj\n";
	const newText = "a\nb\nC\nextra\nd\ne\nf\ng\nH\ni\nj\n";
	const changes = editDiffLines(oldText, newText);
	const { firstChangedLine, diff } = generateDiffString(changes, 1);
	expect(firstChangedLine).toBe(3);
	expect(diff).toMatch(/-\s*3 c/);
	expect(diff).toMatch(/\+\s*4 extra/);
	expect(diff).toMatch(/-\s*8 h/);
	expect(diff).toMatch(/\+\s*9 H/);
	expect(diff).not.toContain("5 e");
	expect(generateDiffString(changes, 0).diff).not.toContain("2 b");
	expect(generateDiffString(changes, 3).diff).toContain("5 e");
	expect(generateDiffString(editDiffLines(oldText, oldText))).toStrictEqual({ diff: "" });
});

test.each(["\r\n", "\n", "\r", ""])("uses the preceding line ending %j for a multiline edit at EOF", (ending) => {
	const prefix = ending ? `header${ending}` : "";
	const changed = applyEdits(`${prefix}last`, [replace("last", "alpha\nbeta")], "draft");
	expect(changed).toBe(`${prefix}alpha${ending || "\n"}beta`);
});

test("keeps whole blank edges and rejects whitespace that normalizes to nothing", () => {
	expect(applyEdits("  \r\n“Hello”\r\n   ", [replace(' \n"Hello"\n ')], "draft")).toBe("revised");
	expect(() => applyEdits("sample", [replace("   ")], "draft")).toThrow(/Could not find/);
	expect(() => applyEdits("“hi” note\r\n“hi” ", [replace('"hi" ')], "draft")).toThrow(/2 occurrences/);
	expect(applyEdits("start\rlast", [replace("last", "a\nb")], "draft")).toBe("start\ra\rb");
});
