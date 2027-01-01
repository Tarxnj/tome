import { selectionQuery } from "./document-selection.ts";
import { cloneJson, parseJson, isRecord } from "@tome/kit/json";
import {
	conversationId as parseConversationId,
	type ConversationId,
	type DocumentKeyPage,
	type DocumentReader,
	type DocumentScope,
	type DocumentStorage,
	type StoredDocument,
} from "@tome/agent";
import {
	type HistorySegment,
	readForkDocuments,
	captureDocumentPage,
	checkedBody,
	checkedSequence,
	documentKey,
	documentScopeId,
	matchesDocument,
	validateStorageKey,
} from "@tome/agent/store/records";
import { compareRecordKeys } from "@tome/core/engine";
import { writeOne, toNumber, type PostgresExecutor, type PostgresDatabase } from "./database.ts";

type DocumentRow = { record_json: string; document_key: string; seq: number | string };
function decode(row: DocumentRow): StoredDocument {
	const stored = parseJson(row.record_json);
	if (!isRecord(stored) || !isRecord(stored.identity) || !isRecord(stored.identity.scope))
		throw new TypeError("Invalid stored document");
	const { name, key, scope } = stored.identity;
	const { sequence, history, version, incarnation, retired, value, forkPolicy } = stored;
	if (
		typeof name !== "string" ||
		typeof key !== "string" ||
		typeof sequence !== "number" ||
		sequence !== toNumber(row.seq) ||
		typeof version !== "number" ||
		typeof incarnation !== "number" ||
		typeof retired !== "boolean" ||
		value === undefined ||
		(history !== "rewindable" && history !== "latest") ||
		(forkPolicy !== "current" && forkPolicy !== "initial" && forkPolicy !== "asOf")
	)
		throw new TypeError("Invalid stored document fields");
	let owner: DocumentScope;
	if (scope.kind === "session" && typeof scope.sessionId === "string")
		owner = { kind: "session", sessionId: scope.sessionId };
	else if (scope.kind === "conversation" && typeof scope.conversationId === "number")
		owner = { kind: "conversation", conversationId: parseConversationId(scope.conversationId) };
	else if (scope.kind === "task" && typeof scope.runId === "string") owner = { kind: "task", runId: scope.runId };
	else throw new TypeError("Invalid stored document scope");
	const identity = { scope: owner, name, key };
	if (documentKey(identity) !== row.document_key) throw new Error("Stored document identity does not match the key");
	checkedSequence(sequence);
	return { identity, sequence, ...checkedBody({ incarnation, history, version, forkPolicy, retired, value }) };
}

async function records(
	sql: PostgresExecutor,
	p: string,
	scope?: DocumentScope,
	max = Number.MAX_SAFE_INTEGER,
	name?: string,
) {
	const params: (string | number)[] = [max];
	if (scope) params.push(scope.kind, documentScopeId(scope));
	if (name !== undefined) params.push(name);
	const result = await sql.query<DocumentRow>(
		`SELECT DISTINCT ON (document_key) document_key, seq, record_json FROM ${p}documents WHERE seq <= $1
 ${scope ? "AND scope_kind=$2 AND scope_id=$3" : ""} ${name === undefined ? "" : `AND (document_key::json->>2)=$${params.length}`} ORDER BY document_key,seq DESC`,
		params,
	);
	return result.rows.map(decode);
}

type ReadPage = (read: (tx: PostgresExecutor) => Promise<StoredDocument[]>) => Promise<StoredDocument[]>;

// Read only the address as SQL JSON. Document text may contain escaped NUL, which PostgreSQL cannot decode as text.
async function readPage(sql: PostgresExecutor, p: string, { scope, name, after, limit }: DocumentKeyPage) {
	const found: StoredDocument[] = [];
	const id = documentScopeId(scope);
	const query = { scope, name, includeRetired: true };
	let batch = limit;
	for (;;) {
		const { rows } = await sql.query<DocumentRow>(
			`SELECT d.document_key, d.seq, d.record_json FROM ${p}documents d
			WHERE d.scope_kind=$1 AND d.scope_id=$2 AND (d.document_key::json->>2)=$3
			  AND (d.document_key::json->>3) COLLATE "C" ${after === undefined ? ">=" : ">"} $4
			  AND d.seq=(SELECT MAX(h.seq) FROM ${p}documents h WHERE h.document_key=d.document_key)
			ORDER BY (d.document_key::json->>3) COLLATE "C" LIMIT $5`,
			[scope.kind, id, name, after ?? "", batch],
		);
		for (const row of rows) {
			const record = decode(row);
			if (!matchesDocument(record, query)) throw new TypeError("Stored document scope does not match the page");
			if (!record.retired) found.push(record);
			if (found.length === limit) return found;
			after = record.identity.key;
		}
		if (rows.length < batch) return found;
		// Avoid a round trip per deleted key for a small page. Bound the extra lookahead.
		batch = Math.max(limit - found.length, Math.min(64, batch * 2));
	}
}

export function postgresDocumentReader(
	sql: PostgresExecutor,
	p: string,
	read: ReadPage = (load) => load(sql),
): DocumentReader {
	return {
		async snapshot(identity, { atSequence = Number.MAX_SAFE_INTEGER, expectedIncarnation } = {}) {
			checkedSequence(atSequence);
			const { name } = identity;
			const key = documentKey(identity);
			const result = await sql.query<DocumentRow>(
				`(SELECT document_key,seq,record_json FROM ${p}documents WHERE document_key=$1 ORDER BY seq DESC LIMIT 1)
UNION
(SELECT document_key,seq,record_json FROM ${p}documents WHERE document_key=$1 AND seq<=$2 ORDER BY seq DESC LIMIT 1)
ORDER BY seq DESC`,
				[key, atSequence],
			);
			const [latest, selected] = result.rows;
			const current = latest && decode(latest);
			if (
				expectedIncarnation !== undefined &&
				(!current || current.retired || current.incarnation !== expectedIncarnation)
			)
				throw new Error(`Document handle expired: ${name}`);
			if (selected) return decode(selected);
			return current && current.sequence <= atSequence ? current : undefined;
		},
		selectionVersion: 2,
		async selectPage(request) {
			const query = selectionQuery(p, request);
			if (!query) return undefined;
			const { rows } = await sql.query<DocumentRow & { unsupported: boolean }>(query.statement, query.params);
			if (rows[0]?.unsupported) return undefined;
			return rows.map((row) => {
				const record = decode(row);
				if (!matchesDocument(record, query))
					throw new TypeError("Stored document scope does not match the selection");
				return record;
			});
		},
		async scanPage(request) {
			const page = captureDocumentPage(request);
			return read((tx) => readPage(tx, p, page));
		},
		async scan(input = {}) {
			const query = cloneJson(input);
			if (query.name !== undefined) validateStorageKey(query.name, "Document name");
			const rows = await records(sql, p, query.scope, undefined, query.name);
			return rows
				.filter((item) => matchesDocument(item, query))
				.sort(
					({ identity: a }, { identity: b }) =>
						compareRecordKeys(a.scope.kind, b.scope.kind) ||
						compareRecordKeys(documentScopeId(a.scope), documentScopeId(b.scope)) ||
						compareRecordKeys(a.name, b.name) ||
						compareRecordKeys(a.key, b.key),
				);
		},
	};
}

async function write(sql: PostgresExecutor, p: string, row: StoredDocument, previous?: StoredDocument) {
	const scope = row.identity.scope;
	const key = documentKey(row.identity);
	if (row.history === "latest" && previous?.history === "latest" && previous.incarnation === row.incarnation) {
		await sql.query(`DELETE FROM ${p}documents WHERE document_key=$1 AND seq=$2`, [key, previous.sequence]);
	}
	await writeOne(
		sql,
		"document",
		`INSERT INTO ${p}documents(document_key,seq,scope_kind,scope_id,record_json) VALUES ($1,$2,$3,$4,$5)
 ON CONFLICT (document_key,seq) DO UPDATE SET record_json=excluded.record_json`,
		[key, row.sequence, scope.kind, documentScopeId(scope), JSON.stringify(row)],
	);
}

export function postgresDocuments(
	db: PostgresDatabase,
	p: string,
	context: {
		read: ReadPage;
		sequence: (sql: PostgresExecutor) => Promise<number>;
		conversation: (sql: PostgresExecutor, id: ConversationId) => Promise<unknown>;
		revision: (sql: PostgresExecutor) => Promise<number>;
		emit: () => void;
	},
): DocumentStorage {
	return {
		...postgresDocumentReader(db, p, context.read),
		async mutate(address, change) {
			const identity = cloneJson(address);
			documentKey(identity);
			let changed = false;
			const result = await db.transaction(async (sql) => {
				// The sequence row serializes writers, including competing first acquisitions.
				const sequence = await context.sequence(sql);
				const scope = identity.scope;
				if (scope.kind === "conversation") await context.conversation(sql, scope.conversationId);
				if (scope.kind === "task") {
					const live = await sql.query(
						`SELECT 1 FROM ${p}document_tasks WHERE run_id=$1 AND NOT retired FOR UPDATE`,
						[scope.runId],
					);
					if (!live.rows.length) throw new Error(`Task document owner is not live: ${scope.runId}`);
				}
				const current = await postgresDocumentReader(sql, p).snapshot(identity);
				const outcome = change(current && { ...current });
				if (outcome.document !== undefined) {
					await write(sql, p, { ...checkedBody(outcome.document), identity, sequence }, current);
					await context.revision(sql);
					changed = true;
				}
				return outcome.result;
			});
			if (changed) context.emit();
			return result;
		},
	};
}

export async function retireDocuments(sql: PostgresExecutor, p: string, runId: string, sequence: number) {
	await writeOne(
		sql,
		"task document owner",
		`INSERT INTO ${p}document_tasks VALUES ($1,true) ON CONFLICT (run_id) DO UPDATE SET retired=true`,
		[runId],
	);
	const live = await postgresDocumentReader(sql, p).scan({ scope: { kind: "task", runId } });
	for (const item of live) await write(sql, p, { ...item, sequence, retired: true }, item);
	return live.length > 0;
}

export async function forkDocuments(
	sql: PostgresExecutor,
	p: string,
	segments: readonly HistorySegment[],
	child: ConversationId,
	at: number,
) {
	const copies = await readForkDocuments(segments, child, at, (conversationId, through) =>
		records(sql, p, { kind: "conversation", conversationId }, through),
	);
	for (const copy of copies) await write(sql, p, copy);
}
