import { randomBytes, randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { SqliteDatabase } from "@tome/kit/sqlite";
import { parseCookieHeader, credentialHash } from "@tome/kit/auth/node";
import { HttpError, parseSchema, readRequestBody, readJsonBody, sendJson, type ApiRequest } from "@tome/kit/http";
import { Type } from "typebox";
import type { WorkspaceOwners as OwnerList } from "@tome/shared";
import { OwnerProcess, type OwnerOptions, type OwnerAccount } from "./owner-process.js";
import { activeDevices, deviceCookieName, deviceCookie, sharedOwnerCookie, type PhoneAccess } from "./phone-access.js";
import { pairingPage } from "./pairing-page.js";
import { serveOwner, type OwnerTarget } from "./owner-transport.js";

const strict = { additionalProperties: false };
const name = Type.String({ trim: true, minLength: 1, maxLength: 60, pattern: "^[^\\p{Cc}\\p{Cf}]+$" });
const confirmation = { trusted: Type.Literal(true), workspace: Type.Optional(Type.Enum(["separate", "shared"])) };
const createOwner = Type.Object({ name, ...confirmation }, strict);
const rotateKey = Type.Object(confirmation, strict);
const missing = () => new HttpError(404, "Owner unavailable.");
const disabled = () => new HttpError(401, "Sign in again to continue.");
const inactive = () => new HttpError(503, "The personal workspace is unavailable.");
type Workspace = OwnerList["owners"][number]["workspace"];
type Row = OwnerAccount & { last_origin: string | null; workspace: Workspace };
const row = "SELECT id,name,route,last_origin,workspace FROM tome_app_workspace_owners WHERE route IS NOT NULL";

export class WorkspaceOwners {
	readonly #workers = new Map<string, OwnerProcess>();
	#closed = false;
	constructor(
		readonly db: SqliteDatabase,
		readonly dataDir: string,
		readonly phone: () => PhoneAccess | undefined,
		readonly options: OwnerOptions,
	) {}

	async restore() {
		const accounts = await this.db.all<Row & { last_origin: string }>(
			`${row} AND last_origin IS NOT NULL AND workspace='separate'`,
		);
		for (const account of accounts) {
			if (this.#closed) return;
			await this.#open(account, account.last_origin).catch((error: unknown) => {
				if (this.#closed || (error instanceof HttpError && error.status === 401)) return;
				process.emitWarning("Could not reopen a personal workspace. Sign in to retry.");
			});
		}
	}

	async #open(account: Row, origin: string, signingIn = false): Promise<OwnerProcess> {
		if (this.#closed) throw inactive();
		let worker = this.#workers.get(account.id);
		// A delayed request can outlive a key rotation. It must never stop the new workspace.
		if (worker && (worker.account.route !== account.route || (!signingIn && worker.origin !== origin)))
			throw disabled();
		if (worker && (worker.origin !== origin || !worker.active)) {
			await this.#close(account.id, worker);
			return this.#open(account, origin, signingIn);
		}
		if (!worker) {
			const valid = await this.db.get<Row>(`${row} AND id=? AND route=?`, account.id, account.route);
			if (!valid || this.#closed || (!signingIn && valid.last_origin !== origin)) throw disabled();
			if (this.#workers.has(account.id)) return this.#open(account, origin, signingIn);
			worker = new OwnerProcess(
				this.dataDir,
				{ id: account.id, route: account.route, name: account.name },
				origin,
				this.options,
			);
			this.#workers.set(account.id, worker);
		}
		try {
			await worker.ready;
		} catch {
			await this.#close(account.id, worker);
			throw inactive();
		}
		if (!worker.active || this.#closed || this.#workers.get(account.id) !== worker) throw disabled();
		return worker;
	}

	async #close(id: string, worker = this.#workers.get(id)) {
		if (!worker) return;
		await worker.close();
		if (this.#workers.get(id) === worker) this.#workers.delete(id);
	}

	async idle() {
		const results = await Promise.all(Array.from(this.#workers.values(), (worker) => worker.idle()));
		return !this.#closed && results.length === this.#workers.size && results.every(Boolean);
	}

	async close() {
		this.#closed = true;
		await Promise.all(Array.from(this.#workers.keys(), (id) => this.#close(id)));
	}

	async #endAccess(id: string, replace?: { hash: string; route: string; workspace: Workspace }) {
		const removed = await this.db.transaction(async (tx) => {
			const account = await tx.get<{ workspace: Workspace }>(
				"SELECT workspace FROM tome_app_workspace_owners WHERE id=?",
				id,
			);
			if (!account) throw missing();
			if (replace && replace.workspace !== account.workspace)
				throw new HttpError(409, "Check which workspace this person will access.");
			await tx.run(
				"UPDATE tome_app_workspace_owners SET key_hash=?,route=?,last_origin=NULL WHERE id=?",
				replace?.hash ?? null,
				replace?.route ?? null,
				id,
			);
			return tx.all<{ id: string }>("DELETE FROM tome_app_devices WHERE owner_id=? RETURNING id", id);
		});
		await this.#close(id);
		await Promise.all(removed.map((device) => this.phone()?.revoke(device.id)));
	}

	async #issue(label: string | undefined, id: string, workspace: Workspace = "separate") {
		const key = randomBytes(32).toString("base64url");
		const hash = credentialHash(key);
		const route = randomUUID();
		if (label !== undefined) {
			const inserted = await this.db.get(
				"INSERT INTO tome_app_workspace_owners(id,name,key_hash,route,created_at,workspace) VALUES(?,?,?,?,?,?) ON CONFLICT(name) DO NOTHING RETURNING id",
				id,
				label,
				hash,
				route,
				new Date().toISOString(),
				workspace,
			);
			if (!inserted) throw new HttpError(409, "That owner name is already registered.");
		} else {
			await this.#endAccess(id, { hash, route, workspace });
		}
		return { id, key };
	}

	async manage({ url, method, req, res }: ApiRequest, origin: string | null) {
		const matched = /^\/api\/device-owners(?:\/([0-9a-f-]{36})(?:\/(rotate|sessions)(?:\/([0-9a-f-]{36}))?)?)?$/.exec(
			url.pathname,
		);
		if (!matched) throw missing();
		const [, id, action, session] = matched;
		if (!id && method === "GET") {
			const records = await this.db.all<{
				id: string;
				name: string;
				enabled: number;
				createdAt: string;
				workspace: Workspace;
			}>(
				"SELECT id,name,workspace,key_hash IS NOT NULL AS enabled,created_at AS createdAt FROM tome_app_workspace_owners ORDER BY name",
			);
			sendJson(res, 200, {
				origin,
				owners: records.map((item) => ({
					...item,
					enabled: !!item.enabled,
					running: item.workspace === "shared" ? !!item.enabled : (this.#workers.get(item.id)?.active ?? false),
				})),
			} satisfies OwnerList);
			return;
		}
		if (!id && method === "POST") {
			const input = parseSchema(createOwner, await readJsonBody(req, 1024));
			if (!input.name.trim()) throw new HttpError(400, "Enter an owner name.");
			sendJson(res, 201, await this.#issue(input.name.trim(), randomUUID(), input.workspace));
			return;
		}
		if (!id) throw missing();
		if (!action && method === "DELETE") {
			await this.#endAccess(id);
			sendJson(res, 200, { ok: true });
			return;
		}
		if (action === "rotate" && !session && method === "POST") {
			const input = parseSchema(rotateKey, await readJsonBody(req, 256));
			sendJson(res, 200, await this.#issue(undefined, id, input.workspace));
			return;
		}
		if (action === "sessions") {
			const account = await this.db.get<Row>(`${row} AND id=?`, id);
			if (!account) throw missing();
			if (account.workspace === "shared") {
				if (method === "GET" && !session) {
					sendJson(res, 200, { devices: await activeDevices(this.db, id) });
					return;
				}
				if (
					method !== "DELETE" ||
					!session ||
					!(await this.db.get("DELETE FROM tome_app_devices WHERE id=? AND owner_id=? RETURNING id", session, id))
				)
					throw missing();
				await this.phone()?.revoke(session);
				sendJson(res, 200, { ok: true });
				return;
			}
			const worker = account.last_origin ? await this.#open(account, account.last_origin) : undefined;
			if (method === "GET" && !session) {
				sendJson(res, 200, { devices: (await worker?.sessions()) ?? [] });
				return;
			}
			if (method === "DELETE" && session && worker) {
				await worker.revoke(session);
				sendJson(res, 200, { ok: true });
				return;
			}
		}
		throw missing();
	}

	async #login({ req, res, method }: ApiRequest, origin: string) {
		if (method !== "POST") throw missing();
		const form = new URLSearchParams((await readRequestBody(req, 2048)).toString("utf8"));
		const key = form.get("key")?.trim();
		const label = form.get("name")?.trim() ?? "";
		const account =
			key && /^[a-zA-Z0-9_-]{43}$/.test(key)
				? await this.db.get<Row>(`${row} AND key_hash=?`, credentialHash(key))
				: undefined;
		if (!account || !label || label.length > 60 || /[\p{Cc}\p{Cf}]/u.test(label)) {
			pairingPage(res, "owner-retry", true);
			return;
		}
		const worker = account.workspace === "separate" ? await this.#open(account, origin, true) : undefined;
		const separate = await worker?.signIn(label);
		const cookie = await this.db.transaction(async (tx) => {
			if (
				this.#closed ||
				!(await tx.get(
					"UPDATE tome_app_workspace_owners SET last_origin=? WHERE id=? AND route=? RETURNING id",
					origin,
					account.id,
					account.route,
				))
			)
				throw disabled();
			return separate ?? sharedOwnerCookie(tx, account.id, label);
		});
		res.writeHead(303, {
			location: "/",
			"cache-control": "no-store",
			"set-cookie": cookie,
			"clear-site-data": '"storage"',
		});
		res.end();
	}

	async resolve(req: IncomingMessage, origin: string): Promise<OwnerTarget | undefined> {
		const token = parseCookieHeader(req.headers.cookie)[deviceCookieName];
		const route = token && /^([a-f0-9-]{36})\.[\w-]{43}$/.exec(token)?.[1];
		if (!token || !route) return;
		const account = await this.db.get<Row>(
			`${row} AND route=? AND last_origin=? AND workspace='separate'`,
			route,
			origin,
		);
		if (!account) throw disabled();
		const worker = await this.#open(account, origin);
		return { token, proof: worker.proof, port: await worker.ready };
	}

	async serve(request: ApiRequest, origin: string) {
		const { req, res, url, method } = request;
		if (url.pathname === "/owner-login") {
			if (parseCookieHeader(req.headers.cookie)[deviceCookieName])
				throw new HttpError(409, "Sign out of this browser before changing owners.");
			await this.#login(request, origin);
			return true;
		}
		try {
			const target = await this.resolve(req, origin);
			if (!target) return false;
			serveOwner(req, res, target);
		} catch (error) {
			if (!(error instanceof HttpError && error.status === 401)) throw error;
			res.setHeader("set-cookie", deviceCookie("", 0));
			res.setHeader("clear-site-data", '"storage"');
			if (method === "GET" && !url.pathname.startsWith("/api/")) pairingPage(res, "pair", true);
			else sendJson(res, 401, { error: error.message }, { "www-authenticate": "TomeDevice" });
		}
		return true;
	}
}
