import { describe, expect, it } from "vitest";
import {
	copyJson,
	isRecord,
	parseJson,
	isJsonValue,
	jsonEqual,
	stringifyJson,
	stringifyOrderedJson,
} from "../src/json.ts";

describe("JSON values", () => {
	it("checks decoded primitives and rejects numeric overflow at any depth", () => {
		expect(parseJson('"abc"', "string")).toBe("abc");
		expect(parseJson("0", "number")).toBe(0);
		expect(parseJson("false")).toBe(false);
		expect(() => parseJson("null", "number")).toThrow(/number/);
		expect(() => parseJson("4", "string")).toThrow(/string/);
		expect(() => parseJson('{"a":[-1e500]}')).toThrow(/finite/);
		expect(isRecord(parseJson('{"id":null}'))).toBe(true);
		for (const value of [null, [], 1, true, "x"]) expect(isRecord(value)).toBe(false);
	});
	it("encodes nested data without recursion and keeps native JSON quoting and field order", () => {
		const leaf = { title: 'newline\n"quote"\t𝄞\ud800', empty: {}, "": [], number: -0, nullable: null };
		const obj = { ["__proto__"]: false, 'q"': [leaf, true, leaf], 4: 1.5e-8 };
		const text = `${'{"k":['.repeat(12000)}${JSON.stringify(obj)}${"]}".repeat(12000)}`;
		expect(stringifyJson(parseJson(text))).toBe(text);
		for (const v of [null, true, -0, 1e25, "text", [], {}, [[], {}, null], obj])
			expect(stringifyJson(v)).toBe(JSON.stringify(v));
		let reads = 0;
		const cycle: unknown[] = [];
		cycle.push(cycle);
		for (const invalid of [
			{
				get x() {
					return ++reads;
				},
			},
			{ x: undefined },
			[Infinity],
			new Array(2),
			cycle,
			new Date(),
		]) {
			expect(() => stringifyJson(invalid)).toThrow(TypeError);
		}
		expect(reads).toBe(0);
	});

	it("preserves primitive values and negative zero", () => {
		expect(copyJson([null, false, "", 0, -0])).toEqual([null, false, "", 0, -0]);
		expect(Object.is(copyJson(-0), -0)).toBe(true);
		expect(isJsonValue(false)).toBe(true);
		for (const value of [undefined, NaN, Infinity, 2n, Symbol(), () => 1]) {
			expect(isJsonValue(value)).toBe(false);
			expect(() => copyJson(value)).toThrow(TypeError);
		}
	});

	it("copies shared children into separate writable trees", () => {
		const child = Object.freeze({ count: 3 });
		const input = Object.freeze({ first: child, second: child });
		const result = copyJson(input);
		expect(result).toEqual({ first: { count: 3 }, second: { count: 3 } });
		expect(Object.getOwnPropertyDescriptor(result, "first")).toEqual({
			value: { count: 3 },
			enumerable: true,
			writable: true,
			configurable: true,
		});
		if (result === null || typeof result !== "object" || Array.isArray(result)) throw new Error("Expected an object");
		expect(result.first).not.toBe(result.second);
		expect(result.first).not.toBe(child);
	});

	it("checks descriptors without invoking accessors or toJSON", () => {
		let invocations = 0;
		const accessor = Object.defineProperty({}, "secret", {
			enumerable: true,
			get() {
				invocations++;
				return 1;
			},
		});
		expect(isJsonValue(accessor)).toBe(false);
		expect(() => copyJson(accessor)).toThrow(TypeError);
		expect(invocations).toBe(0);
		const custom = {
			toJSON() {
				invocations++;
				return null;
			},
		};
		expect(isJsonValue(custom)).toBe(false);
		expect(() => copyJson(custom)).toThrow(TypeError);
		expect(invocations).toBe(0);
		expect(copyJson({ secret: 1 })).toEqual({ secret: 1 });
	});

	it("omits undefined object fields at every depth but rejects undefined array slots", () => {
		expect(copyJson({ a: undefined, b: [{ x: undefined, y: 4 }] }, { omitUndefinedProperties: true })).toEqual({
			b: [{ y: 4 }],
		});
		expect(() => copyJson({ a: [undefined] }, { omitUndefinedProperties: true })).toThrow(TypeError);
		expect(isJsonValue({ a: undefined })).toBe(false);
		expect(isJsonValue({ a: null })).toBe(true);
	});

	it("rejects cycles while accepting repeated acyclic values", () => {
		const loop: unknown[] = [];
		loop.push({ back: loop });
		expect(isJsonValue(loop)).toBe(false);
		expect(() => copyJson(loop)).toThrow(TypeError);
		const value = { n: 2 };
		expect(copyJson([value, value])).toEqual([{ n: 2 }, { n: 2 }]);
	});

	it("preserves null prototypes and treats __proto__ as ordinary data", () => {
		const input = Object.create(null);
		Object.defineProperty(input, "__proto__", { value: { local: true }, enumerable: true });
		const result = copyJson(input);
		expect(Object.getPrototypeOf(result)).toBeNull();
		expect(Object.getOwnPropertyDescriptor(result, "__proto__")).toEqual({
			value: { local: true },
			enumerable: true,
			writable: true,
			configurable: true,
		});
	});

	it("compares JSON structures deeply with jsonEqual", () => {
		expect(jsonEqual({ a: [1, { b: true }] }, { a: [1, { b: true }] })).toBe(true);
		expect(jsonEqual({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true);
		expect(jsonEqual({ a: 1 }, { a: 1, b: undefined })).toBe(false);
		expect(jsonEqual([1, 2], { 0: 1, 1: 2 })).toBe(false);
	});
});

it("rejects sparse or accessor array elements without evaluating them", () => {
	let reads = 0;
	const array = Object.defineProperty([1], "0", {
		get() {
			return ++reads;
		},
	});
	expect(() => copyJson(new Array(1))).toThrow(/dense/);
	expect(() => copyJson(array)).toThrow(/indexed data/);
	expect(reads).toBe(0);
});

it("uses the same strict rules for object and array checks and copies", () => {
	class Nested extends Array<string> {}
	const loop: { repeat?: unknown } = {};
	loop.repeat = loop;
	const values = [new Nested("x"), new Date(), { [Symbol()]: 1 }, Object.assign([1], { extra: 1 }), loop];
	for (const value of values) {
		expect(isJsonValue(value)).toBe(false);
		expect(() => copyJson(value)).toThrow(TypeError);
	}
	expect(jsonEqual({}, new Date())).toBe(false);
	expect(jsonEqual({}, Object.create(null))).toBe(true);
});

it("handles deep external values without consuming the JavaScript call stack", () => {
	const depth = 12000;
	const head = '[{"value":'.repeat(depth),
		tail = "}]".repeat(depth);
	const decoded = parseJson(`${head}true${tail}`);
	expect(isJsonValue(decoded)).toBe(true);
	const detached = copyJson(decoded);
	expect(stringifyOrderedJson(decoded)).toBe(`${head}true${tail}`);
	expect(jsonEqual(decoded, detached)).toBe(true);
	expect(jsonEqual(decoded, parseJson(`${head}false${tail}`))).toBe(false);
	expect(() => parseJson(`${head}1e999${tail}`)).toThrow(/finite/);
});

it("rejects independent object cycles in structural comparison and accepts reused children", () => {
	const cycle: Record<string, unknown> = {};
	cycle.self = cycle;
	const next: Record<string, unknown> = {};
	next.self = next;
	expect(jsonEqual(cycle, next)).toBe(false);
	const a = { inner: 42 },
		b = { inner: 42 };
	expect(jsonEqual([a, a], [b, b])).toBe(true);
});

it("uses deterministic nested key order for IDs without changing array or integer key order", () => {
	const label = "é";
	const body = { [label]: "é", 10: "b", ["__proto__"]: "text", 2: "a" };
	const record = { tools: ["b", "a"], body };
	const encoded = '{"body":{"2":"a","10":"b","__proto__":"text","é":"é"},"tools":["b","a"]}';
	expect(stringifyOrderedJson(record)).toBe(encoded);
	expect(
		stringifyOrderedJson({ body, tools: record.tools, draft: undefined }, { omitUndefinedProperties: true }),
	).toBe(encoded);
	expect(() => stringifyOrderedJson({ draft: undefined })).toThrow(TypeError);
	expect(() => stringifyOrderedJson([undefined], { omitUndefinedProperties: true })).toThrow(TypeError);
	expect(Object.keys(record)).toEqual(["tools", "body"]);
});
