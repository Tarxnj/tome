import { HttpError, parseSchema, readJsonBody, sendJson, type ApiRequest } from "@tome/kit/http";
import type { SqliteDatabase, SqliteExecutor } from "@tome/kit/sqlite";
import { BoardSyncSchema, type BoardFrame, type BoardPeer, type BoardSync } from "@tome/shared";
import { boardWindow, changeBoard, readMarks, staleBoard } from "./board-store.js";
import { fingerprint, proof } from "./document-history.js";
import { createAttendance, openDocument } from "./document-live.js";
import type { NoteScope } from "./note-access.js";

const attend = createAttendance<BoardPeer>((peer) => peer);

async function synchronize(tx: SqliteExecutor, scope: NoteScope, id: string, input: BoardSync) {
	const { batch, tab, token, version, pointer, camera, draft } = input;
	const { doc, audience, name, access, clientID, member } = await openDocument(tx, scope, id, tab, "board", !!batch);
	if (batch && "clear" in batch && "member" in scope) throw new HttpError(403, "Only the owner can clear the board.");
	const current =
		token === proof(doc.token, clientID, audience) &&
		version !== undefined &&
		version <= doc.version &&
		version >= doc.version - boardWindow;
	let committed: number | undefined;
	if (batch) {
		const request = fingerprint(clientID, batch.id);
		const checksum = fingerprint(version, token, batch);
		const receipt = await tx.get<{ version: number; checksum: string }>(
			"SELECT version,checksum FROM tome_app_board_receipts WHERE document=? AND request=?",
			id,
			request,
		);
		if (receipt) {
			if (checksum !== receipt.checksum) throw staleBoard();
			committed = receipt.version;
		} else {
			if (!current || ("clear" in batch && version !== doc.version)) throw staleBoard();
			await changeBoard(tx, doc, name, "person", "clear" in batch ? "clear" : batch.changes);
			committed = doc.version;
			await tx.run(
				"INSERT INTO tome_app_board_receipts(document,request,checksum,version) VALUES(?,?,?,?)",
				id,
				request,
				checksum,
				committed,
			);
		}
	}
	const nextToken = proof(doc.token, clientID, audience);
	const reset = !current || token !== nextToken || version < doc.version - boardWindow;
	const frame = {
		id,
		title: doc.title,
		agent: doc.agent,
		version: doc.version,
		token: nextToken,
		access,
		clientID,
		reset,
		items:
			input.leave || (!reset && version === doc.version) ? [] : await readMarks(tx, id, reset ? undefined : version),
		...(committed !== undefined && { committed }),
	};
	const peer = {
		clientID,
		name,
		access,
		// Never replay a gesture into a new audience, even when the sender can still edit.
		...(!reset && camera && { camera }),
		...(!reset && pointer && { pointer }),
		...(!reset && access === "edit" && draft && { draft }),
	};
	return { frame, peer, member, room: fingerprint(audience, doc.token) };
}

export async function syncBoard({ req, res, method }: ApiRequest, db: SqliteDatabase, scope: NoteScope, id: string) {
	if (method !== "POST") throw new HttpError(405, "Method not allowed.");
	const input = parseSchema(BoardSyncSchema, await readJsonBody(req, 8 * 1024 * 1024));
	if (input.leave && input.batch) throw new HttpError(400, "Save changes before leaving.");
	const run = (tx: SqliteExecutor) => synchronize(tx, scope, id, input);
	const { frame, peer, member, room } =
		!input.batch && db.readTransaction ? await db.readTransaction(run) : await db.transaction(run);
	const result: BoardFrame = { ...frame, people: attend(db, id, room, member, frame.version, peer, input.leave) };
	sendJson(res, 200, result);
}
