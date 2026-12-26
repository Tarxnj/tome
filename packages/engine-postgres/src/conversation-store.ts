import {
	parseAppendedEntries,
	readForkPolicy,
	parseActiveRun,
	copyMetadata,
	recordPageSize,
	readRecordCursor,
	recordPage,
	cloneJson,
	recordTimestamp,
	snapshotAppend,
	isStaleHead,
	materializeEntry,
	entryBindings,
	validateStorageKey,
} from "@tome/agent/store/records";
import { notifyObserver } from "@tome/spine/observer";
import {
	transactionDocuments,
	flushDeferredDocuments,
	type DocumentStorage,
	type ConversationTransaction,
	ConversationNotFound,
	EntryNotVisible,
	conversationId as parseConversationId,
	entryId as parseEntryId,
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
import { admitSubmission, settleConversationRun, writeHistory } from "./submissions.ts";
import {
	type PgConversationRow,
	type PgEntryRow,
	type PgStateRow,
	decodeConversation,
	decodeEntry,
} from "./conversation-records.ts";
import type { Usage } from "@tome/ai";
import { randomUUID } from "@tome/spine/platform";
import { parseJson, copyJson, type JsonValue } from "@tome/spine/json";
import type { SnapshotSource } from "@tome/spine/state";
import {
	applyPostgresMigrations,
	toNumber,
	validatePostgresSchemaPrefix,
	type PostgresDatabase,
	type PostgresExecutor,
} from "./database.ts";
import { postgresStoreMigrations } from "./store-schema.ts";
import type { StoreHost } from "./store-host.ts";
import {
	getStateTx,
	putStateTx,
	updateStateTx,
	getUsageTx,
	resolveAsOfStateTx,
	recordUsageTx,
	getState,
	listStateNamespaces,
	putState,
	updateState,
	updateStateWithMemo,
	recordUsage,
	getUsage,
	getMemo,
	putMemo,
} from "./conversation-state.ts";
import {
	getActiveRun,
	clearActiveRun,
	acknowledgeRunDispatch,
	listPendingRunDispatches,
	getSubmission,
	abortSubmission,
	drainBoundary,
	withdrawQueuedSubmissions,
} from "./run-queue.ts";
import {
	saveSignal,
	consumeSignal,
	putProgress,
	getProgress,
	listProgress,
	deleteProgress,
	pruneMaintenanceData,
} from "./stream-progress.ts";

export type PostgresStoreOptions = {
	readonly prefix?: string;
	readonly ownsDb?: boolean;
};

function snapshotEntryQuery({ conversationId, minEntryId, maxEntryId, order }: EntryQuery): EntryQuery {
	return {
		conversationId,
		...(minEntryId !== undefined && { minEntryId }),
		...(maxEntryId !== undefined && { maxEntryId }),
		...(order !== undefined && { order }),
	};
}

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

	readonly #store: StoreHost;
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
		this.#store = {
			requireConversationTx: this.#requireConversationTx.bind(this),
			appendRawTx: this.#appendRawTx.bind(this),
			bumpRevisionTx: this.#bumpRevisionTx.bind(this),
			db: this.#db,
			writeTransaction: this.#writeTransaction.bind(this),
			emitCommit: this.#emitCommit.bind(this),
			getStateTx: (...args) => getStateTx(this.#store, ...args),
			historyWhereTx: this.#historyWhereTx.bind(this),
			latestHeadMarkerTx: this.#latestHeadMarkerTx.bind(this),
			lockConversationTx: this.#lockConversationTx.bind(this),
			nextCounterTx: this.#nextCounterTx.bind(this),
			prefix: this.#p,
			putActiveRunTx: this.#putActiveRunTx.bind(this),
			putStateTx: (...args) => putStateTx(this.#store, ...args),
			putSubmissionTx: this.#putSubmissionTx.bind(this),
			updateStateTx: (...args) => updateStateTx(this.#store, ...args),
			entryTx: this.#entryTx.bind(this),
		};
	}

	static async open(db: PostgresDatabase, options: PostgresStoreOptions = {}): Promise<PostgresConversationStore> {
		const prefix = validatePostgresSchemaPrefix(options.prefix ?? "tome_store_");
		await applyPostgresMigrations(db, `${prefix}schema`, postgresStoreMigrations(prefix));
		await db.exec(`INSERT INTO ${prefix}counters (name, value) VALUES ('seq', 0) ON CONFLICT (name) DO NOTHING`);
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

	async #historyWhereTx(tx: PostgresExecutor, conversationId: ConversationId, maxEntryId?: EntryId) {
		const params: number[] = [];
		const bind = (value: number) => `$${params.push(value)}`;
		const segments: string[] = [];
		const seen = new Set<ConversationId>();
		let id = conversationId;
		let ceiling: number | undefined = maxEntryId;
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
		return { sql: `(${segments.join(" OR ")})`, params, bind };
	}

	async #historyRowsTx(
		tx: PostgresExecutor,
		query: EntryQuery & { headsOnly?: boolean },
		count: number,
		cursor?: Cursor,
	): Promise<readonly PgEntryRow[]> {
		const { sql, params, bind } = await this.#historyWhereTx(tx, query.conversationId, query.maxEntryId);
		const descending = query.order === "descending";
		const where = [sql];
		if (query.headsOnly) where.push("head IS NOT NULL");
		if (query.minEntryId !== undefined) where.push(`id >= ${bind(query.minEntryId)}`);
		if (cursor !== undefined) where.push((descending ? "id < " : "id > ") + bind(readRecordCursor(cursor)));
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

	readTransaction<T>(callback: (store: ConversationReadStore) => Promise<T>): Promise<T> {
		return this.#readTransaction(callback);
	}

	#withTransactionView<T>(callback: (tx: PostgresExecutor) => Promise<T>): Promise<T> {
		return postgresTransaction(this.#db, (scope) => callback(boundDatabase(scope, this.#db)));
	}

	#writeTransaction<T>(callback: (tx: PostgresExecutor) => Promise<T>): Promise<T> {
		return this.#withTransactionView(async (tx) => {
			if (this.#sequence === undefined)
				await tx.query(`SELECT 1 FROM ${this.#p}counters WHERE name = 'seq' FOR UPDATE`);
			return callback(tx);
		});
	}

	async #readTransaction<T>(callback: (store: ConversationReadStore, tx: PostgresExecutor) => Promise<T>): Promise<T> {
		return this.#withTransactionView(async (tx) => {
			if (this.#sequence === undefined) await tx.exec("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
			const reader: ConversationReadStore = {
				documents: postgresDocumentReader(tx, this.#p),
				getConversation: async (id) => {
					const row = (
						await tx.query<PgConversationRow>(`SELECT * FROM ${this.#p}conversations WHERE id = $1`, [id])
					).rows[0];
					return row ? decodeConversation(row) : undefined;
				},
				scanEntries: async (query, limit, cursor) =>
					this.#scanEntriesTx(tx, snapshotEntryQuery(query), limit, cursor),
				latestEntryId: async (conversationId) => this.#latestIdTx(tx, conversationId),
				getEntry: async (conversationId, entryId) => this.#entryTx(tx, conversationId, entryId),
				getState: async <V = JsonValue>(
					conversationId: ConversationId,
					namespace: string,
					options?: { readonly atEntryId?: EntryId },
				) => getStateTx<V>(this.#store, tx, conversationId, namespace, options),
				getUsage: async (conversationId) => getUsageTx(this.#store, tx, conversationId),
				getActiveRun: async (conversationId) => {
					const row = await this.#requireConversationTx(tx, conversationId);
					return row.active_run_json === null ? undefined : parseActiveRun(row.active_run_json);
				},
				getProgress: (conversationId, runId, key) => getProgress(tx, this.#p, conversationId, runId, key),
				listProgress: (conversationId, options) => listProgress(tx, this.#p, conversationId, options),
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
		if (options?.ownerRunId !== undefined) validateStorageKey(options.ownerRunId, "Conversation owner run ID");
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
	async createConversation(input?: CreateConversationOptions): Promise<ConversationRecord> {
		const options = input && cloneJson(input);
		const result = await this.#writeTransaction(async (tx) => {
			const prior = await this.#reuseConversation(tx, options);
			if (prior) return { record: prior, created: false };
			const id = parseConversationId(await this.#nextCounterTx(tx, "conversation_id"));
			const createdAt = recordTimestamp(options?.now ?? Date.now());
			const metadata = options?.metadata === undefined ? undefined : copyMetadata(options.metadata);
			const metadataJson = metadata === undefined ? null : JSON.stringify(metadata);
			await tx.query(
				`INSERT INTO ${this.#p}conversations (id, parent_id, fork_at_entry_id, created_at, metadata_json, active_run_json, owner_run_id)
				 VALUES ($1, NULL, NULL, $2, $3, NULL, $4)`,
				[id, createdAt, metadataJson, options?.ownerRunId ?? null],
			);
			for (const state of options?.initialState ?? []) {
				validateStorageKey(state.namespace, "State namespace");
				const seq = await this.#nextCounterTx(tx, "seq");
				await tx.query(
					`INSERT INTO ${this.#p}state (conversation_id, namespace, seq, fork_policy, value_json) VALUES ($1, $2, $3, $4, $5)
 ON CONFLICT (conversation_id, namespace, seq) DO UPDATE SET fork_policy = EXCLUDED.fork_policy, value_json = EXCLUDED.value_json`,
					[
						id,
						state.namespace,
						seq,
						readForkPolicy(state.forkPolicy ?? "asOf"),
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
		input?: Pick<CreateConversationOptions, "metadata" | "now" | "ownerRunId" | "idempotencyKey">,
	): Promise<ConversationRecord> {
		const options = input && cloneJson(input);
		const result = await this.#writeTransaction(async (tx) => {
			const prior = await this.#reuseConversation(tx, options, parentId, atEntryId);
			if (prior) return { record: prior, created: false };
			const target = await this.#entryTx(tx, parentId, atEntryId);
			if (!target) throw new EntryNotVisible(parentId, atEntryId);

			const id = parseConversationId(await this.#nextCounterTx(tx, "conversation_id"));
			const createdAt = recordTimestamp(options?.now ?? Date.now());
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
				if (!latest) continue;
				const policy = readForkPolicy(latest.fork_policy);
				if (policy === "initial") continue;
				const chosen =
					policy === "current"
						? { value: parseJson(latest.value_json) }
						: await resolveAsOfStateTx(this.#store, tx, parentId, namespace, target.seq);
				if (chosen) {
					await tx.query(
						`INSERT INTO ${this.#p}state (conversation_id, namespace, seq, fork_policy, value_json) VALUES ($1, $2, $3, $4, $5)`,
						[id, namespace, target.seq, policy, JSON.stringify(copyJson(chosen.value))],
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
		validateStorageKey(ownerRunId, "Conversation owner run ID");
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
		const after = cursor === undefined ? 0 : readRecordCursor(cursor);
		const rows = (
			await this.#db.query<PgConversationRow>(
				`SELECT * FROM ${this.#p}conversations WHERE id > $1 ${ownerRunId === undefined ? "" : "AND owner_run_id = $3"} ORDER BY id ASC LIMIT $2`,
				[after, limit + 1, ...(ownerRunId === undefined ? [] : [ownerRunId])],
			)
		).rows;
		return recordPage(rows, limit, decodeConversation);
	}

	async appendEntries(
		conversationId: ConversationId,
		entriesToAppend: readonly EntryDraft[],
		input?: AppendEntriesOptions,
	): Promise<readonly EntryRecord[]> {
		const { drafts, options } = snapshotAppend(entriesToAppend, input);
		if (options?.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
		if (options?.memo) validateStorageKey(options.memo.scopeKey, "Memo scope key");
		const { entries, changed } = await this.#writeTransaction(async (tx) => {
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
			if (options?.expectedHead !== undefined || options?.summaryTail !== undefined) {
				const history = writeHistory(this.#store, tx, conversationId);
				const currentHead = await history.head();
				const edits = options.summaryTail === undefined ? undefined : await history.editsAfter(options.summaryTail);
				if (isStaleHead(options.expectedHead, currentHead, drafts[0]?.head, edits))
					return { entries: [], changed: false };
			}
			const created = await this.#appendRawTx(tx, conversationId, drafts, options?.now ?? Date.now());
			if (options?.usage) {
				await recordUsageTx(
					this.#store,
					tx,
					conversationId,
					options.usage.bucket,
					options.usage.key,
					options.usage.usage,
				);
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
		return recordPage(rows, size, decodeEntry);
	}

	async scanEntries(query: EntryQuery, limit: number, cursor?: Cursor): Promise<Page<EntryRecord, Cursor>> {
		const snapshot = snapshotEntryQuery(query);
		return this.#db.transaction((tx) => this.#scanEntriesTx(tx, snapshot, limit, cursor));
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

	getActiveRun(conversationId: ConversationId): Promise<ActiveRunRecord | undefined> {
		return getActiveRun(this.#store, conversationId);
	}

	clearActiveRun(conversationId: ConversationId, runId: string): Promise<boolean> {
		return clearActiveRun(this.#store, conversationId, runId);
	}

	acknowledgeRunDispatch(conversationId: ConversationId, runId: string): Promise<boolean> {
		return acknowledgeRunDispatch(this.#store, conversationId, runId);
	}

	listPendingRunDispatches(): Promise<readonly { readonly conversationId: ConversationId; readonly runId: string }[]> {
		return listPendingRunDispatches(this.#store);
	}

	async #admitSubmission(
		conversationId: ConversationId,
		input: SubmissionDraft,
		request: { readonly now: number; readonly runIdFactory: () => string },
		update?: (stateStore: SubmissionStateStore) => Promise<void>,
	): Promise<AdmitResult> {
		const draft = cloneJson(input);
		const options = { now: request.now, runIdFactory: request.runIdFactory };
		const { result, changed } = await this.#writeTransaction((tx) =>
			admitSubmission(this.#store, tx, conversationId, draft, options, update),
		);
		if (changed) this.#emitCommit();
		return result;
	}

	admitSubmission(
		conversationId: ConversationId,
		draft: SubmissionDraft,
		options: { readonly now: number; readonly runIdFactory: () => string },
	): Promise<AdmitResult> {
		return this.#admitSubmission(conversationId, draft, options);
	}

	admitSubmissionWithState(
		conversationId: ConversationId,
		draft: SubmissionDraft,
		options: { readonly now: number; readonly runIdFactory: () => string },
		update: (store: SubmissionStateStore) => Promise<void>,
	): Promise<AdmitResult> {
		return this.#admitSubmission(conversationId, draft, options, update);
	}

	getSubmission(id: SubmissionId): Promise<SubmissionRecord | undefined> {
		return getSubmission(this.#store, id);
	}

	abortSubmission(
		id: SubmissionId,
		options?: { readonly conversationId?: ConversationId },
	): Promise<"aborted" | "already_placed" | "settled" | "not_found"> {
		return abortSubmission(this.#store, id, options);
	}

	drainBoundary(conversationId: ConversationId, options: DrainBoundaryOptions): Promise<DrainBoundaryResult> {
		return drainBoundary(this.#store, conversationId, options);
	}

	settleRun(conversationId: ConversationId, rawOptions: SettleRunOptions): Promise<SettleRunResult> {
		return settleConversationRun(this.#store, conversationId, rawOptions);
	}

	withdrawQueuedSubmissions(
		conversationId: ConversationId,
		reason: "aborted" | "failed",
	): Promise<readonly SettledSubmissionRecord[]> {
		return withdrawQueuedSubmissions(this.#store, conversationId, reason);
	}

	getState<T = JsonValue>(
		conversationId: ConversationId,
		namespace: string,
		options?: { readonly atEntryId?: EntryId },
	): Promise<T | undefined> {
		return getState<T>(this.#store, conversationId, namespace, options);
	}

	listStateNamespaces(conversationId: ConversationId): Promise<readonly string[]> {
		return listStateNamespaces(this.#store, conversationId);
	}

	putState<T = JsonValue>(
		conversationId: ConversationId,
		namespace: string,
		value: T,
		options?: { readonly forkPolicy?: ForkStatePolicy; readonly idempotencyKey?: string },
	): Promise<void> {
		return putState<T>(this.#store, conversationId, namespace, value, options);
	}

	updateState<T = JsonValue>(
		conversationId: ConversationId,
		namespace: string,
		updater: (current: T | undefined) => T | undefined,
		options?: { readonly forkPolicy?: ForkStatePolicy; readonly idempotencyKey?: string },
	): Promise<T | undefined> {
		return updateState<T>(this.#store, conversationId, namespace, updater, options);
	}

	updateStateWithMemo<T = JsonValue, M = JsonValue>(
		conversationId: ConversationId,
		namespace: string,
		updater: (current: T | undefined) => T | undefined,
		memo: { readonly scopeKey: string; readonly value: M },
		options?: { readonly forkPolicy?: ForkStatePolicy },
	): Promise<{ readonly value: T | undefined; readonly memo: M; readonly created: boolean }> {
		return updateStateWithMemo<T, M>(this.#store, conversationId, namespace, updater, memo, options);
	}

	recordUsage(
		conversationId: ConversationId,
		bucket: "models" | "tools",
		key: string,
		usage: Usage,
		options?: { readonly idempotencyKey?: string },
	): Promise<void> {
		return recordUsage(this.#store, conversationId, bucket, key, usage, options);
	}

	getUsage(conversationId: ConversationId): Promise<UsageState> {
		return getUsage(this.#store, conversationId);
	}

	getMemo<T = JsonValue>(scopeKey: string): Promise<T | undefined> {
		return getMemo<T>(this.#store, scopeKey);
	}

	putMemo<T = JsonValue>(scopeKey: string, value: T, options?: { readonly ifAbsent?: boolean }): Promise<T> {
		return putMemo<T>(this.#store, scopeKey, value, options);
	}

	saveSignal(runId: string, signal: string, key: string, payload: JsonValue): Promise<"delivered" | "duplicate"> {
		return saveSignal(this.#store, runId, signal, key, payload);
	}

	consumeSignal<T extends JsonValue = JsonValue>(
		runId: string,
		subscriptions: readonly { readonly signal: string; readonly key: string }[],
		options?: { readonly consumerKey?: string },
	): Promise<SignalBufferOutcome<T>> {
		return consumeSignal<T>(this.#store, runId, subscriptions, options);
	}

	putProgress(
		conversationId: ConversationId,
		runId: string,
		key: string,
		payload: StreamProgressPayload,
		options?: { readonly now?: number },
	): Promise<void> {
		return putProgress(this.#store, conversationId, runId, key, payload, options);
	}

	getProgress(conversationId: ConversationId, runId: string, key: string): Promise<StreamProgressRecord | undefined> {
		return getProgress(this.#db, this.#p, conversationId, runId, key);
	}

	listProgress(
		conversationId: ConversationId,
		options?: { readonly runId?: string },
	): Promise<readonly StreamProgressRecord[]> {
		return listProgress(this.#db, this.#p, conversationId, options);
	}

	deleteProgress(conversationId: ConversationId, runId: string, key?: string): Promise<void> {
		return deleteProgress(this.#store, conversationId, runId, key);
	}

	/** When idle, prune memos and retry keys after `maxAgeMs` (default 7 days). Keep creation and fork keys. */
	pruneMaintenanceData(options?: {
		readonly maxAgeMs?: number;
		readonly now?: number;
	}): Promise<{ readonly memosDeleted: number; readonly idempotencyDeleted: number }> {
		return pruneMaintenanceData(this.#store, options);
	}

	async close(): Promise<void> {
		if (this.#sequence !== undefined) throw new Error("Cannot close a transaction view");
		await flushDeferredDocuments(this, { closing: true });
		this.#commitListeners.clear();
		if (this.#ownsDb) await this.#db.close();
	}
}
