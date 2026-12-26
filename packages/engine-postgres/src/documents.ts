import { cloneJson, parseJson, isRecord } from "@tome/spine/json";
import {
	conversationId as parseConversationId,
	type ConversationId,
	type DocumentReader,
	type DocumentScope,
	type DocumentStorage,
	type StoredDocument,
} from "@tome/agent";
import {
	checkedBody,
	checkedSequence,
	documentKey,
	documentScopeId,
	matchesDocument,
	validateStorageKey,
} from "@tome/agent/store/records";
import { compareRecordKeys } from "@tome/core/engine";
import { toNumber, type PostgresExecutor, type PostgresDatabase } from "./database.ts";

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

async function records(sql: PostgresExecutor, p: string, scope?: DocumentScope, max = Number.MAX_SAFE_INTEGER) {
	const result = await sql.query<DocumentRow>(
		`SELECT DISTINCT ON (document_key) document_key, seq, record_json FROM ${p}documents WHERE seq <= $1
 ${scope ? "AND scope_kind=$2 AND scope_id=$3" : ""} ORDER BY document_key,seq DESC`,
		scope ? [max, scope.kind, documentScopeId(scope)] : [max],
	);
	return result.rows.map(decode);
}

export function postgresDocumentReader(sql: PostgresExecutor, p: string): DocumentReader {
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
		async scan(input = {}) {
			const query = cloneJson(input);
			if (query.name !== undefined) validateStorageKey(query.name, "Document name");
			const rows = await records(sql, p, query.scope);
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

async function write(sql: PostgresExecutor, p: string, row: StoredDocument) {
	const scope = row.identity.scope;
	const key = documentKey(row.identity);
	if (row.history === "latest") await sql.query(`DELETE FROM ${p}documents WHERE document_key=$1`, [key]);
	await sql.query(
		`INSERT INTO ${p}documents(document_key,seq,scope_kind,scope_id,record_json) VALUES ($1,$2,$3,$4,$5)
 ON CONFLICT (document_key,seq) DO UPDATE SET record_json=excluded.record_json`,
		[key, row.sequence, scope.kind, documentScopeId(scope), JSON.stringify(row)],
	);
}

export function postgresDocuments(
	db: PostgresDatabase,
	p: string,
	context: {
		sequence: (sql: PostgresExecutor) => Promise<number>;
		conversation: (sql: PostgresExecutor, id: ConversationId) => Promise<unknown>;
		revision: (sql: PostgresExecutor) => Promise<number>;
		emit: () => void;
	},
): DocumentStorage {
	return {
		...postgresDocumentReader(db, p),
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
				const outcome = change(await postgresDocumentReader(sql, p).snapshot(identity));
				if (outcome.document !== undefined) {
					await write(sql, p, { ...checkedBody(outcome.document), identity, sequence });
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
	await sql.query(`INSERT INTO ${p}document_tasks VALUES ($1,true) ON CONFLICT (run_id) DO UPDATE SET retired=true`, [
		runId,
	]);
	const live = await postgresDocumentReader(sql, p).scan({ scope: { kind: "task", runId } });
	for (const item of live) await write(sql, p, { ...item, sequence, retired: true });
	return live.length > 0;
}

export async function forkDocuments(
	sql: PostgresExecutor,
	p: string,
	parent: ConversationId,
	child: ConversationId,
	at: number,
) {
	const latest = new Map<string, StoredDocument>();
	const historical = new Map<string, StoredDocument>();
	let id = parent;
	let max = Number.MAX_SAFE_INTEGER;
	for (;;) {
		const scope = { kind: "conversation", conversationId: id } as const;
		for (const [target, cutoff] of [
			[latest, max],
			[historical, Math.min(at, max)],
		] as const) {
			for (const record of await records(sql, p, scope, cutoff)) {
				const key = JSON.stringify([record.identity.name, record.identity.key]);
				if (!target.has(key)) target.set(key, record);
			}
		}
		const previous = (
			await sql.query<{ parent_id: number | string; seq: number | string }>(
				`SELECT c.parent_id,e.seq FROM ${p}conversations c JOIN ${p}entries e ON e.id=c.fork_at_entry_id WHERE c.id=$1`,
				[id],
			)
		).rows[0];
		if (!previous) break;
		id = parseConversationId(toNumber(previous.parent_id));
		max = Math.min(max, toNumber(previous.seq));
	}
	for (const [key, record] of latest) {
		const item = record.forkPolicy === "asOf" ? historical.get(key) : record;
		if (!item || item.retired || item.forkPolicy === "initial") continue;
		await write(sql, p, {
			...item,
			identity: { ...item.identity, scope: { kind: "conversation", conversationId: child } },
			incarnation: 1,
			sequence: at,
		});
	}
}
