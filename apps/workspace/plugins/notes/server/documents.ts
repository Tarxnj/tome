import { randomUUID } from "node:crypto";
import type { SqliteExecutor } from "@tome/spine/sqlite";
import { HttpError } from "@tome/spine/http";
import { documentLimit, type NoteChange, type DocumentSummary, type NoteGroup } from "@tome/shared";

export type StoredDocument = DocumentSummary & {
	notebook: string;
	text: string;
	author: string;
	version: number;
	token: string;
};
export const missingDocument = () => new HttpError(404, "Document not found.");
export const changedDocument = () =>
	new HttpError(409, "The document or its sharing changed. Review the latest version.");

export function checkText(text: string) {
	if (text.length > documentLimit) throw new HttpError(413, "A document can contain up to 65,536 characters.");
	if (!text.isWellFormed() || /[\r\0]/.test(text)) throw new HttpError(400, "Use valid text with LF line breaks.");
}

export async function newGroup(tx: SqliteExecutor, channel: string, title: string) {
	if (await tx.get("SELECT 1 FROM tome_app_notebooks WHERE channel=? LIMIT 1 OFFSET 11", channel))
		throw new HttpError(409, "This chat already has 12 groups of notes.");
	const id = randomUUID();
	await tx.run(
		"INSERT INTO tome_app_notebooks(id,channel,title,revision,access,notes) VALUES(?,?,?,1,'private','[]')",
		id,
		channel,
		title.trim(),
	);
	return id;
}

export async function newDocument(
	tx: SqliteExecutor,
	channel: string,
	title: string,
	group?: { id: string; revision: number },
	initial?: string,
) {
	const id = group?.id ?? (await newGroup(tx, channel, "Documents"));
	if (group) {
		const changed = await tx.runCounted(
			"UPDATE tome_app_notebooks SET revision=revision+1 WHERE id=? AND channel=? AND revision=?",
			id,
			channel,
			group.revision,
		);
		if (!changed) throw changedDocument();
		if (await tx.get("SELECT 1 FROM tome_app_documents WHERE notebook=? LIMIT 1 OFFSET 11", id))
			throw new HttpError(409, "This group already has 12 documents.");
	}
	const document = randomUUID();
	checkText(initial ?? "");
	const agent = initial !== undefined;
	await tx.run(
		"INSERT INTO tome_app_documents(id,notebook,title,agent,text,version,token,author,updated_at) VALUES(?,?,?,?,?,0,?,?,?)",
		document,
		id,
		title.trim(),
		agent ? "edit" : "none",
		initial ?? "",
		randomUUID(),
		agent ? "tome" : "Owner",
		Date.now(),
	);
	return { id, document };
}

export async function manageDocument(tx: SqliteExecutor, change: Extract<NoteChange, { document: string }>) {
	const keys = [change.document, change.id];
	const count =
		change.action === "remove-document"
			? await tx.runCounted(
					"DELETE FROM tome_app_documents WHERE id=? AND notebook=? AND version=?",
					...keys,
					change.version,
				)
			: change.action === "document-access"
				? await tx.runCounted(
						"UPDATE tome_app_documents SET agent=? WHERE id=? AND notebook=?",
						change.agent,
						...keys,
					)
				: await tx.runCounted(
						"UPDATE tome_app_documents SET title=? WHERE id=? AND notebook=?",
						change.title.trim(),
						...keys,
					);
	if (!count) throw changedDocument();
}

export async function withDocuments(tx: SqliteExecutor, groups: NoteGroup[]) {
	if (!groups.length) return groups;
	const rows = await tx.all<DocumentSummary & { notebook: string }>(
		"SELECT notebook,id,title,agent FROM tome_app_documents WHERE notebook IN (SELECT value FROM json_each(?)) ORDER BY rowid",
		JSON.stringify(groups.map((g) => g.id)),
	);
	for (const { notebook, ...summary } of rows) {
		const group = groups.find((g) => g.id === notebook);
		if (group) {
			group.documents ??= [];
			group.documents.push(summary);
		}
	}
	return groups;
}
