import { applyDelta, diffJson, mergeJson } from "@tome/kit/delta";
import { jsonEqual, parseJson } from "@tome/kit/json";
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

it("updates a deeply nested leaf with a single path and preserves the original", () => {
	const nesting = 12000;
	const prefix = '[{"value":'.repeat(nesting),
		suffix = "}]".repeat(nesting);
	const before = parseJson(`${prefix}0${suffix}`);
	const after = parseJson(`${prefix}1${suffix}`);
	const edits = diffJson(before, after);
	expect(edits).toHaveLength(1);
	expect(edits[0]?.[1]).toHaveLength(2 * nesting);
	const updated = applyDelta(before, edits);
	expect(diffJson(updated, after)).toEqual([]);
	expect(diffJson(before, after)).toHaveLength(1);
});

it("never starts the shared suffix inside a UTF-16 pair", () => {
	// The two characters have different leading surrogates and the same trailing surrogate.
	const before = "🚀 long common suffix",
		after = "🪀 long common suffix";
	const edits = diffJson(before, after, { text: true });
	expect(edits).toEqual([["splice", [], 0, 2, "🪀"]]);
	expect(applyDelta(before, edits)).toBe(after);
	expect(() => applyDelta({}, [7])).toThrow(/Invalid/);
	expect(() => applyDelta({ a: 1 }, [["set", ["a", "b", "c"], 2]])).toThrow(/Invalid/);
	expect(() => applyDelta({}, [["set", ["toString", "text"], 1]])).toThrow(/Invalid/);
});

it("combines independent record fields without conflating missing, null or inherited keys", () => {
	const left = { basket: { count: 3 }, copied: [1] };
	const right = parseJson(
		'{"basket":{"count":1,"remove":true,"replace":null},"__proto__":{"active":true},"toString":false}',
	);
	const value = mergeJson({ basket: { count: 1, remove: true } }, left, right);
	expect(value).toEqual(
		parseJson('{"basket":{"count":3,"replace":null},"copied":[1],"__proto__":{"active":true},"toString":false}'),
	);
	expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
	left.basket.count++;
	left.copied.push(2);
	expect(value).toMatchObject({ basket: { count: 3 }, copied: [1] });
	expect(mergeJson({ a: 1, b: 2 }, { a: 3, b: 2 }, { a: 1 })).toEqual({ a: 3 });
	expect(mergeJson({}, { a: 1 }, { a: 2 })).toBeUndefined();
	expect(mergeJson(null, "new", 1)).toBeUndefined();
	expect(mergeJson(true, true, null)).toBeNull();
	expect(mergeJson([1, 2], [2, 2], [1, 3])).toBeUndefined();
	expect(mergeJson({}, { n: 1 }, { n: 1 })).toBeUndefined();
	expect(mergeJson({}, { n: 1 }, { n: 1 }, { overlap: "coalesce" })).toEqual({ n: 1 });
});

it("merges deeply nested edits without recursion or repeated traversal", () => {
	const nested = (content: string) => parseJson('{"item":'.repeat(12000) + content + "}".repeat(12000));
	const combined = mergeJson(nested("{}"), nested('{"a":1}'), nested('{"b":2}'));
	expect(jsonEqual(combined, nested('{"a":1,"b":2}'))).toBe(true);
});

it("preserves unchanged rows of an immutable delta, including across a failed batch", () => {
	const options = { immutable: true };
	const incoming = [{ tags: ["draft"], title: "A" }, { title: "B" }];
	const old = applyDelta(incoming, [], options);
	if (!Array.isArray(old)) throw Error("Expected rows");
	expect(old[0]).not.toBe(incoming[0]);
	expect(Object.isFrozen(old[0].tags)).toBe(true);
	expect(applyDelta(old, [], options)).toBe(old);
	const edits = [
		["splice", [0, "tags"], 0, 1, ["ready"]],
		["set", [0, "title"], "Prepared"],
		["splice", [0, "title"], 8, 0, "!"],
	];
	const next = applyDelta(old, edits, options);
	if (!Array.isArray(next)) throw Error("Expected rows");
	expect(next).toEqual([{ title: "Prepared!", tags: ["ready"] }, { title: "B" }]);
	expect(next[0]).not.toBe(old[0]);
	expect(next[1]).toBe(old[1]);
	expect(Object.isFrozen(next)).toBe(true);
	expect(Object.isFrozen(next[0].tags)).toBe(true);
	expect(() => applyDelta(old, [...edits, ["remove", [0, "missing"]]], options)).toThrow();
	expect(old).toEqual(incoming);
	const writable = applyDelta(next, []);
	expect(writable).toEqual(next);
	if (!Array.isArray(writable)) throw Error("Expected writable rows");
	expect(writable[1]).not.toBe(next[1]);
	expect(Object.isFrozen(writable[1])).toBe(false);
});
it("isolates mutable inputs and payloads, including a shallowly frozen base", () => {
	const original = { title: "page" };
	const added = { note: 1 };
	const base = Object.freeze({ original, removed: true });
	const next = applyDelta(
		base,
		[
			["remove", ["removed"]],
			["set", ["added"], added],
		],
		{ immutable: true },
	);
	original.title = "changed";
	added.note = 2;
	expect(next).toEqual({ original: { title: "page" }, added: { note: 1 } });
	expect(Object.isFrozen(original)).toBe(false);
	expect(Object.isFrozen(added)).toBe(false);
	expect(() => applyDelta(Object.freeze({ nope: undefined }), [], { immutable: true })).toThrow();
	expect(applyDelta(next, [["set", [], null]], { immutable: true })).toBeNull();
});
