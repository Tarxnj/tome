import { createHash, createHmac, randomUUID } from "node:crypto";
import { rebaseUpdates, type Update } from "@codemirror/collab";
import { ChangeSet, Text, type ChangeDesc } from "@codemirror/state";
import { HttpError } from "@tome/spine/http";
import type { SqliteExecutor } from "@tome/spine/sqlite";
import { documentLimit, type TextChanges, type DocumentSync } from "@tome/shared";
import { changedDocument, checkText, type StoredDocument } from "./documents.js";

const retainedUpdates = 256;

interface StoredUpdate {
	base_token: string;
	client: string;
	batch: string;
	changes: string;
}
export function fingerprint(...parts: unknown[]) {
	return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

// Bind the cursor to a prior read by this editor. Knowing an old revision number alone must
// never let a new reader recover deleted text. Access is separately checked on every request.
export function proof(secret: string, clientID: string, audience: string) {
	return createHmac("sha256", secret).update(clientID).update(audience).digest("hex");
}

const lowSurrogate = /[\uDC00-\uDFFF]/g;
type HistoryUpdate = Update & { removedPairs?: number[] };

// A stale edit must be valid before rebasing, even if a later writer deleted the emoji.
// Retain only the offsets inside removed pairs, never the deleted text.
function encode(changes: ChangeSet, before: Text) {
	const removedPairs: number[] = [];
	changes.iterChangedRanges((from, to) => {
		for (const match of before.sliceString(from, to).matchAll(lowSurrogate)) removedPairs.push(from + match.index);
	});
	return JSON.stringify(removedPairs.length ? { changes, removedPairs } : changes);
}

function decode(row: StoredUpdate): HistoryUpdate {
	const saved: unknown[] | { changes: unknown[]; removedPairs: number[] } = JSON.parse(row.changes);
	const { changes, removedPairs } = Array.isArray(saved) ? { changes: saved, removedPairs: [] } : saved;
	return { changes: ChangeSet.fromJSON(changes), removedPairs, clientID: row.client };
}

function mapPairs(pairs: Uint8Array, changes: ChangeDesc) {
	const next = new Uint8Array(changes.newLength);
	changes.iterGaps((from, to, length) => next.set(pairs.subarray(from, from + length), to));
	return next;
}

function incoming(updates: TextChanges[], text: string, over: HistoryUpdate[], clientID: string) {
	let pairs = new Uint8Array(text.length);
	for (const match of text.matchAll(lowSurrogate)) pairs[match.index] = 1;
	for (const { changes, removedPairs } of over.toReversed()) {
		pairs = mapPairs(pairs, changes.invertedDesc);
		for (const index of removedPairs ?? []) pairs[index] = 1;
	}
	return updates.map((splices, index) => {
		let offset = 0;
		for (const { from, to, insert } of splices) {
			if (from < offset || from > to || to > pairs.length || pairs[from] || pairs[to])
				throw new HttpError(400, "Invalid edit range.");
			checkText(insert);
			offset = to;
		}
		const changes = ChangeSet.of(splices, pairs.length);
		if (changes.newLength > documentLimit) throw new HttpError(413, "Document too long.");
		if (index + 1 < updates.length) {
			pairs = mapPairs(pairs, changes);
			changes.iterChanges((_from, _to, start, _end, insert) => {
				for (const match of insert.toString().matchAll(lowSurrogate)) pairs[start + match.index] = 1;
			});
		}
		return { changes, clientID };
	});
}

function outgoing({ changes, clientID }: Update) {
	const edits: TextChanges = [];
	changes.iterChanges((from, to, _start, _end, text) => edits.push({ from, to, insert: text.toString() }), true);
	return { changes: edits, clientID };
}

export async function commitUpdates(
	tx: SqliteExecutor,
	doc: StoredDocument,
	updates: readonly Update[],
	author: string,
	batch: string,
) {
	let text = Text.of(doc.text.split("\n"));
	for (const { changes, clientID } of updates) {
		const stored = encode(changes, text);
		text = changes.apply(text);
		checkText(text.toString());
		await tx.run(
			"INSERT INTO tome_app_document_updates(document,version,base_token,client,batch,changes) VALUES(?,?,?,?,?,?)",
			doc.id,
			++doc.version,
			doc.token,
			clientID,
			batch,
			stored,
		);
		doc.token = randomUUID();
	}
	doc.text = text.toString();
	doc.author = author;
	await tx.run(
		"UPDATE tome_app_documents SET text=?,version=?,token=?,author=?,updated_at=? WHERE id=?",
		doc.text,
		doc.version,
		doc.token,
		doc.author,
		Date.now(),
		doc.id,
	);
	// Keep only a bounded catch-up window, even when large pastes replace the entire page.
	await tx.run(
		`DELETE FROM tome_app_document_updates WHERE document=? AND version<=max(?,coalesce((
		SELECT max(version) FROM (
			SELECT version,sum(length(CAST(changes AS BLOB))) OVER (ORDER BY version DESC) AS bytes
			FROM tome_app_document_updates WHERE document=?
		) WHERE bytes>2097152
	),0))`,
		doc.id,
		doc.version - retainedUpdates,
		doc.id,
	);
}

async function changesAfter(tx: SqliteExecutor, doc: StoredDocument, version: number) {
	const behind = doc.version - version;
	if (behind < 0 || behind > retainedUpdates) throw changedDocument();
	const rows = behind
		? await tx.all<StoredUpdate>(
				"SELECT base_token,client,batch,changes FROM tome_app_document_updates WHERE document=? AND version>? ORDER BY version",
				doc.id,
				version,
			)
		: [];
	if (rows.length !== behind) throw changedDocument();
	return rows;
}

// Walk the surviving passage back through intervening edits. A new copy of the same words
// elsewhere in the document is not the passage originally selected by the agent.
export async function passageSurvived(
	tx: SqliteExecutor,
	doc: StoredDocument,
	version: number,
	from: number,
	length: number,
) {
	if (version === doc.version) return true;
	if (!length || version > doc.version) return false;
	const rows = await changesAfter(tx, doc, version);
	for (const row of rows.reverse()) {
		const change = decode(row).changes.invertedDesc;
		let touched = false;
		change.iterChangedRanges((start, end) => {
			if (start < from + length && end > from) touched = true;
		});
		if (touched) return false;
		from = change.mapPos(from, 1);
	}
	return true;
}

export async function synchronize(
	tx: SqliteExecutor,
	doc: StoredDocument,
	request: Extract<DocumentSync, { version: number }>,
	clientID: string,
	author: string,
	audience: string,
) {
	const rows = await changesAfter(tx, doc, request.version);
	if (proof(rows[0]?.base_token ?? doc.token, clientID, audience) !== request.token) throw changedDocument();
	const over = rows.map(decode);
	if (request.updates) {
		// There is only one batch in flight per editor. Retries must describe exactly that batch.
		const batch = fingerprint(request.version, request.updates);
		const previous = rows.find((row) => row.client === clientID);
		if (previous && previous.batch !== batch) throw changedDocument();
		if (!previous) {
			const changes = incoming(request.updates, doc.text, over, clientID);
			const accepted = rebaseUpdates(changes, over);
			await commitUpdates(tx, doc, accepted, author, batch);
			over.push(...accepted);
		}
	}
	return over.map(outgoing);
}
