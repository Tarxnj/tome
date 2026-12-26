import { readRecordCursor, recordPage, recordPageSize } from "../record-page.ts";
import { updateSubmissionState, withBorrowedMethods } from "../transaction-views.ts";
import { parseAppendedEntries } from "../history-validation.ts";
import { copyMetadata, readForkPolicy } from "../record-validation.ts";
import { requireStored } from "../require-stored.ts";
import { detachOnce, ListenerSet, notifyObserver } from "@tome/spine/observer";
import { admitSubmission, settleConversationRun, writeHistory } from "./submissions.ts";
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
} from "@tome/spine/sqlite";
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
import { parseJson, copyJson, type JsonValue } from "@tome/spine/json";
import type { SnapshotSource } from "@tome/spine/state";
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
	validateSubmissionDraft,
	validateStorageKey,
	cloneJson,
	recordTimestamp,
	snapshotAppend,
	isStaleHead,
	materializeEntry,
	entryBindings,
} from "../submission-admission.ts";
import { decodeConversation, sqliteStoreMigrations, type ConvRow, type EntryRow } from "./conversation-schema.ts";
import type { StoreHost, ConversationDatabase } from "./store-host.ts";
import {
	chainInputsTx,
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
	latestHeadTx,
	historySegments,
	segmentWhere,
	getEntry,
	scanEntries,
	latestEntryId,
	findLatestHeadMarker,
} from "./entry-history.ts";
import {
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
	saveSignal,
	consumeSignal,
	putProgress,
	getProgress,
	listProgress,
	deleteProgress,
} from "./stream-progress.ts";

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

/** Persist conversations and state using a SQLite connection. */
export class SqliteConversationStore implements ConversationStore {
	readonly documents: DocumentStorage;
	readonly #documentStorage: SqliteDocumentStorage;
	readonly supportsRetainedActiveRun = true;
	readonly supportsIdempotentConversationCreation = true;
	readonly supportsIdempotentForks = true;
	readonly supportsAtomicContinuations = true;
	readonly supportsAtomicSubmissionState = true;
	readonly #listeners = new ListenerSet();
	readonly #observationStops = new Map<() => void, () => void>();
	readonly #joinedTransactions = new WeakMap<
		ApplicationTransactionScope,
		Promise<ConversationTransaction & { readonly sql: SqliteExecutor }>
	>();
	readonly #bound: ApplicationTransactionScope | "read" | undefined;
	readonly #db: ConversationDatabase;
	readonly #p: string;
	readonly #ownsDb: boolean;
	readonly #transactionSeq: number | undefined;

	readonly #store: StoreHost;
	private constructor(
		db: ConversationDatabase,
		prefix: string,
		ownsDb: boolean,
		transactionSeq?: number,
		bound?: ApplicationTransactionScope | "read",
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
		this.#store = {
			db,
			appendTx: this.#appendTx.bind(this),
			chainInputsTx: (...args) => chainInputsTx(this.#store, ...args),
			latestHeadTx: (...args) => latestHeadTx(this.#store, ...args),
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
		const db = this.#db;
		return {
			...db.source((sql) => read(this.#transactionStore(sql))),
			subscribe: (listener) => {
				// The database may be shared with other stores using the same listener.
				const current = this.#observationStops.get(listener);
				if (current) return current;
				const detach = db.subscribeChanges(() => listener());
				const stop = detachOnce(() => {
					this.#observationStops.delete(listener);
					detach();
				});
				this.#observationStops.set(listener, stop);
				return stop;
			},
		};
	}

	subscribeCommits(listener: () => void): () => void {
		if (this.#bound) throw new Error("Subscribe on the owning conversation store");
		return this.#listeners.subscribe(listener);
	}

	#notifyCommits(): void {
		for (const listener of this.#listeners.snapshot()) {
			notifyObserver(listener);
		}
	}

	async #write<T>(operation: (sql: SqliteExecutor) => Promise<T>, notify = true): Promise<T> {
		if (this.#bound === "read" || (this.#db instanceof ObservedSqliteDatabase && this.#db.readOnly))
			throw new Error("Cannot mutate a read-only conversation store");
		if (this.#bound) {
			const scope = useApplicationTransactionScope(this.#bound);
			try {
				return await operation(this.#db);
			} catch (error) {
				// A caught failure may follow an INSERT in the caller's transaction.
				scope.fail(error);
				throw error;
			}
		}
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

	#transactionStore(
		sql: SqliteExecutor,
		sequence?: number,
		scope?: ApplicationTransactionScope,
	): SqliteConversationStore {
		const methods: SqliteExecutor = {
			exec: sql.exec.bind(sql),
			run: sql.run.bind(sql),
			runCounted: sql.runCounted.bind(sql),
			get: sql.get.bind(sql),
			all: sql.all.bind(sql),
		};
		const borrow: SqliteDatabase["transaction"] = (callback) =>
			withBorrowedMethods((bind) => {
				const reader = {
					exec: bind(methods.exec),
					run: bind(methods.run),
					runCounted: bind(methods.runCounted),
					get: bind(methods.get),
					all: bind(methods.all),
				};
				return callback(reader);
			});
		return new SqliteConversationStore(
			{
				...methods,
				transaction: borrow,
				readTransaction: borrow,
				close: async () => {
					throw new Error("Cannot close a transaction-bound conversation store");
				},
			},
			this.#p,
			false,
			sequence,
			scope ?? "read",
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
				const store = this.#transactionStore(sql, sequence, control.scope);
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
				const store = this.#transactionStore(scope.sql, sequence, transaction.scope);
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
		draft = cloneJson(draft);
		options = { ...options };
		validateSubmissionDraft(draft, options.now);
		const admit = async (store: ConversationStore, sql: SqliteExecutor) => {
			const duplicate =
				draft.requestId !== undefined &&
				(await sql.get(
					`SELECT id FROM ${this.#p}submissions WHERE conversation_id = ? AND request_id = ?`,
					conversationId,
					draft.requestId,
				));
			if (!duplicate) await updateSubmissionState(store, update);
			return store.admitSubmission(conversationId, draft, options);
		};
		if (this.#bound) return this.#write((sql) => admit(this, sql));
		return this.transaction(({ store, sql }) => admit(store, sql));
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

	/** Find the ID already assigned to a creation key without starting a new conversation. */
	getConversationIdByCreationKey(key: string): Promise<ConversationId | undefined> {
		return this.#creationReceipt(this.#db, key);
	}

	async #creationReceipt(sql: SqliteExecutor, key: string) {
		validateStorageKey(key, "Conversation creation key");
		const cached = await sql.get<{ result_json: string }>(
			`SELECT result_json FROM ${this.#p}idempotency WHERE scope = 'createConversation' AND idempotency_key = ?`,
			key,
		);
		return cached && parseConversationId(parseJson(cached.result_json, "number"));
	}

	async #reuseConversation(
		tx: SqliteExecutor,
		options?: Pick<CreateConversationOptions, "idempotencyKey" | "ownerRunId">,
		parentId?: ConversationId,
		forkAt?: EntryId,
	) {
		if (options?.ownerRunId !== undefined) validateStorageKey(options.ownerRunId, "Conversation owner run ID");
		if (options?.idempotencyKey === undefined) return;
		const id = await this.#creationReceipt(tx, options.idempotencyKey);
		if (id === undefined) return;
		const existing = await tx.get<ConvRow>(`SELECT * FROM ${this.#p}conversations WHERE id = ?`, id);
		if (!existing) throw new Error("Missing idempotent conversation");
		if ((existing.owner_run_id ?? undefined) !== options.ownerRunId)
			throw new Error("Conversation creation key has a different owner");
		const record = decodeConversation(existing);
		if (record.parentId !== parentId || record.forkAtEntryId !== forkAt)
			throw new Error("Conversation creation key has a different origin");
		return record;
	}

	async createConversation(input?: CreateConversationOptions): Promise<ConversationRecord> {
		const options = input && cloneJson(input);
		return this.#write(async (tx) => {
			const prior = await this.#reuseConversation(tx, options);
			if (prior) return prior;
			const id = parseConversationId(await this.#nextCounter(tx, "conversation"));
			const createdAt = recordTimestamp(options?.now ?? Date.now());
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
				validateStorageKey(state.namespace, "State namespace");
				await tx.run(
					`INSERT INTO ${this.#p}state (conversation_id, namespace, seq, fork_policy, value_json) VALUES (?, ?, ?, ?, ?)
					 ON CONFLICT(conversation_id, namespace, seq) DO UPDATE SET fork_policy = excluded.fork_policy, value_json = excluded.value_json`,
					id,
					state.namespace,
					await this.#nextCounter(tx, "seq"),
					readForkPolicy(state.forkPolicy ?? "asOf"),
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
		input?: Pick<CreateConversationOptions, "metadata" | "now" | "ownerRunId" | "idempotencyKey">,
	): Promise<ConversationRecord> {
		const options = input && cloneJson(input);
		return this.#write(async (tx) => {
			const prior = await this.#reuseConversation(tx, options, parentId, atEntryId);
			if (prior) return prior;
			const segments = await historySegments(this.#store, tx, parentId);
			const where = segmentWhere(segments);
			const target = await tx.get<EntryRow>(
				`SELECT * FROM ${this.#p}entries WHERE ${where.sql} AND id = ?`,
				...where.params,
				atEntryId,
			);
			if (!target) throw new EntryNotVisible(parentId, atEntryId);

			const id = parseConversationId(await this.#nextCounter(tx, "conversation"));
			const createdAt = recordTimestamp(options?.now ?? Date.now());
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
				if (!latest) continue;
				const policy = readForkPolicy(latest.fork_policy);
				if (policy === "initial") continue;
				const chosen =
					policy === "current"
						? latest
						: await resolveAsOfStateTx(this.#store, tx, parentId, namespace, target.seq);
				if (chosen) {
					await tx.run(
						`INSERT INTO ${this.#p}state (conversation_id, namespace, seq, fork_policy, value_json) VALUES (?, ?, ?, ?, ?)
			 ON CONFLICT(conversation_id, namespace, seq) DO UPDATE SET fork_policy = excluded.fork_policy, value_json = excluded.value_json`,
						id,
						namespace,
						target.seq,
						policy,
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

	async getConversation(id: ConversationId): Promise<ConversationRecord | undefined> {
		const row = await this.#db.get<ConvRow>(`SELECT * FROM ${this.#p}conversations WHERE id = ?`, id);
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
		const rows = await this.#db.all<ConvRow>(
			`SELECT * FROM ${this.#p}conversations WHERE id > ? ${ownerRunId === undefined ? "" : "AND owner_run_id = +?"} ORDER BY id ASC ${BOUND_LIMIT}`,
			after,
			...(ownerRunId === undefined ? [] : [ownerRunId]),
			limit + 1,
		);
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
			if (options?.expectedHead !== undefined || options?.summaryTail !== undefined) {
				const history = writeHistory(this.#store, tx, conversationId);
				const currentHead = await history.head();
				const edits = options.summaryTail === undefined ? undefined : await history.editsAfter(options.summaryTail);
				if (isStaleHead(options.expectedHead, currentHead, drafts[0]?.head, edits)) return [];
			}
			const created = await this.#appendTx(tx, conversationId, drafts, options?.now ?? Date.now());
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

	getEntry(conversationId: ConversationId, entryId: EntryId): Promise<EntryRecord | undefined> {
		return getEntry(this.#store, conversationId, entryId);
	}

	scanEntries(query: EntryQuery, limit: number, cursor?: Cursor): Promise<Page<EntryRecord, Cursor>> {
		return scanEntries(this.#store, query, limit, cursor);
	}

	latestEntryId(conversationId: ConversationId): Promise<EntryId | undefined> {
		return latestEntryId(this.#store, conversationId);
	}

	findLatestHeadMarker(
		conversationId: ConversationId,
		atOrBeforeEntryId?: EntryId,
	): Promise<(EntryRecord & { readonly head: EntryId }) | undefined> {
		return findLatestHeadMarker(this.#store, conversationId, atOrBeforeEntryId);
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

	admitSubmission(
		conversationId: ConversationId,
		draft: SubmissionDraft,
		options: { readonly now: number; readonly runIdFactory: () => string },
	): Promise<AdmitResult> {
		return admitSubmission(this.#store, conversationId, draft, options);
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

	settleRun(conversationId: ConversationId, options: SettleRunOptions): Promise<SettleRunResult> {
		return settleConversationRun(this.#store, conversationId, options);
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
		return getProgress(this.#store, conversationId, runId, key);
	}

	listProgress(
		conversationId: ConversationId,
		options?: { readonly runId?: string },
	): Promise<readonly StreamProgressRecord[]> {
		return listProgress(this.#store, conversationId, options);
	}

	deleteProgress(conversationId: ConversationId, runId: string, key?: string): Promise<void> {
		return deleteProgress(this.#store, conversationId, runId, key);
	}

	async close(): Promise<void> {
		await flushDeferredDocuments(this, { closing: true });
		for (const stop of this.#observationStops.values()) stop();
		this.#listeners.clear();
		if (this.#bound || this.#ownsDb) await this.#db.close();
	}
}
