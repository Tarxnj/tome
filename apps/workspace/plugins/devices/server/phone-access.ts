import { Type } from "typebox";
import { openLinkedDevices, type LinkedDevices } from "./linked-devices.js";
import type { MachineNetwork } from "@tome/tunnel";
import type { TunnelOptions } from "./workspace-tunnel.js";
import { randomBytes, randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { WebSocket } from "ws";
import type { SqliteDatabase, SqliteExecutor } from "@tome/kit/sqlite";
import type { DeviceSettings, PairedDevice, PairingPass } from "@tome/shared";
import { HttpError, readRequestBody, readJsonBody, sendJson } from "@tome/kit/http";
import { pairingPage } from "./pairing-page.js";
import { PhoneNotifications, type SendPhonePush } from "./phone-notifications.js";
import { PairingCodes, credentialHash, parseCookieHeader, remoteOriginAllowed } from "@tome/kit/auth/node";
import type { SecretBox } from "../../../src/security.js";

export const administrationChange = Type.Object({ administration: Type.Boolean() }, { additionalProperties: false });
export type DeviceSession = { readonly device: string; readonly administration: boolean };

export interface PhoneOptions {
	tunnel?: TunnelOptions;
	tls?: { cert: Buffer; key: Buffer };
	sharing?: boolean;
	remoteTasks?: boolean;
	origin: string;
	port?: number;
	pushContact?: string;
}
export const deviceCookieName = "__Host-tome_app_device";
export const deviceCookie = (token: string, seconds = year) =>
	`${deviceCookieName}=${token}; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=${seconds}`;
const pairing = (db: SqliteDatabase, link = false) =>
	new PairingCodes(db, { table: "tome_app_pairing", lifetimeMs: (link ? 10 : 5) * 60_000 });
const year = 365 * 86400;
const confirmationMs = 5 * 60_000;
const activeDevice = "expires > ? AND (pending_until IS NULL OR pending_until > ?)";

export async function deviceSettings(
	db: SqliteDatabase,
	origin: string | null,
	tunnel?: DeviceSettings["tunnel"],
): Promise<DeviceSettings> {
	const pending = await pairing(db).pending();
	return {
		origin,
		...(tunnel ? { tunnel, relayConnected: tunnel.status === "connected" } : {}),
		pairingExpiresAt: pending ? new Date(pending).toISOString() : null,
		devices: await activeDevices(db),
	};
}

export async function activeDevices(db: SqliteDatabase, owner?: string): Promise<PairedDevice[]> {
	const now = Date.now();
	const rows = await db.all<
		Omit<PairedDevice, "notifications" | "pending" | "administration"> & {
			notifications: number;
			pending: number;
			administration: number;
		}
	>(
		`SELECT id,CASE WHEN owner_id IS NOT NULL AND ? IS NULL THEN
			(SELECT name FROM tome_app_workspace_owners WHERE id=owner_id) || ' · ' || name ELSE name END AS name,
			administration,created_at AS createdAt,subscription IS NOT NULL AS notifications, pending_until IS NOT NULL AS pending
		FROM tome_app_devices WHERE ${activeDevice} AND (? IS NULL OR owner_id=?) ORDER BY created_at,rowid`,
		owner ?? null,
		now,
		now,
		owner ?? null,
		owner ?? null,
	);
	return rows.map((row) => ({
		...row,
		notifications: Boolean(row.notifications),
		administration: row.administration === 1,
		pending: Boolean(row.pending),
	}));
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

export async function changeAdministration(db: SqliteDatabase, id: string, enabled: boolean) {
	const changed = await db.get<{ id: string }>(
		"UPDATE tome_app_devices SET administration=? WHERE id=? AND expires>? AND pending_until IS NULL RETURNING id",
		Number(enabled),
		id,
		Date.now(),
	);
	if (!changed) throw new HttpError(409, "Choose a confirmed phone and try again.");
}

export async function forgetDevice(db: SqliteDatabase, id: string): Promise<void> {
	await db.run("DELETE FROM tome_app_devices WHERE id=?", id);
}

function disconnect(sockets: Map<string, Set<WebSocket>>, id: string) {
	for (const ws of sockets.get(id) ?? []) ws.terminate();
	sockets.delete(id);
}
async function addDevice(tx: SqliteExecutor, name: string, hash: string, owner?: string) {
	const now = Date.now();
	await tx.run(
		"INSERT INTO tome_app_devices(id,name,session_hash,expires,created_at,pending_until,owner_id) VALUES (?,?,?,?,?,?,?)",
		randomUUID(),
		name,
		hash,
		now + year * 1000,
		new Date(now).toISOString(),
		now + confirmationMs,
		owner ?? null,
	);
}

export async function sharedOwnerCookie(tx: SqliteExecutor, owner: string, label: string) {
	const token = randomBytes(32).toString("base64url");
	await addDevice(tx, label, credentialHash(token), owner);
	return deviceCookie(token);
}

export class PhoneAccess {
	readonly #sockets: Map<string, Set<WebSocket>>;
	readonly #objectAccess = new WeakMap<WebSocket, boolean>();
	private constructor(
		readonly db: SqliteDatabase,
		readonly origin: string,
		readonly notifications: PhoneNotifications,
		readonly linked: LinkedDevices | undefined,
		sockets: Map<string, Set<WebSocket>>,
		readonly account?: { route: string; name: string; proof: string },
	) {
		this.#sockets = sockets;
	}

	static async open(
		db: SqliteDatabase,
		secrets: SecretBox,
		options: PhoneOptions,
		send?: SendPhonePush,
		account?: { route: string; name: string; proof: string },
		network?: () => MachineNetwork | undefined,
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
		if (account)
			await db.transaction(async (tx) => {
				const current = await tx.get<{ route: string }>("SELECT route FROM tome_app_owner_epoch WHERE id=1");
				if (current?.route !== account.route) {
					await tx.run("DELETE FROM tome_app_devices");
					await tx.run("INSERT OR REPLACE INTO tome_app_owner_epoch(id,route) VALUES(1,?)", account.route);
				}
			});
		await db.run("DELETE FROM tome_app_devices WHERE expires <= ? OR pending_until <= ?", now, now);
		const connections = new Map<string, Set<WebSocket>>();
		const linked = await openLinkedDevices(db, network, (id) => disconnect(connections, id));
		return new PhoneAccess(
			db,
			url.origin,
			await PhoneNotifications.open(db, secrets, contact, send, linked?.verify),
			linked,
			connections,
			account,
		);
	}

	originAllowed(req: IncomingMessage): boolean {
		return (
			(!this.account || req.headers["x-tome-owner-proxy"] === this.account.proof) &&
			remoteOriginAllowed(req, this.origin)
		);
	}

	async identify(req: IncomingMessage, signingOut = false): Promise<DeviceSession | undefined> {
		const token = parseCookieHeader(req.headers.cookie)[deviceCookieName];
		if (!token || !this.acceptsToken(token)) return;
		const row = await this.db.get<{ id: string; pending_until: number | null; administration: number }>(
			"SELECT id,pending_until,administration FROM tome_app_devices WHERE session_hash=? AND expires>?",
			credentialHash(token),
			Date.now(),
		);
		if (!row) return;
		if (row.pending_until === null) {
			if (!this.linked || signingOut) return { device: row.id, administration: row.administration === 1 };
			if (!(await this.linked.verify(row.id))) return;
			const fresh = await this.db.get<{ administration: number }>(
				"SELECT administration FROM tome_app_devices WHERE id=? AND expires>? AND pending_until IS NULL",
				row.id,
				Date.now(),
			);
			return fresh ? { device: row.id, administration: fresh.administration === 1 } : undefined;
		}
		const now = Date.now();
		const confirmed = await this.db.get<{ administration: number }>(
			`UPDATE tome_app_devices SET pending_until=NULL WHERE id=? AND ${activeDevice} RETURNING administration`,
			row.id,
			now,
			now,
		);
		return confirmed ? { device: row.id, administration: confirmed.administration === 1 } : undefined;
	}

	private acceptsToken(token: string) {
		if (!this.account) return /^[A-Za-z0-9_-]{43}$/.test(token);
		const prefix = `${this.account.route}.`;
		return token.startsWith(prefix) && /^[A-Za-z0-9_-]{43}$/.test(token.slice(prefix.length));
	}

	async signInOwner(name: string) {
		if (!this.account) throw new Error("No attached owner.");
		const token = `${this.account.route}.${randomBytes(32).toString("base64url")}`;
		await this.db.transaction((tx) => addDevice(tx, name, credentialHash(token)));
		return deviceCookie(token);
	}

	async issuePass(link: boolean): Promise<PairingPass> {
		const { code, expires } = await pairing(this.db, link).issue(link ? "token" : "digits");
		const expiresAt = new Date(expires).toISOString();
		return link ? { link: `${this.origin}/pair-device#${code}`, expiresAt } : { code, expiresAt };
	}

	async #pair(code: string, name: string): Promise<string | undefined> {
		return pairing(this.db).redeem(code, (tx, hash) => addDevice(tx, name, hash));
	}

	async revoke(id: string): Promise<void> {
		if (this.linked) {
			await this.linked.revoke(id);
			return;
		}
		await forgetDevice(this.db, id);
		disconnect(this.#sockets, id);
	}

	updateObjects(id: string, administration: boolean) {
		for (const socket of this.#sockets.get(id) ?? []) {
			const current = this.#objectAccess.get(socket);
			if (current !== undefined && current !== administration) socket.terminate();
		}
	}

	track(socket: WebSocket, id: string, administration?: boolean): void {
		if (administration !== undefined) this.#objectAccess.set(socket, administration);
		const sockets = this.#sockets.get(id) ?? new Set();
		this.#sockets.set(id, sockets);
		sockets.add(socket);
		let timer: NodeJS.Timeout | undefined;
		socket.once("close", () => {
			clearTimeout(timer);
			sockets.delete(socket);
			if (!sockets.size && this.#sockets.get(id) === sockets) this.#sockets.delete(id);
		});
		void this.db
			.get<{ expires: number; administration: number }>(
				"SELECT expires,administration FROM tome_app_devices WHERE id=?",
				id,
			)
			.then(
				(row) => {
					if (!row || (administration !== undefined && administration !== (row.administration === 1)))
						return socket.terminate();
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

	async authorize(
		req: IncomingMessage,
		res: ServerResponse,
		path: string,
		offerLogin = false,
	): Promise<DeviceSession | undefined> {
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
		const session = await this.identify(req, path === "/api/device-session" && req.method === "DELETE");
		if (path === "/pair" && req.method === "POST" && !this.account) {
			const form = new URLSearchParams((await readRequestBody(req, 1024)).toString("utf8"));
			if (session) {
				res.writeHead(303, { location: "/", "cache-control": "no-store" });
				res.end();
				return;
			}
			const link = form.get("token");
			const code = form.get("code") ?? "";
			const name = (form.get("name") ?? "").trim();
			const pass =
				link === null
					? /^\d{8}$/.test(code)
						? code
						: undefined
					: offerLogin && !code && /^[\w-]{43}$/.test(link)
						? link
						: undefined;
			const token =
				pass && name && name.length <= 60 && !/[\p{Cc}\p{Cf}]/u.test(name)
					? await this.#pair(pass, name)
					: undefined;
			if (!token) {
				pairingPage(res, link === null ? "retry" : "link-retry", offerLogin);
				return;
			}
			res.writeHead(303, {
				location: "/",
				"cache-control": "no-store",
				"set-cookie": deviceCookie(token),
			});
			res.end();
			return;
		}
		if (!session) {
			if (parseCookieHeader(req.headers.cookie)[deviceCookieName]) {
				res.setHeader("set-cookie", deviceCookie("", 0));
				res.setHeader("clear-site-data", '"storage"');
			}
			if (req.method === "GET" && !path.startsWith("/api/") && !path.startsWith("/ws/"))
				pairingPage(res, "pair", offerLogin || !!this.account);
			else
				sendJson(
					res,
					401,
					{ error: "Open Settings → Devices on the host to pair this device." },
					{ "www-authenticate": "TomeDevice" },
				);
			return;
		}
		const id = session.device;
		if (path === "/api/device-session") {
			if (req.method === "HEAD") {
				res.writeHead(200, { "cache-control": "no-store", "x-tome-device": "paired" });
				res.end();
			} else if (req.method === "GET") {
				const state = await this.db.get<{ subscribed: number; owner: string | null }>(
					"SELECT d.subscription IS NOT NULL AS subscribed,o.name AS owner FROM tome_app_devices d LEFT JOIN tome_app_workspace_owners o ON o.id=d.owner_id WHERE d.id=?",
					id,
				);
				sendJson(res, 200, {
					publicKey: this.notifications.publicKey,
					subscribed: Boolean(state?.subscribed),
					...((this.account || state?.owner) && { owner: this.account?.name ?? state?.owner }),
				});
			} else if (req.method === "DELETE") {
				await this.revoke(id);
				sendJson(res, 200, { ok: true }, { "set-cookie": deviceCookie("", 0), "clear-site-data": '"storage"' });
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
		return session;
	}

	async close(): Promise<void> {
		for (const sockets of this.#sockets.values()) for (const ws of sockets) ws.terminate();
		this.#sockets.clear();
		await Promise.all([this.notifications.close(), this.linked?.close()]);
	}
}
