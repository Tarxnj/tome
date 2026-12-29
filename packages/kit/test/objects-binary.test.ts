import { socketLink } from "./fixtures/object-link.ts";
import { Type } from "typebox";
import { expect, it, vi } from "vitest";
import { bytes, defineObject, ObjectHost, openObject, openHttpObject, provideObject } from "@tome/kit/objects";
import { checkedValue, decodeObjectFrame, encodeObjectFrame } from "../src/objects/values.ts";

const files = defineObject({
	name: "file-bytes",
	version: 1,
	key: Type.String(),
	view: Type.Integer(),
	methods: {
		exchange: {
			input: Type.Object({
				name: Type.String(),
				parts: Type.Array(Type.Object({ data: bytes({ maxBytes: 1024 * 1024 }) })),
			}),
			result: Type.Object({ copied: bytes({ maxBytes: 1024 * 1024 }), nested: Type.Array(bytes()) }),
		},
		wait: { input: bytes(), result: bytes() },
	},
});

it("refuses to send bytes through an HTTP view that only supports JSON", async () => {
	const send = vi.fn();
	const view = openHttpObject(files, send, "/bytes");
	await expect(view.call("wait", new Uint8Array([1, 2]))).rejects.toThrow("object channel");
	expect(send).not.toHaveBeenCalled();
});

it("round trips selected and nested bytes over a real WebSocket without JSON number arrays", async () => {
	let writes = 0;
	const received: unknown[] = [];
	const host = new ObjectHost([
		provideObject(files, {
			allow: () => true,
			open: () => ({
				read: () => writes,
				methods: {
					exchange: ({ parts }) => {
						writes++;
						return { copied: parts[0]?.data ?? new Uint8Array(), nested: parts.map((part) => part.data) };
					},
					wait: (data) => data,
				},
			}),
		}),
	]);
	const socket = await socketLink(host, "owner", (binary) => received.push(binary));
	try {
		const ref = await openObject(socket.link, files, "one");
		const backing = new Uint8Array([99, 0, 255, 4, 88]);
		const input = backing.subarray(1, 4);
		const pending = ref.call("exchange", { name: "capture", parts: [{ data: input }, { data: new Uint8Array() }] });
		backing.fill(22);
		const result = await pending;
		expect(result.copied).toBeInstanceOf(Uint8Array);
		expect([...result.copied]).toEqual([0, 255, 4]);
		expect(result.nested.map((part) => [...part])).toEqual([[0, 255, 4], []]);
		expect(received).toContain(true);
		expect(ref.getSnapshot()).toEqual({ status: "ready", value: 1 });
		await ref.release();
	} finally {
		await socket.close();
		await host.close();
	}
});

it("checks binary access before execution, masks a result after revocation, and forwards cancellation", async () => {
	let allowed = true;
	const seen = Promise.withResolvers<AbortSignal>();
	const finish = Promise.withResolvers<void>();
	const handler = vi.fn(async (data: Uint8Array, signal: AbortSignal) => {
		seen.resolve(signal);
		await finish.promise;
		return data;
	});
	const host = new ObjectHost([
		provideObject(files, {
			allow: () => allowed,
			open: () => ({
				read: () => 0,
				methods: { exchange: () => ({ copied: new Uint8Array(), nested: [] }), wait: handler },
			}),
		}),
	]);
	try {
		const ref = await openObject(host.connect(null), files, "one");
		const stop = new AbortController();
		const pending = ref.call("wait", new Uint8Array([1, 2]), { signal: stop.signal });
		const failure = expect(pending).rejects.toThrow();
		const signal = await seen.promise;
		stop.abort();
		expect(signal.aborted).toBe(true);
		finish.resolve();
		await failure;
		allowed = false;
		await expect(ref.call("wait", new Uint8Array([3]))).rejects.toThrow();
		expect(handler).toHaveBeenCalledTimes(1);
	} finally {
		finish.resolve();
		await host.close();
	}
});

it("bounds bytes and rejects malformed binary headers without invoking data accessors", () => {
	const frame = encodeObjectFrame({ data: new Uint8Array([1, 2, 3]) }, 1024);
	expect(typeof frame).not.toBe("string");
	expect(decodeObjectFrame(frame, 1024)).toEqual({ data: new Uint8Array([1, 2, 3]) });
	expect(() => encodeObjectFrame({ data: new Uint8Array(1024) }, 1024)).toThrow();
	const getter = vi.fn(() => new Uint8Array());
	expect(() =>
		encodeObjectFrame(
			{
				get data() {
					return getter();
				},
			},
			1024,
		),
	).toThrow();
	expect(getter).not.toHaveBeenCalled();
	if (typeof frame === "string") throw Error("Expected bytes.");
	for (const invalid of [frame.subarray(0, frame.length - 1), new Uint8Array([...frame, 0]), new Uint8Array(8)])
		expect(() => decodeObjectFrame(invalid, 1024)).toThrow();
});

it("counts method segments and bytes across all declared leaves", () => {
	const parts = Type.Array(bytes());
	const empty = Array.from({ length: 1024 }, () => new Uint8Array());
	expect(checkedValue(parts, empty)).toHaveLength(1024);
	expect(() => checkedValue(parts, [...empty, new Uint8Array()])).toThrow(RangeError);
	const chunk = new Uint8Array(1024 * 1024);
	expect(() => checkedValue(parts, [chunk, chunk, chunk, chunk, new Uint8Array([1])])).toThrow(RangeError);
});

it("requires byte declarations and preserves JSON calls for existing clients", async () => {
	const contract = defineObject({
		name: "notes",
		version: 2,
		key: Type.String(),
		view: Type.Null(),
		methods: {
			publish: { input: Type.Unknown(), result: Type.String() },
			slice: { input: Type.Object({ data: bytes({ minBytes: 1, maxBytes: 3 }) }), result: bytes() },
		},
	});
	const action = vi.fn(() => "ok");
	const host = new ObjectHost([
		provideObject(contract, {
			allow: () => true,
			open: () => ({
				read: () => null,
				methods: { publish: action, slice: ({ data }) => data },
			}),
		}),
	]);
	const link = host.connect(null);
	const protocol: string[] = [];
	const ref = await openObject(
		{
			...link,
			call(request, signal) {
				protocol.push(request.op);
				return link.call(request, signal);
			},
		},
		contract,
		"key",
	);
	try {
		await expect(ref.call("publish", { title: "ok" })).resolves.toBe("ok");
		expect(protocol).toContain("change");
		expect(protocol).not.toContain("invoke");
		await expect(ref.call("publish", { unknown: new Uint8Array([1]) })).rejects.toThrow();
		expect(action).toHaveBeenCalledTimes(1);
		for (const data of [new Uint8Array(), new Uint8Array(4)])
			await expect(ref.call("slice", { data })).rejects.toThrow();
		const encoded = Buffer.from([10, 11, 12]);
		const result = await ref.call("slice", { data: encoded.subarray(0, 1) });
		expect(result.byteLength).toBe(1);
		expect(result.buffer.byteLength).toBe(1);
		expect(result[0]).toBe(10);
		expect(protocol).toContain("invoke");
	} finally {
		await host.close();
	}
});

it("rejects a JSON change for a binary result before running its method", async () => {
	const contract = defineObject({
		name: "export",
		version: 1,
		key: Type.String(),
		view: Type.Null(),
		methods: { take: { input: Type.String(), result: bytes() } },
	});
	const take = vi.fn(() => new Uint8Array([5]));
	const host = new ObjectHost([
		provideObject(contract, {
			allow: () => true,
			open: () => ({ read: () => null, methods: { take } }),
		}),
	]);
	const client = host.connect(null);
	try {
		const key = await client.call({ op: "open", type: contract.name, version: 1, key: "file" });
		if (typeof key !== "string") throw Error("No handle");
		await expect(client.call({ op: "change", key, input: { method: "take", input: "file" } })).rejects.toThrow();
		expect(take).not.toHaveBeenCalled();
		await expect(client.call({ op: "invoke", key, method: "take", input: "file" })).resolves.toEqual(
			new Uint8Array([5]),
		);
		expect(take).toHaveBeenCalledOnce();
	} finally {
		await host.close();
	}
});

it("refuses byte schemas in JSON-only keys, projections and selectors at declaration", () => {
	const nested = Type.Object({ data: Type.Array(bytes()) });
	for (const member of [
		{ key: bytes() },
		{ view: nested },
		{ fields: { preview: { value: nested } } },
		{ keyed: { item: { key: bytes(), value: Type.Number() } } },
		{ queries: { filter: { input: nested, value: Type.String() } } },
		{ events: { update: { value: nested } } },
	])
		expect(() => defineObject({ ...files, ...member })).toThrow(TypeError);
});

it("keeps a declared byte alternative intact next to an object with optional fields", async () => {
	const payload = Type.Union([Type.Object({ text: Type.Optional(Type.String()) }), bytes()]);
	const contract = defineObject({
		name: "alternative",
		version: 1,
		key: Type.Null(),
		view: Type.Null(),
		methods: { send: { input: Type.Object({ payload }), result: payload } },
	});
	const host = new ObjectHost([
		provideObject(contract, {
			allow: () => true,
			open: () => ({ read: () => null, methods: { send: ({ payload }) => payload } }),
		}),
	]);
	try {
		const ref = await openObject(host.connect(null), contract, null);
		await expect(ref.call("send", { payload: { text: "ok" } })).resolves.toEqual({ text: "ok" });
		const bytes = new Uint8Array([1, 2, 3]);
		await expect(ref.call("send", { payload: bytes })).resolves.toEqual(bytes);
	} finally {
		await host.close();
	}
});

it("validates separate metadata and byte fields in an intersection without dropping either", async () => {
	const chunk = Type.Intersect([
		Type.Object({ offset: Type.Integer({ minimum: 0 }) }),
		Type.Object({ content: bytes({ minBytes: 1 }) }),
	]);
	const contract = defineObject({
		name: "chunk",
		version: 1,
		key: Type.Null(),
		view: Type.Null(),
		methods: { echo: { input: chunk, result: chunk } },
	});
	const host = new ObjectHost([
		provideObject(contract, {
			allow: () => true,
			open: () => ({ read: () => null, methods: { echo: (part) => part } }),
		}),
	]);
	try {
		const ref = await openObject(host.connect(null), contract, null);
		const part = { offset: 4, content: new Uint8Array([42]) };
		await expect(ref.call("echo", part)).resolves.toEqual(part);
		await expect(ref.call("echo", { ...part, offset: -1 })).rejects.toThrow();
		await expect(ref.call("echo", { ...part, content: new Uint8Array() })).rejects.toThrow();
	} finally {
		await host.close();
	}
});
