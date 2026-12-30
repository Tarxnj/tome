import { Type, type TSchema } from "typebox";
import { expect, it } from "vitest";
import { bytes } from "@tome/kit/objects";
import { checkedValue, copyObjectValue, decodeObjectFrame, encodeObjectFrame } from "../src/objects/values.ts";

it("normalizes the same declared fields before and after an optional byte input is added", () => {
	const name = Type.String({ trim: true, minLength: 1 });
	const block = Type.Object({ section: name }, { additionalProperties: name });
	const plain = Type.Object({ entry: Type.Tuple([name, block]) });
	const optional = Type.Object({
		entry: Type.Tuple([
			name,
			Type.Object({ section: name, content: Type.Optional(bytes()) }, { additionalProperties: name }),
		]),
	});
	for (const shape of [plain, optional]) {
		const input = { entry: [" topic ", { section: " intro ", note: " text " }] };
		expect(checkedValue(shape, input)).toEqual({ entry: ["topic", { section: "intro", note: "text" }] });
		expect(input.entry[0]).toBe(" topic ");
		expect(() => checkedValue(shape, { entry: ["topic", { section: "intro", note: " " }] })).toThrow();
	}
});

it("preserves the saved order of strict object fields and appends defaults after existing keys", () => {
	const label = Type.String({ trim: true });
	const fields = { name: label, version: Type.String(), items: Type.Array(label, { default: [] }) };
	for (const properties of [fields, { ...fields, content: Type.Optional(bytes()) }]) {
		const record = Type.Object(properties, { additionalProperties: false });
		const saved = { version: "1", name: " entry " };
		const result = checkedValue(record, saved);
		expect(JSON.stringify(result)).toBe('{"version":"1","name":"entry","items":[]}');
		expect(() => checkedValue(record, { ...saved, other: 1 })).toThrow();
	}
});

it("applies a byte declaration only to matching record keys", () => {
	const body = Type.Record(Type.Integer(), bytes({ minBytes: 1 }), {
		additionalProperties: Type.String({ trim: true }),
	});
	const raw = { 0: new Uint8Array([1]), label: "  one " };
	expect(checkedValue(body, raw)).toEqual({ 0: new Uint8Array([1]), label: "one" });
	const open = Type.Record(Type.Integer(), bytes());
	expect(() => checkedValue(open, { label: raw[0] })).toThrow();
	expect(checkedValue(open, raw)).toEqual(raw);
	const closed = Type.Record(Type.Integer(), bytes(), { additionalProperties: false });
	expect(() => checkedValue(closed, raw)).toThrow();
	expect(checkedValue(closed, { 1: raw[0] })).toEqual({ 1: raw[0] });
});

it("handles omitted byte groups and bounds the expansion of nested schema defaults", () => {
	const attachment = Type.Optional(Type.Object({ body: bytes() }, { default: undefined }));
	const draft = Type.Object({ title: Type.String(), attachment });
	expect(checkedValue(draft, { title: "saved" })).toEqual({ title: "saved" });
	expect(checkedValue(draft, { title: "sent", attachment: { body: Uint8Array.of(2) } })).toEqual({
		title: "sent",
		attachment: { body: Uint8Array.of(2) },
	});

	let schema: TSchema = bytes();
	for (let i = 0; i < 130; i++) schema = Type.Object({ item: schema }, { default: {} });
	expect(() => checkedValue(schema, {})).toThrow("Object schema is too deeply nested");
});

it("normalizes tuple fields and detaches bytes next to defaults and optional values", () => {
	const body = Type.Object({
		title: Type.String({ default: "archive" }),
		tag: Type.Optional(Type.String()),
		part: Type.Tuple([Type.String({ trim: true }), bytes()]),
	});
	const original = new Uint8Array([5, 10, 255]);
	const prepared = checkedValue(body, { tag: undefined, part: [" log ", original.subarray(1)], extra: 1 });
	original.fill(0);
	expect(prepared).toEqual({ title: "archive", part: ["log", new Uint8Array([10, 255])] });
	expect(() => checkedValue(body, { part: [5, original] })).toThrow();
	expect(() => checkedValue(body, { part: ["a", original, "extra"] })).toThrow();
	expect(() => checkedValue(body, { part: ["a"] })).toThrow();
	expect(() => checkedValue(body, 5)).toThrow();
});

it("checks dynamic fields, alternative shapes and intersecting byte limits", () => {
	const schema = Type.Object({ title: Type.String() }, { additionalProperties: bytes({ minBytes: 1 }) });
	const fields = { title: "sample", a: new Uint8Array([3]), b: new Uint8Array([4]) };
	expect(checkedValue(schema, fields)).toEqual(fields);
	expect(() => checkedValue(schema, { title: "sample", oops: "foo" })).toThrow();
	const union = Type.Union([Type.Object({ b: bytes(), tag: Type.String() }), Type.Record(Type.String(), bytes())]);
	expect(checkedValue(union, { b: fields.b })).toEqual({ b: fields.b });
	expect(() => checkedValue(union, { b: 1 })).toThrow();
	expect(() => checkedValue(union, { b: fields.b, label: "bad" })).toThrow();
	const one = Type.Intersect([bytes({ minBytes: 1 }), bytes({ maxBytes: 1 })]);
	expect(checkedValue(one, fields.a)).toEqual(fields.a);
	expect(() => checkedValue(one, new Uint8Array(2))).toThrow();
	expect(() => checkedValue(one, new Uint8Array())).toThrow();
});

it("keeps application data finite, plain, dense, and bounded", () => {
	for (const minBytes of [-1, 0.5, 4, Number.NaN]) expect(() => bytes({ minBytes, maxBytes: 3 })).toThrow(RangeError);
	expect(() => bytes({ maxBytes: Number.POSITIVE_INFINITY })).toThrow(RangeError);
	const tree: unknown[] = [];
	tree.push(tree);
	for (const value of [tree, new Date(), Array(2), Number.NaN, Symbol(), new Map(), BigInt(5)]) {
		expect(() => copyObjectValue(value)).toThrow(TypeError);
	}
	let root: unknown = new Uint8Array();
	for (let i = 0; i < 129; i++) root = [root];
	expect(() => copyObjectValue(root)).toThrow(/deeply nested/);
	const plain: Record<string, unknown> = Object.create(null);
	plain.data = new Uint8Array([7]);
	expect(copyObjectValue(plain)).toEqual({ data: new Uint8Array([7]) });
});

function binary(value: unknown, segments: unknown) {
	const header = new TextEncoder().encode(JSON.stringify({ value, segments }));
	const data = new Uint8Array(8 + header.length);
	const words = new DataView(data.buffer);
	words.setUint32(0, 0x746f6d31);
	words.setUint32(4, header.length);
	data.set(header, 8);
	return data;
}

it("rejects stale offsets, overlapping positions, and incompatible paths", () => {
	const root = { path: [], size: 0 };
	const at = (...path: unknown[]) => ({ path, size: 0 });
	for (const frame of [
		{},
		binary(null, []),
		binary(undefined, [root]),
		binary(null, [root, root]),
		binary(null, [at("a")]),
		binary([null], [at("0")]),
		binary({ "0": null }, [at(0)]),
		binary({ a: null }, [at("b")]),
		binary({ a: null }, [at("a"), at("a")]),
		binary({ a: null }, [at("a", -1)]),
		binary(null, [{ path: [], size: 0.5 }]),
		binary(null, [{ path: [], size: -1 }]),
		binary(null, [null]),
	]) {
		expect(() => decodeObjectFrame(frame, 4096)).toThrow(TypeError);
	}
	expect(decodeObjectFrame(binary(null, [root]).buffer, 4096)).toEqual(new Uint8Array());
});
it("counts UTF-8 bytes against the same frame limit on both ends", () => {
	const line = { note: "é" };
	const message = JSON.stringify(line);
	expect(() => encodeObjectFrame(line, message.length)).toThrow(RangeError);
	expect(() => decodeObjectFrame(message, message.length)).toThrow(RangeError);
	expect(encodeObjectFrame(line, message.length + 1)).toBe(message);
	expect(decodeObjectFrame(message, message.length + 1)).toEqual(line);
});
