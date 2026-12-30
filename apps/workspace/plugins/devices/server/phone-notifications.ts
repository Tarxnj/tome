import type { sendNotification } from "web-push";
import type { SqliteDatabase } from "@tome/kit/sqlite";
import { PushSubscriptionSchema, type DeviceSubscription } from "@tome/shared";
import { createHash } from "node:crypto";
import { Agent } from "node:https";
import { HttpError, parseSchema } from "@tome/kit/http";
import type { SecretBox } from "../../../src/security.js";

interface NotificationDelivery {
	deviceId: string;
	eventId: string;
	channelId: string;
	kind: "approval" | "failed" | "succeeded";
	attempts: number;
	subscription: string;
}

export type SendPhonePush = typeof sendNotification;

export class PhoneNotifications {
	readonly #agent = new Agent({ keepAlive: true });
	#cancelSend: (() => void) | undefined;
	#timer: ReturnType<typeof setInterval> | undefined;
	#closed = false;
	#active: Promise<void> | undefined;
	private constructor(
		readonly db: SqliteDatabase,
		readonly secrets: SecretBox,
		readonly publicKey: string,
		private readonly privateKey: string,
		private readonly contact: string,
		private readonly send: SendPhonePush,
		private readonly verify?: (id: string) => Promise<boolean>,
	) {}

	static async open(
		db: SqliteDatabase,
		secrets: SecretBox,
		contact: string,
		send?: SendPhonePush,
		verify?: (id: string) => Promise<boolean>,
	): Promise<PhoneNotifications> {
		const { generateVAPIDKeys, sendNotification } = await import("web-push");
		const keys = await db.transaction(async (tx) => {
			const existing = await tx.get<{ public_key: string; private_key: string }>(
				"SELECT public_key, private_key FROM tome_app_push_keys WHERE id=1",
			);
			if (existing) return { publicKey: existing.public_key, privateKey: secrets.decrypt(existing.private_key) };
			const fresh = generateVAPIDKeys();
			await tx.run(
				"INSERT INTO tome_app_push_keys VALUES(1, ?, ?)",
				fresh.publicKey,
				secrets.encrypt(fresh.privateKey),
			);
			return fresh;
		});
		return new PhoneNotifications(
			db,
			secrets,
			keys.publicKey,
			keys.privateKey,
			contact,
			send ?? sendNotification,
			verify,
		);
	}

	async subscribe(deviceId: string, raw: unknown): Promise<void> {
		const subscription = parseSchema(PushSubscriptionSchema, raw);
		const url = new URL(subscription.endpoint);
		const h = url.hostname.toLowerCase();
		const provider =
			h === "fcm.googleapis.com" ||
			h === "web.push.apple.com" ||
			h.endsWith(".push.apple.com") ||
			h === "push.services.mozilla.com" ||
			h.endsWith(".push.services.mozilla.com") ||
			h.endsWith(".notify.windows.com");
		if (url.protocol !== "https:" || url.username || url.password || url.port || !provider)
			throw new HttpError(400, "Unsupported browser push service.");
		await this.db.run(
			"UPDATE tome_app_devices SET subscription = ? WHERE id = ?",
			this.secrets.encrypt(JSON.stringify(subscription)),
			deviceId,
		);
	}

	async unsubscribe(deviceId: string): Promise<void> {
		await this.db.transaction(async (tx) => {
			await tx.run("UPDATE tome_app_devices SET subscription=NULL WHERE id=?", deviceId);
			await tx.run("DELETE FROM tome_app_notifications WHERE device_id=?", deviceId);
		});
	}

	start(): void {
		if (this.#timer || this.#closed) return;
		this.#timer = setInterval(() => {
			if (!this.#active)
				void this.flush().catch(() => {
					if (!this.#closed)
						process.emitWarning("Could not read or update queued notifications. Retrying in five seconds.");
				});
		}, 5000);
		this.#timer.unref();
	}

	flush(): Promise<void> {
		if (!this.#active) {
			this.#active = this.#deliver().finally(() => {
				this.#active = undefined;
			});
		}
		return this.#active;
	}

	async #send(subscription: DeviceSubscription, payload: string, topic: string) {
		// A socket can close mid-response without settling the delivery promise.
		const interrupted = Promise.withResolvers<never>();
		this.#cancelSend = () => {
			interrupted.reject(new Error("Notification delivery interrupted."));
			this.#agent.destroy();
		};
		const deadline = setTimeout(this.#cancelSend, 8000);
		try {
			await Promise.race([
				this.send(subscription, payload, {
					TTL: 86400,
					topic,
					agent: this.#agent,
					vapidDetails: { subject: this.contact, publicKey: this.publicKey, privateKey: this.privateKey },
				}),
				interrupted.promise,
			]);
		} finally {
			clearTimeout(deadline);
			this.#cancelSend = undefined;
		}
	}

	async #deliver(): Promise<void> {
		const rows = await this.db.all<NotificationDelivery>(
			`SELECT n.device_id AS deviceId, n.event_id AS eventId, n.channel_id AS channelId, n.kind, n.attempts, d.subscription
			FROM tome_app_notifications n JOIN tome_app_devices d ON d.id = n.device_id
			WHERE n.next_attempt <= ? AND d.expires > ? AND d.subscription IS NOT NULL ORDER BY n.rowid LIMIT 16`,
			Date.now(),
			Date.now(),
		);
		for (const row of rows) {
			if (this.#closed) break;
			const stillQueued = await this.db.get(
				`SELECT 1 FROM tome_app_notifications n JOIN tome_app_devices d ON d.id=n.device_id
				 WHERE n.device_id=? AND n.event_id=? AND d.subscription=? AND d.expires>?`,
				row.deviceId,
				row.eventId,
				row.subscription,
				Date.now(),
			);
			if (this.#closed) break;
			if (!stillQueued) continue;
			try {
				if (this.verify && (!(await this.verify(row.deviceId)) || this.#closed)) continue;
				const subscription: DeviceSubscription = parseSchema(
					PushSubscriptionSchema,
					JSON.parse(this.secrets.decrypt(row.subscription)),
				);
				const topic = createHash("sha256").update(row.eventId).digest("base64url").slice(0, 32);
				const title =
					row.kind === "approval"
						? "tome needs your approval"
						: row.kind === "failed"
							? "A task needs attention"
							: "Your task is ready";
				await this.#send(
					subscription,
					JSON.stringify({ title, path: `/channel/${encodeURIComponent(row.channelId)}`, tag: topic }),
					topic,
				);
				await this.db.run(
					"DELETE FROM tome_app_notifications WHERE device_id=? AND event_id=?",
					row.deviceId,
					row.eventId,
				);
			} catch (error) {
				if (this.#closed) break;
				if (
					error &&
					typeof error === "object" &&
					"statusCode" in error &&
					(error.statusCode === 404 || error.statusCode === 410)
				) {
					await this.db.transaction(async (tx) => {
						const removed = await tx.runCounted(
							"UPDATE tome_app_devices SET subscription=NULL WHERE id=? AND subscription=?",
							row.deviceId,
							row.subscription,
						);
						if (removed) await tx.run("DELETE FROM tome_app_notifications WHERE device_id=?", row.deviceId);
					});
				} else {
					await this.db.run(
						"UPDATE tome_app_notifications SET attempts=attempts+1, next_attempt=? WHERE device_id=? AND event_id=?",
						Date.now() + Math.min(3600, 10 * 2 ** row.attempts) * 1000,
						row.deviceId,
						row.eventId,
					);
				}
			}
		}
	}

	async close(): Promise<void> {
		this.#closed = true;
		clearInterval(this.#timer);
		this.#timer = undefined;
		if (this.#cancelSend) this.#cancelSend();
		else this.#agent.destroy();
		await this.#active;
	}
}
