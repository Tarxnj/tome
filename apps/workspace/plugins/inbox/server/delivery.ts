import { cancelStream } from "@tome/ai/utils/abort";
import { createHmac, createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { Type } from "typebox";
import { readSchema } from "@tome/shared";

export function destinations(file = process.env.TOME_OUTBOX_FILE) {
	const targets = new Map<string, { url: string; secret: string; fingerprint: string }>();
	if (!file) return targets;
	if (!isAbsolute(file) || (process.platform !== "win32" && statSync(file).mode & 0o077))
		throw new Error("Use an absolute path to a private outbox file.");
	const entries = readSchema(
		Type.Array(
			Type.Object(
				{
					channel: Type.String({ minLength: 1 }),
					url: Type.String(),
					secret: Type.String({ minLength: 32 }),
				},
				{ additionalProperties: false },
			),
		),
		JSON.parse(readFileSync(file, "utf8")),
	);
	for (const { channel, url, secret } of entries) {
		const dest = new URL(url);
		const local = dest.protocol === "http:" && ["127.0.0.1", "[::1]"].includes(dest.hostname);
		if ((dest.protocol !== "https:" && !local) || dest.username || dest.password || dest.hash || targets.has(channel))
			throw new Error("Choose one HTTPS or loopback destination per conversation.");
		const fingerprint = createHash("sha256")
			.update(JSON.stringify([channel, url, secret]))
			.digest("hex");
		targets.set(channel, { url, secret, fingerprint });
	}
	return targets;
}

export async function deliver(
	targets: ReturnType<typeof destinations>,
	item: {
		id: string;
		channel: string;
		key: string;
		result: string | null;
		target: string | null;
	},
	signal: AbortSignal,
) {
	const target = targets.get(item.channel);
	if (!target || target.fingerprint !== item.target) throw new Error("Destination changed.");
	const body = JSON.stringify({ id: item.id, channel: item.channel, deliveryId: item.key, result: item.result });
	const response = await fetch(target.url, {
		method: "POST",
		body,
		redirect: "error",
		signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
		headers: {
			"Content-Type": "application/json",
			"Idempotency-Key": item.key,
			"x-tome-signature": createHmac("sha256", target.secret).update(body).digest("hex"),
		},
	});
	cancelStream(response.body);
	if (!response.ok) throw new Error("Delivery not acknowledged.");
}
