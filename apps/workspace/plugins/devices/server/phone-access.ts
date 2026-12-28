import type { TunnelOptions } from "./workspace-tunnel.js";
import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { WebSocket } from "ws";
import type { SqliteDatabase } from "@tome/spine/sqlite";
import type { DeviceSettings, PairedDevice, PairingCode } from "@tome/shared";
import { HttpError, readRequestBody, readJsonBody, sendJson } from "@tome/spine/http";
import { pairingPage } from "./pairing-page.js";
import { PhoneNotifications, type SendPhonePush } from "./phone-notifications.js";
import { PairingCodes, credentialHash, parseCookieHeader, remoteOriginAllowed } from "@tome/spine/auth/node";
import type { SecretBox } from "../../../src/security.js";

export interface PhoneOptions {
	tunnel?: TunnelOptions;
	tls?: { cert: Buffer; key: Buffer };
	sharing?: boolean;
	remoteTasks?: boolean;
	origin: string;
	port?: number;
	pushContact?: string;
}
const cookieName = "__Host-tome_app_device";
const pairing = (db: SqliteDatabase) => new PairingCodes(db, { table: "tome_app_pairing" });
const year = 365 * 86400;
const confirmationMs = 5 * 60_000;
const activeDevice = "expires > ? AND (pending_until IS NULL OR pending_until > ?)";

export async function deviceSettings(
	db: SqliteDatabase,
	origin: string | null,
	tunnel?: DeviceSettings["tunnel"],
): Promise<DeviceSettings> {
	const pending = await pairing(db).pending();
	const now = Date.now();
	const rows = await db.all<
		Omit<PairedDevice, "notifications" | "pending"> & { notifications: number; pending: number }
	>(
		`SELECT id,name,created_at AS createdAt,subscription IS NOT NULL AS notifications, pending_until IS NOT NULL AS pending
		FROM tome_app_devices WHERE ${activeDevice} ORDER BY created_at`,
		now,
		now,
	);
	return {
		origin,
		...(tunnel ? { tunnel, relayConnected: tunnel.status === "connected" } : {}),
		pairingExpiresAt: pending ? new Date(pending).toISOString() : null,
		devices: rows.map((row) => ({
			...row,
			notifications: Boolean(row.notifications),
			pending: Boolean(row.pending),
		})),
	};
}

export async function cancelPairing(db: SqliteDatabase, expiresAt: string | null): Promise<void> {
	const expires = Date.parse(expiresAt ?? "");
	if (!Number.isFinite(expires)) throw new HttpError(400, "Specify the pairing code expiry.");
	await pairing(db).cancel(expires);
}

export async function clearPairing(db: SqliteDatabase): Promise<void> {
	try {
		await db.run("DELETE FROM tome_app_pairing WHERE id=1");
	} catch {
		throw new Error("Could not clear the previous pairing code. Check the host data folder and try again.");
	}
}

export async function forgetDevice(db: SqliteDatabase, id: string): Promise<void> {
	await db.run("DELETE FROM tome_app_devices WHERE id=?", id);
}

export class PhoneAccess {
	readonly #sockets = new Map<string, Set<WebSocket>>();
	private constructor(
		readonly db: SqliteDatabase,
		readonly origin: string,
		readonly notifications: PhoneNotifications,
	) {}

	static async open(
		db: SqliteDatabase,
		secrets: SecretBox,
		options: PhoneOptions,
		send?: SendPhonePush,
	): Promise<PhoneAccess> {
		const url = new URL(options.origin);
		if (url.protocol !== "https:" || url.origin !== options.origin.replace(/\/$/, "") || url.username || url.password)
			throw new Error("Set TOME_PHONE_ORIGIN to your HTTPS origin, without a path.");
		const contact = options.pushContact ?? url.origin;
		if (
			!(URL.canParse(contact) && new URL(contact).protocol === "https:") &&
			!/^mailto:[^\s@]+@[^\s@]+$/.test(contact)
		)
			throw new Error("Use an HTTPS address or mailto address for TOME_PUSH_CONTACT.");
		const now = Date.now();
		await db.run("DELETE FROM tome_app_devices WHERE expires <= ? OR pending_until <= ?", now, now);
		return new PhoneAccess(db, url.origin, await PhoneNotifications.open(db, secrets, contact, send));
	}

	originAllowed(req: IncomingMessage): boolean {
		return remoteOriginAllowed(req, this.origin);
	}

	async identify(req: IncomingMessage): Promise<string | undefined> {
		const token = parseCookieHeader(req.headers.cookie)[cookieName];
		if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return;
		const row = await this.db.get<{ id: string; pending_until: number | null }>(
			"SELECT id,pending_until FROM tome_app_devices WHERE session_hash=? AND expires>?",
			credentialHash(token),
			Date.now(),
		);
		if (!row || row.pending_until === null) return row?.id;
		const now = Date.now();
		return (
			await this.db.get<{ id: string }>(
				`UPDATE tome_app_devices SET pending_until=NULL WHERE id=? AND ${activeDevice} RETURNING id`,
				row.id,
				now,
				now,
			)
		)?.id;
	}

	async issueCode(): Promise<PairingCode> {
		const { code, expires } = await pairing(this.db).issue();
		return { code, expiresAt: new Date(expires).toISOString() };
	}

	async #pair(code: string, name: string): Promise<string | undefined> {
		return pairing(this.db).redeem(code, async (tx, sessionHash) => {
			const now = Date.now();
			await tx.run(
				"INSERT INTO tome_app_devices(id,name,session_hash,expires,created_at,pending_until) VALUES (?,?,?,?,?,?)",
				randomUUID(),
				name,
				sessionHash,
				now + year * 1000,
				new Date(now).toISOString(),
				now + confirmationMs,
			);
		});
	}

	async revoke(id: string): Promise<void> {
		await forgetDevice(this.db, id);
		for (const ws of this.#sockets.get(id) ?? []) ws.terminate();
		this.#sockets.delete(id);
	}

	track(socket: WebSocket, id: string): void {
		const sockets = this.#sockets.get(id) ?? new Set();
		this.#sockets.set(id, sockets);
		sockets.add(socket);
		let timer: NodeJS.Timeout | undefined;
		socket.once("close", () => {
			clearTimeout(timer);
			sockets.delete(socket);
			if (!sockets.size && this.#sockets.get(id) === sockets) this.#sockets.delete(id);
		});
		void this.db.get<{ expires: number }>("SELECT expires FROM tome_app_devices WHERE id=?", id).then(
			(row) => {
				if (!row) return socket.terminate();
				const expire = () => {
					if (!sockets.has(socket)) return;
					const remaining = row.expires - Date.now();
					if (remaining <= 0) return socket.terminate();
					timer = setTimeout(expire, Math.min(remaining, 2_147_483_647)).unref();
				};
				expire();
			},
			() => socket.terminate(),
		);
	}

	async authorize(req: IncomingMessage, res: ServerResponse, path: string): Promise<string | undefined> {
		// An identity provider may redirect here without the Strict session cookie.
		if (
			path === "/" &&
			req.method === "GET" &&
			req.headers["sec-fetch-site"] === "cross-site" &&
			req.headers["sec-fetch-mode"] === "navigate" &&
			req.headers["sec-fetch-dest"] === "document"
		) {
			pairingPage(res, "continue");
			return;
		}
		if (!this.originAllowed(req)) throw new HttpError(403, "This request came from another origin.");
		const id = await this.identify(req);
		if (path === "/pair" && req.method === "POST") {
			const form = new URLSearchParams((await readRequestBody(req, 1024)).toString("utf8"));
			if (id) {
				res.writeHead(303, { location: "/", "cache-control": "no-store" });
				res.end();
				return;
			}
			const code = form.get("code") ?? "";
			const name = (form.get("name") ?? "").trim();
			const token = name && name.length <= 60 && /^\d{8}$/.test(code) ? await this.#pair(code, name) : undefined;
			if (!token) {
				pairingPage(res, "retry");
				return;
			}
			res.writeHead(303, {
				location: "/",
				"cache-control": "no-store",
				"set-cookie": `${cookieName}=${token}; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=${year}`,
			});
			res.end();
			return;
		}
		if (!id) {
			if (req.method === "GET" && !path.startsWith("/api/") && !path.startsWith("/ws/")) pairingPage(res);
			else
				sendJson(
					res,
					401,
					{ error: "Open Settings → Devices on the host to pair this device." },
					{ "www-authenticate": "TomeDevice" },
				);
			return;
		}
		if (path === "/api/device-session") {
			if (req.method === "GET") {
				const state = await this.db.get<{ subscribed: number }>(
					"SELECT subscription IS NOT NULL AS subscribed FROM tome_app_devices WHERE id=?",
					id,
				);
				sendJson(res, 200, { publicKey: this.notifications.publicKey, subscribed: Boolean(state?.subscribed) });
			} else if (req.method === "DELETE") {
				await this.revoke(id);
				sendJson(
					res,
					200,
					{ ok: true },
					{ "set-cookie": `${cookieName}=; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` },
				);
			} else throw new HttpError(405, "Unsupported device operation.");
			return;
		}
		if (path === "/api/device-session/notifications") {
			if (req.method === "POST") await this.notifications.subscribe(id, await readJsonBody(req));
			else if (req.method === "DELETE") await this.notifications.unsubscribe(id);
			else throw new HttpError(405, "Unsupported notification operation.");
			sendJson(res, 200, { ok: true });
			return;
		}
		if (path.startsWith("/api/devices") || path === "/api/session")
			throw new HttpError(403, "Manage pairing in Settings → Devices on the host.");
		return id;
	}

	async close(): Promise<void> {
		for (const sockets of this.#sockets.values()) for (const ws of sockets) ws.terminate();
		this.#sockets.clear();
		await this.notifications.close();
	}
}
