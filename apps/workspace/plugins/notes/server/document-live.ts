import { HttpError } from "@tome/kit/http";
import type { SqliteDatabase, SqliteExecutor } from "@tome/kit/sqlite";
import type { DocumentFrame, NoteGroup } from "@tome/shared";
import { authorizeNotes, describeAudience, type NoteScope } from "./note-access.js";
import { missingDocument, type StoredDocument } from "./documents.js";
import { fingerprint } from "./document-history.js";

export async function openDocument(
	tx: SqliteExecutor,
	scope: NoteScope,
	id: string,
	tab: string,
	kind: "text" | "board",
	write: boolean,
	withText = false,
) {
	const { channel, guest } = await authorizeNotes(tx, scope);
	const doc = await tx.get<StoredDocument & { groupAccess: NoteGroup["access"] }>(
		`SELECT d.id,d.notebook,d.title,d.agent,d.version,d.token,d.author,n.access AS groupAccess,
  CASE WHEN ? THEN d.text ELSE '' END AS text
  FROM tome_app_documents d JOIN tome_app_notebooks n ON n.id=d.notebook WHERE d.id=? AND n.channel=? AND d.kind=?`,
		withText ? 1 : 0,
		id,
		channel,
		kind,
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
	const clientID = fingerprint(id, "sessionHash" in scope ? scope.sessionHash : "owner", tab);
	const audience = fingerprint(
		doc.agent,
		await describeAudience(tx, channel, { id: doc.notebook, access: doc.groupAccess }),
	);
	return {
		doc,
		audience,
		clientID,
		access: permission.access,
		name: guest?.name ?? "Owner",
		member: guest?.id ?? "owner",
	};
}

// Keep movement out of durable history. Each principal occupies at most one place per document.
export function createAttendance<P extends { clientID: string }>(olderRevision: (peer: P) => P) {
	type Presence = { document: string; audience: string; version: number; expires: number; peer: P };
	const sessions = new WeakMap<SqliteDatabase, Map<string, Presence>>();
	return function attend(
		db: SqliteDatabase,
		document: string,
		audience: string,
		member: string,
		version: number,
		me: P,
		leave = false,
	) {
		let live = sessions.get(db);
		if (!live) {
			live = new Map();
			sessions.set(db, live);
		}
		const now = Date.now();
		const people: P[] = [];
		const principal = fingerprint(document, member);
		if (!leave || live.get(principal)?.peer.clientID === me.clientID) live.delete(principal);
		for (const [id, p] of live) {
			if (p.expires <= now || (p.document === document && p.audience !== audience)) live.delete(id);
			else if (p.document === document && people.length < 32)
				people.push(p.version === version ? p.peer : olderRevision(p.peer));
		}
		if (!leave) {
			if (live.size >= 512) live.delete(live.keys().next().value ?? "");
			live.set(principal, { document, audience, version, expires: now + 6000, peer: me });
		}
		return people;
	};
}
