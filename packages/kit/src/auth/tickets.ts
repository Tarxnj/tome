import { randomBytes, randomInt } from "node:crypto";
import type { SqliteDatabase, SqliteExecutor } from "../sqlite/index.ts";
import { validateSqliteSchemaPrefix } from "../sqlite/schema-prefix.ts";
import { credentialHash, safeEqualStrings } from "./credentials.ts";

function table(name: string) {
	validateSqliteSchemaPrefix(name);
	return `"${name}"`;
}
function end(now: number, lifetime: number) {
	const expires = now + lifetime;
	if (
		!Number.isSafeInteger(now) ||
		!Number.isSafeInteger(expires) ||
		!Number.isSafeInteger(lifetime) ||
		lifetime <= 0 ||
		expires > 8640000000000000
	)
		throw new RangeError("Invalid lifetime");
	return expires;
}
function secret() {
	return randomBytes(32).toString("base64url");
}

export function pairingSchema(name: string) {
	return `CREATE TABLE IF NOT EXISTS ${table(name)}(id INTEGER PRIMARY KEY CHECK(id=1),code_hash TEXT NOT NULL,expires INTEGER NOT NULL,attempts INTEGER NOT NULL);`;
}
export interface PairingOptions {
	readonly table: string;
	readonly lifetimeMs?: number;
	readonly attempts?: number;
	readonly now?: () => number;
}
/** One pending eight-digit code or opaque token per table. Saving a session and consuming its code share a transaction. */
export class PairingCodes {
	readonly #table: string;
	readonly #now: () => number;
	readonly #attempts: number;
	readonly #lifetime: number;
	readonly #db: SqliteDatabase;
	readonly #schema: string;
	constructor(db: SqliteDatabase, options: PairingOptions) {
		this.#db = db;
		this.#schema = pairingSchema(options.table);
		this.#table = table(options.table);
		this.#now = options.now ?? Date.now;
		this.#attempts = options.attempts ?? 5;
		this.#lifetime = options.lifetimeMs ?? 300000;
		if (!Number.isSafeInteger(this.#attempts) || this.#attempts < 1) throw new RangeError("Invalid pairing attempts");
		end(0, this.#lifetime);
	}
	async initialize() {
		await this.#db.exec(this.#schema);
	}
	async issue(format: "digits" | "token" = "digits") {
		const code = format === "token" ? secret() : String(randomInt(100_000_000)).padStart(8, "0");
		const expires = end(this.#now(), this.#lifetime);
		// The expiry is also the compatibility key for cancellation. Keep it distinct across
		// rapid reissues, but never inherit a far-future expiry after a clock correction.
		const row = await this.#db.get<{ expires: number }>(
			`INSERT INTO ${this.#table}(id,code_hash,expires,attempts) VALUES(1,?,?,?)
 ON CONFLICT(id) DO UPDATE SET code_hash=excluded.code_hash, attempts=excluded.attempts,
 expires=CASE WHEN expires>=excluded.expires AND expires<MIN(excluded.expires+1000,8640000000000000)
           THEN expires+1 ELSE excluded.expires END RETURNING expires`,
			credentialHash(code),
			expires,
			this.#attempts,
		);
		if (!row) throw new Error("Unable to save pairing code");
		return { code, expires: row.expires };
	}
	async pending() {
		return (
			await this.#db.get<{ expires: number }>(
				`SELECT expires FROM ${this.#table} WHERE id=1 AND attempts>0 AND expires>?`,
				this.#now(),
			)
		)?.expires;
	}
	async cancel(expires: number) {
		await this.#db.run(`UPDATE ${this.#table} SET attempts=0,code_hash='' WHERE id=1 AND expires=?`, expires);
	}
	async redeem(
		code: string,
		register: (tx: SqliteExecutor, sessionHash: string) => Promise<void>,
	): Promise<string | undefined> {
		return this.#db.transaction(async (tx) => {
			const record = await tx.get<{ code_hash: string }>(
				`UPDATE ${this.#table} SET attempts=attempts-1 WHERE id=1 AND attempts>0 AND expires>? RETURNING code_hash`,
				this.#now(),
			);
			if (!record || !safeEqualStrings(record.code_hash, credentialHash(code))) return;
			const session = secret();
			await tx.run(`UPDATE ${this.#table} SET attempts=0,code_hash='' WHERE id=1`);
			await register(tx, credentialHash(session));
			return session;
		});
	}
}

/** Only persist hash and expires. Give token to the invitee once. */
export function issueInvitation(lifetimeMs: number, now = Date.now()) {
	const token = secret();
	return { token, hash: credentialHash(token), expires: end(now, lifetimeMs) };
}
export interface InvitationRequest {
	/** A host-owned table with id, invite_hash, session_hash and expires columns. */
	readonly table: string;
	readonly id: string;
	readonly token: string;
	readonly lifetimeMs: number;
}
/** Atomically exchange an unexpired invitation. Throw from authorize to refuse and roll the exchange back. */
export async function redeemInvitation<T>(
	db: SqliteDatabase,
	request: InvitationRequest,
	authorize: (tx: SqliteExecutor) => Promise<T>,
) {
	const name = table(request.table);
	return db.transaction(async (tx) => {
		const now = Date.now();
		const expires = end(now, request.lifetimeMs);
		const session = secret();
		const consumed = await tx.get(
			`UPDATE ${name} SET invite_hash=NULL,session_hash=?,expires=? WHERE id=? AND invite_hash=? AND expires>? RETURNING id`,
			credentialHash(session),
			expires,
			request.id,
			credentialHash(request.token),
			now,
		);
		if (!consumed) return;
		const value = await authorize(tx);
		return { value, session, expires };
	});
}

export interface InvitationLinkRecord {
	readonly id: string;
	readonly expires: number;
	readonly maxUses: number;
	readonly uses: number;
	readonly revoked: boolean;
}

/** A bounded invitation link. Issue, redeem and revoke use host transactions. */
export function invitationLinks(name: string) {
	const sql = table(name);
	return {
		schema: `CREATE TABLE IF NOT EXISTS ${sql}(
		 id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, expires INTEGER NOT NULL,
		 max_uses INTEGER NOT NULL CHECK(max_uses BETWEEN 1 AND 1000),
		 uses INTEGER NOT NULL DEFAULT 0 CHECK(uses>=0 AND uses<=max_uses),
		 revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1)));`,
		async issue(
			tx: SqliteExecutor,
			options: { readonly id: string; readonly lifetimeMs: number; readonly maxUses?: number },
			now = Date.now(),
		) {
			const maxUses = options.maxUses ?? 1;
			if (
				typeof options.id !== "string" ||
				!options.id.trim() ||
				options.id.includes("\0") ||
				options.id.length > 128 ||
				!Number.isSafeInteger(maxUses) ||
				maxUses < 1 ||
				maxUses > 1000
			)
				throw new RangeError("Invalid invitation link.");
			const invitation = issueInvitation(options.lifetimeMs, now);
			await tx.run(
				`INSERT INTO ${sql}(id,token_hash,expires,max_uses) VALUES(?,?,?,?)`,
				options.id,
				invitation.hash,
				invitation.expires,
				maxUses,
			);
			return { id: options.id, token: invitation.token, expires: invitation.expires, maxUses };
		},
		async redeem<T>(
			db: SqliteDatabase,
			request: { readonly id: string; readonly token: string; readonly sessionLifetimeMs: number },
			register: (
				tx: SqliteExecutor,
				session: { readonly hash: string; readonly expires: number; readonly use: number },
			) => Promise<T>,
			clock: () => number = Date.now,
		) {
			return db.transaction(async (tx) => {
				const now = clock();
				const expires = end(now, request.sessionLifetimeMs);
				const claimed = await tx.get<{ uses: number }>(
					`UPDATE ${sql} SET uses=uses+1 WHERE id=? AND token_hash=? AND expires>? AND NOT revoked AND uses<max_uses RETURNING uses`,
					request.id,
					credentialHash(request.token),
					now,
				);
				if (!claimed) return;
				const session = secret();
				const value = await register(tx, { hash: credentialHash(session), expires, use: claimed.uses });
				return { value, session, expires };
			});
		},
		async revoke(tx: SqliteExecutor, id: string) {
			await tx.run(`UPDATE ${sql} SET revoked=1 WHERE id=?`, id);
		},
		async get(tx: SqliteExecutor, id: string): Promise<InvitationLinkRecord | undefined> {
			const row = await tx.get<Omit<InvitationLinkRecord, "revoked"> & { revoked: number }>(
				`SELECT id,expires,max_uses AS maxUses,uses,revoked FROM ${sql} WHERE id=?`,
				id,
			);
			return row ? { ...row, revoked: !!row.revoked } : undefined;
		},
	};
}
