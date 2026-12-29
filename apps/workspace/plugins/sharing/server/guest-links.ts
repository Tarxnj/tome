import { createServer, type Server } from "node:http";
import { once } from "node:events";
import type { SqliteDatabase } from "@tome/kit/sqlite";
import { HttpError, sendJson, type ApiRequest } from "@tome/kit/http";
import { temporaryTunnel } from "../../devices/server/phone-tunnel.js";

type GuestTunnel = Awaited<ReturnType<typeof temporaryTunnel>>;

export class GuestLinks {
	#server: Server | undefined;
	#tunnel: GuestTunnel | undefined;
	#starting: Promise<void> | undefined;
	#stopping: Promise<void> | undefined;
	#members = new Set<string>();
	constructor(
		private readonly db: SqliteDatabase,
		private readonly serve: (request: ApiRequest, origin: string) => Promise<boolean>,
		private readonly disconnected: () => void,
	) {}

	get origin() {
		return this.#tunnel?.active() ? this.#tunnel.origin : undefined;
	}

	owns(path: string) {
		const id = /^\/(?:api\/)?share\/([a-f0-9-]{36})(?:\/|$)/.exec(path)?.[1];
		return id !== undefined && this.#members.has(id);
	}

	invite(origin: string, id: string) {
		if (!origin || origin !== this.origin)
			throw new HttpError(409, "Temporary sharing ended. Start it again in Devices.");
		this.#members.add(id);
	}

	async revokeTemporaryMembers() {
		await this.db.transaction(async (tx) => {
			await tx.run(
				"UPDATE tome_app_invitation_tokens SET revoked=1 WHERE id IN (SELECT id FROM tome_app_invitations WHERE temporary)",
			);
			await tx.run("DELETE FROM tome_app_members WHERE id IN (SELECT member FROM tome_app_temporary_members)");
		});
	}

	async start() {
		if (this.#starting || this.#stopping || this.#server)
			throw new HttpError(409, "Temporary sharing is already starting or active.");
		this.#starting = this.#open();
		try {
			await this.#starting;
		} finally {
			this.#starting = undefined;
		}
	}

	async #open() {
		if (this.#members.size) await this.#stop();
		const server = createServer((req, res) => {
			const origin = this.origin;
			const url = URL.parse(req.url ?? "/", origin);
			if (
				!origin ||
				!url ||
				url.origin !== origin ||
				(!url.pathname.startsWith("/assets/") && !this.owns(url.pathname))
			) {
				sendJson(res, 404, { error: "Guest link unavailable." });
				return;
			}
			void this.serve({ req, res, url, method: req.method ?? "GET" }, origin)
				.then((handled) => {
					if (!handled) sendJson(res, 404, { error: "Guest link unavailable." });
				})
				.catch((e: unknown) => {
					if (!res.headersSent)
						sendJson(res, e instanceof HttpError ? e.status : 500, {
							error: e instanceof HttpError ? e.message : "Guest request failed.",
						});
				});
		});
		this.#server = server;
		try {
			server.listen(0, "127.0.0.1");
			await once(server, "listening");
			const address = server.address();
			if (!address || typeof address === "string") throw new Error("No listener");
			const tunnel = await temporaryTunnel(address.port);
			this.#tunnel = tunnel;
			void tunnel.exited
				.then(() => {
					if (this.#tunnel === tunnel) return this.#stop().finally(this.disconnected);
					return undefined;
				})
				.catch(() => process.emitWarning("Guest link cleanup failed. Check invitations before sharing again."));
		} catch {
			await this.#stop();
			throw new HttpError(503, "Could not start guest links. Check cloudflared on this computer and try again.");
		}
	}

	async close() {
		if (this.#starting) await Promise.allSettled([this.#starting]);
		await this.#stop();
	}
	#stop() {
		this.#stopping ??= this.#disconnect().finally(() => {
			this.#stopping = undefined;
		});
		return this.#stopping;
	}
	async #disconnect() {
		const server = this.#server;
		const tunnel = this.#tunnel;
		this.#tunnel = undefined;

		server?.close();
		server?.closeAllConnections();
		try {
			if (this.#members.size) await this.revokeTemporaryMembers();
			this.#members.clear();
		} finally {
			this.#server = undefined;
			await tunnel?.close();
		}
	}
}
