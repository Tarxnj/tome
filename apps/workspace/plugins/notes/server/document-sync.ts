import { HttpError, parseSchema, readJsonBody, sendJson, type ApiRequest } from "@tome/kit/http";
import type { SqliteDatabase, SqliteExecutor } from "@tome/kit/sqlite";
import {
	documentRequestLimit,
	DocumentSyncSchema,
	type DocumentPeer,
	type DocumentFrame,
	type NoteGroup,
} from "@tome/shared";
import { authorizeNotes, describeAudience, type NoteScope } from "./note-access.js";
import { missingDocument, type StoredDocument } from "./documents.js";
import { fingerprint, proof, synchronize } from "./document-history.js";

type Presence = { document: string; version: number; expires: number; peer: DocumentPeer };
const sessions = new WeakMap<SqliteDatabase, Map<string, Presence>>();

// Selections are transient. Never show stale offsets over a different revision.
function attend(db: SqliteDatabase, document: string, member: string, version: number, me: DocumentPeer) {
	let live = sessions.get(db);
	if (!live) {
		live = new Map();
		sessions.set(db, live);
	}
	const now = Date.now();
	const people: DocumentPeer[] = [];
	const principal = fingerprint(document, member);
	live.delete(principal);
	for (const [id, p] of live) {
		if (p.expires <= now) live.delete(id);
		else if (p.document === document && people.length < 32) {
			const { cursor, ...peer } = p.peer;
			people.push(p.version === version ? p.peer : peer);
		}
	}
	if (live.size >= 512) live.delete(live.keys().next().value ?? "");
	live.set(principal, { document, version, expires: now + 6000, peer: me });
	return people;
}

export async function syncDocument({ req, res, method }: ApiRequest, db: SqliteDatabase, scope: NoteScope, id: string) {
	if (method !== "POST") throw new HttpError(405, "Method not allowed.");
	const input = parseSchema(DocumentSyncSchema, await readJsonBody(req, documentRequestLimit));
	const delta = "version" in input ? input : undefined;
	const write = !!delta?.updates;
	const sync = async (tx: SqliteExecutor) => {
		const { channel, guest } = await authorizeNotes(tx, scope);
		const doc = await tx.get<StoredDocument & { groupAccess: NoteGroup["access"] }>(
			`SELECT d.id,d.notebook,d.title,d.agent,d.version,d.token,d.author,n.access AS groupAccess,
			CASE WHEN ? THEN d.text ELSE '' END AS text
			FROM tome_app_documents d JOIN tome_app_notebooks n ON n.id=d.notebook WHERE d.id=? AND n.channel=?`,
			!delta || write ? 1 : 0,
			id,
			channel,
		);
		if (!doc) throw missingDocument();
		const permission = guest
			? await tx.get<{ access: DocumentFrame["access"] }>(
					"SELECT access FROM tome_app_shared_notes WHERE id=? AND member=?",
					doc.notebook,
					guest.id,
				)
			: { access: "edit" as const };
		if (!permission) throw missingDocument();
		if (write && permission.access !== "edit") throw new HttpError(403, "This document is read only.");
		const clientID = fingerprint(id, "sessionHash" in scope ? scope.sessionHash : "owner", input.tab);
		const name = guest?.name ?? "Owner";
		const audience = fingerprint(
			doc.agent,
			await describeAudience(tx, channel, { id: doc.notebook, access: doc.groupAccess }),
		);
		const content = delta
			? { updates: await synchronize(tx, doc, delta, clientID, name, audience) }
			: { text: doc.text };
		const cursor = delta?.version === doc.version && delta.cursor;
		const peer = { clientID, name, access: permission.access, ...(cursor && { cursor }) };
		const frame = {
			id,
			title: doc.title,
			agent: doc.agent,
			version: doc.version,
			token: proof(doc.token, clientID, audience),
			author: doc.author,
			clientID,
			access: permission.access,
			...content,
		};
		return { frame, peer, audience };
	};
	const { frame, peer, audience } =
		!write && db.readTransaction ? await db.readTransaction(sync) : await db.transaction(sync);
	const result: DocumentFrame = {
		...frame,
		people: attend(db, fingerprint(id, audience), "member" in scope ? scope.member : "owner", frame.version, peer),
	};
	sendJson(res, 200, result);
}
