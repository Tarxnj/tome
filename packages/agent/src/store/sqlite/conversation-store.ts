import { parseAppendedEntries } from "../history-validation.ts";
import { parseDrainResult } from "../submission-validation.ts";
import { parseActiveRun, parseUsage, copyMetadata } from "../record-validation.ts";
import { requireStored } from "../require-stored.ts";
import { notifyObserver } from "@tome/core/watch";
import { admitSubmission, settleConversationRun, type SubmissionStore } from "./submissions.ts";
import type { Usage } from "@tome/ai";
import {
	createApplicationTransactionScope,
	useApplicationTransactionScope,
	type ApplicationTransactionScope,
	type StepCommitTransaction,
} from "@tome/core/engine";
import {
	sqliteDatabaseIdentity,
	applySqliteMigrations,
	ObservedSqliteDatabase,
	openObservedSqliteDatabase,
	BOUND_LIMIT,
	validateSqliteSchemaPrefix,
	type SqliteDatabase,
	type SqliteExecutor,
} from "@tome/core/sqlite";
import { transactionDocuments, flushDeferredDocuments } from "../../documents/commit-group.ts";
import { SqliteDocumentStorage } from "../../documents/sqlite-document-storage.ts";
import { documentReader } from "../../documents/document-records.ts";
import type { DocumentStorage, DocumentTerminalScope } from "../../documents/document-contracts.ts";
import type {
	ConversationTransaction,
	AdmitResult,
	AppendEntriesOptions,
	ConversationStore,
	SubmissionStateStore,
	ConversationReadStore,
	CreateConversationOptions,
	DrainBoundaryOptions,
	DrainBoundaryResult,
	SettleRunOptions,
	SettleRunResult,
	SignalBufferOutcome,
} from "../conversation-store.ts";
import { parseJson, copyJson, type JsonValue } from "@tome/core/json";
import type { SnapshotSource } from "@tome/core/observation";
import { ResetEntry } from "../../conversations/entries.ts";
import { ConversationNotFound, EntryNotVisible } from "../../errors.ts";
import {
	entryId as parseEntryId,
	conversationId as parseConversationId,
	type ConversationId,
	type EntryId,
	type SubmissionId,
} from "../../conversations/record-ids.ts";
import type {
	ActiveRunRecord,
	ConversationRecord,
	Cursor,
	EntryDraft,
	EntryQuery,
	EntryRecord,
	ForkStatePolicy,
	Page,
	SettledSubmissionRecord,
	StreamProgressPayload,
	StreamProgressRecord,
	SubmissionDraft,
	SubmissionRecord,
	UsageState,
} from "../../conversations/conversation-records.ts";
import {
	addUsage,
	recordPageSize,
	submissionStateStore,
	validateStorageKey,
	buildInputEntry,
	cloneJson,
	materializeEntry,
	entryBindings,
	isStaleWrite,
	nextChainedRunId,
	selectQueuedInputs,
} from "../submission-admission.ts";
import {
	decodeConversation,
	decodeEntry,
	decodeProgress,
	decodeSubmission,
	sqliteStoreMigrations,
	type ConvRow,
	type EntryRow,
	type ProgressRow,
	type SubmissionRow,
} from "./conversation-schema.ts";

async function totalChanges(sql: SqliteExecutor): Promise<number> {
	const row = await sql.get<{ n: number }>("SELECT total_changes() AS n");
	return requireStored(row, "SQLite change count").n;
}

/** Configure how the conversation store uses SQLite. */
export type SqliteStoreOptions = {
	readonly prefix?: string;
	readonly ownsDb?: boolean;
	/** Validate existing state and reject mutation; the writer must have installed observation metadata. */
	readonly readOnly?: boolean;
};

type ConversationDatabase = SqliteDatabase & Required<Pick<SqliteDatabase, "readTransaction">>;

/** Persist conversations and state using a SQLite connection. */
export class SqliteConversationStore implements ConversationStore {
	readonly documents: DocumentStorage;
	readonly #documentStorage: SqliteDocumentStorage;
	readonly supportsRetainedActiveRun = true;
	readonly supportsIdempotentConversationCreation = true;
	readonly supportsIdempotentForks = true;
	readonly supportsAtomicContinuations = true;
	readonly supportsAtomicSubmissionState = true;
	readonly #listeners = new Set<() => void>();
	readonly #joinedTransactions = new WeakMap<
		ApplicationTransactionScope,
		Promise<ConversationTransaction & { readonly sql: SqliteExecutor }>
	>();
	readonly #bound: boolean;
	readonly #db: ConversationDatabase;
	readonly #p: string;
	readonly #ownsDb: boolean;
	readonly #transactionSeq: number | undefined;

	readonly #submissions: SubmissionStore;
	private constructor(
		db: ConversationDatabase,
		prefix: string,
		ownsDb: boolean,
		transactionSeq?: number,
		bound = false,
	) {
		this.#bound = bound;
		this.#db = db;
		this.#p = prefix;
		this.#ownsDb = ownsDb;
		this.#transactionSeq = transactionSeq;
		this.#documentStorage = new SqliteDocumentStorage({
			prefix,
			read: (operation) => this.#db.readTransaction(operation),
			write: (operation) => this.#write(operation),
			sequence: (sql) => this.#nextCounter(sql, "seq"),
			conversation: (sql, id) => this.#requireConvRow(sql, id),
		});
		this.documents = this.#documentStorage;
		this.#submissions = {
			appendTx: this.#appendTx.bind(this),
			chainInputsTx: this.#chainInputsTx.bind(this),
			latestHeadTx: this.#latestHeadTx.bind(this),
			nextCounter: this.#nextCounter.bind(this),
			prefix: this.#p,
			requireConvRow: this.#requireConvRow.bind(this),
			write: this.#write.bind(this),
		};
	}

	static async open(db: SqliteDatabase, options: SqliteStoreOptions = {}): Promise<SqliteConversationStore> {
		try {
			const prefix = options.prefix ?? "tome_";
			validateSqliteSchemaPrefix(prefix);
			const observed = await openObservedSqliteDatabase(
				db,
				options.readOnly === undefined ? {} : { readOnly: options.readOnly },
			);
			db = observed;
			if (observed.readOnly) {
				const hasSchema = await db.get<{ found: number }>(
					"SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?",
					`${prefix}schema_version`,
				);
				if (!hasSchema) throw new Error("Conversation schema requires a writer upgrade before observation");
				const version = await db.get<{ version: number }>(
					`SELECT version FROM ${prefix}schema_version WHERE singleton = 1`,
				);
				if (!version || version.version !== sqliteStoreMigrations(prefix).length)
					throw new Error("Conversation schema requires a writer upgrade before observation");
			} else await applySqliteMigrations(db, sqliteStoreMigrations(prefix), { table: `${prefix}schema_version` });
			return new SqliteConversationStore(observed, prefix, options.ownsDb ?? false);
		} catch (error) {
			if (options.ownsDb) {
				try {
					await db.close();
				} catch (cleanup) {
					throw new AggregateError([error, cleanup], "SQLite store setup and cleanup both failed", {
						cause: error,
					});
				}
			}
			throw error;
		}
	}

	observationSource<T>(read: (store: ConversationReadStore) => Promise<T>): SnapshotSource<T> {
		if (!(this.#db instanceof ObservedSqliteDatabase)) throw new Error("Observe on the owning conversation store");
		return this.#db.source((sql) => read(this.#transactionStore(sql)));
	}

	subscribeCommits(listener: () => void): () => void {
		if (this.#bound) throw new Error("Subscribe on the owning conversation store");
		this.#listeners.add(listener);
		return () => {
			this.#listeners.delete(listener);
		};
	}

	#notifyCommits(): void {
		for (const listener of [...this.#listeners]) {
			notifyObserver(listener);
		}
	}

	async #write<T>(operation: (sql: SqliteExecutor) => Promise<T>, notify = true): Promise<T> {
		if (this.#db instanceof ObservedSqliteDatabase && this.#db.readOnly)
			throw new Error("Cannot mutate a read-only conversation store");
		let changed = true;
		const result = await this.#db.transaction(async (sql) => {
			if (!this.#listeners.size) return operation(sql);
			const changes = () => totalChanges(sql);
			const before = await changes();
			const value = await operation(sql);
			changed = (await changes()) !== before;
			return value;
		});
		if (notify && changed) this.#notifyCommits();
		return result;
	}

	#transactionStore(sql: SqliteExecutor, sequence?: number): SqliteConversationStore {
		return new SqliteConversationStore(
			{
				exec: sql.exec.bind(sql),
				run: sql.run.bind(sql),
				runCounted: sql.runCounted.bind(sql),
				get: sql.get.bind(sql),
				all: sql.all.bind(sql),
				transaction: (callback) => callback(sql),
				readTransaction: (callback) => callback(sql),
				close: async () => {
					throw new Error("Cannot close a transaction-bound conversation store");
				},
			},
			this.#p,
			false,
			sequence,
			true,
		);
	}

	async readTransaction<T>(callback: (store: ConversationReadStore) => Promise<T>): Promise<T> {
		return this.#db.readTransaction((sql) => {
			const view = this.#transactionStore(sql);
			return callback({
				documents: documentReader(view.documents),
				getConversation: view.getConversation.bind(view),
				scanEntries: view.scanEntries.bind(view),
				latestEntryId: view.latestEntryId.bind(view),
				getEntry: view.getEntry.bind(view),
				getState: view.getState.bind(view),
				getUsage: view.getUsage.bind(view),
				getActiveRun: view.getActiveRun.bind(view),
				getProgress: view.getProgress.bind(view),
				listProgress: view.listProgress.bind(view),
			});
		});
	}

	/** Commit host SQL and conversation operations together. Use only the supplied handles in the callback. */
	async transaction<T>(
		callback: (
			transaction: ConversationTransaction & {
				readonly sql: SqliteExecutor;
			},
		) => Promise<T>,
	): Promise<T> {
		if (this.#bound) throw new Error("Nested conversation transactions are not supported");
		if (this.#db instanceof ObservedSqliteDatabase && this.#db.readOnly)
			throw new Error("Cannot mutate a read-only conversation store");
		let control: ReturnType<typeof createApplicationTransactionScope> | undefined;
		let committed = false;
		let changed = true;
		try {
			const result = await this.#db.transaction(async (sql) => {
				const trackChanges = this.#listeners.size > 0;
				const before = trackChanges ? await totalChanges(sql) : 0;
				control = createApplicationTransactionScope({
					kind: "sqlite",
					owner: sqliteDatabaseIdentity(this.#db),
					sql,
				});
				const sequence = await this.#nextCounter(sql, "seq");
				const store = this.#transactionStore(sql, sequence);
				const handle: ConversationTransaction & { readonly sql: SqliteExecutor } = {
					store,
					documents: transactionDocuments(this.documents, store.documents, control.scope),
					sql,
					sequence,
					scope: control.scope,
				};
				this.#joinedTransactions.set(control.scope, Promise.resolve(handle));
				try {
					const value = await callback(handle);
					control.validate();
					control.apply();
					if (trackChanges) changed = (await totalChanges(sql)) !== before;
					return value;
				} finally {
					this.#joinedTransactions.delete(control.scope);
				}
			});
			committed = true;
			try {
				control?.commit();
			} finally {
				if (changed) this.#notifyCommits();
			}
			return result;
		} catch (error) {
			if (!committed) control?.rollback();
			throw error;
		}
	}

	joinTransaction(
		transaction: StepCommitTransaction,
	): Promise<ConversationTransaction & { readonly sql: SqliteExecutor }> {
		if (this.#bound) throw new Error("Join transaction on the owning conversation store");
		if (this.#db instanceof ObservedSqliteDatabase && this.#db.readOnly)
			throw new Error("Cannot mutate a read-only conversation store");
		const scope = useApplicationTransactionScope(transaction.scope);
		if (scope.kind !== "sqlite" || sqliteDatabaseIdentity(scope.owner) !== sqliteDatabaseIdentity(this.#db)) {
			throw new Error("Step commit transaction belongs to a different SQLite database");
		}
		const existing = this.#joinedTransactions.get(transaction.scope);
		if (existing) return existing;
		const pending = (async (): Promise<ConversationTransaction & { readonly sql: SqliteExecutor }> => {
			try {
				scope.assertActive();
				const sequence = await this.#nextCounter(scope.sql, "seq");
				scope.assertActive();
				const store = this.#transactionStore(scope.sql, sequence);
				const handle: ConversationTransaction & { readonly sql: SqliteExecutor } = {
					store,
					documents: transactionDocuments(this.documents, store.documents, transaction.scope),
					sql: scope.sql,
					sequence,
					scope: transaction.scope,
				};
				scope.afterCommit(() => {
					this.#joinedTransactions.delete(transaction.scope);
					this.#notifyCommits();
				});
				scope.onRollback(() => {
					this.#joinedTransactions.delete(transaction.scope);
				});
				return handle;
			} catch (error) {
				this.#joinedTransactions.delete(transaction.scope);
				throw error;
			}
		})();
		this.#joinedTransactions.set(transaction.scope, pending);
		return pending;
	}

	async prepareTaskDocumentStart(
		runId: string,
		scope: DocumentTerminalScope,
		options?: { readonly restart?: true },
	): Promise<void> {
		if (scope.kind !== "sqlite") throw new Error("SQLite document lifecycle requires a SQLite engine transaction");
		if (sqliteDatabaseIdentity(scope.owner) !== sqliteDatabaseIdentity(this.#db))
			throw new Error("Document lifecycle belongs to a different SQLite database connection");
		await this.#documentStorage.startTask(scope.sql, runId, options?.restart);
	}

	async prepareTaskDocumentRetirement(runId: string, scope: DocumentTerminalScope): Promise<void> {
		if (scope.kind !== "sqlite") throw new Error("SQLite document lifecycle requires a SQLite engine transaction");
		if (sqliteDatabaseIdentity(scope.owner) !== sqliteDatabaseIdentity(this.#db))
			throw new Error("Document lifecycle belongs to a different SQLite database connection");
		await this.#documentStorage.retireTask(scope.sql, runId);
	}

	async admitSubmissionWithState(
		conversationId: ConversationId,
		draft: SubmissionDraft,
		options: { readonly now: number; readonly runIdFactory: () => string },
		update: (store: SubmissionStateStore) => Promise<void>,
	): Promise<AdmitResult> {
		if (draft.requestId !== undefined) validateStorageKey(draft.requestId, "Submission request ID");
		if (this.#bound) {
			const duplicate =
				draft.requestId === undefined
					? undefined
					: await this.#db.get(
							`SELECT id FROM ${this.#p}submissions WHERE conversation_id = ? AND request_id = ?`,
							conversationId,
							draft.requestId,
						);
			if (!duplicate) await update(submissionStateStore(this));
			return this.admitSubmission(conversationId, draft, options);
		}
		return this.transaction(async ({ store, sql }) => {
			const duplicate =
				draft.requestId === undefined
					? undefined
					: await sql.get(
							`SELECT id FROM ${this.#p}submissions WHERE conversation_id = ? AND request_id = ?`,
							conversationId,
							draft.requestId,
						);
			if (!duplicate) await update(submissionStateStore(store));
			return store.admitSubmission(conversationId, draft, options);
		});
	}

	async #nextCounter(tx: SqliteExecutor, name: string): Promise<number> {
		if (name === "seq" && this.#transactionSeq !== undefined) return this.#transactionSeq;
		const row = await tx.get<{ value: number }>(
			`INSERT INTO ${this.#p}counters (name, value) VALUES (?, 1)
			 ON CONFLICT(name) DO UPDATE SET value = value + 1
			 RETURNING value`,
			name,
		);
		return requireStored(row, "counter").value;
	}

	async #requireConvRow(tx: SqliteExecutor, id: ConversationId): Promise<ConvRow> {
		const row = await tx.get<ConvRow>(`SELECT * FROM ${this.#p}conversations WHERE id = ?`, id);
		if (!row) throw new ConversationNotFound(id);
		return row;
	}

	async #segments(
		tx: SqliteExecutor,
		conversationId: ConversationId,
	): Promise<{ convId: number; maxId: number | null }[]> {
		const result: { convId: number; maxId: number | null }[] = [];
		let current: ConvRow | undefined = await this.#requireConvRow(tx, conversationId);
		let maxId: number | null = null;
		while (current) {
			result.push({ convId: current.id, maxId });
			if (current.parent_id === null) break;
			maxId =
				maxId === null
					? current.fork_at_entry_id
					: current.fork_at_entry_id === null
						? maxId
						: Math.min(maxId, current.fork_at_entry_id);
			current = await tx.get<ConvRow>(`SELECT * FROM ${this.#p}conversations WHERE id = ?`, current.parent_id);
		}
		return result;
	}

	// Keep indexed equality bindings stable across page sizes, just like BOUND_LIMIT.
	#segmentWhere(segments: { convId: number; maxId: number | null }[]): { sql: string; params: number[] } {
		const clauses: string[] = [];
		const params: number[] = [];
		for (const seg of segments) {
			if (seg.maxId === null) {
				clauses.push("(conversation_id = +?)");
				params.push(seg.convId);
			} else {
				clauses.push("(conversation_id = +? AND id <= ?)");
				params.push(seg.convId, seg.maxId);
			}
		}
		return { sql: `(${clauses.join(" OR ")})`, params };
	}

	async #appendTx(
		tx: SqliteExecutor,
		conversationId: ConversationId,
		drafts: readonly EntryDraft[],
		now: number,
	): Promise<EntryRecord[]> {
		const created: EntryRecord[] = [];
		for (const draft of drafts) {
			const id = parseEntryId(await this.#nextCounter(tx, "entry"));
			const seq = await this.#nextCounter(tx, "seq");
			const entry = materializeEntry(conversationId, id, seq, draft, now);
			await tx.run(
				`INSERT INTO ${this.#p}entries (id, conversation_id, seq, kind, timestamp, data_json, model_json, head, edits_json)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				...entryBindings(entry),
			);
			created.push(entry);
		}
		return created;
	}

	async #recordUsageTx(
		tx: SqliteExecutor,
		conversationId: ConversationId,
		bucket: "models" | "tools",
		key: string,
		usage: Usage,
	): Promise<void> {
		const existing = await tx.get<{ usage_json: string }>(
			`SELECT usage_json FROM ${this.#p}usage WHERE conversation_id = ? AND bucket = ? AND key = ?`,
			conversationId,
			bucket,
			key,
		);
		const next = addUsage(existing ? parseUsage(existing.usage_json) : undefined, usage);
		await tx.run(
			`INSERT INTO ${this.#p}usage (conversation_id, bucket, key, usage_json) VALUES (?, ?, ?, ?)
			 ON CONFLICT(conversation_id, bucket, key) DO UPDATE SET usage_json = excluded.usage_json`,
			conversationId,
			bucket,
			key,
			JSON.stringify(next),
		);
	}

	async #latestHeadTx(
		tx: SqliteExecutor,
		conversationId: ConversationId,
		atOrBeforeEntryId?: EntryId,
	): Promise<(EntryRecord & { readonly head: EntryId }) | undefined> {
		const segments = await this.#segments(tx, conversationId);
		const where = this.#segmentWhere(segments);
		const params: number[] = [...where.params];
		let extra = "head IS NOT NULL";
		if (atOrBeforeEntryId !== undefined) {
			extra += " AND id <= ?";
			params.push(atOrBeforeEntryId);
		}
		const row = await tx.get<EntryRow>(
			`SELECT * FROM ${this.#p}entries WHERE ${where.sql} AND ${extra} ORDER BY id DESC LIMIT 1`,
			...params,
		);
		if (!row) return;
		const entry = decodeEntry(row);
		return entry.head === undefined ? undefined : { ...entry, head: entry.head };
	}

	async #rememberConversation(
		tx: SqliteExecutor,
		id: ConversationId,
		options?: Pick<CreateConversationOptions, "idempotencyKey" | "ownerRunId">,
	) {
		if (options?.idempotencyKey !== undefined) {
			await tx.run(
				`INSERT INTO ${this.#p}idempotency (scope, idempotency_key, result_json) VALUES ('createConversation', ?, ?)`,
				options.idempotencyKey,
				JSON.stringify(id),
			);
		}
	}
	async #reuseConversation(
		tx: SqliteExecutor,
		options?: Pick<CreateConversationOptions, "idempotencyKey" | "ownerRunId">,
		parentId?: ConversationId,
		forkAt?: EntryId,
	) {
		if (options?.idempotencyKey !== undefined) {
			validateStorageKey(options.idempotencyKey, "Conversation creation key");
			const cached = await tx.get<{ result_json: string }>(
				`SELECT result_json FROM ${this.#p}idempotency WHERE scope = 'createConversation' AND idempotency_key = ?`,
				options.idempotencyKey,
			);
			if (cached) {
				const existing = await tx.get<ConvRow>(
					`SELECT * FROM ${this.#p}conversations WHERE id = ?`,
					parseConversationId(parseJson(cached.result_json, "number")),
				);
				if (!existing) throw new Error("Missing idempotent conversation");
				if ((existing.owner_run_id ?? undefined) !== options.ownerRunId)
					throw new Error("Conversation creation key has a different owner");
				const record = decodeConversation(existing);
				if (record.parentId !== parentId || record.forkAtEntryId !== forkAt)
					throw new Error("Conversation creation key has a different origin");
				return record;
			}
		}

		return undefined;
	}
	async createConversation(options?: CreateConversationOptions): Promise<ConversationRecord> {
		return this.#write(async (tx) => {
			const prior = await this.#reuseConversation(tx, options);
			if (prior) return prior;
			const id = parseConversationId(await this.#nextCounter(tx, "conversation"));
			const createdAt = options?.now ?? Date.now();
			const metadata = options?.metadata === undefined ? undefined : copyMetadata(options.metadata);
			const metadataJson = metadata === undefined ? null : JSON.stringify(metadata);
			await tx.run(
				`INSERT INTO ${this.#p}conversations (id, parent_id, fork_at_entry_id, created_at, metadata_json, active_run_json, owner_run_id)
				 VALUES (?, NULL, NULL, ?, ?, NULL, ?)`,
				id,
				createdAt,
				metadataJson,
				options?.ownerRunId ?? null,
			);
			for (const state of options?.initialState ?? []) {
				await tx.run(
					`INSERT INTO ${this.#p}state (conversation_id, namespace, seq, fork_policy, value_json) VALUES (?, ?, ?, ?, ?)
					 ON CONFLICT(conversation_id, namespace, seq) DO UPDATE SET fork_policy = excluded.fork_policy, value_json = excluded.value_json`,
					id,
					state.namespace,
					await this.#nextCounter(tx, "seq"),
					state.forkPolicy ?? "asOf",
					JSON.stringify(copyJson(state.value, { omitUndefinedProperties: true })),
				);
			}
			await this.#rememberConversation(tx, id, options);
			return {
				id,
				createdAt,
				...(options?.ownerRunId === undefined ? {} : { ownerRunId: options.ownerRunId }),
				...(metadata === undefined ? {} : { metadata }),
			};
		});
	}

	async forkConversation(
		parentId: ConversationId,
		atEntryId: EntryId,
		options?: Pick<CreateConversationOptions, "metadata" | "now" | "ownerRunId" | "idempotencyKey">,
	): Promise<ConversationRecord> {
		return this.#write(async (tx) => {
			const prior = await this.#reuseConversation(tx, options, parentId, atEntryId);
			if (prior) return prior;
			const segments = await this.#segments(tx, parentId);
			const where = this.#segmentWhere(segments);
			const target = await tx.get<EntryRow>(
				`SELECT * FROM ${this.#p}entries WHERE ${where.sql} AND id = ?`,
				...where.params,
				atEntryId,
			);
			if (!target) throw new EntryNotVisible(parentId, atEntryId);

			const id = parseConversationId(await this.#nextCounter(tx, "conversation"));
			const createdAt = options?.now ?? Date.now();
			const metadata = options?.metadata === undefined ? undefined : copyMetadata(options.metadata);
			const metadataJson = metadata === undefined ? null : JSON.stringify(metadata);
			await tx.run(
				`INSERT INTO ${this.#p}conversations (id, parent_id, fork_at_entry_id, created_at, metadata_json, active_run_json, owner_run_id)
				 VALUES (?, ?, ?, ?, ?, NULL, ?)`,
				id,
				parentId,
				atEntryId,
				createdAt,
				metadataJson,
				options?.ownerRunId ?? null,
			);

			const namespaces = await tx.all<{ namespace: string }>(
				`SELECT DISTINCT namespace FROM ${this.#p}state WHERE conversation_id = ?`,
				parentId,
			);
			for (const { namespace } of namespaces) {
				const latest = await tx.get<{ fork_policy: string; value_json: string }>(
					`SELECT fork_policy, value_json FROM ${this.#p}state WHERE conversation_id = ? AND namespace = ? ORDER BY seq DESC LIMIT 1`,
					parentId,
					namespace,
				);
				if (!latest || latest.fork_policy === "initial") continue;
				const chosen =
					latest.fork_policy === "current"
						? latest
						: await this.#resolveAsOfStateTx(tx, parentId, namespace, target.seq);
				if (chosen) {
					await tx.run(
						`INSERT INTO ${this.#p}state (conversation_id, namespace, seq, fork_policy, value_json) VALUES (?, ?, ?, ?, ?)
			 ON CONFLICT(conversation_id, namespace, seq) DO UPDATE SET fork_policy = excluded.fork_policy, value_json = excluded.value_json`,
						id,
						namespace,
						target.seq,
						latest.fork_policy,
						chosen.value_json,
					);
				}
			}
			const ancestry: { id: ConversationId; maxSequence: number }[] = [];
			for (const segment of segments) {
				const boundary =
					segment.maxId === null
						? undefined
						: await tx.get<{ seq: number }>(`SELECT seq FROM ${this.#p}entries WHERE id = ?`, segment.maxId);
				ancestry.push({
					id: parseConversationId(segment.convId),
					maxSequence: boundary?.seq ?? Number.MAX_SAFE_INTEGER,
				});
			}
			await this.#documentStorage.fork(tx, id, target.seq, ancestry);
			await this.#rememberConversation(tx, id, options);

			return {
				id,
				parentId,
				forkAtEntryId: atEntryId,
				createdAt,
				...(options?.ownerRunId === undefined ? {} : { ownerRunId: options.ownerRunId }),
				...(metadata === undefined ? {} : { metadata }),
			};
		});
	}

	async #resolveAsOfStateTx(
		tx: SqliteExecutor,
		ownerConvId: number,
		namespace: string,
		maxSeq: number,
	): Promise<{ fork_policy: string; value_json: string } | undefined> {
		let cur: number | null = ownerConvId;
		let seqLimit = maxSeq;
		while (cur !== null) {
			const row = await tx.get<{ fork_policy: string; value_json: string }>(
				`SELECT fork_policy, value_json FROM ${this.#p}state WHERE conversation_id = ? AND namespace = ? AND seq <= ? ORDER BY seq DESC LIMIT 1`,
				cur,
				namespace,
				seqLimit,
			);
			if (row) return cur === ownerConvId || row.fork_policy === "asOf" ? row : undefined;
			const conv: ConvRow | undefined = await tx.get<ConvRow>(
				`SELECT * FROM ${this.#p}conversations WHERE id = ?`,
				cur,
			);
			if (!conv || conv.parent_id === null || conv.fork_at_entry_id === null) break;
			const forkEntry: { conversation_id: number; seq: number } | undefined = await tx.get<{
				conversation_id: number;
				seq: number;
			}>(`SELECT conversation_id, seq FROM ${this.#p}entries WHERE id = ?`, conv.fork_at_entry_id);
			if (!forkEntry) break;
			cur = conv.parent_id;
			seqLimit = Math.min(seqLimit, forkEntry.seq);
		}
		return undefined;
	}

	async getConversation(id: ConversationId): Promise<ConversationRecord | undefined> {
		const row = await this.#db.get<ConvRow>(`SELECT * FROM ${this.#p}conversations WHERE id = ?`, id);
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
		const rows = await this.#db.all<ConvRow>(
			`SELECT * FROM ${this.#p}conversations WHERE id > ? ${ownerRunId === undefined ? "" : "AND owner_run_id = +?"} ORDER BY id ASC ${BOUND_LIMIT}`,
			after,
			...(ownerRunId === undefined ? [] : [ownerRunId]),
			limit + 1,
		);
		const hasMore = rows.length > limit;
		const slice = hasMore ? rows.slice(0, limit) : rows;
		return {
			items: slice.map(decodeConversation),
			...(hasMore ? { next: String(requireStored(slice.at(-1), "page cursor").id) } : {}),
		};
	}

	async appendEntries(
		conversationId: ConversationId,
		drafts: readonly EntryDraft[],
		options?: AppendEntriesOptions,
	): Promise<readonly EntryRecord[]> {
		if (options?.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
		if (options?.memo) validateStorageKey(options.memo.scopeKey, "Memo scope key");
		return this.#write(async (tx) => {
			await this.#requireConvRow(tx, conversationId);
			if (options?.idempotencyKey !== undefined) {
				const scope = `append:${conversationId}`;
				const cached = await tx.get<{ result_json: string }>(
					`SELECT result_json FROM ${this.#p}idempotency WHERE scope = ? AND idempotency_key = ?`,
					scope,
					options.idempotencyKey,
				);
				if (cached) return parseAppendedEntries(cached.result_json);
			}
			if (options?.expectedHead !== undefined) {
				const currentHead = (await this.#latestHeadTx(tx, conversationId))?.id ?? null;
				if (currentHead !== options.expectedHead) return [];
			}
			const created = await this.#appendTx(tx, conversationId, drafts, options?.now ?? Date.now());
			if (options?.usage) {
				await this.#recordUsageTx(tx, conversationId, options.usage.bucket, options.usage.key, options.usage.usage);
			}
			if (options?.memo) {
				const memoJson = JSON.stringify(
					copyJson(options.memo.makeValue(created.map(cloneJson)), { omitUndefinedProperties: true }),
				);
				await tx.run(
					`INSERT INTO ${this.#p}memos (scope_key, value_json) VALUES (?, ?)
					 ON CONFLICT(scope_key) DO UPDATE SET value_json = excluded.value_json`,
					options.memo.scopeKey,
					memoJson,
				);
			}
			if (options?.idempotencyKey !== undefined) {
				await tx.run(
					`INSERT INTO ${this.#p}idempotency (scope, idempotency_key, result_json) VALUES (?, ?, ?)`,
					`append:${conversationId}`,
					options.idempotencyKey,
					JSON.stringify(created),
				);
			}
			return created;
		});
	}

	async getEntry(conversationId: ConversationId, entryId: EntryId): Promise<EntryRecord | undefined> {
		return this.#db.readTransaction(async (tx) => {
			const segments = await this.#segments(tx, conversationId);
			const where = this.#segmentWhere(segments);
			const row = await tx.get<EntryRow>(
				`SELECT * FROM ${this.#p}entries WHERE ${where.sql} AND id = ?`,
				...where.params,
				entryId,
			);
			return row ? decodeEntry(row) : undefined;
		});
	}

	async scanEntries(query: EntryQuery, limit: number, cursor?: Cursor): Promise<Page<EntryRecord, Cursor>> {
		limit = recordPageSize(limit);
		if (!limit) {
			await this.#db.readTransaction((tx) => this.#requireConvRow(tx, query.conversationId));
			return { items: [] };
		}
		return this.#db.readTransaction(async (tx) => {
			const segments = await this.#segments(tx, query.conversationId);
			const where = this.#segmentWhere(segments);
			const clauses = [where.sql];
			const params: number[] = [...where.params];
			if (query.minEntryId !== undefined) {
				clauses.push("id >= ?");
				params.push(query.minEntryId);
			}
			if (query.maxEntryId !== undefined) {
				clauses.push("id <= ?");
				params.push(query.maxEntryId);
			}
			const descending = query.order === "descending";
			if (cursor !== undefined) {
				clauses.push(descending ? "id < ?" : "id > ?");
				params.push(Number(cursor));
			}
			const rows = await tx.all<EntryRow>(
				`SELECT * FROM ${this.#p}entries WHERE ${clauses.join(" AND ")} ORDER BY id ${descending ? "DESC" : "ASC"} ${BOUND_LIMIT}`,
				...params,
				limit + 1,
			);
			const hasMore = rows.length > limit;
			const slice = hasMore ? rows.slice(0, limit) : rows;
			return {
				items: slice.map(decodeEntry),
				...(hasMore ? { next: String(requireStored(slice.at(-1), "page cursor").id) } : {}),
			};
		});
	}

	async latestEntryId(conversationId: ConversationId): Promise<EntryId | undefined> {
		return this.#db.readTransaction(async (tx) => {
			const segments = await this.#segments(tx, conversationId);
			const where = this.#segmentWhere(segments);
			const row = await tx.get<{ id: number }>(
				`SELECT id FROM ${this.#p}entries WHERE ${where.sql} ORDER BY id DESC LIMIT 1`,
				...where.params,
			);
			return row ? parseEntryId(row.id) : undefined;
		});
	}

	async findLatestHeadMarker(
		conversationId: ConversationId,
		atOrBeforeEntryId?: EntryId,
	): Promise<(EntryRecord & { readonly head: EntryId }) | undefined> {
		return this.#db.readTransaction((tx) => this.#latestHeadTx(tx, conversationId, atOrBeforeEntryId));
	}

	async getActiveRun(conversationId: ConversationId): Promise<ActiveRunRecord | undefined> {
		const row = await this.#requireConvRow(this.#db, conversationId);
		return row.active_run_json === null ? undefined : parseActiveRun(row.active_run_json);
	}

	async clearActiveRun(conversationId: ConversationId, runId: string): Promise<boolean> {
		return this.#write(async (tx) => {
			const row = await this.#requireConvRow(tx, conversationId);
			if (row.active_run_json === null) return false;
			const active = parseActiveRun(row.active_run_json);
			if (active.runId !== runId) return false;
			await tx.run(`UPDATE ${this.#p}conversations SET active_run_json = NULL WHERE id = ?`, conversationId);
			return true;
		});
	}

	async acknowledgeRunDispatch(conversationId: ConversationId, runId: string): Promise<boolean> {
		return this.#write(async (tx) => {
			const row = await tx.get<ConvRow>(`SELECT * FROM ${this.#p}conversations WHERE id = ?`, conversationId);
			if (row?.active_run_json === undefined || row.active_run_json === null) return false;
			const active = parseActiveRun(row.active_run_json);
			if (active.runId !== runId) return false;
			if (!active.pendingDispatch) return true;
			const { pendingDispatch: _pending, ...acknowledged } = active;
			await tx.run(
				`UPDATE ${this.#p}conversations SET active_run_json = ? WHERE id = ?`,
				JSON.stringify(acknowledged),
				conversationId,
			);
			return true;
		});
	}

	async listPendingRunDispatches(): Promise<
		readonly { readonly conversationId: ConversationId; readonly runId: string }[]
	> {
		const rows = await this.#db.all<{ id: number; active_run_json: string }>(
			`SELECT id, active_run_json FROM ${this.#p}conversations WHERE active_run_json IS NOT NULL ORDER BY id`,
		);
		return rows.flatMap((row) => {
			const active = parseActiveRun(row.active_run_json);
			return active.pendingDispatch ? [{ conversationId: parseConversationId(row.id), runId: active.runId }] : [];
		});
	}

	admitSubmission(
		conversationId: ConversationId,
		draft: SubmissionDraft,
		options: { readonly now: number; readonly runIdFactory: () => string },
	): Promise<AdmitResult> {
		return admitSubmission(this.#submissions, conversationId, draft, options);
	}

	async getSubmission(id: SubmissionId): Promise<SubmissionRecord | undefined> {
		const row = await this.#db.get<SubmissionRow>(`SELECT * FROM ${this.#p}submissions WHERE id = ?`, id);
		return row ? decodeSubmission(row) : undefined;
	}

	async abortSubmission(
		id: SubmissionId,
		options?: { readonly conversationId?: ConversationId },
	): Promise<"aborted" | "already_placed" | "settled" | "not_found"> {
		return this.#write(async (tx) => {
			const row = await tx.get<SubmissionRow>(`SELECT * FROM ${this.#p}submissions WHERE id = ?`, id);
			if (!row || (options?.conversationId !== undefined && row.conversation_id !== options.conversationId)) {
				return "not_found";
			}
			if (row.status === "done" || row.status === "unanswered") return "settled";
			if (row.status === "placed") return "already_placed";
			const settlement = { status: "unanswered" as const, reason: "aborted" as const };
			await tx.run(
				`UPDATE ${this.#p}submissions SET status = 'unanswered', settlement_json = ? WHERE id = ?`,
				JSON.stringify(settlement),
				id,
			);
			return "aborted";
		});
	}

	async drainBoundary(conversationId: ConversationId, options: DrainBoundaryOptions): Promise<DrainBoundaryResult> {
		if (options.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
		return this.#write(async (tx) => {
			const conv = await this.#requireConvRow(tx, conversationId);
			if (options.idempotencyKey !== undefined) {
				const cached = await tx.get<{ result_json: string }>(
					`SELECT result_json FROM ${this.#p}idempotency WHERE scope = ? AND idempotency_key = ?`,
					`boundary:${conversationId}`,
					options.idempotencyKey,
				);
				if (cached) return parseDrainResult(cached.result_json);
			}

			const active: ActiveRunRecord | undefined =
				conv.active_run_json === null ? undefined : parseActiveRun(conv.active_run_json);
			const placed: SubmissionRecord[] = [];
			const entries: EntryRecord[] = [];
			const stale: SettledSubmissionRecord[] = [];
			let reset = false;

			if (active && active.runId === options.runId) {
				const rows = await tx.all<SubmissionRow>(
					`SELECT * FROM ${this.#p}submissions WHERE conversation_id = ? AND status = 'queued' ORDER BY id ASC`,
					conversationId,
				);
				const queued = rows.map(decodeSubmission);
				for (const sub of queued) {
					if (sub.draft.type !== "write") continue;
					if (sub.draft.expectedHead !== undefined || typeof sub.draft.entry.head === "number") {
						const currentHead = await this.#latestHeadTx(tx, conversationId);
						if (isStaleWrite(sub.draft, currentHead)) {
							const settlement = { status: "unanswered" as const, reason: "stale" as const };
							await tx.run(
								`UPDATE ${this.#p}submissions SET status = 'unanswered', settlement_json = ? WHERE id = ?`,
								JSON.stringify(settlement),
								sub.id,
							);
							stale.push({ ...sub, status: "unanswered", settlement });
							continue;
						}
					}
					const [entry] = await this.#appendTx(tx, conversationId, [sub.draft.entry], options.now);
					if (!entry) throw new Error("Missing appended submission entry");
					entries.push(entry);
					const settlement = { status: "done" as const, entryId: entry.id };
					await tx.run(
						`UPDATE ${this.#p}submissions SET status = 'done', entry_id = ?, run_id = ?, settlement_json = ? WHERE id = ?`,
						entry.id,
						options.runId,
						JSON.stringify(settlement),
						sub.id,
					);
					placed.push({ ...sub, status: "done", entryId: entry.id, runId: options.runId, settlement });
					if (ResetEntry.is(entry)) {
						reset = true;
						break;
					}
				}

				if (!reset) {
					const chosen = selectQueuedInputs(queued, options);

					const addedSubIds: SubmissionId[] = [];
					for (const sub of chosen) {
						const entryDraft = buildInputEntry(sub.draft, options.now);
						const [entry] = await this.#appendTx(tx, conversationId, [entryDraft], options.now);
						if (!entry) throw new Error("Missing appended submission entry");
						entries.push(entry);
						await tx.run(
							`UPDATE ${this.#p}submissions SET status = 'placed', entry_id = ?, run_id = ? WHERE id = ?`,
							entry.id,
							options.runId,
							sub.id,
						);
						placed.push({ ...sub, status: "placed", entryId: entry.id, runId: options.runId });
						addedSubIds.push(sub.id);
					}
					if (addedSubIds.length > 0) {
						const updatedActive: ActiveRunRecord = {
							...active,
							submissions: [...active.submissions, ...addedSubIds],
						};
						await tx.run(
							`UPDATE ${this.#p}conversations SET active_run_json = ? WHERE id = ?`,
							JSON.stringify(updatedActive),
							conversationId,
						);
					}
				}
			}

			const result: DrainBoundaryResult = { placed, entries, stale, reset };
			if (options.idempotencyKey !== undefined) {
				await tx.run(
					`INSERT INTO ${this.#p}idempotency (scope, idempotency_key, result_json) VALUES (?, ?, ?)`,
					`boundary:${conversationId}`,
					options.idempotencyKey,
					JSON.stringify(result),
				);
			}
			return result;
		});
	}

	async #chainInputsTx(
		tx: SqliteExecutor,
		conversationId: ConversationId,
		inputs: ReturnType<typeof selectQueuedInputs>,
		now: number,
		parentRunId: string,
	): Promise<SettleRunResult["nextRun"]> {
		const first = inputs[0];
		if (first === undefined) return undefined;
		const runId = nextChainedRunId(conversationId, first.id);
		const entries = await this.#appendTx(
			tx,
			conversationId,
			inputs.map((submission) => buildInputEntry(submission.draft, now)),
			now,
		);
		const firstEntry = requireStored(entries[0], "first chained entry");
		for (const [index, submission] of inputs.entries()) {
			await tx.run(
				`UPDATE ${this.#p}submissions SET status = 'placed', entry_id = ?, run_id = ? WHERE id = ?`,
				requireStored(entries[index], "submission entry").id,
				runId,
				submission.id,
			);
		}
		const active: ActiveRunRecord = {
			runId,
			pendingDispatch: { parentRunId },
			startedAt: now,
			turn: 0,
			submissions: inputs.map((submission) => submission.id),
			firstEntryId: firstEntry.id,
		};
		await tx.run(
			`UPDATE ${this.#p}conversations SET active_run_json = ? WHERE id = ?`,
			JSON.stringify(active),
			conversationId,
		);
		return {
			runId,
			submission: { ...first, status: "placed", entryId: firstEntry.id, runId },
			entry: firstEntry,
			...(entries.length > 1 ? { entries } : {}),
		};
	}

	settleRun(conversationId: ConversationId, options: SettleRunOptions): Promise<SettleRunResult> {
		return settleConversationRun(this.#submissions, conversationId, options);
	}

	async withdrawQueuedSubmissions(
		conversationId: ConversationId,
		reason: "aborted" | "failed",
	): Promise<readonly SettledSubmissionRecord[]> {
		return this.#write(async (tx) => {
			await this.#requireConvRow(tx, conversationId);
			const rows = await tx.all<SubmissionRow>(
				`SELECT * FROM ${this.#p}submissions WHERE conversation_id = ? AND status = 'queued' AND type = 'input' ORDER BY id ASC`,
				conversationId,
			);
			const settlement = { status: "unanswered" as const, reason };
			const settled: SettledSubmissionRecord[] = [];
			for (const row of rows) {
				await tx.run(
					`UPDATE ${this.#p}submissions SET status = 'unanswered', settlement_json = ? WHERE id = ?`,
					JSON.stringify(settlement),
					row.id,
				);
				settled.push({ ...decodeSubmission(row), status: "unanswered", settlement });
			}
			return settled;
		});
	}

	async getState<T = JsonValue>(
		conversationId: ConversationId,
		namespace: string,
		options?: { readonly atEntryId?: EntryId },
	): Promise<T | undefined> {
		return this.#db.readTransaction(async (tx) => {
			await this.#requireConvRow(tx, conversationId);
			if (options?.atEntryId === undefined) {
				const row = await tx.get<{ value_json: string }>(
					`SELECT value_json FROM ${this.#p}state WHERE conversation_id = ? AND namespace = ? ORDER BY seq DESC LIMIT 1`,
					conversationId,
					namespace,
				);
				return row ? (parseJson(row.value_json) as T) : undefined;
			}
			const segments = await this.#segments(tx, conversationId);
			const where = this.#segmentWhere(segments);
			const target = await tx.get<{ conversation_id: number; seq: number }>(
				`SELECT conversation_id, seq FROM ${this.#p}entries WHERE ${where.sql} AND id = ?`,
				...where.params,
				options.atEntryId,
			);
			if (!target) throw new EntryNotVisible(conversationId, options.atEntryId);
			const row = await this.#resolveAsOfStateTx(tx, conversationId, namespace, target.seq);
			return row ? (parseJson(row.value_json) as T) : undefined;
		});
	}

	async listStateNamespaces(conversationId: ConversationId): Promise<readonly string[]> {
		return this.#db.readTransaction(async (tx) => {
			await this.#requireConvRow(tx, conversationId);
			const rows = await tx.all<{ namespace: string }>(
				`SELECT DISTINCT namespace FROM ${this.#p}state WHERE conversation_id = ? ORDER BY namespace ASC`,
				conversationId,
			);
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
		await this.#write(async (tx) => {
			await this.#putStateTx(tx, conversationId, namespace, value, options);
		});
	}

	async #putStateTx<T = JsonValue>(
		tx: SqliteExecutor,
		conversationId: ConversationId,
		namespace: string,
		value: T,
		options?: { readonly forkPolicy?: ForkStatePolicy; readonly idempotencyKey?: string },
	): Promise<void> {
		await this.#requireConvRow(tx, conversationId);
		const clonedValue = copyJson(value, { omitUndefinedProperties: true });
		if (options?.idempotencyKey !== undefined) {
			const scope = `state:${conversationId}:${namespace}`;
			const existing = await tx.get<{ result_json: string }>(
				`SELECT result_json FROM ${this.#p}idempotency WHERE scope = ? AND idempotency_key = ?`,
				scope,
				options.idempotencyKey,
			);
			if (existing) return;
			await tx.run(
				`INSERT INTO ${this.#p}idempotency (scope, idempotency_key, result_json) VALUES (?, ?, ?)`,
				scope,
				options.idempotencyKey,
				JSON.stringify({ value: clonedValue }),
			);
		}
		let forkPolicy = options?.forkPolicy;
		if (!forkPolicy) {
			const prev = await tx.get<{ fork_policy: string }>(
				`SELECT fork_policy FROM ${this.#p}state WHERE conversation_id = ? AND namespace = ? ORDER BY seq DESC LIMIT 1`,
				conversationId,
				namespace,
			);
			forkPolicy = (prev?.fork_policy as ForkStatePolicy | undefined) ?? "asOf";
		}
		if (forkPolicy !== "asOf") {
			await tx.run(
				`DELETE FROM ${this.#p}state WHERE conversation_id = ? AND namespace = ? AND fork_policy != 'asOf'`,
				conversationId,
				namespace,
			);
		}
		const seq = await this.#nextCounter(tx, "seq");
		await tx.run(
			`INSERT INTO ${this.#p}state (conversation_id, namespace, seq, fork_policy, value_json) VALUES (?, ?, ?, ?, ?)
			 ON CONFLICT(conversation_id, namespace, seq) DO UPDATE SET fork_policy = excluded.fork_policy, value_json = excluded.value_json`,
			conversationId,
			namespace,
			seq,
			forkPolicy,
			JSON.stringify(clonedValue),
		);
	}

	async updateState<T = JsonValue>(
		conversationId: ConversationId,
		namespace: string,
		updater: (current: T | undefined) => T | undefined,
		options?: { readonly forkPolicy?: ForkStatePolicy; readonly idempotencyKey?: string },
	): Promise<T | undefined> {
		if (options?.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
		return this.#write(async (tx) => {
			await this.#requireConvRow(tx, conversationId);
			const row = await tx.get<{ value_json: string }>(
				`SELECT value_json FROM ${this.#p}state WHERE conversation_id = ? AND namespace = ? ORDER BY seq DESC LIMIT 1`,
				conversationId,
				namespace,
			);
			const current = row ? (parseJson(row.value_json) as T) : undefined;
			if (options?.idempotencyKey !== undefined) {
				const scope = `state:${conversationId}:${namespace}`;
				const existing = await tx.get<{ result_json: string }>(
					`SELECT result_json FROM ${this.#p}idempotency WHERE scope = ? AND idempotency_key = ?`,
					scope,
					options.idempotencyKey,
				);
				if (existing) {
					if (existing.result_json === "true") return current;
					const parsed = parseJson(existing.result_json);
					if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
						throw new TypeError("Invalid cached state update");
					return parsed.value as T | undefined;
				}
			}
			const next = updater(current);
			if (next === undefined) {
				if (options?.idempotencyKey !== undefined) {
					const scope = `state:${conversationId}:${namespace}`;
					await tx.run(
						`INSERT OR IGNORE INTO ${this.#p}idempotency (scope, idempotency_key, result_json) VALUES (?, ?, ?)`,
						scope,
						options.idempotencyKey,
						JSON.stringify(current === undefined ? {} : { value: copyJson(current) }),
					);
				}
				return current;
			}
			await this.#putStateTx(tx, conversationId, namespace, next, options);
			return copyJson(next, { omitUndefinedProperties: true }) as T;
		});
	}

	async updateStateWithMemo<T = JsonValue, M = JsonValue>(
		conversationId: ConversationId,
		namespace: string,
		updater: (current: T | undefined) => T | undefined,
		memo: { readonly scopeKey: string; readonly value: M },
		options?: { readonly forkPolicy?: ForkStatePolicy },
	): Promise<{ readonly value: T | undefined; readonly memo: M; readonly created: boolean }> {
		validateStorageKey(memo.scopeKey, "Memo scope key");
		return this.#write(async (tx) => {
			await this.#requireConvRow(tx, conversationId);
			const state = await tx.get<{ value_json: string }>(
				`SELECT value_json FROM ${this.#p}state WHERE conversation_id = ? AND namespace = ? ORDER BY seq DESC LIMIT 1`,
				conversationId,
				namespace,
			);
			const current = state ? (parseJson(state.value_json) as T) : undefined;
			const existing = await tx.get<{ value_json: string }>(
				`SELECT value_json FROM ${this.#p}memos WHERE scope_key = ?`,
				memo.scopeKey,
			);
			if (existing) return { value: current, memo: parseJson(existing.value_json) as M, created: false };
			const next = updater(current);
			const encoded = JSON.stringify(copyJson(memo.value, { omitUndefinedProperties: true }));
			if (next !== undefined) await this.#putStateTx(tx, conversationId, namespace, next, options);
			await tx.run(`INSERT INTO ${this.#p}memos (scope_key, value_json) VALUES (?, ?)`, memo.scopeKey, encoded);
			return {
				value: next === undefined ? current : cloneJson(next),
				memo: parseJson(encoded) as M,
				created: true,
			};
		});
	}

	async recordUsage(
		conversationId: ConversationId,
		bucket: "models" | "tools",
		key: string,
		usage: Usage,
		options?: { readonly idempotencyKey?: string },
	): Promise<void> {
		if (options?.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
		await this.#write(async (tx) => {
			await this.#requireConvRow(tx, conversationId);
			if (options?.idempotencyKey !== undefined) {
				const scope = `usage:${conversationId}:${bucket}:${key}`;
				const existing = await tx.get<{ result_json: string }>(
					`SELECT result_json FROM ${this.#p}idempotency WHERE scope = ? AND idempotency_key = ?`,
					scope,
					options.idempotencyKey,
				);
				if (existing) return;
				await tx.run(
					`INSERT INTO ${this.#p}idempotency (scope, idempotency_key, result_json) VALUES (?, ?, 'true')`,
					scope,
					options.idempotencyKey,
				);
			}
			await this.#recordUsageTx(tx, conversationId, bucket, key, usage);
		});
	}

	async getUsage(conversationId: ConversationId): Promise<UsageState> {
		await this.#requireConvRow(this.#db, conversationId);
		const rows = await this.#db.all<{ bucket: string; key: string; usage_json: string }>(
			`SELECT bucket, key, usage_json FROM ${this.#p}usage WHERE conversation_id = ?`,
			conversationId,
		);
		const models: Record<string, Usage> = {};
		const tools: Record<string, Usage> = {};
		for (const row of rows) {
			const parsed = parseUsage(row.usage_json);
			if (row.bucket === "models") models[row.key] = parsed;
			else if (row.bucket === "tools") tools[row.key] = parsed;
		}
		return { models, tools };
	}

	async getMemo<T = JsonValue>(scopeKey: string): Promise<T | undefined> {
		validateStorageKey(scopeKey, "Memo scope key");
		const row = await this.#db.get<{ value_json: string }>(
			`SELECT value_json FROM ${this.#p}memos WHERE scope_key = ?`,
			scopeKey,
		);
		return row ? (parseJson(row.value_json) as T) : undefined;
	}

	async putMemo<T = JsonValue>(scopeKey: string, value: T, options?: { readonly ifAbsent?: boolean }): Promise<T> {
		validateStorageKey(scopeKey, "Memo scope key");
		const encoded = JSON.stringify(copyJson(value, { omitUndefinedProperties: true }));
		return this.#write(async (tx) => {
			if (options?.ifAbsent) {
				await tx.run(
					`INSERT OR IGNORE INTO ${this.#p}memos (scope_key, value_json) VALUES (?, ?)`,
					scopeKey,
					encoded,
				);
				const row = await tx.get<{ value_json: string }>(
					`SELECT value_json FROM ${this.#p}memos WHERE scope_key = ?`,
					scopeKey,
				);
				return parseJson(requireStored(row, "memo").value_json) as T;
			}
			await tx.run(
				`INSERT INTO ${this.#p}memos (scope_key, value_json) VALUES (?, ?)
				 ON CONFLICT(scope_key) DO UPDATE SET value_json = excluded.value_json`,
				scopeKey,
				encoded,
			);
			return parseJson(encoded) as T;
		});
	}

	async saveSignal(
		runId: string,
		signal: string,
		key: string,
		payload: JsonValue,
	): Promise<"delivered" | "duplicate"> {
		return this.#write(async (tx) => {
			const changes = await tx.runCounted(
				`INSERT OR IGNORE INTO ${this.#p}signals (run_id, signal, key, payload_json, consumed) VALUES (?, ?, ?, ?, 0)`,
				runId,
				signal,
				key,
				JSON.stringify(copyJson(payload, { omitUndefinedProperties: true })),
			);
			return changes > 0 ? "delivered" : "duplicate";
		});
	}

	async consumeSignal<T extends JsonValue = JsonValue>(
		runId: string,
		subscriptions: readonly { readonly signal: string; readonly key: string }[],
		options?: { readonly consumerKey?: string },
	): Promise<SignalBufferOutcome<T>> {
		return this.#write(async (tx) => {
			if (options?.consumerKey !== undefined) {
				for (const sub of subscriptions) {
					const already = await tx.get<{ payload_json: string }>(
						`SELECT payload_json FROM ${this.#p}signals WHERE run_id = ? AND signal = ? AND key = ? AND consumed = 1 AND consumed_by = ?`,
						runId,
						sub.signal,
						sub.key,
						options.consumerKey,
					);
					if (already) {
						return {
							kind: "signal",
							signal: sub.signal,
							key: sub.key,
							value: parseJson(already.payload_json) as T,
						};
					}
				}
			}
			for (const sub of subscriptions) {
				const row = await tx.get<{ payload_json: string; consumed: number }>(
					`SELECT payload_json, consumed FROM ${this.#p}signals WHERE run_id = ? AND signal = ? AND key = ?`,
					runId,
					sub.signal,
					sub.key,
				);
				if (row && row.consumed === 0) {
					await tx.run(
						`UPDATE ${this.#p}signals SET consumed = 1, consumed_by = ? WHERE run_id = ? AND signal = ? AND key = ?`,
						options?.consumerKey ?? null,
						runId,
						sub.signal,
						sub.key,
					);
					return {
						kind: "signal",
						signal: sub.signal,
						key: sub.key,
						value: parseJson(row.payload_json) as T,
					};
				}
			}
			return undefined;
		});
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
		await this.#write(async (tx) => {
			await tx.run(
				`INSERT INTO ${this.#p}progress (conversation_id, run_id, progress_key, payload_json, updated_at)
				 VALUES (?, ?, ?, ?, ?)
				 ON CONFLICT(conversation_id, run_id, progress_key)
				 DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`,
				conversationId,
				runId,
				key,
				encoded,
				updatedAt,
			);
		});
	}

	async getProgress(
		conversationId: ConversationId,
		runId: string,
		key: string,
	): Promise<StreamProgressRecord | undefined> {
		const row = await this.#db.get<ProgressRow>(
			`SELECT conversation_id, run_id, progress_key, payload_json, updated_at
			 FROM ${this.#p}progress
			 WHERE conversation_id = ? AND run_id = ? AND progress_key = ?`,
			conversationId,
			runId,
			key,
		);
		return row ? decodeProgress(row) : undefined;
	}

	async listProgress(
		conversationId: ConversationId,
		options?: { readonly runId?: string },
	): Promise<readonly StreamProgressRecord[]> {
		const rows =
			options?.runId !== undefined
				? await this.#db.all<ProgressRow>(
						`SELECT conversation_id, run_id, progress_key, payload_json, updated_at
						 FROM ${this.#p}progress
						 WHERE conversation_id = ? AND run_id = ?
						 ORDER BY updated_at ASC, progress_key ASC`,
						conversationId,
						options.runId,
					)
				: await this.#db.all<ProgressRow>(
						`SELECT conversation_id, run_id, progress_key, payload_json, updated_at
						 FROM ${this.#p}progress
						 WHERE conversation_id = ?
						 ORDER BY updated_at ASC, progress_key ASC`,
						conversationId,
					);
		return rows.map(decodeProgress);
	}

	async deleteProgress(conversationId: ConversationId, runId: string, key?: string): Promise<void> {
		await this.#write(async (tx) => {
			if (key !== undefined) {
				await tx.run(
					`DELETE FROM ${this.#p}progress WHERE conversation_id = ? AND run_id = ? AND progress_key = ?`,
					conversationId,
					runId,
					key,
				);
			} else {
				await tx.run(
					`DELETE FROM ${this.#p}progress WHERE conversation_id = ? AND run_id = ?`,
					conversationId,
					runId,
				);
			}
		});
	}

	async close(): Promise<void> {
		await flushDeferredDocuments(this);
		if (this.#ownsDb) await this.#db.close();
	}
}
