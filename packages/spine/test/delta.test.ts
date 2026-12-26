import { applyDelta, diffJson } from "@tome/spine/delta";
import { parseJson } from "@tome/spine/json";
import { expect, it } from "vitest";

it("transfers one edited row without resending an entire conversation", () => {
	const rows = Array.from({ length: 1000 }, (_, id) => ({ id, text: "A paragraph for every message" }));
	const after = rows.with(855, { id: 855, text: "Changed" });
	const delta = diffJson(rows, after);
	expect(JSON.stringify(delta).length).toBeLessThan(100);
	const updated = applyDelta(rows, JSON.parse(JSON.stringify(delta)));
	expect(updated).toEqual(after);
	expect(rows[855]?.text).toBe("A paragraph for every message");
	expect(diffJson(after, after)).toEqual([]);
});
it("round-trips strict JSON including removals, splices, null and special keys", () => {
	const corpus = [
		null,
		true,
		42,
		"",
		[],
		[1, 2, 3],
		[1, 4, 5, 3],
		[1, 3],
		[[1], [2, 3]],
		{},
		{ alpha: 1 },
		{ beta: null },
		parseJson('{"__proto__":{"text":"literal"},"constructor":false}'),
	];
	for (const a of corpus)
		for (const b of corpus) expect(applyDelta(a, JSON.parse(JSON.stringify(diffJson(a, b))))).toEqual(b);
});
it("rejects malformed deltas without mutating the base or its prototype", () => {
	const source = { a: [1, 2] };
	for (const bad of [
		null,
		{},
		[[0]],
		[["remove", []]],
		[["set", ["__proto__", "p"], 1]],
		[["set", ["a", 9], 2]],
		[["remove", ["toString"]]],
		[["splice", ["a"], 1, 4, []]],
		[
			["set", ["a"], 1],
			["remove", ["missing"]],
		],
	]) {
		expect(() => applyDelta(source, bad)).toThrow();
	}
	expect(source).toEqual({ a: [1, 2] });
	expect("p" in {}).toBe(false);
	expect(() => diffJson(NaN, 3)).toThrow();
});

it("rejects object paths on arrays and numeric keys on objects", () => {
	expect(() => applyDelta({}, [["set", [0], "x"]])).toThrow();
	expect(() => applyDelta([], [["set", ["length"], 5]])).toThrow();
});

it("sends just the changed span of a long note to readers that support text splices", () => {
	const opening = "active note ".repeat(4096);
	const end = " and detail".repeat(1000);
	const before = `${opening}📚${end}`;
	for (const after of [`${before}!`, before.slice(0, -2), `${opening}📖${end}`, `two${before}`, opening + end]) {
		for (const wrap of [(note: string) => note, (note: string) => [note], (note: string) => ({ a: [{ note }] })]) {
			const a = wrap(before),
				b = wrap(after);
			const wire = JSON.stringify(diffJson(a, b, { text: true }));
			expect(wire.length).toBeLessThan(100);
			expect(applyDelta(a, JSON.parse(wire))).toEqual(b);
			expect(a).toEqual(wrap(before));
		}
	}
	expect(diffJson(before, `${before}!`)).toEqual([["set", [], `${before}!`]]);
	expect(
		applyDelta({ a: "hi" }, [
			["splice", ["a"], 2, 0, " there"],
			["splice", ["a"], 0, 2, "hello"],
		]),
	).toEqual({ a: "hello there" });
});
it("rejects wrong targets and out-of-bounds text splices", () => {
	for (const [base, patch] of [
		["note", [[], 3, 3, ""]],
		[{}, [["unknown"], 0, 0, "x"]],
		["note", [[], -1, 0, "x"]],
		[[], [[], 0, 0, "x"]],
		["note", [[], 0, 0, []]],
		["note", [[], 0, 2.5, "x"]],
		[{}, [["__proto__"], 0, 0, "x"]],
	] as const)
		expect(() => applyDelta(base, [["splice", ...patch]])).toThrow();
});

it("retains the shared part of a moving log and declines misleading matches", () => {
	const body = "a message in the log\n".repeat(2048);
	const before = `previous\n${body}`;
	for (const next of [body, `${body}recent\n`]) {
		const encoded = JSON.stringify(diffJson([before], [next], { text: true }));
		expect(encoded.length).toBeLessThan(100);
		expect(applyDelta([before], JSON.parse(encoded))).toEqual([next]);
	}
	for (const next of [
		`${body}different${body}`,
		`individual\n${body.slice(16)}changed`,
		`${body.slice(0, -20)}else`,
	]) {
		expect(applyDelta(before, diffJson(before, next, { text: true }))).toBe(next);
	}
});
it("round trips nested text revisions with mixed Unicode, tiny values and shorter or repeated prefixes", () => {
	const corpus = [
		"",
		"a",
		"x",
		"β".repeat(100),
		"📚".repeat(200),
		"🙏".repeat(220),
		"line".repeat(25),
		"\uD83D",
		"¯\\\n\t",
	];
	for (const a of corpus)
		for (const b of corpus) {
			const left = { body: a },
				right = { body: b };
			const batch = JSON.stringify(diffJson(left, right, { text: true }));
			expect(applyDelta(left, JSON.parse(batch))).toEqual(right);
		}
});
