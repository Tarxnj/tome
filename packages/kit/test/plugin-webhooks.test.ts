import { createHmac, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { Type } from "typebox";
import { definePlugin } from "@tome/kit/plugins";
import { PluginHost } from "@tome/kit/host";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import {
	defineWebhook,
	hmacWebhookVerifier,
	memoryWebhookReceipts,
	openWebhookReceipts,
	type WebhookReceipts,
} from "@tome/kit/http/webhooks";

const key = randomBytes(32);
const origin = "https://hooks.example";
const eventSchema = Type.Object({ count: Type.Integer() }, { additionalProperties: false });
function signed(body: string, delivery: string, time = Date.now(), signingKey = key) {
	const timestamp = String(time);
	return new Request(`${origin}/events`, {
		method: "POST",
		body,
		headers: {
			"x-tome-delivery": delivery,
			"x-tome-timestamp": timestamp,
			"x-tome-signature": createHmac("sha256", signingKey)
				.update(`${timestamp}.${delivery}.`)
				.update(body)
				.digest("hex"),
		},
	});
}
function application(receipts: WebhookReceipts, handle: (count: number) => Promise<Response> | Response) {
	const host = new PluginHost([
		definePlugin({
			name: "events",
			version: "1",
			start: () => ({
				http: {
					routes: [
						defineWebhook({
							id: "receive",
							path: "/events",
							schema: eventSchema,
							maxBytes: 128,
							verify: hmacWebhookVerifier({ key }),
							receipts,
							handle: ({ event }) => handle(event.count),
						}),
					],
				},
			}),
		}),
	]);
	const auth = vi.fn(() => undefined);
	return { host, fetch: host.http({ origin, authenticate: auth }), auth };
}

it("admits a verified webhook once, rejects concurrent duplicates and consumes a failed delivery", async () => {
	const finish = Promise.withResolvers<void>();
	const entered = Promise.withResolvers<void>();
	const effects: number[] = [];
	const { host, fetch, auth } = application(memoryWebhookReceipts(), async (count) => {
		effects.push(count);
		entered.resolve();
		await finish.promise;
		if (count < 0) throw new Error("Destination failed.");
		return new Response("received");
	});
	await host.start();
	try {
		const pending = fetch(signed('{"count":2}', "one"));
		await entered.promise;
		const duplicates = await Promise.all(Array.from({ length: 8 }, () => fetch(signed('{"count":2}', "one"))));
		expect(duplicates.map((reply) => reply.status)).toEqual(Array(8).fill(409));
		expect(effects).toEqual([2]);
		finish.resolve();
		expect((await pending).status).toBe(200);
		expect(auth).not.toHaveBeenCalled();
		expect((await fetch(signed('{"count":-1}', "failed"))).status).toBe(500);
		expect((await fetch(signed('{"count":-1}', "failed"))).status).toBe(409);
		expect(effects).toEqual([2, -1]);
	} finally {
		finish.resolve();
		await host.close();
	}
});

it("checks the raw signature, age, delivery identity, schema and body limit before any destination effect", async () => {
	const handled = vi.fn(() => new Response("ok"));
	const { host, fetch } = application(memoryWebhookReceipts(), handled);
	await host.start();
	try {
		const body = '{"count":1}';
		const altered = signed(body, "altered");
		altered.headers.set("x-tome-delivery", "replacement");
		const wrongBody = signed(body, "body");
		const tampered = new Request(wrongBody, { body: '{"count":2}' });
		for (const input of [
			altered,
			tampered,
			signed(body, "wrong-key", Date.now(), randomBytes(32)),
			signed(body, "too long".repeat(100)),
			signed(body, "with space"),
			signed(body, "old", Date.now() - 600_000),
			signed(body, "future", Date.now() + 600_000),
			new Request(`${origin}/events`, { method: "POST", body }),
		])
			expect((await fetch(input)).status).toBe(401);
		for (const invalid of ['{"count":"one"}', '{"count":1,"extra":true}', "broken"])
			expect((await fetch(signed(invalid, `invalid-${invalid.length}`))).status).toBe(400);
		expect((await fetch(signed(" ".repeat(129), "large"))).status).toBe(413);
		expect(handled).not.toHaveBeenCalled();
		expect((await fetch(signed(body, "accepted"))).status).toBe(200);
		expect(handled).toHaveBeenCalledWith(1);
	} finally {
		await host.close();
	}
});

it("shares durable replay receipts across database connections and a destination restart", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tome-webhooks-"));
	const file = join(directory, "inbox.sqlite");
	let db = await openNodeSqliteDatabase(file);
	const second = await openNodeSqliteDatabase(file);
	let active: ReturnType<typeof application> | undefined;
	try {
		await expect(openWebhookReceipts(db, "  ")).rejects.toThrow(/namespace/);
		const firstReceipts = await openWebhookReceipts(db, "webhooks");
		const secondReceipts = await openWebhookReceipts(second, "webhooks");
		const claims = await Promise.all([
			firstReceipts.claim("same", Date.now() + 30_000),
			secondReceipts.claim("same", Date.now() + 30_000),
		]);
		expect(claims.sort()).toEqual([false, true]);
		const otherNamespace = await openWebhookReceipts(second, "other");
		expect(await otherNamespace.claim("same", Date.now() + 30_000)).toBe(true);
		active = application(firstReceipts, () => new Response("ok"));
		await active.host.start();
		expect((await active.fetch(signed('{"count":1}', "restart"))).status).toBe(200);
		await active.host.close();
		await db.close();
		db = await openNodeSqliteDatabase(file);
		const effect = vi.fn(() => new Response("should not run"));
		active = application(await openWebhookReceipts(db, "webhooks"), effect);
		await active.host.start();
		expect((await active.fetch(signed('{"count":1}', "restart"))).status).toBe(409);
		expect(effect).not.toHaveBeenCalled();
	} finally {
		await active?.host.close();
		await db.close();
		await second.close();
		await rm(directory, { recursive: true, force: true });
	}
});

it("bounds the process inbox, expires old receipts and keeps the same delivery isolated by destination", async () => {
	let now = 100;
	const receipts = memoryWebhookReceipts({ limit: 1, now: () => now });
	expect(await receipts.claim("one", 101)).toBe(true);
	expect(await receipts.claim("one", 101)).toBe(false);
	await expect(receipts.claim("two", 103)).rejects.toMatchObject({ status: 503 });
	now = 102;
	expect(await receipts.claim("two", 103)).toBe(true);
	await expect(receipts.claim("expired", 101)).rejects.toMatchObject({ status: 401 });
	expect(() => memoryWebhookReceipts({ limit: 0 })).toThrow(RangeError);
	expect(() => hmacWebhookVerifier({ key: new Uint8Array(1) })).toThrow(TypeError);
	expect(() => hmacWebhookVerifier({ key, timestampHeader: "same", deliveryHeader: "same" })).toThrow(TypeError);
});

it("rejects invalid webhook configuration before the plugin starts", () => {
	expect(() => hmacWebhookVerifier({ key, maxAgeMs: 0 })).toThrow(RangeError);
	expect(() => hmacWebhookVerifier({ key, signatureHeader: "bad header" })).toThrow(/header name/);
	const valid = {
		id: "notify",
		path: "/notify",
		schema: eventSchema,
		verify: hmacWebhookVerifier({ key }),
		receipts: memoryWebhookReceipts(),
		handle: () => new Response(null),
		maxBytes: 128,
	};
	expect(() => defineWebhook({ ...valid, maxBytes: -1 })).toThrow(RangeError);
	for (const field of ["receipts", "verify", "handle"]) {
		expect(() => defineWebhook({ ...valid, [field]: null })).toThrow(/handlers/);
	}
});

it("admits a delivery from a backpressured request that reuses a scratch buffer", async () => {
	const effects: number[] = [];
	const { host, fetch } = application(memoryWebhookReceipts(), (count) => {
		effects.push(count);
		return new Response("accepted");
	});
	await host.start();
	try {
		const event = '{"count":142}';
		const expected = signed(event, "stream");
		const bytes = new TextEncoder().encode(event);
		const chunk = new Uint8Array(3);
		let offset = 0;
		const body = new ReadableStream<Uint8Array>(
			{
				pull(controller) {
					if (offset >= bytes.byteLength) {
						controller.close();
						return;
					}
					const part = bytes.subarray(offset, offset + chunk.byteLength);
					chunk.set(part);
					offset += part.length;
					controller.enqueue(chunk.subarray(0, part.length));
				},
			},
			{ highWaterMark: 0 },
		);
		const init: RequestInit & { duplex: "half" } = {
			method: "POST",
			headers: expected.headers,
			body,
			duplex: "half",
		};
		const reply = await fetch(new Request(expected.url, init));
		expect(reply.status).toBe(200);
		expect(effects).toEqual([142]);
	} finally {
		await host.close();
	}
});
