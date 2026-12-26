import { parseJson } from "@tome/spine/json";
import type { SqliteExecutor } from "@tome/spine/sqlite";
import {
	conversationId as parseConversationId,
	type ConversationId,
	validateStorageKey,
} from "../conversations/record-ids.ts";
import { checkedBody, checkedSequence, detachedIdentity, documentKey, documentScopeId } from "./document-records.ts";
import type {
	DocumentBody,
	DocumentIdentity,
	DocumentQuery,
	DocumentScope,
	DocumentStorage,
	StoredDocument,
} from "./document-contracts.ts";

type SqliteDocumentContext = {
	readonly prefix: string;
	read<T>(operation: (sql: SqliteExecutor) => Promise<T>): Promise<T>;
	write<T>(operation: (sql: SqliteExecutor) => Promise<T>): Promise<T>;
	sequence(sql: SqliteExecutor): Promise<number>;
	conversation(sql: SqliteExecutor, id: ConversationId): Promise<unknown>;
};
type DocumentRow = {
	scope_kind: string;
	scope_id: string;
	name: string;
	doc_key: string;
	seq: number;
	incarnation: number;
	version: number;
	history: string;
	fork_policy: string;
	retired: number;
	value_json: string;
};

function fromRow(row: DocumentRow): StoredDocument {
	checkedSequence(row.seq);
	if (row.retired !== 0 && row.retired !== 1) throw new TypeError("Invalid document retirement marker");
	let scope: DocumentScope;
	if (row.scope_kind === "session") scope = { kind: "session", sessionId: row.scope_id };
	else if (row.scope_kind === "task") scope = { kind: "task", runId: row.scope_id };
	else if (row.scope_kind === "conversation")
		scope = { kind: "conversation", conversationId: parseConversationId(Number(row.scope_id)) };
	else throw new Error("Invalid stored document scope");
	const identity = { scope, name: row.name, key: row.doc_key };
	documentKey(identity);
	return {
		identity,
		sequence: row.seq,
		...checkedBody({
			incarnation: row.incarnation,
			version: row.version,
			history: row.history,
			forkPolicy: row.fork_policy,
			retired: row.retired === 1,
			value: parseJson(row.value_json),
		}),
	};
}

export class SqliteDocumentStorage implements DocumentStorage {
	readonly #context: SqliteDocumentContext;
	constructor(context: SqliteDocumentContext) {
		this.#context = context;
	}
	async #snapshot(
		sql: SqliteExecutor,
		identity: DocumentIdentity,
		atSequence?: number,
	): Promise<StoredDocument | undefined> {
		documentKey(identity);
		checkedSequence(atSequence);
		const row = await sql.get<DocumentRow>(
			`SELECT * FROM ${this.#context.prefix}documents WHERE scope_kind = ? AND scope_id = ? AND name = ? AND doc_key = ?${atSequence === undefined ? "" : " AND seq <= ?"} ORDER BY seq DESC LIMIT 1`,
			identity.scope.kind,
			documentScopeId(identity.scope),
			identity.name,
			identity.key,
			...(atSequence === undefined ? [] : [atSequence]),
		);
		return row === undefined ? undefined : fromRow(row);
	}
	snapshot(
		address: DocumentIdentity,
		{ atSequence, expectedIncarnation }: { readonly atSequence?: number; readonly expectedIncarnation?: number } = {},
	): Promise<StoredDocument | undefined> {
		const identity = detachedIdentity(address);
		return this.#context.read(async (sql) => {
			if (expectedIncarnation !== undefined) {
				const current = await this.#snapshot(sql, identity);
				if (!current || current.retired || current.incarnation !== expectedIncarnation)
					throw new Error(`Document handle expired: ${identity.name}`);
				if (atSequence === undefined) return current;
			}
			return this.#snapshot(sql, identity, atSequence);
		});
	}
	async #scan(sql: SqliteExecutor, query: DocumentQuery): Promise<readonly StoredDocument[]> {
		const where: string[] = [];
		const params: (string | number)[] = [];
		if (query.scope !== undefined) {
			where.push("d.scope_kind = ? AND d.scope_id = ?");
			params.push(query.scope.kind, documentScopeId(query.scope));
		}
		if (query.name !== undefined) {
			validateStorageKey(query.name, "Document name");
			where.push("d.name = ?");
			params.push(query.name);
		}
		if (query.includeRetired !== true) {
			where.push("d.retired = 0");
		}
		const filterSql = where.length > 0 ? `${where.join(" AND ")} AND ` : "";
		const rows = await sql.all<DocumentRow>(
			`SELECT d.* FROM ${this.#context.prefix}documents d WHERE ${filterSql}d.seq = (SELECT MAX(h.seq) FROM ${this.#context.prefix}documents h WHERE h.scope_kind = d.scope_kind AND h.scope_id = d.scope_id AND h.name = d.name AND h.doc_key = d.doc_key) ORDER BY d.scope_kind, d.scope_id, d.name, d.doc_key`,
			...params,
		);
		return rows.map(fromRow);
	}
	scan(query: DocumentQuery = {}): Promise<readonly StoredDocument[]> {
		const captured = { ...query, ...(query.scope && { scope: { ...query.scope } }) };
		return this.#context.read((sql) => this.#scan(sql, captured));
	}
	async #insert(
		sql: SqliteExecutor,
		identity: DocumentIdentity,
		document: DocumentBody,
		sequence: number,
	): Promise<void> {
		const body = checkedBody(document);
		await sql.run(
			`INSERT INTO ${this.#context.prefix}documents (scope_kind, scope_id, name, doc_key, seq, incarnation, version, history, fork_policy, retired, value_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(scope_kind, scope_id, name, doc_key, seq) DO UPDATE SET incarnation = excluded.incarnation, version = excluded.version, history = excluded.history, fork_policy = excluded.fork_policy, retired = excluded.retired, value_json = excluded.value_json`,
			identity.scope.kind,
			documentScopeId(identity.scope),
			identity.name,
			identity.key,
			sequence,
			body.incarnation,
			body.version,
			body.history,
			body.forkPolicy,
			body.retired ? 1 : 0,
			JSON.stringify(body.value),
		);
	}
	mutate<T>(
		address: DocumentIdentity,
		change: (current: StoredDocument | undefined) => { readonly document?: DocumentBody; readonly result: T },
	): Promise<T> {
		const identity = detachedIdentity(address);
		return this.#context.write(async (sql) => {
			if (identity.scope.kind === "conversation")
				await this.#context.conversation(sql, identity.scope.conversationId);
			if (identity.scope.kind === "task") {
				const task = await sql.get<{ retired: number }>(
					`SELECT retired FROM ${this.#context.prefix}document_task_scopes WHERE run_id = ?`,
					identity.scope.runId,
				);
				if (!task || task.retired === 1)
					throw new Error(`Task document owner is not live: ${identity.scope.runId}`);
			}
			const outcome = change(await this.#snapshot(sql, identity));
			if (outcome.document !== undefined)
				await this.#insert(sql, identity, outcome.document, await this.#context.sequence(sql));
			return outcome.result;
		});
	}
	async startTask(sql: SqliteExecutor, runId: string, restart = false): Promise<void> {
		const current = await sql.get<{ retired: number }>(
			`SELECT retired FROM ${this.#context.prefix}document_task_scopes WHERE run_id = ?`,
			runId,
		);
		if (current?.retired === 1 && !restart) throw new Error(`Task document owner already retired: ${runId}`);
		if (current === undefined)
			await sql.run(
				`INSERT INTO ${this.#context.prefix}document_task_scopes (run_id, retired) VALUES (?, 0)`,
				runId,
			);
		else if (current.retired === 1)
			await sql.run(`UPDATE ${this.#context.prefix}document_task_scopes SET retired = 0 WHERE run_id = ?`, runId);
	}
	async retireTask(sql: SqliteExecutor, runId: string): Promise<void> {
		await sql.run(
			`INSERT INTO ${this.#context.prefix}document_task_scopes (run_id, retired) VALUES (?, 1) ON CONFLICT(run_id) DO UPDATE SET retired = 1`,
			runId,
		);
		const documents = await this.#scan(sql, { scope: { kind: "task", runId } });
		if (!documents.length) return;
		const sequence = await this.#context.sequence(sql);
		for (const current of documents)
			await this.#insert(sql, current.identity, { ...current, retired: true }, sequence);
	}
	async fork(
		sql: SqliteExecutor,
		childId: ConversationId,
		atSequence: number,
		ancestry: readonly { readonly id: ConversationId; readonly maxSequence: number }[],
	): Promise<void> {
		const candidates = new Map<string, StoredDocument>();
		for (const ancestor of ancestry) {
			const rows = await sql.all<DocumentRow>(
				`SELECT d.* FROM ${this.#context.prefix}documents d WHERE scope_kind = 'conversation' AND scope_id = ? AND seq <= ? AND seq = (SELECT MAX(h.seq) FROM ${this.#context.prefix}documents h WHERE h.scope_kind = d.scope_kind AND h.scope_id = d.scope_id AND h.name = d.name AND h.doc_key = d.doc_key AND h.seq <= ?)`,
				String(ancestor.id),
				ancestor.maxSequence,
				ancestor.maxSequence,
			);
			for (const record of rows.map(fromRow)) {
				const key = JSON.stringify([record.identity.name, record.identity.key]);
				if (!candidates.has(key)) candidates.set(key, record);
			}
		}
		for (const record of candidates.values()) {
			if (record.forkPolicy === "initial") continue;
			let chosen: StoredDocument | undefined = record;
			if (record.forkPolicy === "asOf") {
				chosen = undefined;
				for (const ancestor of ancestry) {
					chosen = await this.#snapshot(
						sql,
						{ ...record.identity, scope: { kind: "conversation", conversationId: ancestor.id } },
						Math.min(atSequence, ancestor.maxSequence),
					);
					if (chosen) break;
				}
			}
			if (!chosen || chosen.retired || chosen.forkPolicy === "initial") continue;
			await this.#insert(
				sql,
				{ ...record.identity, scope: { kind: "conversation", conversationId: childId } },
				{ ...chosen, incarnation: 1 },
				atSequence,
			);
		}
	}
}
