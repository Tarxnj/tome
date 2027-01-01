import { createLivePublisher } from "@tome/kit/live";
import { sqliteResource } from "@tome/kit/resources";
import { setResourceGrant } from "../../sharing/server/resources.js";
import { randomUUID } from "node:crypto";
import type { SqliteDatabase, SqliteExecutor } from "@tome/kit/sqlite";
import { notesContract, type NoteGroup, type NoteChange, type Note } from "@tome/shared";
import type { AppExtension } from "../../../src/extensions/app-registry.js";
import { HttpError, serveResource, type ApiRequest } from "@tome/kit/http";

import { authorizeNotes, describeAudience, type NoteReader, type NoteScope } from "./note-access.js";
import { manageDocument, newGroup, newDocument, withDocuments } from "./documents.js";
import { syncBoard } from "./board-sync.js";
import { syncDocument } from "./document-sync.js";

const publishers = new WeakMap<SqliteDatabase, ReturnType<typeof createLivePublisher>>();

type NoteGroupRow = Omit<NoteGroup, "notes"> & { notes: string };
const missing = () => new HttpError(404, "Note group not found.");
const denied = () => new HttpError(403, "You cannot change this group.");
const decode = (row: NoteGroupRow): NoteGroup => ({ ...row, notes: JSON.parse(row.notes) });

async function update(tx: SqliteExecutor, channel: string, change: NoteChange, guest?: NoteReader) {
	if (change.action === "create" || change.action === "new-document") {
		if (guest) throw denied();
		if (change.action === "new-document")
			return newDocument(tx, channel, change.title, change.group, { kind: change.kind });
		return { id: await newGroup(tx, channel, change.title) };
	}
	const row = guest
		? await tx.get<NoteGroupRow>(
				"SELECT id,title,access,revision,notes FROM tome_app_shared_notes WHERE id=? AND member=?",
				change.id,
				guest.id,
			)
		: await tx.get<NoteGroupRow>(
				"SELECT id,title,access,revision,notes FROM tome_app_notebooks WHERE id=? AND channel=?",
				change.id,
				channel,
			);
	if (!row) throw missing();
	if (
		guest &&
		("document" in change ||
			row.access !== "edit" ||
			change.action === "grant" ||
			change.action === "delete" ||
			change.action === "access" ||
			change.action === "rename")
	)
		throw denied();
	if (row.revision !== change.revision)
		throw new HttpError(409, "This group changed. Check the latest notes before saving again.");
	const group = decode(row);
	if ((change.action === "add" || change.action === "edit") && change.audience !== undefined) {
		if (guest) throw denied();
		if (change.audience !== (await describeAudience(tx, channel, group)))
			throw new HttpError(409, "Sharing changed. Review who can see this group.");
	}
	if (change.action === "delete") {
		await tx.run("DELETE FROM tome_app_notebooks WHERE id=?", group.id);
		return { id: group.id };
	}
	const write = (text: string, id: string): Note => ({
		id,
		text,
		author: guest?.name ?? "Owner",
		updatedAt: new Date().toISOString(),
	});
	if ("document" in change) await manageDocument(tx, change);
	else if (change.action === "rename") group.title = change.title.trim();
	else if (change.action === "access") {
		if (
			change.access !== group.access &&
			(change.access === "private" || change.access === "selected" || group.access === "selected")
		)
			await tx.run(
				"DELETE FROM tome_app_resource_grants WHERE channel=? AND extension=':notes' AND resource=? AND access!='blocked'",
				channel,
				group.id,
			);
		await tx.run("UPDATE tome_app_notebooks SET access=? WHERE id=?", change.access, group.id);
		group.access = change.access;
	} else if (change.action === "grant") {
		if (group.access === "private") throw new HttpError(409, "Choose a shared group first.");
		await setResourceGrant(
			tx,
			channel,
			change.member,
			":notes",
			group.id,
			change.access === "none" ? undefined : change.access,
		);
	} else if (change.action === "add") {
		if (group.notes.length >= 100) throw new HttpError(409, "This group already has 100 notes.");
		if (change.localId && guest) throw denied();
		if (change.localId && group.notes.some((n) => n.id === change.localId))
			throw new HttpError(409, "This note already exists.");
		group.notes.push(write(change.text, change.localId ?? randomUUID()));
	} else {
		const index = group.notes.findIndex((note) => note.id === change.note);
		if (index < 0) throw missing();
		if (change.action === "edit") group.notes[index] = write(change.text, change.note);
		else {
			const [note] = group.notes.splice(index, 1);
			if (change.action === "move") {
				if (change.index > group.notes.length) throw new HttpError(400, "Choose a position in this group.");
				if (!note) throw missing();
				group.notes.splice(change.index, 0, note);
			}
		}
	}
	group.revision++;
	await tx.run(
		"UPDATE tome_app_notebooks SET title=?,revision=?,notes=? WHERE id=?",
		group.title,
		group.revision,
		JSON.stringify(group.notes),
		group.id,
	);
	return group;
}

export async function notes(request: ApiRequest, db: SqliteDatabase, scope: NoteScope) {
	if (request.method !== "GET" && request.method !== "POST") throw missing();
	const document = request.url.searchParams.get("document");
	const board = request.url.searchParams.get("board");
	if (board !== null) {
		if (document !== null) throw new HttpError(400, "Open one document at a time.");
		return syncBoard(request, db, scope, board);
	}
	if (document !== null) return syncDocument(request, db, scope, document);
	const resource = sqliteResource(notesContract, db, {
		authorize: (tx) => authorizeNotes(tx, scope),
		change: (tx, { channel, guest }, input) => update(tx, channel, input, guest),
		async read(tx, { channel, guest }) {
			if (guest)
				return withDocuments(
					tx,
					(
						await tx.all<NoteGroupRow>(
							"SELECT id,title,revision,access,notes FROM tome_app_shared_notes WHERE member=? ORDER BY position",
							guest.id,
						)
					).map(decode),
				);
			const groups = (
				await tx.all<NoteGroupRow>(
					"SELECT id,title,revision,access,notes FROM tome_app_notebooks WHERE channel=? ORDER BY rowid",
					channel,
				)
			).map(decode);
			for (const group of groups) await describeAudience(tx, channel, group);
			return withDocuments(tx, groups);
		},
	});
	let publisher = publishers.get(db);
	if (!publisher) {
		publisher = createLivePublisher();
		publishers.set(db, publisher);
	}
	await serveResource(request, resource, 65536, {
		publisher,
		scope: "member" in scope ? `guest/${scope.member}` : `owner/${scope.channel}`,
	});
}

export const notesApp: AppExtension = {
	name: "notes",
	toolGroups: ["documents"],
	start({ db }) {
		return {
			async handle(request) {
				const match = /^\/api\/channels\/([^/]+)\/notes$/.exec(request.url.pathname);
				if (!match?.[1]) return false;
				await notes(request, db.sqlite, { channel: match[1] });
				return true;
			},
		};
	},
};
