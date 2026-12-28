import { expectPresent } from "../../../test/expect-present.ts";
import { expect, test } from "vitest";
import { isJsonObject } from "../src/internal/is-record.ts";
import { StreamingJsonParser, ToolCallArgumentsStream, type JsonChange } from "../src/utils/streaming-json.ts";

function replay(value: unknown, changes: readonly JsonChange[]): unknown {
	for (const change of changes) {
		if (!change.path.length) {
			if (change.kind === "set") value = structuredClone(change.value);
			else {
				if (typeof value !== "string") throw new Error("A root append requires text");
				value += change.text;
			}
			continue;
		}
		let container = value;
		for (const key of change.path.slice(0, -1)) {
			if (container === null || typeof container !== "object") throw new Error("An emitted path has no parent");
			container = Reflect.get(container, key);
		}
		if (container === null || typeof container !== "object") throw new Error("An emitted path has no container");
		const key = expectPresent(change.path.at(-1));
		let next: unknown;
		if (change.kind === "set") next = structuredClone(change.value);
		else {
			const previous = Reflect.get(container, key);
			if (typeof previous !== "string") throw new Error("A field append requires text");
			next = previous + change.text;
		}
		Object.defineProperty(container, key, { value: next, writable: true, enumerable: true, configurable: true });
	}
	return value;
}

test.each([
	'{"escaped":"\\"\\\\\\/\\b\\f\\n\\r\\t\\u00e9\\uD83D\\uDE00","empty":""}',
	'[null,true,false,-0,-1,0.125,1e-9,2E+21,{"nested":[{},[],"中"]}]',
	'{"__proto__":{"safe":true},"constructor":1,"prototype":null}',
	'{"repeated":1,"repeated":{"value":false}}',
	'"root text\\nwith escapes"',
	"42",
	"true",
	"null",
])("all two-chunk splits produce the JSON value and replayable changes for %s", (text) => {
	const expected: unknown = JSON.parse(text);
	for (let split = 0; split <= text.length; split++) {
		const parser = new StreamingJsonParser();
		let replica = replay(undefined, parser.append(text.slice(0, split)));
		const preview = parser.snapshot(),
			retained = structuredClone(preview);
		replica = replay(replica, parser.append(`${text.slice(split)} `));
		expect(parser.snapshot(), `split ${split}`).toEqual(expected);
		expect(replica, `replay at split ${split}`).toEqual(expected);
		expect(preview, `retained snapshot at split ${split}`).toEqual(retained);
		expect(parser.snapshot()).toBe(parser.snapshot());
	}
});

test.each([1, 7, 64, 4096])("deep and wide values retain complete snapshots with chunk size %i", (size) => {
	const deep = `${"[".repeat(40)}{"text":"end"}${"]".repeat(40)}`;
	const wide = JSON.stringify(Object.fromEntries(Array.from({ length: 700 }, (_, index) => [`key${index}`, index])));
	for (const text of [deep, wide]) {
		const parser = new StreamingJsonParser();
		let replica: unknown;
		const retained: { value: unknown; expected: unknown }[] = [];
		for (let start = 0; start < text.length; start += size) {
			replica = replay(replica, parser.append(text.slice(start, start + size)));
			if (start % (size * 64) === 0) {
				const value = parser.snapshot();
				retained.push({ value, expected: structuredClone(value) });
			}
		}
		expect(parser.snapshot()).toEqual(JSON.parse(text));
		expect(replica).toEqual(JSON.parse(text));
		for (const snapshot of retained) expect(snapshot.value).toEqual(snapshot.expected);
	}
});

test.each([
	{ text: String.raw`{"text":"a\q"}`, expected: { text: "a\\q" } },
	{ text: String.raw`{"text":"a\u12q4"}`, expected: { text: "a\\u12q4" } },
	{ text: String.raw`{"text":"a\uZZZZ"}`, expected: { text: "a\\uZZZZ" } },
])("argument streaming and final repair retain a malformed escape: $text", ({ text, expected }) => {
	const stream = new ToolCallArgumentsStream();
	for (const char of text) stream.append(char);
	expect(stream.finish()).toEqual({ arguments: expected });
	expect(stream.text).toBe(text);
	expect(stream.replace(text)).toEqual({ delta: "", arguments: expected });
});

test.each(['{"n":trux}', '{"text":"unfinished\\', '{"nested":[1,', "]", "null", "17"])(
	"malformed or non-object arguments remain inspectable and fail final validation: %s",
	(text) => {
		const stream = new ToolCallArgumentsStream();
		for (const char of text) stream.append(char);
		expect(stream.text).toBe(text);
		expect(stream.finish()).toMatchObject({ arguments: {}, argumentsError: expect.any(String) });
		expect(stream.replace('{"recovered":true}')).toEqual({ delta: undefined, arguments: { recovered: true } });
		expect(stream.finish()).toEqual({ arguments: { recovered: true } });
	},
);

test("frequent snapshots of a wide open object preserve earlier previews and finish with every field", () => {
	const expected = Object.fromEntries(Array.from({ length: 700 }, (_, index) => [`key${index}`, index]));
	const parser = new StreamingJsonParser(),
		text = JSON.stringify(expected);
	const retained: { value: unknown; expected: unknown }[] = [];
	for (let index = 0; index < text.length; index++) {
		parser.append(expectPresent(text[index]));
		const value = parser.snapshot();
		if (index % 181 === 0) retained.push({ value, expected: structuredClone(value) });
	}
	expect(parser.snapshot()).toEqual(expected);
	for (const snapshot of retained) expect(snapshot.value).toEqual(snapshot.expected);
});

test.each(['{bare:12,"good":true}', "{true:12}", ":,false,", "garbage ", '{"key" 1}', '{"key":1,{"nested":2}}'])(
	"invalid structural fragments stay inspectable until strict argument validation: %s",
	(text) => {
		const stream = new ToolCallArgumentsStream();
		for (const chunk of text) expect(() => stream.append(chunk)).not.toThrow();
		expect(stream.text).toBe(text);
		expect(stream.finish()).toMatchObject({ arguments: {}, argumentsError: expect.any(String) });
	},
);

test("a long unfinished numeric token is retained and becomes available when its delimiter arrives", () => {
	const digits = "7".repeat(70),
		parser = new StreamingJsonParser();
	parser.append(`{"number":${digits}`);
	expect(parser.snapshot()).toEqual({});
	parser.append("}");
	expect(parser.snapshot()).toEqual({ number: JSON.parse(digits) });
});

test("a streamed call keeps nested arguments but never emits a number that would persist as null", () => {
	const stream = new ToolCallArgumentsStream();
	const nested = { columns: [{ values: [0, null, "ready", false, 1e308] }] };
	stream.append(JSON.stringify(nested));
	expect(stream.finish()).toEqual({ arguments: nested });
	const overflow = '{"limits":{"max":-1e999';
	expect(stream.replace(overflow).arguments).toEqual({ limits: {} });
	expect(stream.append("}}")).toEqual({ limits: {} });
	expect(stream.finish()).toEqual({ arguments: {}, argumentsError: expect.stringContaining("-1e999") });
});

test("accepts a fully received deep argument without using the JS call stack to validate it", () => {
	const stream = new ToolCallArgumentsStream();
	const depth = 12000;
	stream.append(`{"nested":${"[".repeat(depth)}`);
	stream.append(`true${"]".repeat(depth)}}`);
	const result = stream.finish();
	expect(result.argumentsError).toBeUndefined();
	let value: unknown = result.arguments.nested;
	for (let level = 0; level < depth && Array.isArray(value); level++) value = value[0];
	expect(value).toBe(true);
});

test("provider-supplied call arguments may reuse a record but cannot form cycles", () => {
	const piece = { amount: 8 };
	const grouped = [piece];
	expect(isJsonObject({ piece, grouped, again: grouped })).toBe(true);
	expect(isJsonObject({ invalid: undefined })).toBe(false);
	const loop: unknown[] = [];
	loop.push({ loop });
	expect(isJsonObject({ loop })).toBe(false);
});
