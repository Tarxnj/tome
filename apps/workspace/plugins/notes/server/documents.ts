import { randomUUID } from "node:crypto";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import { HttpError } from "@tome/kit/http";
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

export function checkDocumentLength(length: number) {
	if (length > documentLimit) throw new HttpError(413, "A document can contain up to 2,097,152 UTF-16 units.");
}

export function checkText(text: string) {
	checkDocumentLength(text.length);
	if (!text.isWellFormed() || /[\r\0]/.test(text)) throw new HttpError(400, "Use valid text with LF line breaks.");
}

export function checkAgentText(text: string) {
	checkText(text);
	if (Buffer.byteLength(text, "utf8") > 2 * 1024 * 1024)
		throw new HttpError(413, "An agent can write up to 2 MiB of UTF-8 text.");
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
	{ initial, kind }: { initial?: string; kind?: DocumentSummary["kind"] } = {},
) {
	const id = group?.id ?? (await newGroup(tx, channel, kind === "board" ? "Boards" : "Documents"));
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
	if (initial !== undefined) checkAgentText(initial);
	const agent = initial !== undefined;
	await tx.run(
		"INSERT INTO tome_app_documents(id,notebook,title,agent,text,version,token,author,updated_at,kind) VALUES(?,?,?,?,?,0,?,?,?,?)",
		document,
		id,
		title.trim(),
		agent ? "edit" : "none",
		initial ?? "",
		randomUUID(),
		agent ? "tome" : "Owner",
		Date.now(),
		kind ?? "text",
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
	const rows = await tx.all<Omit<DocumentSummary, "kind"> & { notebook: string; kind: "board" | "text" }>(
		"SELECT notebook,id,title,agent,kind FROM tome_app_documents WHERE notebook IN (SELECT value FROM json_each(?)) ORDER BY rowid",
		JSON.stringify(groups.map((g) => g.id)),
	);
	for (const { notebook, kind, ...summary } of rows) {
		const group = groups.find((g) => g.id === notebook);
		if (group) {
			group.documents ??= [];
			group.documents.push(kind === "board" ? { ...summary, kind } : summary);
		}
	}
	return groups;
}
