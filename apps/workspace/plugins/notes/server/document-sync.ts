import { HttpError, parseSchema, readJsonBody, sendJson, type ApiRequest } from "@tome/kit/http";
import type { SqliteDatabase, SqliteExecutor } from "@tome/kit/sqlite";
import { documentRequestLimit, DocumentSyncSchema, type DocumentPeer, type DocumentFrame } from "@tome/shared";
import type { NoteScope } from "./note-access.js";
import { proof, synchronize } from "./document-history.js";
import { createAttendance, openDocument } from "./document-live.js";

// Never point at an offset over a different revision.
const attend = createAttendance<DocumentPeer>(({ cursor: _cursor, ...peer }) => peer);

export async function syncDocument({ req, res, method }: ApiRequest, db: SqliteDatabase, scope: NoteScope, id: string) {
	if (method !== "POST") throw new HttpError(405, "Method not allowed.");
	const input = parseSchema(DocumentSyncSchema, await readJsonBody(req, documentRequestLimit));
	const delta = "version" in input ? input : undefined;
	const write = !!delta?.updates;
	const sync = async (tx: SqliteExecutor) => {
		const { doc, audience, clientID, name, access, member } = await openDocument(
			tx,
			scope,
			id,
			input.tab,
			"text",
			write,
			!delta || write,
		);
		const content = delta
			? { updates: await synchronize(tx, doc, delta, clientID, name, audience) }
			: { text: doc.text };
		const cursor = delta?.version === doc.version && delta.cursor;
		const peer = { clientID, name, access, ...(cursor && { cursor }) };
		const frame = {
			id,
			title: doc.title,
			agent: doc.agent,
			version: doc.version,
			token: proof(doc.token, clientID, audience),
			author: doc.author,
			clientID,
			access,
			...content,
		};
		return { frame, peer, audience, member };
	};
	const { frame, peer, audience, member } =
		!write && db.readTransaction ? await db.readTransaction(sync) : await db.transaction(sync);
	const result: DocumentFrame = {
		...frame,
		people: attend(db, id, audience, member, frame.version, peer),
	};
	sendJson(res, 200, result);
}
