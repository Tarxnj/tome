import { parseAppendedEntries } from "@tome/agent/store/records";
import { parseDrainResult } from "@tome/agent/store/records";
import { notifyObserver } from "@tome/core/watch";
import {
	transactionDocuments,
	flushDeferredDocuments,
	type DocumentStorage,
	type ConversationTransaction,
	ConversationNotFound,
	EntryNotVisible,
	conversationId as parseConversationId,
	entryId as parseEntryId,
	ResetEntry,
	type ActiveRunRecord,
	type AdmitResult,
	type AppendEntriesOptions,
	type ConversationId,
	type ConversationReadStore,
	type ConversationRecord,
	type ConversationStore,
	type CreateConversationOptions,
	type Cursor,
	type DrainBoundaryOptions,
	type DrainBoundaryResult,
	type EntryDraft,
	type EntryId,
	type EntryQuery,
	type EntryRecord,
	type ForkStatePolicy,
	type Page,
	type SettleRunOptions,
	type SettleRunResult,
	type SettledSubmissionRecord,
	type SignalBufferOutcome,
	type StreamProgressPayload,
	type StreamProgressRecord,
	type SubmissionDraft,
	type SubmissionId,
	type SubmissionRecord,
	type SubmissionStateStore,
	type UsageState,
} from "@tome/agent";
import {
	useApplicationTransactionScope,
	type ApplicationTransactionScope,
	type RunTerminalScope,
	type StepCommitTransaction,
} from "@tome/core/engine";
import { boundDatabase, postgresTransaction } from "./transactions.ts";
import { postgresDocumentReader, postgresDocuments, retireDocuments, forkDocuments } from "./documents.ts";
import { admitSubmission, settleConversationRun, type SubmissionStore } from "./submissions.ts";
import {
	parseActiveRun,
	parseUsage,
	copyMetadata,
	addUsage,
	recordPageSize,
	buildInputEntry,
	cloneJson,
	materializeEntry,
	entryBindings,
	isStaleWrite,
	selectQueuedInputs,
	validateStorageKey,
} from "@tome/agent/store/records";
import {
	type PgConversationRow,
	type PgEntryRow,
	type PgSubmissionRow,
	type PgStateRow,
	type PgProgressRow,
	decodeConversation,
	decodeEntry,
	decodeSubmission,
	decodeProgress,
} from "./conversation-records.ts";
import type { Usage } from "@tome/ai";
import { randomUUID } from "@tome/core/host";
import { parseJson, copyJson, type JsonValue } from "@tome/core/json";
import type { SnapshotSource } from "@tome/core/observation";
import {
	applyPostgresMigrations,
	toNumber,
	validatePostgresSchemaPrefix,
	type PostgresDatabase,
	type PostgresExecutor,
} from "./database.ts";
import { postgresStoreMigrations } from "./store-schema.ts";

export type PostgresStoreOptions = {
	readonly prefix?: string;
	readonly ownsDb?: boolean;
};

export class PostgresConversationStore implements ConversationStore {
	readonly supportsIdempotentConversationCreation = true;
	readonly supportsIdempotentForks = true;
	readonly supportsRetainedActiveRun = true;
	readonly supportsAtomicContinuations = true;
	readonly supportsAtomicSubmissionState = true;

	readonly #db: PostgresDatabase;
	readonly #p: string;
	readonly #ownsDb: boolean;
	readonly #observationSourceId = randomUUID();
	readonly #commitListeners = new Set<() => void>();
	#revision = 0;

	readonly #submissions: SubmissionStore;
	readonly documents: DocumentStorage;
	readonly #joined = new WeakMap<ApplicationTransactionScope, Promise<ConversationTransaction>>();
	readonly #sequence: number | undefined;
	private constructor(db: PostgresDatabase, prefix: string, options: PostgresStoreOptions, sequence?: number) {
		this.#sequence = sequence;
		this.documents = postgresDocuments(db, prefix, {
			sequence: (sql) => this.#nextCounterTx(sql, "seq"),
			conversation: this.#requireConversationTx.bind(this),
			revision: this.#bumpRevisionTx.bind(this),
			emit: this.#emitCommit.bind(this),
		});
		this.#db = db;
		this.#p = prefix;
		this.#ownsDb = options.ownsDb ?? false;
		this.#submissions = {
			appendRawTx: this.#appendRawTx.bind(this),
			bumpRevisionTx: this.#bumpRevisionTx.bind(this),
			db: this.#db,
			emitCommit: this.#emitCommit.bind(this),
			getStateTx: this.#getStateTx.bind(this),
			latestHeadMarkerTx: this.#latestHeadMarkerTx.bind(this),
			lockConversationTx: this.#lockConversationTx.bind(this),
			nextCounterTx: this.#nextCounterTx.bind(this),
			prefix: this.#p,
			putActiveRunTx: this.#putActiveRunTx.bind(this),
			putStateTx: this.#putStateTx.bind(this),
			putSubmissionTx: this.#putSubmissionTx.bind(this),
			updateStateTx: this.#updateStateTx.bind(this),
			entryTx: this.#entryTx.bind(this),
		};
	}

	static async open(db: PostgresDatabase, options: PostgresStoreOptions = {}): Promise<PostgresConversationStore> {
		const prefix = validatePostgresSchemaPrefix(options.prefix ?? "tome_store_");
		await applyPostgresMigrations(db, `${prefix}schema`, postgresStoreMigrations(prefix));
		return new PostgresConversationStore(db, prefix, options);
	}

	transaction<T>(callback: (tx: ConversationTransaction) => Promise<T>): Promise<T> {
		if (this.#sequence !== undefined) throw new Error("Nested conversation transactions are not supported");
		return postgresTransaction(this.#db, async (scope) =>
			callback(await this.joinTransaction({ kind: "postgres", scope })),
		);
	}

	async joinTransaction({ scope }: StepCommitTransaction): Promise<ConversationTransaction> {
		const hooks = useApplicationTransactionScope(scope);
		const current = this.#joined.get(scope);
		if (current) return current;
		const db = boundDatabase(scope, this.#db);
		const pending = this.#nextCounterTx(db, "seq").then((sequence) => {
			const store = new PostgresConversationStore(db, this.#p, {}, sequence);
			hooks.afterCommit(() => {
				if (store.#revision > 0) this.#emitCommit();
			});
			return { scope, sequence, store, documents: transactionDocuments(this.documents, store.documents, scope) };
		});
		this.#joined.set(scope, pending);
		return pending;
	}

	async prepareTaskDocumentStart(
		runId: string,
		scope: RunTerminalScope,
		options?: { readonly restart?: boolean },
	): Promise<void> {
		if (scope.kind !== "postgres" || scope.owner !== this.#db)
			throw new Error("Document lifecycle requires the same PostgreSQL adapter");
		const live = await scope.sql.query(
			`INSERT INTO ${this.#p}document_tasks(run_id,retired) VALUES ($1,false)
 ON CONFLICT(run_id) DO UPDATE SET retired=false WHERE NOT ${this.#p}document_tasks.retired OR $2 RETURNING run_id`,
			[runId, options?.restart === true],
		);
		if (!live.rows.length) throw new Error(`Task document owner already retired: ${runId}`);
	}

	async prepareTaskDocumentRetirement(runId: string, scope: RunTerminalScope): Promise<void> {
		if (scope.kind !== "postgres" || scope.owner !== this.#db)
			throw new Error("Document lifecycle requires the same PostgreSQL adapter");
		const sequence = await this.#nextCounterTx(scope.sql, "seq");
		if (await retireDocuments(scope.sql, this.#p, runId, sequence)) await this.#bumpRevisionTx(scope.sql);
	}

	#emitCommit(): void {
		this.#revision++;
		for (const listener of [...this.#commitListeners]) {
			notifyObserver(listener);
		}
	}

	subscribeCommits(listener: () => void): () => void {
		this.#commitListeners.add(listener);
		return () => {
			this.#commitListeners.delete(listener);
		};
	}

	observationSource<T>(read: (store: ConversationReadStore) => Promise<T>): SnapshotSource<T> {
		return {
			read: async (context) => {
				context.abortSignal?.throwIfAborted();
				return this.#readTransaction(async (view, sql) => {
					const rev = await this.#currentRevision(sql);
					return {
						cursor: { source: this.#observationSourceId, revision: rev },
						retainedFrom: 0,
						value: await read(view),
					};
				});
			},
			subscribe: (listener) => this.subscribeCommits(listener),
		};
	}

	async #currentRevision(sql: PostgresExecutor): Promise<number> {
		const row = (
			await sql.query<{ value: number | string }>(`SELECT value FROM ${this.#p}counters WHERE name = 'rev'`)
		).rows[0];
		return row ? toNumber(row.value) : this.#revision;
	}

	async #bumpRevisionTx(tx: PostgresExecutor): Promise<number> {
		return this.#nextCounterTx(tx, "rev");
	}

	async #nextCounterTx(tx: PostgresExecutor, name: string): Promise<number> {
		if (name === "seq" && this.#sequence !== undefined) return this.#sequence;
		const row = (
			await tx.query<{ value: number | string }>(
				`INSERT INTO ${this.#p}counters (name, value) VALUES ($1, 1)
				 ON CONFLICT (name) DO UPDATE SET value = ${this.#p}counters.value + 1
				 RETURNING value`,
				[name],
			)
		).rows[0];
		if (!row) throw new Error(`Missing counter after increment: ${name}`);
		return toNumber(row.value);
	}

	async #requireConversationTx(tx: PostgresExecutor, id: ConversationId): Promise<PgConversationRow> {
		const row = (await tx.query<PgConversationRow>(`SELECT * FROM ${this.#p}conversations WHERE id = $1`, [id]))
			.rows[0];
		if (!row) throw new ConversationNotFound(id);
		return row;
	}

	async #lockConversationTx(tx: PostgresExecutor, id: ConversationId): Promise<PgConversationRow> {
		const row = (
			await tx.query<PgConversationRow>(`SELECT * FROM ${this.#p}conversations WHERE id = $1 FOR UPDATE`, [id])
		).rows[0];
		if (!row) throw new ConversationNotFound(id);
		return row;
	}

	async #historyRowsTx(
		tx: PostgresExecutor,
		query: EntryQuery & { headsOnly?: boolean },
		count: number,
		cursor?: Cursor,
	): Promise<readonly PgEntryRow[]> {
		const params: number[] = [];
		const bind = (value: number) => `$${params.push(value)}`;
		const segments: string[] = [];
		const seen = new Set<ConversationId>();
		let id = query.conversationId;
		let ceiling: number | undefined = query.maxEntryId;
		// Every ancestor is capped by the earliest fork on the way back to it.
		for (;;) {
			if (seen.has(id)) throw new Error(`Cycle in conversation history at ${id}`);
			seen.add(id);
			const { parent_id, fork_at_entry_id } = await this.#requireConversationTx(tx, id);
			const owner = `conversation_id = ${bind(id)}`;
			segments.push(ceiling === undefined ? owner : `(${owner} AND id <= ${bind(ceiling)})`);
			if (parent_id === null) break;
			if (fork_at_entry_id === null) throw new Error(`Missing fork boundary for conversation ${id}`);
			ceiling = Math.min(ceiling ?? Infinity, toNumber(fork_at_entry_id));
			id = parseConversationId(toNumber(parent_id));
		}
		const descending = query.order === "descending";
		const where = [`(${segments.join(" OR ")})`];
		if (query.headsOnly) where.push("head IS NOT NULL");
		if (query.minEntryId !== undefined) where.push(`id >= ${bind(query.minEntryId)}`);
		if (cursor !== undefined) where.push((descending ? "id < " : "id > ") + bind(Number(cursor)));
		return (
			await tx.query<PgEntryRow>(
				`SELECT * FROM ${this.#p}entries WHERE ${where.join(" AND ")} ORDER BY id ${descending ? "DESC" : "ASC"} LIMIT ${bind(count)}`,
				params,
			)
		).rows;
	}

	async #entryTx(tx: PostgresExecutor, conversationId: ConversationId, id: EntryId) {
		const [row] = await this.#historyRowsTx(tx, { conversationId, minEntryId: id, maxEntryId: id }, 1);
		return row && decodeEntry(row);
	}

	async #latestIdTx(tx: PostgresExecutor, conversationId: ConversationId) {
		const conversation = await this.#requireConversationTx(tx, conversationId);
		const { rows } = await tx.query<Pick<PgEntryRow, "id">>(
			`SELECT id FROM ${this.#p}entries WHERE conversation_id=$1 ORDER BY id DESC LIMIT 1`,
			[conversationId],
		);
		const last = rows[0]?.id ?? conversation.fork_at_entry_id;
		return last === null ? undefined : parseEntryId(toNumber(last));
	}

	async #latestHeadMarkerTx(
		tx: PostgresExecutor,
		conversationId: ConversationId,
		atOrBeforeEntryId?: EntryId,
	): Promise<(EntryRecord & { readonly head: EntryId }) | undefined> {
		const [row] = await this.#historyRowsTx(
			tx,
			{
				conversationId,
				order: "descending",
				headsOnly: true,
				...(atOrBeforeEntryId !== undefined && { maxEntryId: atOrBeforeEntryId }),
			},
			1,
		);
		if (!row) return;
		const entry = decodeEntry(row);
		return entry.head === undefined ? undefined : { ...entry, head: entry.head };
	}

	async #resolveAsOfStateTx(
		tx: PostgresExecutor,
		ownerConvId: ConversationId,
		namespace: string,
		maxSeq: number,
	): Promise<{ readonly seq: number; readonly value: JsonValue; readonly forkPolicy: ForkStatePolicy } | undefined> {
		let cur: ConversationId | undefined = ownerConvId;
		let seqLimit = maxSeq;
		while (cur !== undefined) {
			const row = (
				await tx.query<PgStateRow>(
					`SELECT * FROM ${this.#p}state
					 WHERE conversation_id = $1 AND namespace = $2 AND seq <= $3
					 ORDER BY seq DESC LIMIT 1`,
					[cur, namespace, seqLimit],
				)
			).rows[0];
			if (row) {
				const policy = row.fork_policy as ForkStatePolicy;
				if (cur === ownerConvId || policy === "asOf") {
					return { seq: toNumber(row.seq), value: parseJson(row.value_json), forkPolicy: policy };
				}
				return undefined;
			}
			const convRow: PgConversationRow | undefined = (
				await tx.query<PgConversationRow>(`SELECT * FROM ${this.#p}conversations WHERE id = $1`, [cur])
			).rows[0];
			if (!convRow || convRow.parent_id === null || convRow.fork_at_entry_id === null) break;
			const forkEntry = (
				await tx.query<{ seq: number | string }>(`SELECT seq FROM ${this.#p}entries WHERE id = $1`, [
					toNumber(convRow.fork_at_entry_id),
				])
			).rows[0];
			if (!forkEntry) break;
			cur = parseConversationId(toNumber(convRow.parent_id));
			seqLimit = Math.min(seqLimit, toNumber(forkEntry.seq));
		}
		return undefined;
	}

	async #appendRawTx(
		tx: PostgresExecutor,
		conversationId: ConversationId,
		drafts: readonly EntryDraft[],
		now: number,
	): Promise<EntryRecord[]> {
		const created: EntryRecord[] = [];
		for (const draft of drafts) {
			const entryId = parseEntryId(await this.#nextCounterTx(tx, "entry_id"));
			const seq = await this.#nextCounterTx(tx, "seq");
			const entry = materializeEntry(conversationId, entryId, seq, draft, now);
			await tx.query(
				`INSERT INTO ${this.#p}entries (id, conversation_id, seq, kind, timestamp, data_json, model_json, head, edits_json)
				 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
				entryBindings(entry),
			);
			created.push(entry);
		}
		return created;
	}

	async #putSubmissionTx(tx: PostgresExecutor, record: SubmissionRecord): Promise<void> {
		await tx.query(
			`INSERT INTO ${this.#p}submissions (
				id, conversation_id, type, request_id, delivery, draft_json, status, created_at, entry_id, run_id, settlement_json
			) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
			ON CONFLICT (id) DO UPDATE SET
				status = EXCLUDED.status,
				entry_id = EXCLUDED.entry_id,
				run_id = EXCLUDED.run_id,
				settlement_json = EXCLUDED.settlement_json`,
			[
				record.id,
				record.conversationId,
				record.type,
				record.requestId ?? null,
				record.delivery ?? null,
				JSON.stringify(cloneJson(record.draft)),
				record.status,
				record.createdAt,
				record.entryId ?? null,
				record.runId ?? null,
				record.settlement === undefined ? null : JSON.stringify(cloneJson(record.settlement)),
			],
		);
	}

	async #putActiveRunTx(
		tx: PostgresExecutor,
		conversationId: ConversationId,
		active: ActiveRunRecord | null,
	): Promise<void> {
		await tx.query(`UPDATE ${this.#p}conversations SET active_run_json = $1 WHERE id = $2`, [
			active === null ? null : JSON.stringify(cloneJson(active)),
			conversationId,
		]);
	}

	async #putStateTx<T>(
		tx: PostgresExecutor,
		conversationId: ConversationId,
		namespace: string,
		value: T,
		options?: { readonly forkPolicy?: ForkStatePolicy; readonly idempotencyKey?: string },
	): Promise<void> {
		await this.#requireConversationTx(tx, conversationId);
		const idKey =
			options?.idempotencyKey === undefined
				? undefined
				: JSON.stringify([conversationId, namespace, options.idempotencyKey]);
		if (idKey !== undefined) {
			const hit = (
				await tx.query<{ result_json: string }>(
					`SELECT result_json FROM ${this.#p}idempotency WHERE scope = 'state' AND idempotency_key = $1`,
					[idKey],
				)
			).rows[0];
			if (hit) return;
		}
		const cloned = copyJson(value, { omitUndefinedProperties: true });
		const latest = (
			await tx.query<{ fork_policy: string }>(
				`SELECT fork_policy FROM ${this.#p}state WHERE conversation_id = $1 AND namespace = $2 ORDER BY seq DESC LIMIT 1`,
				[conversationId, namespace],
			)
		).rows[0];
		const forkPolicy = options?.forkPolicy ?? (latest?.fork_policy as ForkStatePolicy | undefined) ?? "asOf";
		const seq = await this.#nextCounterTx(tx, "seq");
		if (forkPolicy !== "asOf") {
			await tx.query(
				`DELETE FROM ${this.#p}state WHERE conversation_id = $1 AND namespace = $2 AND fork_policy <> 'asOf'`,
				[conversationId, namespace],
			);
		}
		await tx.query(
			`INSERT INTO ${this.#p}state (conversation_id, namespace, seq, fork_policy, value_json) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (conversation_id,namespace,seq) DO UPDATE SET fork_policy=excluded.fork_policy,value_json=excluded.value_json`,
			[conversationId, namespace, seq, forkPolicy, JSON.stringify(cloned)],
		);
		if (idKey !== undefined) {
			await tx.query(
				`INSERT INTO ${this.#p}idempotency (scope, idempotency_key, result_json) VALUES ('state', $1, $2) ON CONFLICT DO NOTHING`,
				[idKey, JSON.stringify(cloned)],
			);
		}
		await this.#bumpRevisionTx(tx);
	}

	async #recordUsageTx(
		tx: PostgresExecutor,
		conversationId: ConversationId,
		bucket: "models" | "tools",
		key: string,
		usage: Usage,
		idempotencyKey?: string,
	): Promise<void> {
		const idKey =
			idempotencyKey === undefined ? undefined : JSON.stringify([conversationId, bucket, key, idempotencyKey]);
		if (idKey !== undefined) {
			const hit = (
				await tx.query<{ result_json: string }>(
					`SELECT result_json FROM ${this.#p}idempotency WHERE scope = 'usage' AND idempotency_key = $1`,
					[idKey],
				)
			).rows[0];
			if (hit) return;
		}
		const existing = (
			await tx.query<{ usage_json: string }>(
				`SELECT usage_json FROM ${this.#p}usage WHERE conversation_id = $1 AND bucket = $2 AND key = $3 FOR UPDATE`,
				[conversationId, bucket, key],
			)
		).rows[0];
		const next = addUsage(existing ? parseUsage(existing.usage_json) : undefined, cloneJson(usage));
		await tx.query(
			`INSERT INTO ${this.#p}usage (conversation_id, bucket, key, usage_json) VALUES ($1, $2, $3, $4)
			 ON CONFLICT (conversation_id, bucket, key) DO UPDATE SET usage_json = EXCLUDED.usage_json`,
			[conversationId, bucket, key, JSON.stringify(next)],
		);
		if (idKey !== undefined) {
			await tx.query(
				`INSERT INTO ${this.#p}idempotency (scope, idempotency_key, result_json) VALUES ('usage', $1, 'true') ON CONFLICT DO NOTHING`,
				[idKey],
			);
		}
	}

	readTransaction<T>(callback: (store: ConversationReadStore) => Promise<T>): Promise<T> {
		return this.#readTransaction(callback);
	}
	async #readTransaction<T>(callback: (store: ConversationReadStore, tx: PostgresExecutor) => Promise<T>): Promise<T> {
		return this.#db.transaction(async (tx) => {
			if (this.#sequence === undefined) await tx.exec("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
			const reader: ConversationReadStore = {
				documents: postgresDocumentReader(tx, this.#p),
				getConversation: async (id) => {
					const row = (
						await tx.query<PgConversationRow>(`SELECT * FROM ${this.#p}conversations WHERE id = $1`, [id])
					).rows[0];
					return row ? decodeConversation(row) : undefined;
				},
				scanEntries: async (query, limit, cursor) => this.#scanEntriesTx(tx, query, limit, cursor),
				latestEntryId: async (conversationId) => this.#latestIdTx(tx, conversationId),
				getEntry: async (conversationId, entryId) => this.#entryTx(tx, conversationId, entryId),
				getState: async <V = JsonValue>(
					conversationId: ConversationId,
					namespace: string,
					options?: { readonly atEntryId?: EntryId },
				) => this.#getStateTx<V>(tx, conversationId, namespace, options),
				getUsage: async (conversationId) => this.#getUsageTx(tx, conversationId),
				getActiveRun: async (conversationId) => {
					const row = await this.#requireConversationTx(tx, conversationId);
					return row.active_run_json === null ? undefined : parseActiveRun(row.active_run_json);
				},
				getProgress: async (conversationId, runId, key) => {
					const row = (
						await tx.query<PgProgressRow>(
							`SELECT * FROM ${this.#p}progress WHERE conversation_id = $1 AND run_id = $2 AND progress_key = $3`,
							[conversationId, runId, key],
						)
					).rows[0];
					return row ? decodeProgress(row) : undefined;
				},
				listProgress: async (conversationId, options) => {
					const rows =
						options?.runId !== undefined
							? (
									await tx.query<PgProgressRow>(
										`SELECT * FROM ${this.#p}progress WHERE conversation_id = $1 AND run_id = $2 ORDER BY updated_at ASC, progress_key ASC`,
										[conversationId, options.runId],
									)
								).rows
							: (
									await tx.query<PgProgressRow>(
										`SELECT * FROM ${this.#p}progress WHERE conversation_id = $1 ORDER BY updated_at ASC, progress_key ASC`,
										[conversationId],
									)
								).rows;
					return rows.map(decodeProgress);
				},
			};
			return callback(reader, tx);
		});
	}

	async #rememberConversation(
		tx: PostgresExecutor,
		id: ConversationId,
		options?: Pick<CreateConversationOptions, "idempotencyKey" | "ownerRunId">,
	) {
		if (options?.idempotencyKey !== undefined) {
			await tx.query(
				`INSERT INTO ${this.#p}idempotency (scope, idempotency_key, result_json) VALUES ('conv_create', $1, $2) ON CONFLICT DO NOTHING`,
				[options.idempotencyKey, JSON.stringify(id)],
			);
		}
	}
	async #reuseConversation(
		tx: PostgresExecutor,
		options?: Pick<CreateConversationOptions, "idempotencyKey" | "ownerRunId">,
		parentId?: ConversationId,
		forkAt?: EntryId,
	) {
		if (options?.idempotencyKey !== undefined) {
			validateStorageKey(options.idempotencyKey, "Conversation creation key");
			await tx.query("SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))", [
				`${this.#p}conversation`,
				options.idempotencyKey,
			]);
			const hit = (
				await tx.query<{ result_json: string }>(
					`SELECT result_json FROM ${this.#p}idempotency WHERE scope = 'conv_create' AND idempotency_key = $1`,
					[options.idempotencyKey],
				)
			).rows[0];
			if (hit) {
				const existingId = parseConversationId(parseJson(hit.result_json, "number"));
				const record = decodeConversation(await this.#requireConversationTx(tx, existingId));
				if (record.ownerRunId !== options.ownerRunId)
					throw new Error("Conversation creation key has a different owner");
				if (record.parentId !== parentId || record.forkAtEntryId !== forkAt)
					throw new Error("Conversation creation key has a different origin");
				return record;
			}
		}

		return undefined;
	}
	async createConversation(options?: CreateConversationOptions): Promise<ConversationRecord> {
		const result = await this.#db.transaction(async (tx) => {
			const prior = await this.#reuseConversation(tx, options);
			if (prior) return { record: prior, created: false };
			const id = parseConversationId(await this.#nextCounterTx(tx, "conversation_id"));
			const createdAt = options?.now ?? Date.now();
			const metadata = options?.metadata === undefined ? undefined : copyMetadata(options.metadata);
			const metadataJson = metadata === undefined ? null : JSON.stringify(metadata);
			await tx.query(
				`INSERT INTO ${this.#p}conversations (id, parent_id, fork_at_entry_id, created_at, metadata_json, active_run_json, owner_run_id)
				 VALUES ($1, NULL, NULL, $2, $3, NULL, $4)`,
				[id, createdAt, metadataJson, options?.ownerRunId ?? null],
			);
			for (const state of options?.initialState ?? []) {
				const seq = await this.#nextCounterTx(tx, "seq");
				await tx.query(
					`INSERT INTO ${this.#p}state (conversation_id, namespace, seq, fork_policy, value_json) VALUES ($1, $2, $3, $4, $5)`,
					[
						id,
						state.namespace,
						seq,
						state.forkPolicy ?? "asOf",
						JSON.stringify(copyJson(state.value, { omitUndefinedProperties: true })),
					],
				);
			}
			await this.#rememberConversation(tx, id, options);
			await this.#bumpRevisionTx(tx);
			return {
				record: {
					id,
					createdAt,
					...(options?.ownerRunId === undefined ? {} : { ownerRunId: options.ownerRunId }),
					...(metadata === undefined ? {} : { metadata }),
				} satisfies ConversationRecord,
				created: true,
			};
		});
		if (result.created) this.#emitCommit();
		return result.record;
	}

	async forkConversation(
		parentId: ConversationId,
		atEntryId: EntryId,
		options?: Pick<CreateConversationOptions, "metadata" | "now" | "ownerRunId" | "idempotencyKey">,
	): Promise<ConversationRecord> {
		const result = await this.#db.transaction(async (tx) => {
			const prior = await this.#reuseConversation(tx, options, parentId, atEntryId);
			if (prior) return { record: prior, created: false };
			const target = await this.#entryTx(tx, parentId, atEntryId);
			if (!target) throw new EntryNotVisible(parentId, atEntryId);

			const id = parseConversationId(await this.#nextCounterTx(tx, "conversation_id"));
			const createdAt = options?.now ?? Date.now();
			const metadata = options?.metadata === undefined ? undefined : copyMetadata(options.metadata);
			const metadataJson = metadata === undefined ? null : JSON.stringify(metadata);
			await tx.query(
				`INSERT INTO ${this.#p}conversations (id, parent_id, fork_at_entry_id, created_at, metadata_json, active_run_json, owner_run_id)
				 VALUES ($1, $2, $3, $4, $5, NULL, $6)`,
				[id, parentId, atEntryId, createdAt, metadataJson, options?.ownerRunId ?? null],
			);

			const namespaces = (
				await tx.query<{ namespace: string }>(
					`SELECT DISTINCT namespace FROM ${this.#p}state WHERE conversation_id = $1`,
					[parentId],
				)
			).rows;
			for (const { namespace } of namespaces) {
				const latest = (
					await tx.query<PgStateRow>(
						`SELECT * FROM ${this.#p}state WHERE conversation_id = $1 AND namespace = $2 ORDER BY seq DESC LIMIT 1`,
						[parentId, namespace],
					)
				).rows[0];
				if (!latest || latest.fork_policy === "initial") continue;
				const chosen =
					latest.fork_policy === "current"
						? { value: parseJson(latest.value_json), forkPolicy: "current" as ForkStatePolicy }
						: await this.#resolveAsOfStateTx(tx, parentId, namespace, target.seq);
				if (chosen) {
					await tx.query(
						`INSERT INTO ${this.#p}state (conversation_id, namespace, seq, fork_policy, value_json) VALUES ($1, $2, $3, $4, $5)`,
						[id, namespace, target.seq, latest.fork_policy, JSON.stringify(copyJson(chosen.value))],
					);
				}
			}
			await forkDocuments(tx, this.#p, parentId, id, target.seq);
			await this.#rememberConversation(tx, id, options);

			await this.#bumpRevisionTx(tx);
			return {
				created: true,
				record: {
					id,
					parentId,
					forkAtEntryId: atEntryId,
					createdAt,
					...(options?.ownerRunId === undefined ? {} : { ownerRunId: options.ownerRunId }),
					...(metadata === undefined ? {} : { metadata }),
				} satisfies ConversationRecord,
			};
		});
		if (result.created) this.#emitCommit();
		return result.record;
	}

	async getConversation(id: ConversationId): Promise<ConversationRecord | undefined> {
		const row = (await this.#db.query<PgConversationRow>(`SELECT * FROM ${this.#p}conversations WHERE id = $1`, [id]))
			.rows[0];
		return row ? decodeConversation(row) : undefined;
	}

	async listOwnedConversations(
		ownerRunId: string,
		limit = 100,
		cursor?: Cursor,
	): Promise<Page<ConversationRecord, Cursor>> {
		return this.#listConversations(limit, cursor, ownerRunId);
	}

	async listConversations(limit = 100, cursor?: Cursor): Promise<Page<ConversationRecord, Cursor>> {
		return this.#listConversations(limit, cursor);
	}

	async #listConversations(
		limit: number,
		cursor?: Cursor,
		ownerRunId?: string,
	): Promise<Page<ConversationRecord, Cursor>> {
		limit = recordPageSize(limit);
		if (!limit) return { items: [] };
		const after = cursor ? Number(cursor) : 0;
		const rows = (
			await this.#db.query<PgConversationRow>(
				`SELECT * FROM ${this.#p}conversations WHERE id > $1 ${ownerRunId === undefined ? "" : "AND owner_run_id = $3"} ORDER BY id ASC LIMIT $2`,
				[after, limit + 1, ...(ownerRunId === undefined ? [] : [ownerRunId])],
			)
		).rows;
		const hasMore = rows.length > limit;
		const items = rows.slice(0, limit).map(decodeConversation);
		const last = items.at(-1);
		const next = hasMore && last ? String(last.id) : undefined;
		return { items, ...(next === undefined ? {} : { next }) };
	}

	async appendEntries(
		conversationId: ConversationId,
		drafts: readonly EntryDraft[],
		options?: AppendEntriesOptions,
	): Promise<readonly EntryRecord[]> {
		if (options?.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
		if (options?.memo) validateStorageKey(options.memo.scopeKey, "Memo scope key");
		const { entries, changed } = await this.#db.transaction(async (tx) => {
			await this.#lockConversationTx(tx, conversationId);
			const idKey =
				options?.idempotencyKey === undefined ? undefined : `${conversationId}:${options.idempotencyKey}`;
			if (idKey !== undefined) {
				const hit = (
					await tx.query<{ result_json: string }>(
						`SELECT result_json FROM ${this.#p}idempotency WHERE scope = 'append' AND idempotency_key = $1`,
						[idKey],
					)
				).rows[0];
				if (hit) return { entries: parseAppendedEntries(hit.result_json), changed: false };
			}
			if (options?.expectedHead !== undefined) {
				const currentHead = (await this.#latestHeadMarkerTx(tx, conversationId))?.id ?? null;
				if (currentHead !== options.expectedHead) return { entries: [] as EntryRecord[], changed: false };
			}
			const created = await this.#appendRawTx(tx, conversationId, drafts, options?.now ?? Date.now());
			if (options?.usage) {
				await this.#recordUsageTx(tx, conversationId, options.usage.bucket, options.usage.key, options.usage.usage);
			}
			if (options?.memo) {
				const val = copyJson(options.memo.makeValue(created.map(cloneJson)), { omitUndefinedProperties: true });
				await tx.query(
					`INSERT INTO ${this.#p}memos (scope_key, value_json, created_at) VALUES ($1, $2, $3)
					 ON CONFLICT (scope_key) DO UPDATE SET value_json = EXCLUDED.value_json, created_at = EXCLUDED.created_at`,
					[options.memo.scopeKey, JSON.stringify(val), options?.now ?? Date.now()],
				);
			}
			if (idKey !== undefined) {
				await tx.query(
					`INSERT INTO ${this.#p}idempotency (scope, idempotency_key, result_json, created_at) VALUES ('append', $1, $2, $3) ON CONFLICT DO NOTHING`,
					[idKey, JSON.stringify(created), options?.now ?? Date.now()],
				);
			}
			const didChange = created.length > 0 || options?.usage !== undefined || options?.memo !== undefined;
			if (didChange) await this.#bumpRevisionTx(tx);
			return { entries: created, changed: didChange };
		});
		if (changed) this.#emitCommit();
		return entries;
	}

	async getEntry(conversationId: ConversationId, entryId: EntryId): Promise<EntryRecord | undefined> {
		return this.#db.transaction((tx) => this.#entryTx(tx, conversationId, entryId));
	}

	async #scanEntriesTx(
		tx: PostgresExecutor,
		query: EntryQuery,
		limit: number,
		cursor?: Cursor,
	): Promise<Page<EntryRecord, Cursor>> {
		const size = recordPageSize(limit);
		if (!size) {
			await this.#requireConversationTx(tx, query.conversationId);
			return { items: [] };
		}
		const rows = await this.#historyRowsTx(tx, query, size + 1, cursor);
		const items = rows.slice(0, size).map(decodeEntry);
		const last = items.at(-1);
		return last && rows.length > size ? { items, next: String(last.id) } : { items };
	}

	async scanEntries(query: EntryQuery, limit: number, cursor?: Cursor): Promise<Page<EntryRecord, Cursor>> {
		return this.#db.transaction((tx) => this.#scanEntriesTx(tx, query, limit, cursor));
	}

	async latestEntryId(conversationId: ConversationId): Promise<EntryId | undefined> {
		return this.#db.transaction((tx) => this.#latestIdTx(tx, conversationId));
	}

	async findLatestHeadMarker(
		conversationId: ConversationId,
		atOrBeforeEntryId?: EntryId,
	): Promise<(EntryRecord & { readonly head: EntryId }) | undefined> {
		return this.#db.transaction((tx) => this.#latestHeadMarkerTx(tx, conversationId, atOrBeforeEntryId));
	}

	async getActiveRun(conversationId: ConversationId): Promise<ActiveRunRecord | undefined> {
		const row = (
			await this.#db.query<PgConversationRow>(`SELECT * FROM ${this.#p}conversations WHERE id = $1`, [
				conversationId,
			])
		).rows[0];
		if (!row) throw new ConversationNotFound(conversationId);
		return row.active_run_json === null ? undefined : parseActiveRun(row.active_run_json);
	}

	async clearActiveRun(conversationId: ConversationId, runId: string): Promise<boolean> {
		const cleared = await this.#db.transaction(async (tx) => {
			const row = await this.#lockConversationTx(tx, conversationId);
			const active = row.active_run_json === null ? undefined : parseActiveRun(row.active_run_json);
			if (!active || active.runId !== runId) return false;
			await this.#putActiveRunTx(tx, conversationId, null);
			await this.#bumpRevisionTx(tx);
			return true;
		});
		if (cleared) this.#emitCommit();
		return cleared;
	}

	async acknowledgeRunDispatch(conversationId: ConversationId, runId: string): Promise<boolean> {
		const acked = await this.#db.transaction(async (tx) => {
			const row = (
				await tx.query<PgConversationRow>(`SELECT * FROM ${this.#p}conversations WHERE id = $1 FOR UPDATE`, [
					conversationId,
				])
			).rows[0];
			if (!row || row.active_run_json === null) return { ok: false, changed: false };
			const active = parseActiveRun(row.active_run_json);
			if (active.runId !== runId) return { ok: false, changed: false };
			if (!active.pendingDispatch) return { ok: true, changed: false };
			const { pendingDispatch: _pending, ...next } = active;
			await this.#putActiveRunTx(tx, conversationId, next);
			await this.#bumpRevisionTx(tx);
			return { ok: true, changed: true };
		});
		if (acked.changed) this.#emitCommit();
		return acked.ok;
	}

	async listPendingRunDispatches(): Promise<
		readonly { readonly conversationId: ConversationId; readonly runId: string }[]
	> {
		const rows = (
			await this.#db.query<{ id: number | string; active_run_json: string }>(
				`SELECT id, active_run_json FROM ${this.#p}conversations WHERE active_run_json IS NOT NULL`,
			)
		).rows;
		const out: { readonly conversationId: ConversationId; readonly runId: string }[] = [];
		for (const row of rows) {
			const active = parseActiveRun(row.active_run_json);
			if (active.pendingDispatch) {
				out.push({ conversationId: parseConversationId(toNumber(row.id)), runId: active.runId });
			}
		}
		return out;
	}

	#admitSubmissionTx(
		tx: PostgresExecutor,
		conversationId: ConversationId,
		rawDraft: SubmissionDraft,
		options: { readonly now: number; readonly runIdFactory: () => string },
		beforeAdmit?: (stateStore: SubmissionStateStore) => Promise<void>,
	): Promise<{ readonly result: AdmitResult; readonly changed: boolean }> {
		return admitSubmission(this.#submissions, tx, conversationId, rawDraft, options, beforeAdmit);
	}

	async admitSubmission(
		conversationId: ConversationId,
		draft: SubmissionDraft,
		options: { readonly now: number; readonly runIdFactory: () => string },
	): Promise<AdmitResult> {
		const { result, changed } = await this.#db.transaction((tx) =>
			this.#admitSubmissionTx(tx, conversationId, draft, options),
		);
		if (changed) this.#emitCommit();
		return result;
	}

	async admitSubmissionWithState(
		conversationId: ConversationId,
		draft: SubmissionDraft,
		options: { readonly now: number; readonly runIdFactory: () => string },
		update: (store: SubmissionStateStore) => Promise<void>,
	): Promise<AdmitResult> {
		const { result, changed } = await this.#db.transaction((tx) =>
			this.#admitSubmissionTx(tx, conversationId, draft, options, update),
		);
		if (changed) this.#emitCommit();
		return result;
	}

	async getSubmission(id: SubmissionId): Promise<SubmissionRecord | undefined> {
		const row = (await this.#db.query<PgSubmissionRow>(`SELECT * FROM ${this.#p}submissions WHERE id = $1`, [id]))
			.rows[0];
		return row ? decodeSubmission(row) : undefined;
	}

	async abortSubmission(
		id: SubmissionId,
		options?: { readonly conversationId?: ConversationId },
	): Promise<"aborted" | "already_placed" | "settled" | "not_found"> {
		const outcome = await this.#db.transaction(async (tx) => {
			const row = (
				await tx.query<PgSubmissionRow>(`SELECT * FROM ${this.#p}submissions WHERE id = $1 FOR UPDATE`, [id])
			).rows[0];
			if (!row) return "not_found" as const;
			const sub = decodeSubmission(row);
			if (options?.conversationId !== undefined && sub.conversationId !== options.conversationId) {
				return "not_found" as const;
			}
			if (sub.status === "done" || sub.status === "unanswered") return "settled" as const;
			if (sub.status === "placed") return "already_placed" as const;
			await this.#putSubmissionTx(tx, {
				...sub,
				status: "unanswered",
				settlement: { status: "unanswered", reason: "aborted" },
			});
			await this.#bumpRevisionTx(tx);
			return "aborted" as const;
		});
		if (outcome === "aborted") this.#emitCommit();
		return outcome;
	}

	async drainBoundary(conversationId: ConversationId, options: DrainBoundaryOptions): Promise<DrainBoundaryResult> {
		if (options.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
		const { result, changed } = await this.#db.transaction(async (tx) => {
			const convRow = await this.#lockConversationTx(tx, conversationId);
			const idKey = options.idempotencyKey === undefined ? undefined : `${conversationId}:${options.idempotencyKey}`;
			if (idKey !== undefined) {
				const hit = (
					await tx.query<{ result_json: string }>(
						`SELECT result_json FROM ${this.#p}idempotency WHERE scope = 'boundary' AND idempotency_key = $1`,
						[idKey],
					)
				).rows[0];
				if (hit) return { result: parseDrainResult(hit.result_json), changed: false };
			}
			const active = convRow.active_run_json === null ? undefined : parseActiveRun(convRow.active_run_json);
			const placed: SubmissionRecord[] = [];
			const entries: EntryRecord[] = [];
			const stale: SettledSubmissionRecord[] = [];
			let reset = false;

			if (!active || active.runId !== options.runId) {
				const empty: DrainBoundaryResult = { placed, entries, stale, reset };
				if (idKey !== undefined) {
					await tx.query(
						`INSERT INTO ${this.#p}idempotency (scope, idempotency_key, result_json) VALUES ('boundary', $1, $2) ON CONFLICT DO NOTHING`,
						[idKey, JSON.stringify(empty)],
					);
				}
				return { result: empty, changed: false };
			}

			const queued = (
				await tx.query<PgSubmissionRow>(
					`SELECT * FROM ${this.#p}submissions WHERE conversation_id = $1 AND status = 'queued' ORDER BY id ASC FOR UPDATE`,
					[conversationId],
				)
			).rows.map(decodeSubmission);

			for (const sub of queued) {
				if (sub.draft.type !== "write") continue;
				if (sub.draft.expectedHead !== undefined || typeof sub.draft.entry.head === "number") {
					const currentHead = await this.#latestHeadMarkerTx(tx, conversationId);
					if (isStaleWrite(sub.draft, currentHead)) {
						const settled: SettledSubmissionRecord = {
							...sub,
							status: "unanswered",
							settlement: { status: "unanswered", reason: "stale" },
						};
						await this.#putSubmissionTx(tx, settled);
						stale.push(settled);
						continue;
					}
				}
				const [entry] = await this.#appendRawTx(tx, conversationId, [sub.draft.entry], options.now);
				if (!entry) throw new Error("Missing entry after append");
				entries.push(entry);
				const done: SettledSubmissionRecord = {
					...sub,
					status: "done",
					entryId: entry.id,
					runId: options.runId,
					settlement: { status: "done", entryId: entry.id },
				};
				await this.#putSubmissionTx(tx, done);
				placed.push(done);
				if (ResetEntry.is(entry)) {
					reset = true;
					break;
				}
			}

			if (!reset) {
				const chosen = selectQueuedInputs(queued, options);
				const addedSubIds: SubmissionId[] = [];
				for (const sub of chosen) {
					const [entry] = await this.#appendRawTx(
						tx,
						conversationId,
						[buildInputEntry(sub.draft, options.now)],
						options.now,
					);
					if (!entry) throw new Error("Missing entry after append");
					entries.push(entry);
					const updated: SubmissionRecord = { ...sub, status: "placed", entryId: entry.id, runId: options.runId };
					await this.#putSubmissionTx(tx, updated);
					placed.push(updated);
					addedSubIds.push(sub.id);
				}
				if (addedSubIds.length > 0) {
					await this.#putActiveRunTx(tx, conversationId, {
						...active,
						submissions: [...active.submissions, ...addedSubIds],
					});
				}
			}

			const out: DrainBoundaryResult = { placed, entries, stale, reset };
			if (idKey !== undefined) {
				await tx.query(
					`INSERT INTO ${this.#p}idempotency (scope, idempotency_key, result_json) VALUES ('boundary', $1, $2) ON CONFLICT DO NOTHING`,
					[idKey, JSON.stringify(out)],
				);
			}
			const didChange = placed.length > 0 || entries.length > 0 || stale.length > 0;
			if (didChange) await this.#bumpRevisionTx(tx);
			return { result: out, changed: didChange };
		});
		if (changed) this.#emitCommit();
		return result;
	}

	settleRun(conversationId: ConversationId, rawOptions: SettleRunOptions): Promise<SettleRunResult> {
		return settleConversationRun(this.#submissions, conversationId, rawOptions);
	}

	async withdrawQueuedSubmissions(
		conversationId: ConversationId,
		reason: "aborted" | "failed",
	): Promise<readonly SettledSubmissionRecord[]> {
		const withdrawn = await this.#db.transaction(async (tx) => {
			await this.#lockConversationTx(tx, conversationId);
			const queued = (
				await tx.query<PgSubmissionRow>(
					`SELECT * FROM ${this.#p}submissions WHERE conversation_id = $1 AND status = 'queued' AND type = 'input' ORDER BY id ASC FOR UPDATE`,
					[conversationId],
				)
			).rows.map(decodeSubmission);
			const out: SettledSubmissionRecord[] = [];
			for (const sub of queued) {
				const done: SettledSubmissionRecord = {
					...sub,
					status: "unanswered",
					settlement: { status: "unanswered", reason },
				};
				await this.#putSubmissionTx(tx, done);
				out.push(done);
			}
			if (out.length > 0) await this.#bumpRevisionTx(tx);
			return out;
		});
		if (withdrawn.length > 0) this.#emitCommit();
		return withdrawn;
	}

	async #getStateTx<T = JsonValue>(
		tx: PostgresExecutor,
		conversationId: ConversationId,
		namespace: string,
		options?: { readonly atEntryId?: EntryId },
	): Promise<T | undefined> {
		await this.#requireConversationTx(tx, conversationId);
		if (options?.atEntryId === undefined) {
			const row = (
				await tx.query<PgStateRow>(
					`SELECT * FROM ${this.#p}state WHERE conversation_id = $1 AND namespace = $2 ORDER BY seq DESC LIMIT 1`,
					[conversationId, namespace],
				)
			).rows[0];
			return row ? (parseJson(row.value_json) as T) : undefined;
		}
		const target = await this.#entryTx(tx, conversationId, options.atEntryId);
		if (!target) throw new EntryNotVisible(conversationId, options.atEntryId);
		const chosen = await this.#resolveAsOfStateTx(tx, conversationId, namespace, target.seq);
		return chosen ? (copyJson(chosen.value) as T) : undefined;
	}

	async getState<T = JsonValue>(
		conversationId: ConversationId,
		namespace: string,
		options?: { readonly atEntryId?: EntryId },
	): Promise<T | undefined> {
		return this.#db.transaction((tx) => this.#getStateTx<T>(tx, conversationId, namespace, options));
	}

	async listStateNamespaces(conversationId: ConversationId): Promise<readonly string[]> {
		return this.#db.transaction(async (tx) => {
			await this.#requireConversationTx(tx, conversationId);
			const rows = (
				await tx.query<{ namespace: string }>(
					`SELECT DISTINCT namespace FROM ${this.#p}state WHERE conversation_id = $1 ORDER BY namespace ASC`,
					[conversationId],
				)
			).rows;
			return rows.map((r) => r.namespace);
		});
	}

	async putState<T = JsonValue>(
		conversationId: ConversationId,
		namespace: string,
		value: T,
		options?: { readonly forkPolicy?: ForkStatePolicy; readonly idempotencyKey?: string },
	): Promise<void> {
		if (options?.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
		await this.#db.transaction(async (tx) => {
			await this.#lockConversationTx(tx, conversationId);
			await this.#putStateTx(tx, conversationId, namespace, value, options);
		});
		this.#emitCommit();
	}

	async #updateStateTx<T = JsonValue>(
		tx: PostgresExecutor,
		conversationId: ConversationId,
		namespace: string,
		updater: (current: T | undefined) => T | undefined,
		options?: { readonly forkPolicy?: ForkStatePolicy; readonly idempotencyKey?: string },
	): Promise<T | undefined> {
		await this.#lockConversationTx(tx, conversationId);
		const idKey =
			options?.idempotencyKey === undefined
				? undefined
				: JSON.stringify([conversationId, namespace, options.idempotencyKey]);
		if (idKey !== undefined) {
			const hit = (
				await tx.query<{ result_json: string }>(
					`SELECT result_json FROM ${this.#p}idempotency WHERE scope = 'state' AND idempotency_key = $1`,
					[idKey],
				)
			).rows[0];
			if (hit) {
				const parsed = parseJson(hit.result_json);
				if (
					!parsed ||
					typeof parsed !== "object" ||
					Array.isArray(parsed) ||
					parsed.defined !== Object.hasOwn(parsed, "value")
				)
					throw new TypeError("Invalid cached state update");
				return parsed.value as T | undefined;
			}
		}
		const current = await this.#getStateTx<T>(tx, conversationId, namespace);
		const next = updater(current);
		if (next === undefined) {
			if (idKey !== undefined) {
				await tx.query(
					`INSERT INTO ${this.#p}idempotency (scope, idempotency_key, result_json) VALUES ('state', $1, $2) ON CONFLICT DO NOTHING`,
					[
						idKey,
						JSON.stringify({
							defined: current !== undefined,
							...(current === undefined ? {} : { value: current }),
						}),
					],
				);
			}
			return current;
		}
		await this.#putStateTx(tx, conversationId, namespace, next, {
			...(options?.forkPolicy === undefined ? {} : { forkPolicy: options.forkPolicy }),
		});
		const cloned = copyJson(next, { omitUndefinedProperties: true }) as T;
		if (idKey !== undefined) {
			await tx.query(
				`INSERT INTO ${this.#p}idempotency (scope, idempotency_key, result_json) VALUES ('state', $1, $2) ON CONFLICT DO NOTHING`,
				[idKey, JSON.stringify({ defined: true, value: cloned })],
			);
		}
		return cloned;
	}

	async updateState<T = JsonValue>(
		conversationId: ConversationId,
		namespace: string,
		updater: (current: T | undefined) => T | undefined,
		options?: { readonly forkPolicy?: ForkStatePolicy; readonly idempotencyKey?: string },
	): Promise<T | undefined> {
		if (options?.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
		const res = await this.#db.transaction((tx) =>
			this.#updateStateTx<T>(tx, conversationId, namespace, updater, options),
		);
		this.#emitCommit();
		return res;
	}

	async updateStateWithMemo<T = JsonValue, M = JsonValue>(
		conversationId: ConversationId,
		namespace: string,
		updater: (current: T | undefined) => T | undefined,
		memo: { readonly scopeKey: string; readonly value: M },
		options?: { readonly forkPolicy?: ForkStatePolicy },
	): Promise<{ readonly value: T | undefined; readonly memo: M; readonly created: boolean }> {
		validateStorageKey(memo.scopeKey, "Memo scope key");
		const res = await this.#db.transaction(async (tx) => {
			await this.#lockConversationTx(tx, conversationId);
			const current = await this.#getStateTx<T>(tx, conversationId, namespace);
			const hit = (
				await tx.query<{ value_json: string }>(`SELECT value_json FROM ${this.#p}memos WHERE scope_key = $1`, [
					memo.scopeKey,
				])
			).rows[0];
			if (hit) return { value: current, memo: parseJson(hit.value_json) as M, created: false };
			const next = updater(current);
			const clonedMemo = cloneJson(memo.value);
			if (next !== undefined) await this.#putStateTx(tx, conversationId, namespace, next, options);
			await tx.query(`INSERT INTO ${this.#p}memos (scope_key, value_json, created_at) VALUES ($1, $2, $3)`, [
				memo.scopeKey,
				JSON.stringify(clonedMemo),
				Date.now(),
			]);
			await this.#bumpRevisionTx(tx);
			return { value: next === undefined ? current : cloneJson(next), memo: clonedMemo, created: true };
		});
		if (res.created) this.#emitCommit();
		return res;
	}

	async recordUsage(
		conversationId: ConversationId,
		bucket: "models" | "tools",
		key: string,
		usage: Usage,
		options?: { readonly idempotencyKey?: string },
	): Promise<void> {
		if (options?.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
		await this.#db.transaction(async (tx) => {
			await this.#lockConversationTx(tx, conversationId);
			await this.#recordUsageTx(tx, conversationId, bucket, key, usage, options?.idempotencyKey);
			await this.#bumpRevisionTx(tx);
		});
		this.#emitCommit();
	}

	async #getUsageTx(tx: PostgresExecutor, conversationId: ConversationId): Promise<UsageState> {
		await this.#requireConversationTx(tx, conversationId);
		const rows = (
			await tx.query<{ bucket: string; key: string; usage_json: string }>(
				`SELECT bucket, key, usage_json FROM ${this.#p}usage WHERE conversation_id = $1`,
				[conversationId],
			)
		).rows;
		const models: Record<string, Usage> = {};
		const tools: Record<string, Usage> = {};
		for (const row of rows) {
			const parsed = parseUsage(row.usage_json);
			if (row.bucket === "models") models[row.key] = parsed;
			else if (row.bucket === "tools") tools[row.key] = parsed;
		}
		return { models, tools };
	}

	async getUsage(conversationId: ConversationId): Promise<UsageState> {
		return this.#db.transaction((tx) => this.#getUsageTx(tx, conversationId));
	}

	async getMemo<T = JsonValue>(scopeKey: string): Promise<T | undefined> {
		validateStorageKey(scopeKey, "Memo scope key");
		const row = (
			await this.#db.query<{ value_json: string }>(`SELECT value_json FROM ${this.#p}memos WHERE scope_key = $1`, [
				scopeKey,
			])
		).rows[0];
		return row ? (parseJson(row.value_json) as T) : undefined;
	}

	async putMemo<T = JsonValue>(scopeKey: string, value: T, options?: { readonly ifAbsent?: boolean }): Promise<T> {
		validateStorageKey(scopeKey, "Memo scope key");
		const res = await this.#db.transaction(async (tx) => {
			const encoded = JSON.stringify(copyJson(value, { omitUndefinedProperties: true }));
			if (options?.ifAbsent) {
				await tx.query(
					`INSERT INTO ${this.#p}memos (scope_key, value_json, created_at) VALUES ($1, $2, $3) ON CONFLICT (scope_key) DO NOTHING`,
					[scopeKey, encoded, Date.now()],
				);
				const row = (
					await tx.query<{ value_json: string }>(`SELECT value_json FROM ${this.#p}memos WHERE scope_key = $1`, [
						scopeKey,
					])
				).rows[0];
				if (!row) throw new Error("Missing memo after insert");
				return parseJson(row.value_json) as T;
			}
			await tx.query(
				`INSERT INTO ${this.#p}memos (scope_key, value_json, created_at) VALUES ($1, $2, $3)
				 ON CONFLICT (scope_key) DO UPDATE SET value_json = EXCLUDED.value_json, created_at = EXCLUDED.created_at`,
				[scopeKey, encoded, Date.now()],
			);
			await this.#bumpRevisionTx(tx);
			return parseJson(encoded) as T;
		});
		this.#emitCommit();
		return res;
	}

	async saveSignal(
		runId: string,
		signal: string,
		key: string,
		payload: JsonValue,
	): Promise<"delivered" | "duplicate"> {
		const inserted = await this.#db.query<{ run_id: string }>(
			`INSERT INTO ${this.#p}signals (run_id, signal, key, payload_json, consumed)
			 VALUES ($1, $2, $3, $4, 0)
			 ON CONFLICT (run_id, signal, key) DO NOTHING
			 RETURNING run_id`,
			[runId, signal, key, JSON.stringify(copyJson(payload))],
		);
		if (inserted.rows.length === 0) return "duplicate";
		this.#emitCommit();
		return "delivered";
	}

	async consumeSignal<T extends JsonValue = JsonValue>(
		runId: string,
		subscriptions: readonly { readonly signal: string; readonly key: string }[],
		options?: { readonly consumerKey?: string },
	): Promise<SignalBufferOutcome<T>> {
		const res = await this.#db.transaction(
			async (tx): Promise<{ outcome: SignalBufferOutcome<T>; changed: boolean }> => {
				if (options?.consumerKey !== undefined) {
					for (const sub of subscriptions) {
						const found = (
							await tx.query<{ payload_json: string; consumed: number | string; consumed_by: string | null }>(
								`SELECT payload_json, consumed, consumed_by FROM ${this.#p}signals
							 WHERE run_id = $1 AND signal = $2 AND key = $3`,
								[runId, sub.signal, sub.key],
							)
						).rows[0];
						if (found && toNumber(found.consumed) === 1 && found.consumed_by === options.consumerKey) {
							return {
								outcome: {
									kind: "signal",
									signal: sub.signal,
									key: sub.key,
									value: parseJson(found.payload_json) as T,
								},
								changed: false,
							};
						}
					}
				}
				for (const sub of subscriptions) {
					const found = (
						await tx.query<{ payload_json: string }>(
							`SELECT payload_json FROM ${this.#p}signals
						 WHERE run_id = $1 AND signal = $2 AND key = $3 AND consumed = 0 FOR UPDATE`,
							[runId, sub.signal, sub.key],
						)
					).rows[0];
					if (found) {
						await tx.query(
							`UPDATE ${this.#p}signals SET consumed = 1, consumed_by = $1 WHERE run_id = $2 AND signal = $3 AND key = $4`,
							[options?.consumerKey ?? null, runId, sub.signal, sub.key],
						);
						await this.#bumpRevisionTx(tx);
						return {
							outcome: {
								kind: "signal",
								signal: sub.signal,
								key: sub.key,
								value: parseJson(found.payload_json) as T,
							},
							changed: true,
						};
					}
				}
				return { outcome: undefined, changed: false };
			},
		);
		if (res.changed) this.#emitCommit();
		return res.outcome;
	}

	async putProgress(
		conversationId: ConversationId,
		runId: string,
		key: string,
		payload: StreamProgressPayload,
		options?: { readonly now?: number },
	): Promise<void> {
		const encoded = JSON.stringify(copyJson(payload, { omitUndefinedProperties: true }));
		const updatedAt = options?.now ?? Date.now();
		await this.#db.query(
			`INSERT INTO ${this.#p}progress (conversation_id, run_id, progress_key, payload_json, updated_at)
			 VALUES ($1, $2, $3, $4, $5)
			 ON CONFLICT (conversation_id, run_id, progress_key)
			 DO UPDATE SET payload_json = EXCLUDED.payload_json, updated_at = EXCLUDED.updated_at`,
			[conversationId, runId, key, encoded, updatedAt],
		);
		this.#emitCommit();
	}

	async getProgress(
		conversationId: ConversationId,
		runId: string,
		key: string,
	): Promise<StreamProgressRecord | undefined> {
		const row = (
			await this.#db.query<PgProgressRow>(
				`SELECT * FROM ${this.#p}progress WHERE conversation_id = $1 AND run_id = $2 AND progress_key = $3`,
				[conversationId, runId, key],
			)
		).rows[0];
		return row ? decodeProgress(row) : undefined;
	}

	async listProgress(
		conversationId: ConversationId,
		options?: { readonly runId?: string },
	): Promise<readonly StreamProgressRecord[]> {
		const rows =
			options?.runId !== undefined
				? (
						await this.#db.query<PgProgressRow>(
							`SELECT * FROM ${this.#p}progress WHERE conversation_id = $1 AND run_id = $2 ORDER BY updated_at ASC, progress_key ASC`,
							[conversationId, options.runId],
						)
					).rows
				: (
						await this.#db.query<PgProgressRow>(
							`SELECT * FROM ${this.#p}progress WHERE conversation_id = $1 ORDER BY updated_at ASC, progress_key ASC`,
							[conversationId],
						)
					).rows;
		return rows.map(decodeProgress);
	}

	async deleteProgress(conversationId: ConversationId, runId: string, key?: string): Promise<void> {
		const res =
			key !== undefined
				? await this.#db.query(
						`DELETE FROM ${this.#p}progress WHERE conversation_id = $1 AND run_id = $2 AND progress_key = $3`,
						[conversationId, runId, key],
					)
				: await this.#db.query(`DELETE FROM ${this.#p}progress WHERE conversation_id = $1 AND run_id = $2`, [
						conversationId,
						runId,
					]);
		if ((res.rowCount ?? 0) > 0) this.#emitCommit();
	}

	/** Delete expired memo and idempotency records older than `maxAgeMs` (default 7 days). */
	async pruneMaintenanceData(options?: {
		readonly maxAgeMs?: number;
		readonly now?: number;
	}): Promise<{ readonly memosDeleted: number; readonly idempotencyDeleted: number }> {
		const now = options?.now ?? Date.now();
		const maxAgeMs = Math.max(0, options?.maxAgeMs ?? 7 * 24 * 60 * 60 * 1000);
		const cutoff = now - maxAgeMs;
		return this.#db.transaction(async (tx) => {
			const memos = await tx.query(`DELETE FROM ${this.#p}memos WHERE created_at <= $1`, [cutoff]);
			const idempotency = await tx.query(`DELETE FROM ${this.#p}idempotency WHERE created_at <= $1`, [cutoff]);
			return {
				memosDeleted: memos.rowCount ?? 0,
				idempotencyDeleted: idempotency.rowCount ?? 0,
			};
		});
	}

	async close(): Promise<void> {
		if (this.#sequence !== undefined) throw new Error("Cannot close a transaction view");
		await flushDeferredDocuments(this);
		this.#commitListeners.clear();
		if (this.#ownsDb) await this.#db.close();
	}
}
