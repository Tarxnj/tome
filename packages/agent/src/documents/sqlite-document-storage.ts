import { captureDocumentSelection } from "./document-selection.ts";
import { sqliteSelection, type SelectionSql } from "./sqlite-selection.ts";
import type { HistorySegment } from "../store/fork-history.ts";
import { readForkDocuments } from "./fork-documents.ts";
import { writeOne } from "../store/sqlite/write-one.ts";
import { parseJson } from "@tome/kit/json";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import {
	conversationId as parseConversationId,
	type ConversationId,
	validateStorageKey,
} from "../conversations/record-ids.ts";
import {
	captureDocumentPage,
	checkedBody,
	checkedSequence,
	detachedIdentity,
	documentKey,
	documentScopeId,
} from "./document-records.ts";
import type {
	DocumentBody,
	DocumentIdentity,
	DocumentKeyPage,
	DocumentSelection,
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
	readonly selectionVersion = 2;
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
	async #scan(
		sql: SqliteExecutor,
		query: DocumentQuery,
		{
			through = Number.MAX_SAFE_INTEGER,
			page,
			selection,
		}: { through?: number; page?: Pick<DocumentKeyPage, "after" | "limit">; selection?: SelectionSql } = {},
	): Promise<readonly StoredDocument[]> {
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
		if (page?.after !== undefined) {
			where.push("d.doc_key > ?");
			params.push(page.after);
		}
		if (selection) {
			where.push(...selection.conditions);
			params.push(...selection.params);
		}
		params.push(through);
		if (selection) params.push(...selection.orderParams);
		if (page) params.push(page.limit);
		const filterSql = where.length > 0 ? `${where.join(" AND ")} AND ` : "";
		const rows = await sql.all<DocumentRow>(
			`SELECT d.* FROM ${this.#context.prefix}documents d WHERE ${filterSql}d.seq = (SELECT MAX(h.seq) FROM ${this.#context.prefix}documents h WHERE h.scope_kind = d.scope_kind AND h.scope_id = d.scope_id AND h.name = d.name AND h.doc_key = d.doc_key AND h.seq <= ?) ORDER BY ${selection?.order ?? "d.scope_kind, d.scope_id, d.name, d.doc_key"}${page ? " LIMIT ?" : ""}`,
			...params,
		);
		return rows.map(fromRow);
	}
	async selectPage(request: DocumentSelection) {
		const page = captureDocumentSelection(request);
		const { scope, name, limit } = page;
		const selection = sqliteSelection(page);
		if (!selection) return undefined;
		return this.#context.read((sql) => this.#scan(sql, { scope, name }, { page: { limit }, selection }));
	}
	async scanPage(request: DocumentKeyPage) {
		const { scope, name, ...page } = captureDocumentPage(request);
		return this.#context.read((sql) => this.#scan(sql, { scope, name }, { page }));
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
		const address = [identity.scope.kind, documentScopeId(identity.scope), identity.name, identity.key] as const;
		await writeOne(
			sql,
			"document",
			`INSERT INTO ${this.#context.prefix}documents (scope_kind, scope_id, name, doc_key, seq, incarnation, version, history, fork_policy, retired, value_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(scope_kind, scope_id, name, doc_key, seq) DO UPDATE SET incarnation = excluded.incarnation, version = excluded.version, history = excluded.history, fork_policy = excluded.fork_policy, retired = excluded.retired, value_json = excluded.value_json`,
			...address,
			sequence,
			body.incarnation,
			body.version,
			body.history,
			body.forkPolicy,
			body.retired ? 1 : 0,
			JSON.stringify(body.value),
		);
		if (body.history === "latest") {
			await sql.run(
				`DELETE FROM ${this.#context.prefix}documents
				 WHERE scope_kind=? AND scope_id=? AND name=? AND doc_key=? AND incarnation=? AND history='latest' AND seq<?`,
				...address,
				body.incarnation,
				sequence,
			);
		}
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
			await writeOne(
				sql,
				"task document owner",
				`INSERT INTO ${this.#context.prefix}document_task_scopes (run_id, retired) VALUES (?, 0)`,
				runId,
			);
		else if (current.retired === 1)
			await writeOne(
				sql,
				"task document owner",
				`UPDATE ${this.#context.prefix}document_task_scopes SET retired = 0 WHERE run_id = ?`,
				runId,
			);
	}
	async retireTask(sql: SqliteExecutor, runId: string): Promise<void> {
		await writeOne(
			sql,
			"task document owner",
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
		ancestry: readonly HistorySegment[],
	): Promise<void> {
		const copies = await readForkDocuments(ancestry, childId, atSequence, (conversationId, through) =>
			this.#scan(sql, { scope: { kind: "conversation", conversationId }, includeRetired: true }, { through }),
		);
		for (const copy of copies) await this.#insert(sql, copy.identity, copy, copy.sequence);
	}
}
