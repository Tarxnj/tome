import { once } from "node:events";
import { createServer, request } from "node:http";
import { Settings } from "typebox/system";
import { Type } from "typebox";
import { describe, expect, expectTypeOf, it } from "vitest";
import { HttpError, parseSchema, readJsonBody, safeDecodeParam, sendJson } from "@tome/kit/http";
import { readSchema, trySchema, readJsonSchema } from "@tome/kit/schema";

describe("standalone application boundary", () => {
	it("reads bounded payloads, validates JSON and rejects a bad limit before reading", async () => {
		const server = createServer(async (req, res) => {
			try {
				if (req.url === "/text") req.setEncoding("utf8");
				const body = await readJsonBody(req, req.url === "/bad" ? NaN : 12);
				sendJson(res, 200, body, { "x-example": "tome" });
			} catch (error) {
				sendJson(res, error instanceof HttpError ? error.status : 500, {
					error: error instanceof Error ? error.message : "unknown",
				});
			}
		});
		server.listen(0, "127.0.0.1");
		await once(server, "listening");
		try {
			const address = server.address();
			if (!address || typeof address === "string") throw new Error("No port");
			const post = (body: string | Uint8Array<ArrayBuffer>, path = "/") =>
				fetch(`http://127.0.0.1:${address.port}${path}`, { method: "POST", body });
			const ok = await post('{"a":"✓"}');
			expect(ok.headers.get("x-example")).toBe("tome");
			expect(ok.headers.get("cache-control")).toBe("no-store");
			expect(await ok.json()).toEqual({ a: "✓" });
			expect(await (await post('{"a":"✓"}', "/text")).json()).toEqual({ a: "✓" });
			expect(await (await post("")).json()).toEqual({});
			expect((await post("1234567890123")).status).toBe(413);
			for (const bad of ["{", "1e1000", new Uint8Array([34, 255, 34])]) expect((await post(bad)).status).toBe(400);
			expect((await post("1", "/bad")).status).toBe(500);
		} finally {
			server.close();
			await once(server, "close");
		}
	});
	it("rejects an interrupted upload even when its prefix is valid JSON", async () => {
		const started = Promise.withResolvers<void>();
		const body = Promise.withResolvers<unknown>();
		const server = createServer((req) => {
			req.once("data", started.resolve);
			void readJsonBody(req).then(body.resolve, body.reject);
		});
		server.listen(0, "127.0.0.1");
		await once(server, "listening");
		try {
			const address = server.address();
			if (!address || typeof address === "string") throw new Error("Missing port");
			const upload = request({
				host: "127.0.0.1",
				port: address.port,
				method: "POST",
				headers: { "content-length": 24 },
			});
			upload.on("error", started.reject);
			upload.write('{"save":true}');
			await started.promise;
			upload.destroy();
			await expect(body.promise).rejects.toMatchObject({ status: 400 });
		} finally {
			server.closeAllConnections();
			server.close();
			await once(server, "close");
		}
	});

	it("keeps explicitly declared JSON keys as data during normalization", () => {
		const schema = Type.Object({
			["__proto__"]: Type.Object({ title: Type.String({ trim: true }) }),
			constructor: Type.String(),
		});
		const value = readJsonSchema(
			schema,
			JSON.parse('{"__proto__":{"title":" sample "},"constructor":"label","extra":42}'),
		);
		expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
		expect(Object.hasOwn(value, "__proto__")).toBe(true);
		expect(JSON.stringify(value)).toBe('{"__proto__":{"title":"sample"},"constructor":"label"}');
	});
	it("normalizes only matching record keys and applies a separate schema to extra fields", () => {
		const item = Type.Object({ title: Type.String({ trim: true }) });
		const raw = { 1: { title: " one " }, metadata: { label: " saved " } };
		expect(readJsonSchema(Type.Record(Type.Integer(), item), raw)).toEqual({
			1: { title: "one" },
			metadata: { label: " saved " },
		});
		const tagged = Type.Record(Type.Integer(), item, {
			additionalProperties: Type.Object({ label: Type.String({ trim: true }) }),
		});
		expect(readJsonSchema(tagged, raw)).toEqual({ 1: { title: "one" }, metadata: { label: "saved" } });
		expect(() => readJsonSchema(Type.Record(Type.Integer(), item, { additionalProperties: false }), raw)).toThrow();
	});
	it("normalizes only declared fields and copies defaults for each call", () => {
		const name = Type.String({ trim: true, minLength: 1 });
		const record = Type.Object({ name, items: Type.Array(name, { default: [] }) });
		const v = readSchema(record, { name: " test ", surplus: true });
		expect(v).toEqual({ name: "test", items: [] });
		v.items.push("x");
		expect(parseSchema(record, { name: "ok" }).items).toEqual([]);
		expect(() => parseSchema(record, { name: "  " })).toThrow(HttpError);
		expect(() => readSchema(record, {})).toThrow();
		const optional = parseSchema(Type.Optional(name), undefined);
		expectTypeOf(optional).toEqualTypeOf<string | undefined>();
		expect(optional).toBeUndefined();
		expect(trySchema(Type.Optional(name), undefined)).toEqual({ success: true, data: undefined });
		expect(readSchema(Type.Array(name), [" x "])).toEqual(["x"]);
		expect(readSchema(Type.Record(Type.String(), name), JSON.parse('{"__proto__":"n","attr":" y "}'))).toEqual({
			attr: "y",
		});
		const choice = Type.Union([
			Type.Object({ type: Type.Literal("x") }),
			Type.Object({ type: Type.Literal("y"), name }),
		]);
		expect(readSchema(choice, { type: "y", name: " test " })).toEqual({ type: "y", name: "test" });
		expect(trySchema(choice, { type: "z" }).success).toBe(false);
		expect(trySchema(Type.Object({}, { additionalProperties: false }), { typo: 1 }).success).toBe(false);
		expect(() => readSchema(Type.String({ pattern: "^x$", errorMessage: "Need x" }), "no")).toThrow("Need x");
		expect(safeDecodeParam("a%20b")).toBe("a b");
		for (const bad of ["%XX", undefined]) expect(() => safeDecodeParam(bad)).toThrow(HttpError);
	});
});

it("normalizes a default the same way for omitted fields, explicit undefined and direct input", () => {
	const name = Type.String({ trim: true, default: "  Guest  ", minLength: 1 });
	const user = Type.Object({ name }, { default: {} });
	expect(readSchema(name, undefined)).toBe("Guest");
	for (const value of [undefined, {}, { name: undefined }]) {
		expect(readSchema(user, value)).toEqual({ name: "Guest" });
	}
	expect(trySchema(Type.String({ trim: true, minLength: 1, default: "   " }), undefined).success).toBe(false);
});

it("keeps validation failures visible when diagnostics are disabled", () => {
	const maxErrors = Settings.Get().maxErrors;
	try {
		Settings.Set({ maxErrors: 0 });
		expect(() => readSchema(Type.String(), 123)).toThrow("input: Invalid value.");
	} finally {
		Settings.Set({ maxErrors });
	}
});
it("preserves data on a dynamically opened record with no matching rule", () => {
	const record = Type.Record(Type.String(), Type.String({ trim: true }));
	Reflect.set(record, "patternProperties", {});
	expect(readSchema(record, { key: "  keep  " })).toEqual({ key: "  keep  " });
});
