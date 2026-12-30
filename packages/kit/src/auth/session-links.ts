import { randomUUID } from "node:crypto";
import { Type, type Static } from "typebox";
import { Check } from "typebox/value";
import type { SqliteDatabase, SqliteExecutor } from "../sqlite/index.ts";
import { validateSqliteSchemaPrefix } from "../sqlite/schema-prefix.ts";

const strict = { additionalProperties: false };
const uuid = Type.String({ pattern: "^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$" });
const offerSchema = Type.Object(
	{ id: uuid, label: Type.String({ minLength: 1, maxLength: 120 }), expires: Type.Integer() },
	strict,
);
const offersSchema = Type.Object({ offers: Type.Array(offerSchema, { maxItems: 100 }) }, strict);
const requestSchema = Type.Union([
	Type.Object({ op: Type.Literal("offers") }, strict),
	Type.Object({ op: Type.Enum(["check", "end"]), id: uuid, binding: uuid }, strict),
]);
const statusSchema = Type.Object({ state: Type.Enum(["active", "ended", "absent"]) }, strict);

/** A stable authenticated enrollment plus its route. An address alone is never an identity. */
export interface SessionPeer {
	readonly id: string;
	readonly address: string;
}
export type SessionLinkRequest = Static<typeof requestSchema>;
export type SessionOffer = Static<typeof offerSchema>;
export type SessionLinkInfo = {
	id: string;
	session: string;
	address: string;
	peer: string;
	state: "offered" | "joining" | "linked" | "ending";
	expires: number | null;
};
export interface SessionLinkOptions {
	readonly table: string;
	readonly now?: () => number;
	/** Authenticate both directions and reject reuse of an address by a different enrollment. */
	send(peer: SessionPeer, request: SessionLinkRequest): Promise<unknown>;
	/** Check the local credential and its expiration, without consulting the network. */
	active(tx: SqliteExecutor, session: string): Promise<boolean>;
	/** Permanently end a local session using the supplied transaction. Session IDs must never be reused. */
	remove(tx: SqliteExecutor, session: string): Promise<void>;
	/** Close live connections. An unreachable peer disconnects clients without deleting their credentials. */
	disconnect(session: string): void;
}

type Link = SessionLinkInfo & { binding: string | null };
const invalid = () => new Error("This sign-out link is no longer available.");
const unavailable = () => new Error("Could not confirm linked access.");

/** Link sign-out only. Offers are local until accepted by the named peer. All network calls run outside transactions. */
export async function linkedSessions(db: SqliteDatabase, options: SessionLinkOptions) {
	validateSqliteSchemaPrefix(options.table);
	const table = `"${options.table}"`;
	const now = options.now ?? Date.now;
	await db.exec(`CREATE TABLE IF NOT EXISTS ${table}(
  id TEXT PRIMARY KEY, session TEXT NOT NULL, peer TEXT NOT NULL, address TEXT NOT NULL,
  label TEXT NOT NULL, expires INTEGER, binding TEXT, state TEXT NOT NULL CHECK(state IN ('offered','joining','linked','ending')),
  UNIQUE(session,peer))`);
	const purge = (tx: SqliteExecutor) => tx.run(`DELETE FROM ${table} WHERE state='offered' AND expires<=?`, now());
	function list(): Promise<SessionLinkInfo[]> {
		return db.all(
			`SELECT id,session,address,peer,state,expires FROM ${table} WHERE expires IS NULL OR expires>? ORDER BY rowid`,
			now(),
		);
	}
	async function offer(session: string, peer: SessionPeer, label: string): Promise<SessionOffer> {
		const ticket = { id: randomUUID(), label, expires: now() + 600000 };
		if (!Check(offerSchema, ticket)) throw invalid();
		await db.transaction(async (tx) => {
			await purge(tx);
			if (!(await options.active(tx, session))) throw invalid();
			const added = await tx.runCounted(
				`INSERT OR IGNORE INTO ${table}(id,session,peer,address,label,expires,state)
    VALUES(?,?,?,?,?,?,'offered')`,
				ticket.id,
				session,
				peer.id,
				peer.address,
				label,
				ticket.expires,
			);
			if (!added) throw invalid();
		});
		return ticket;
	}
	async function withdraw(id: string) {
		return !!(await db.runCounted(`DELETE FROM ${table} WHERE id=? AND state='offered'`, id));
	}
	async function available(peer: SessionPeer) {
		const result = await options.send(peer, { op: "offers" });
		if (!Check(offersSchema, result)) throw unavailable();
		return result.offers;
	}
	async function finish(tx: SqliteExecutor, session: string) {
		await options.remove(tx, session);
		await tx.run(`DELETE FROM ${table} WHERE session=? AND state='offered'`, session);
		await tx.run(`UPDATE ${table} SET state='ending' WHERE session=?`, session);
	}
	/** Pass the enrollment verified by the transport, never a caller ID from the payload. */
	async function receive(caller: string, message: unknown) {
		if (!Check(requestSchema, message)) throw new Error("Invalid sign-out message.");
		if (message.op === "offers") {
			const offers = await db.all<SessionOffer>(
				`SELECT id,label,expires FROM ${table} WHERE peer=? AND state='offered' AND expires>? ORDER BY rowid LIMIT 100`,
				caller,
				now(),
			);
			return { offers };
		}
		let closed: string | undefined;
		const state = await db.transaction(async (tx) => {
			const row = await tx.get<Link>(`SELECT * FROM ${table} WHERE peer=? AND id=?`, caller, message.id);
			if (!row || (row.binding !== null && row.binding !== message.binding)) return "absent";
			if (row.state === "offered") {
				// A cancelled join may arrive before the first check. Retire the unused offer without signing its owner out.
				if (message.op === "end") {
					await tx.run(`DELETE FROM ${table} WHERE id=?`, row.id);
					return "absent";
				}
				if (row.expires === null || row.expires <= now() || !(await options.active(tx, row.session)))
					return "absent";
				await tx.run(
					`UPDATE ${table} SET state='linked',binding=?,expires=NULL,label='' WHERE id=?`,
					message.binding,
					row.id,
				);
				return "active";
			}
			if (message.op === "end") {
				await tx.run(`DELETE FROM ${table} WHERE id=?`, row.id);
				if (row.state !== "ending" || (await options.active(tx, row.session))) {
					await finish(tx, row.session);
					closed = row.session;
				}
				return "ended";
			}
			return row.state !== "ending" && (await options.active(tx, row.session)) ? "active" : "ended";
		});
		if (closed !== undefined) await propagate(closed);
		return { state };
	}

	async function exchange(row: Link, op: "end" | "check") {
		if (!row.binding) throw invalid();
		const response = await options.send(
			{ id: row.peer, address: row.address },
			{ op, id: row.id, binding: row.binding },
		);
		if (!Check(statusSchema, response)) throw unavailable();
		return response.state;
	}

	// The durable ending row survives a lost acknowledgement. A retry never targets a replacement session.
	async function sendEnd(row: Link) {
		const result = await exchange(row, "end");
		if (result === "active") throw unavailable();
		await db.run(`DELETE FROM ${table} WHERE id=? AND state='ending' AND binding=?`, row.id, row.binding);
	}
	async function revoke(session: string) {
		await db.transaction((tx) => finish(tx, session));
		return propagate(session);
	}
	async function propagate(session: string) {
		options.disconnect(session);
		const rows = await db.all<Link>(`SELECT * FROM ${table} WHERE session=? AND state='ending'`, session);
		const sent = await Promise.allSettled(rows.map(sendEnd));
		return { pending: sent.filter((r) => r.status === "rejected").length };
	}
	async function confirm(row: Link) {
		const status = await exchange(row, "check");
		if (row.state === "joining") {
			if (status === "absent") {
				await db.run(`DELETE FROM ${table} WHERE id=? AND binding=? AND state='joining'`, row.id, row.binding);
				throw invalid();
			}
			if (status === "active") {
				// Another check may have confirmed the same binding. A completed sign-out must win over a late reply.
				return !!(await db.runCounted(
					`UPDATE ${table} SET state='linked' WHERE id=? AND binding=? AND state IN ('joining','linked')`,
					row.id,
					row.binding,
				));
			}
		}
		if (status === "active") return true;
		await revoke(row.session);
		return false;
	}
	async function accept(session: string, peer: SessionPeer, id: string) {
		if (!(await available(peer)).some((offer) => offer.id === id)) throw invalid();
		const row: Link = {
			id,
			session,
			address: peer.address,
			peer: peer.id,
			state: "joining",
			expires: null,
			binding: randomUUID(),
		};
		await db.transaction(async (tx) => {
			await purge(tx);
			if (!(await options.active(tx, session))) throw invalid();
			const added = await tx.runCounted(
				`INSERT OR IGNORE INTO ${table}(id,session,peer,address,label,binding,state)
    VALUES(?,?,?,?,'',?,'joining')`,
				id,
				session,
				peer.id,
				peer.address,
				row.binding,
			);
			if (!added) throw invalid();
		});
		if (!(await confirm(row))) throw invalid();
	}

	async function checkSession(session: string, mode: "verify" | "reconcile") {
		const rows = await db.all<Link>(`SELECT * FROM ${table} WHERE session=? AND state!='offered'`, session);
		if (!(await options.active(db, session))) return false;
		if (!rows.length) return true;
		// A recorded sign-out takes precedence over an older local session restored on its own.
		if (rows.some((row) => row.state === "ending")) {
			await revoke(session);
			return false;
		}
		const checks = rows.map(confirm);
		try {
			const result = await Promise.all(checks);
			return result.every(Boolean) && (await options.active(db, session));
		} catch (error) {
			options.disconnect(session);
			if (mode === "reconcile") await Promise.allSettled(checks);
			throw error;
		}
	}
	/** Recheck every linked peer before admitting a client. Fail closed on a network error and preserve the local session. */
	function verify(session: string) {
		return checkSession(session, "verify");
	}
	/** Retry pending acknowledgements and revalidate active links on startup and after reconnecting. */
	async function reconcile() {
		if (!(await db.get(`SELECT 1 FROM ${table} LIMIT 1`))) return { pending: 0 };
		await purge(db);
		const sessions = new Set((await list()).map((row) => row.session));
		const unconfirmed = new Set<string>();
		for (const session of sessions) {
			if (!(await options.active(db, session))) {
				await revoke(session);
			} else {
				try {
					await checkSession(session, "reconcile");
				} catch {
					unconfirmed.add(session);
				}
			}
		}
		let pending = 0;
		for (const { session, state } of await list()) {
			if (state === "ending") pending++;
			else if (state !== "offered" && unconfirmed.delete(session)) pending++;
		}
		return { pending };
	}
	return { list, offer, available, withdraw, accept, receive, verify, revoke, reconcile };
}
