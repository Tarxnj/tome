import { readBytes } from "./fetch-body.ts";
import type { Static, TSchema } from "typebox";
import { parseJson } from "../json.ts";
import type { SqliteDatabase } from "../sqlite/database.ts";
import { readJsonSchema } from "../transport/schema.ts";
import { HttpError } from "./resource.ts";
import type { HttpAnswer, HttpCall, HttpRoute } from "./plugins.ts";

export interface WebhookAdmission {
	readonly delivery: string;
	/** The last instant when the verified signature can be admitted. */
	readonly expiresAt: number;
}
export type WebhookVerifier = (request: Request, bytes: Uint8Array) => HttpAnswer<WebhookAdmission | undefined>;
export interface WebhookReceipts {
	/** Atomically reserve a delivery until its signature expires. False means it was already reserved. */
	claim(key: string, expiresAt: number): Promise<boolean>;
}
export interface WebhookOptions<S extends TSchema> {
	readonly id: string;
	readonly path: string;
	readonly schema: S;
	readonly maxBytes: number;
	readonly verify: WebhookVerifier;
	readonly receipts: WebhookReceipts;
	handle(call: HttpCall & { readonly event: Static<S>; readonly delivery: string }): HttpAnswer<Response>;
}

function admission(key: string, expiresAt: number, now: number) {
	if (
		typeof key !== "string" ||
		!key.length ||
		key.length > 4096 ||
		!Number.isSafeInteger(expiresAt) ||
		expiresAt < now
	)
		throw new HttpError(401, "Expired or invalid webhook admission.");
}

/** A bounded process-local inbox. Use durable receipts when deliveries must survive restart. */
export function memoryWebhookReceipts(
	options: { readonly limit?: number; readonly now?: () => number } = {},
): WebhookReceipts {
	const limit = options.limit ?? 10_000;
	const now = options.now ?? Date.now;
	if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("Invalid webhook inbox limit.");
	const deliveries = new Map<string, number>();
	return {
		async claim(key, expiresAt) {
			const clock = now();
			admission(key, expiresAt, clock);
			for (const [id, expiry] of deliveries) if (expiry < clock) deliveries.delete(id);
			if (deliveries.has(key)) return false;
			if (deliveries.size >= limit) throw new HttpError(503, "Webhook inbox is full.");
			deliveries.set(key, expiresAt);
			return true;
		},
	};
}

/** Reserve deliveries in one SQLite transaction so concurrent listeners and restarts share an inbox. */
export async function openWebhookReceipts(db: SqliteDatabase, namespace: string): Promise<WebhookReceipts> {
	if (typeof namespace !== "string" || !namespace.trim() || namespace.length > 128 || namespace.includes("\0"))
		throw new TypeError("Invalid webhook inbox namespace.");
	await db.exec(
		"CREATE TABLE IF NOT EXISTS tome_kit_webhook_receipts (namespace TEXT NOT NULL, id TEXT NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(namespace,id)) STRICT",
	);
	await db.exec("CREATE INDEX IF NOT EXISTS tome_kit_webhook_age ON tome_kit_webhook_receipts(namespace,expires)");
	return {
		claim(key, expiresAt) {
			return db.transaction(async (sql) => {
				const now = Date.now();
				admission(key, expiresAt, now);
				await sql.run("DELETE FROM tome_kit_webhook_receipts WHERE namespace=? AND expires<?", namespace, now);
				return (
					(await sql.runCounted(
						"INSERT INTO tome_kit_webhook_receipts VALUES (?,?,?) ON CONFLICT(namespace,id) DO NOTHING",
						namespace,
						key,
						expiresAt,
					)) === 1
				);
			});
		},
	};
}

/** Admit a signed, schema-checked JSON event once before invoking its destination. Failures stay reserved. */
export function defineWebhook<S extends TSchema>(
	options: WebhookOptions<S>,
): Extract<HttpRoute<unknown>, { access: "public" }> {
	if (!Number.isSafeInteger(options.maxBytes) || options.maxBytes < 0)
		throw new RangeError("Invalid webhook body limit.");
	if (
		typeof options.verify !== "function" ||
		typeof options.receipts?.claim !== "function" ||
		typeof options.handle !== "function"
	)
		throw new TypeError("Invalid webhook handlers.");
	const { maxBytes, verify, receipts, schema, handle } = options;
	return {
		id: options.id,
		path: options.path,
		method: "POST",
		access: "public",
		async handle(call) {
			const bytes = await readBytes(call.request, maxBytes);
			const verified = await verify(call.request, bytes);
			if (
				!verified ||
				typeof verified.delivery !== "string" ||
				!verified.delivery.trim() ||
				verified.delivery.includes("\0") ||
				verified.delivery.length > 512
			)
				throw new HttpError(401, "Webhook verification failed.");
			admission(verified.delivery, verified.expiresAt, Date.now());
			call.request.signal.throwIfAborted();
			let event: Static<S>;
			try {
				event = readJsonSchema(schema, parseJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
			} catch {
				throw new HttpError(400, "Invalid webhook event.");
			}
			const key = JSON.stringify([call.plugin, call.route, verified.delivery]);
			if (!(await receipts.claim(key, verified.expiresAt)))
				throw new HttpError(409, "Webhook delivery already admitted.");
			call.request.signal.throwIfAborted();
			return handle({ ...call, event, delivery: verified.delivery });
		},
	};
}

/** Verify HMAC-SHA256 over UTF-8 `timestamp.delivery.` followed by the exact request body.
 * Headers contain millisecond Unix time, a delivery ID and a lowercase hexadecimal signature. */
export function hmacWebhookVerifier(options: {
	readonly key: Uint8Array;
	readonly maxAgeMs?: number;
	readonly timestampHeader?: string;
	readonly deliveryHeader?: string;
	readonly signatureHeader?: string;
	readonly now?: () => number;
}): WebhookVerifier {
	const maxAgeMs = options.maxAgeMs ?? 5 * 60_000;
	if (!(options.key instanceof Uint8Array) || options.key.byteLength < 32)
		throw new TypeError("Use a webhook key of at least 32 bytes.");
	if (!Number.isSafeInteger(maxAgeMs) || maxAgeMs < 1) throw new RangeError("Invalid webhook signature lifetime.");
	const key = crypto.subtle.importKey("raw", Uint8Array.from(options.key), { name: "HMAC", hash: "SHA-256" }, false, [
		"verify",
	]);
	const timestampHeader = options.timestampHeader ?? "x-tome-timestamp";
	const deliveryHeader = options.deliveryHeader ?? "x-tome-delivery";
	const signatureHeader = options.signatureHeader ?? "x-tome-signature";
	for (const name of [timestampHeader, deliveryHeader, signatureHeader])
		if (!/^[a-zA-Z0-9-]+$/.test(name)) throw new TypeError("Invalid webhook header name.");
	if (new Set([timestampHeader, deliveryHeader, signatureHeader].map((name) => name.toLowerCase())).size !== 3)
		throw new TypeError("Webhook header names must differ.");
	const now = options.now ?? Date.now;
	return async (request, bytes) => {
		const timestamp = request.headers.get(timestampHeader);
		const delivery = request.headers.get(deliveryHeader);
		const signature = request.headers.get(signatureHeader);
		if (
			!timestamp ||
			!delivery ||
			!signature ||
			!/^[1-9][0-9]{0,15}$/.test(timestamp) ||
			!/^[a-f0-9]{64}$/.test(signature) ||
			delivery.length > 512 ||
			/[^!-~]/.test(delivery)
		)
			return;
		const time = Number(timestamp);
		const expiresAt = time + maxAgeMs;
		if (!Number.isSafeInteger(time) || !Number.isSafeInteger(expiresAt) || Math.abs(now() - time) > maxAgeMs) return;
		const prefix = new TextEncoder().encode(`${timestamp}.${delivery}.`);
		const signed = new Uint8Array(prefix.length + bytes.length);
		signed.set(prefix);
		signed.set(bytes, prefix.length);
		const raw = Uint8Array.from({ length: signature.length / 2 }, (_, index) =>
			Number.parseInt(signature.slice(index * 2, index * 2 + 2), 16),
		);
		if (!(await crypto.subtle.verify("HMAC", await key, raw, signed))) return;
		return { delivery, expiresAt };
	};
}
