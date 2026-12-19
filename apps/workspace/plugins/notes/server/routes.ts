import { setResourceGrant } from "../../sharing/server/resources.js";
import { randomUUID } from "node:crypto";
import type { SqliteDatabase, SqliteExecutor } from "@tome/core/sqlite";
import { NoteChangeSchema, type NoteGroup, type NoteChange, type Note } from "@tome/shared";
import type { AppExtension } from "../../../src/extensions/app-registry.js";
import { HttpError, readJsonBody, sendJson, parseSchema, type ApiRequest } from "../../../src/http/http-body.js";

type NoteReader = { id: string; channel: string; name: string };
type NoteGroupRow = Omit<NoteGroup, "notes"> & { notes: string };
const missing = () => new HttpError(404, "Note group not found.");
const denied = () => new HttpError(403, "You cannot change this group.");
const decode = (row: NoteGroupRow): NoteGroup => ({ ...row, notes: JSON.parse(row.notes) });

async function update(tx: SqliteExecutor, channel: string, change: NoteChange, guest?: NoteReader) {
	if (change.action === "create") {
		if (guest) throw denied();
		if (await tx.get("SELECT 1 FROM tome_app_notebooks WHERE channel=? LIMIT 1 OFFSET 11", channel))
			throw new HttpError(409, "This chat already has 12 groups of notes.");
		const id = randomUUID();
		await tx.run(
			"INSERT INTO tome_app_notebooks(id,channel,title,revision,access,notes) VALUES(?,?,?,1,'private','[]')",
			id,
			channel,
			change.title.trim(),
		);
		return { id };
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
		(row.access !== "edit" ||
			change.action === "grant" ||
			change.action === "delete" ||
			change.action === "access" ||
			change.action === "rename")
	)
		throw denied();
	if (row.revision !== change.revision)
		throw new HttpError(409, "This group changed. Check the latest notes before saving again.");
	const group = decode(row);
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
	if (change.action === "rename") group.title = change.title.trim();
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
		group.notes.push(write(change.text, randomUUID()));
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

export async function notes(
	{ req, res, method }: ApiRequest,
	db: SqliteDatabase,
	scope: { channel: string } | { member: string; sessionHash: string },
) {
	if (method !== "GET" && method !== "POST") throw missing();
	const change = method === "POST" ? parseSchema(NoteChangeSchema, await readJsonBody(req, 65536)) : undefined;
	const handle = async (tx: SqliteExecutor) => {
		let guest: NoteReader | undefined;
		if ("member" in scope) {
			guest = await tx.get<NoteReader>(
				"SELECT id,name,channel_id AS channel FROM tome_app_guest_access WHERE id=? AND session_hash=? AND expires>?",
				scope.member,
				scope.sessionHash,
				Date.now(),
			);
			if (!guest) throw new HttpError(401, "Access ended.");
		} else if (!(await tx.get("SELECT 1 FROM tome_app_channels WHERE id=? AND started_by='user'", scope.channel)))
			throw missing();
		const channel = "channel" in scope ? scope.channel : guest?.channel;
		if (!channel) throw missing();
		if (change) return update(tx, channel, change, guest);
		if (guest)
			return (
				await tx.all<NoteGroupRow>(
					"SELECT id,title,revision,access,notes FROM tome_app_shared_notes WHERE member=? ORDER BY position",
					guest.id,
				)
			).map(decode);
		const groups = (
			await tx.all<NoteGroupRow>(
				"SELECT id,title,revision,access,notes FROM tome_app_notebooks WHERE channel=? ORDER BY rowid",
				channel,
			)
		).map(decode);
		for (const group of groups) {
			if (group.access !== "private")
				group.members = await tx.all<NonNullable<NoteGroup["members"]>[number]>(
					"SELECT m.principal AS id,m.name,coalesce(g.access,'none') AS access FROM tome_app_guest_access m LEFT JOIN tome_app_resource_grants g ON m.principal=g.member AND g.channel=m.channel_id AND g.extension=':notes' AND g.resource=? WHERE m.channel_id=? AND m.expires>? ORDER BY m.name,m.principal",
					group.id,
					channel,
					Date.now(),
				);
		}
		return groups;
	};
	sendJson(res, 200, await (!change && db.readTransaction ? db.readTransaction(handle) : db.transaction(handle)));
}

export const notesApp: AppExtension = {
	name: "notes",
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
