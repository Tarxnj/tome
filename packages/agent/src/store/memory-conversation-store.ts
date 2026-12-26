import { readRecordCursor, recordPageSize } from "./record-page.ts";
import { updateSubmissionState } from "./transaction-views.ts";
import { copyMetadata, readForkPolicy } from "./record-validation.ts";
import { requireStored } from "./require-stored.ts";
import { ListenerSet, notifyObserver } from "@tome/spine/observer";
import type { Usage } from "@tome/ai";
import type { SnapshotSource } from "@tome/spine/state";
import {
	createApplicationTransactionScope,
	useApplicationTransactionScope,
	type ApplicationTransactionScope,
	type StepCommitTransaction,
} from "@tome/core/engine";
import { transactionDocuments, flushDeferredDocuments } from "../documents/commit-group.ts";
import { MemoryDocumentStorage } from "../documents/memory-document-storage.ts";
import { documentReader } from "../documents/document-records.ts";
import type { DocumentStorage, DocumentTerminalScope } from "../documents/document-contracts.ts";
import type {
	ConversationReadStore,
	ConversationTransaction,
	AdmitResult,
	AppendEntriesOptions,
	ConversationStore,
	CreateConversationOptions,
	DrainBoundaryOptions,
	DrainBoundaryResult,
	SettleRunOptions,
	SettleRunResult,
	SignalBufferOutcome,
	SubmissionStateStore,
} from "./conversation-store.ts";
import { copyJson, type JsonValue } from "@tome/spine/json";
import { EntryNotVisible } from "../errors.ts";
import {
	conversationId as parseConversationId,
	type ConversationId,
	type EntryId,
	type SubmissionId,
} from "../conversations/record-ids.ts";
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
} from "../conversations/conversation-records.ts";
import {
	addUsage,
	validateSubmissionDraft,
	validateStorageKey,
	cloneJson,
	recordTimestamp,
	snapshotAppend,
	isStaleHead,
} from "./submission-admission.ts";
import { MemoryRecords, type StateVersion, copyEntry } from "./memory-records.ts";
import {
	getActiveRun,
	clearActiveRun,
	acknowledgeRunDispatch,
	listPendingRunDispatches,
	admitSubmission,
	editsAfter,
	getSubmission,
	abortSubmission,
	drainBoundary,
	settleRun,
	withdrawQueuedSubmissions,
} from "./memory-queue.ts";
import {
	getState,
	listStateNamespaces,
	putState,
	updateState,
	updateStateWithMemo,
	recordUsage,
	getUsage,
	getMemo,
	putMemo,
} from "./memory-state.ts";
import {
	saveSignal,
	consumeSignal,
	putProgress,
	getProgress,
	listProgress,
	deleteProgress,
} from "./memory-progress.ts";

function replaceMap<K, V>(target: Map<K, V>, source: Map<K, V>): void {
	target.clear();
	for (const [key, value] of structuredClone(source)) target.set(key, value);
}

/** Keeps conversation data in this process. Closing the process loses the data. */
export class MemoryConversationStore implements ConversationStore {
	readonly documents: DocumentStorage;
	readonly #documentStorage: MemoryDocumentStorage;
	readonly #observationSource = globalThis.crypto.randomUUID();
	readonly #observers = new ListenerSet();
	#observationRevision = 0;
	#pendingObservers: readonly (() => void)[] | undefined;
	#transactionTail: Promise<void> = Promise.resolve();
	#pendingLocks = 0;
	#inSerializedWrite = false;
	#active = true;
	#bound: ApplicationTransactionScope | "read" | undefined;
	#lifecycleEpoch = 0;
	readonly #drafts = new WeakMap<ApplicationTransactionScope, MemoryConversationStore>();
	readonly #activeTransactions = new WeakMap<ApplicationTransactionScope, ConversationTransaction>();
	readonly #joinedTransactions = new WeakMap<ApplicationTransactionScope, Promise<ConversationTransaction>>();
	readonly supportsRetainedActiveRun = true;
	readonly supportsIdempotentConversationCreation = true;
	readonly supportsIdempotentForks = true;
	readonly supportsAtomicContinuations = true;
	readonly supportsAtomicSubmissionState = true;

	readonly #records = new MemoryRecords({
		changed: () => this.#changed(),
		checkActive: () => this.#checkActive(),
		mustWait: () => this.#pendingLocks > 0 && !this.#inSerializedWrite,
		serialize: (operation) => this.#serialize(operation),
	});
	constructor() {
		this.#documentStorage = new MemoryDocumentStorage({
			check: () => this.#checkActive(),
			write: (operation) => this.#documentWrite(operation),
			sequence: () => this.#records.nextSequence(),
			conversation: (id) => {
				this.#records.requireConversation(id);
			},
		});
		this.documents = this.#documentStorage;
	}

	#changed(): void {
		if (this.#bound) return;
		this.#observationRevision++;
		if (!this.#observers.size) return;
		const scheduled = this.#pendingObservers !== undefined;
		this.#pendingObservers = this.#observers.snapshot();
		if (scheduled) return;
		queueMicrotask(() => {
			const pending = this.#pendingObservers;
			this.#pendingObservers = undefined;
			for (const listener of pending ?? []) {
				notifyObserver(listener);
			}
		});
	}

	observationSource<T>(read: (store: ConversationReadStore) => Promise<T>): SnapshotSource<T> {
		if (this.#bound) throw new Error("Observe on the owning memory conversation store");
		return {
			read: async (context) => {
				context.abortSignal?.throwIfAborted();
				const cursor = { source: this.#observationSource, revision: this.#observationRevision };
				return this.readTransaction(async (store) => ({ cursor, retainedFrom: 0, value: await read(store) }));
			},
			subscribe: (listener) => this.#observers.subscribe(listener),
		};
	}

	#checkActive(): void {
		if (!this.#active) throw new Error("Memory transaction handle is no longer active");
	}

	#serialize<T>(operation: () => Promise<T>): Promise<T> {
		const before = this.#transactionTail;
		const barrier = Promise.withResolvers<void>();
		this.#transactionTail = before.then(() => barrier.promise);
		this.#pendingLocks++;
		return before.then(async () => {
			this.#inSerializedWrite = true;
			try {
				return await operation();
			} finally {
				this.#inSerializedWrite = false;
				this.#pendingLocks--;
				barrier.resolve();
			}
		});
	}

	#documentWrite<T>(operation: () => T): Promise<T> {
		this.#checkActive();
		if (this.#pendingLocks > 0 && !this.#inSerializedWrite)
			return this.#serialize(() => this.#documentWrite(operation));
		try {
			const before = this.#records.seq;
			const result = operation();
			if (this.#records.seq !== before) this.#changed();
			return Promise.resolve(result);
		} catch (error) {
			return Promise.reject(error);
		}
	}

	#copyReadableTo(target: MemoryConversationStore): void {
		target.#records.conversations = this.#records.conversations.slice();
		target.#records.entries = this.#records.entries.slice();
		target.#records.entriesByConv.clear();
		for (const [id, rows] of this.#records.entriesByConv) target.#records.entriesByConv.set(id, rows.slice());
		replaceMap(target.#records.activeRuns, this.#records.activeRuns);
		target.#records.states.clear();
		for (const [id, namespaces] of this.#records.states) {
			const states = new Map<string, StateVersion[]>();
			for (const [key, versions] of namespaces) states.set(key, versions.slice());
			target.#records.states.set(id, states);
		}
		replaceMap(target.#records.usage, this.#records.usage);
		replaceMap(target.#records.progress, this.#records.progress);
		target.#documentStorage.copyFrom(this.#documentStorage);
	}

	#copyTo(target: MemoryConversationStore): void {
		this.#copyReadableTo(target);
		target.#records.nextSubmissionId = this.#records.nextSubmissionId;
		target.#records.seq = this.#records.seq;
		replaceMap(target.#records.conversationKeys, this.#records.conversationKeys);
		replaceMap(target.#records.submissions, this.#records.submissions);
		replaceMap(target.#records.submissionsByConv, this.#records.submissionsByConv);
		replaceMap(target.#records.submissionByRequest, this.#records.submissionByRequest);
		replaceMap(target.#records.memos, this.#records.memos);
		replaceMap(target.#records.signals, this.#records.signals);
		target.#records.appendIdempotency.clear();
		for (const [key, rows] of this.#records.appendIdempotency) target.#records.appendIdempotency.set(key, rows);
		target.#records.usageIdempotency.clear();
		for (const key of this.#records.usageIdempotency) target.#records.usageIdempotency.add(key);
		replaceMap(target.#records.boundaryIdempotency, this.#records.boundaryIdempotency);
		replaceMap(target.#records.settleIdempotency, this.#records.settleIdempotency);
		replaceMap(target.#records.stateIdempotency, this.#records.stateIdempotency);
	}

	async transaction<T>(callback: (transaction: ConversationTransaction) => Promise<T>): Promise<T> {
		this.#checkActive();
		if (this.#bound) throw new Error("Nested conversation transactions are not supported");
		const before = this.#transactionTail;
		const barrier = Promise.withResolvers<void>();
		this.#transactionTail = before.then(() => barrier.promise);
		this.#pendingLocks++;
		await before;
		const original = new MemoryConversationStore();
		this.#copyTo(original);
		const draft = new MemoryConversationStore();
		this.#copyTo(draft);
		draft.#records.transactionSequence = ++draft.#records.seq;
		const control = createApplicationTransactionScope({ kind: "memory", owner: this });
		draft.#bound = control.scope;
		this.#drafts.set(control.scope, draft);
		const txHandle: ConversationTransaction = {
			store: draft,
			documents: transactionDocuments(this.documents, draft.documents, control.scope),
			sequence: draft.#records.transactionSequence,
			scope: control.scope,
		};
		this.#activeTransactions.set(control.scope, txHandle);
		const epoch = this.#lifecycleEpoch;
		let installed = false;
		let applied = false;
		try {
			const result = await callback(txHandle);
			control.validate();
			if (epoch !== this.#lifecycleEpoch)
				throw new Error("Memory task lifecycle changed during transaction; retry the transaction");
			draft.#copyTo(this);
			installed = true;
			control.apply();
			applied = true;
			control.commit();
			this.#changed();
			return result;
		} catch (error) {
			if (!applied) {
				if (installed) original.#copyTo(this);
				control.rollback();
			}
			throw error;
		} finally {
			draft.#active = false;
			this.#drafts.delete(control.scope);
			this.#activeTransactions.delete(control.scope);
			this.#pendingLocks--;
			barrier.resolve();
		}
	}

	joinTransaction(transaction: StepCommitTransaction): Promise<ConversationTransaction> {
		this.#checkActive();
		if (this.#bound) throw new Error("Join transaction on the owning memory conversation store");
		const scope = useApplicationTransactionScope(transaction.scope);
		if (scope.kind !== "memory") throw new Error("Memory store requires a memory step commit transaction");
		const activeTx = this.#activeTransactions.get(transaction.scope);
		if (activeTx) return Promise.resolve(activeTx);
		const existing = this.#joinedTransactions.get(transaction.scope);
		if (existing) return existing;
		const pending = (async (): Promise<ConversationTransaction> => {
			const before = this.#transactionTail;
			const barrier = Promise.withResolvers<void>();
			this.#transactionTail = before.then(() => barrier.promise);
			this.#pendingLocks++;
			await before;
			let draft: MemoryConversationStore | undefined;
			let installed = false;
			let released = false;
			const release = () => {
				if (released) return;
				released = true;
				if (draft) draft.#active = false;
				this.#drafts.delete(transaction.scope);
				this.#joinedTransactions.delete(transaction.scope);
				this.#pendingLocks--;
				barrier.resolve();
			};
			try {
				this.#checkActive();
				scope.assertActive();
				const original = new MemoryConversationStore();
				this.#copyTo(original);
				draft = new MemoryConversationStore();
				this.#copyTo(draft);
				draft.#bound = transaction.scope;
				const sequence = ++draft.#records.seq;
				draft.#records.transactionSequence = sequence;
				this.#drafts.set(transaction.scope, draft);
				const epoch = this.#lifecycleEpoch;
				const activeDraft = draft;
				scope.validate(() => {
					this.#checkActive();
					if (epoch !== this.#lifecycleEpoch)
						throw new Error("Memory task lifecycle changed during transaction; retry the transaction");
				});
				scope.stage(() => {
					activeDraft.#copyTo(this);
					installed = true;
				});
				scope.afterCommit(() => {
					release();
					this.#changed();
				});
				scope.onRollback(() => {
					if (installed) original.#copyTo(this);
					release();
				});
				return {
					store: activeDraft,
					documents: transactionDocuments(this.documents, activeDraft.documents, transaction.scope),
					sequence,
					scope: transaction.scope,
				};
			} catch (error) {
				release();
				throw error;
			}
		})();
		this.#joinedTransactions.set(transaction.scope, pending);
		return pending;
	}

	async readTransaction<T>(callback: (store: ConversationReadStore) => Promise<T>): Promise<T> {
		this.#checkActive();
		const view = new MemoryConversationStore();
		this.#copyReadableTo(view);
		view.#bound = "read";
		try {
			return await callback({
				documents: documentReader(view.documents),
				getConversation: this.getConversation.bind(view),
				scanEntries: this.scanEntries.bind(view),
				latestEntryId: this.latestEntryId.bind(view),
				getEntry: this.getEntry.bind(view),
				getState: this.getState.bind(view),
				getUsage: this.getUsage.bind(view),
				getActiveRun: this.getActiveRun.bind(view),
				getProgress: this.getProgress.bind(view),
				listProgress: this.listProgress.bind(view),
			});
		} finally {
			view.#active = false;
		}
	}

	async prepareTaskDocumentStart(
		runId: string,
		scope: DocumentTerminalScope,
		options?: { readonly restart?: true },
	): Promise<void> {
		if (scope.kind !== "memory") throw new Error("Memory documents require an in-process engine lifecycle");
		const draft = scope.applicationScope === undefined ? undefined : this.#drafts.get(scope.applicationScope);
		if (scope.applicationScope !== undefined && draft === undefined)
			throw new Error("Foreign memory application transaction for document lifecycle");
		const apply = (draft ?? this).#documentStorage.prepareStart(runId, options?.restart);
		if (draft) return apply();
		scope.stage(() => {
			apply();
			this.#lifecycleEpoch++;
			this.#changed();
		});
	}

	async prepareTaskDocumentRetirement(runId: string, scope: DocumentTerminalScope): Promise<void> {
		if (scope.kind !== "memory") throw new Error("Memory documents require an in-process engine lifecycle");
		const draft = scope.applicationScope === undefined ? undefined : this.#drafts.get(scope.applicationScope);
		if (scope.applicationScope !== undefined && draft === undefined)
			throw new Error("Foreign memory application transaction for document lifecycle");
		if (draft) {
			draft.#documentStorage.retireTask(runId);
			return;
		}
		scope.stage(() => {
			this.#documentStorage.retireTask(runId);
			this.#lifecycleEpoch++;
			this.#changed();
		});
	}

	#reuseConversation(
		options?: Pick<CreateConversationOptions, "idempotencyKey" | "ownerRunId">,
		parentId?: ConversationId,
		forkAt?: EntryId,
	) {
		if (options?.ownerRunId !== undefined) validateStorageKey(options.ownerRunId, "Conversation owner run ID");
		if (options?.idempotencyKey !== undefined) {
			validateStorageKey(options.idempotencyKey, "Conversation creation key");
			const existing = this.#records.conversationKeys.get(options.idempotencyKey);
			if (existing !== undefined) {
				const record = this.#records.requireConversation(existing);
				if (record.ownerRunId !== options.ownerRunId)
					throw new Error("Conversation creation key has a different owner");
				if (record.parentId !== parentId || record.forkAtEntryId !== forkAt)
					throw new Error("Conversation creation key has a different origin");
				return cloneJson(record);
			}
		}

		return undefined;
	}

	#registerConversation(record: ConversationRecord, key: string | undefined, states: Map<string, StateVersion[]>) {
		const { id } = record;
		if (id !== this.#records.conversations.length + 1) throw new Error("Store changed during conversation creation");
		this.#records.conversations.push(record);
		if (key !== undefined) this.#records.conversationKeys.set(key, id);
		this.#records.entriesByConv.set(id, []);
		this.#records.submissionsByConv.set(id, []);
		this.#records.states.set(id, states);
		this.#records.usage.set(id, { models: new Map(), tools: new Map() });
	}

	async createConversation(options?: CreateConversationOptions): Promise<ConversationRecord> {
		this.#checkActive();
		if (this.#pendingLocks > 0 && !this.#inSerializedWrite) {
			const captured = options && cloneJson(options);
			return this.#serialize(() => this.createConversation(captured));
		}
		const prior = this.#reuseConversation(options);
		if (prior) return prior;
		const id = parseConversationId(this.#records.conversations.length + 1);
		const record = cloneJson<ConversationRecord>({
			id,
			createdAt: recordTimestamp(options?.now ?? Date.now()),
			...(options?.ownerRunId === undefined ? {} : { ownerRunId: options.ownerRunId }),
			...(options?.metadata === undefined ? {} : { metadata: copyMetadata(options.metadata) }),
		});
		const sequence = this.#records.seq;
		let initialSeq = sequence;
		const initialState = new Map<string, StateVersion[]>();
		for (const state of options?.initialState ?? []) {
			validateStorageKey(state.namespace, "State namespace");
			initialState.set(state.namespace, [
				{
					seq: this.#records.transactionSequence ?? ++initialSeq,
					value: copyJson(state.value, { omitUndefinedProperties: true }),
					forkPolicy: readForkPolicy(state.forkPolicy ?? "asOf"),
				},
			]);
		}
		const key = options?.idempotencyKey;
		if (sequence !== this.#records.seq) throw new Error("State changed during conversation creation");
		this.#registerConversation(record, key, initialState);
		this.#records.seq = initialSeq;
		this.#changed();
		return cloneJson(record);
	}

	async forkConversation(
		parentId: ConversationId,
		atEntryId: EntryId,
		options?: Pick<CreateConversationOptions, "metadata" | "now" | "ownerRunId" | "idempotencyKey">,
	): Promise<ConversationRecord> {
		this.#checkActive();
		if (this.#pendingLocks > 0 && !this.#inSerializedWrite) {
			const captured = options && cloneJson(options);
			return this.#serialize(() => this.forkConversation(parentId, atEntryId, captured));
		}
		const prior = this.#reuseConversation(options, parentId, atEntryId);
		if (prior) return prior;
		const target = this.#records.visibleEntry(parentId, atEntryId);
		if (!target) throw new EntryNotVisible(parentId, atEntryId);

		const id = parseConversationId(this.#records.conversations.length + 1);
		const record = cloneJson<ConversationRecord>({
			id,
			parentId,
			forkAtEntryId: atEntryId,
			createdAt: recordTimestamp(options?.now ?? Date.now()),
			...(options?.ownerRunId === undefined ? {} : { ownerRunId: options.ownerRunId }),
			...(options?.metadata === undefined ? {} : { metadata: copyMetadata(options.metadata) }),
		});
		const copiedStates = new Map<string, StateVersion[]>();
		const parentStates = this.#records.states.get(parentId);
		if (parentStates) {
			for (const [namespace, versions] of parentStates) {
				const latest = versions.at(-1);
				if (!latest || latest.forkPolicy === "initial") continue;
				const chosen =
					latest.forkPolicy === "current"
						? latest
						: this.#records.resolveAsOfState(parentId, namespace, target.seq);
				if (chosen) {
					copiedStates.set(namespace, [
						{ seq: target.seq, value: copyJson(chosen.value), forkPolicy: latest.forkPolicy },
					]);
				}
			}
		}
		this.#registerConversation(record, options?.idempotencyKey, copiedStates);
		const ancestry: { id: ConversationId; maxSequence: number }[] = [];
		let ancestor: ConversationRecord | undefined = this.#records.requireConversation(parentId);
		let maxSequence = Number.MAX_SAFE_INTEGER;
		while (ancestor) {
			ancestry.push({ id: ancestor.id, maxSequence });
			if (ancestor.forkAtEntryId !== undefined)
				maxSequence = Math.min(
					maxSequence,
					requireStored(this.#records.entries[ancestor.forkAtEntryId - 1], "fork entry").seq,
				);
			ancestor = ancestor.parentId === undefined ? undefined : this.#records.conversations[ancestor.parentId - 1];
		}
		this.#documentStorage.fork(id, target.seq, ancestry);
		this.#changed();
		return cloneJson(record);
	}

	async getConversation(id: ConversationId): Promise<ConversationRecord | undefined> {
		this.#checkActive();
		const conv = this.#records.conversations[id - 1];
		return conv ? cloneJson(conv) : undefined;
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
		this.#checkActive();
		const items: ConversationRecord[] = [];
		const size = recordPageSize(limit);
		if (!size) return { items };
		// IDs are one-based, so the last returned ID is the next array offset.
		for (let i = cursor === undefined ? 0 : readRecordCursor(cursor); i < this.#records.conversations.length; i++) {
			const record = requireStored(this.#records.conversations[i], "conversation");
			if (ownerRunId !== undefined && record.ownerRunId !== ownerRunId) continue;
			if (items.length === size) return { items, next: String(requireStored(items.at(-1), "page cursor").id) };
			items.push(cloneJson(record));
		}
		return { items };
	}

	async appendEntries(
		conversationId: ConversationId,
		drafts: readonly EntryDraft[],
		options?: AppendEntriesOptions,
	): Promise<readonly EntryRecord[]> {
		if (options?.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
		if (options?.memo) validateStorageKey(options.memo.scopeKey, "Memo scope key");
		if (options?.usage) validateStorageKey(options.usage.key, "Usage key");
		this.#checkActive();
		if (this.#pendingLocks > 0 && !this.#inSerializedWrite) {
			const captured = snapshotAppend(drafts, options);
			return this.#serialize(() => this.appendEntries(conversationId, captured.drafts, captured.options));
		}
		this.#records.requireConversation(conversationId);
		const key = options?.idempotencyKey === undefined ? undefined : `${conversationId}:${options.idempotencyKey}`;
		const existing = key === undefined ? undefined : this.#records.appendIdempotency.get(key);
		if (existing) return existing.map(copyEntry);
		if (options?.expectedHead !== undefined || options?.summaryTail !== undefined) {
			const currentHead = this.#records.latestHeadMarker(conversationId);
			const edits = editsAfter(this.#records, conversationId, options.summaryTail);
			if (isStaleHead(options.expectedHead, currentHead, drafts[0]?.head, edits)) return [];
		}
		const created = this.#records.prepareEntries(conversationId, drafts, options?.now ?? Date.now());
		const usage = options?.usage && { ...options.usage };
		const counters = usage
			? requireStored(this.#records.usage.get(conversationId), "usage counters")[usage.bucket]
			: undefined;
		const nextUsage = usage && counters ? addUsage(counters.get(usage.key), cloneJson(usage.usage)) : undefined;
		const memo = options?.memo && { ...options.memo };
		const memoValue = memo
			? copyJson(memo.makeValue(created.map(copyEntry)), { omitUndefinedProperties: true })
			: undefined;
		this.#records.commitEntries(conversationId, created);
		if (usage && counters && nextUsage) {
			counters.set(usage.key, nextUsage);
		}
		if (memo && memoValue !== undefined) this.#records.memos.set(memo.scopeKey, memoValue);
		if (key !== undefined) this.#records.appendIdempotency.set(key, created);
		if (created.length === 0 && ((usage && nextUsage) || (memo && memoValue !== undefined))) {
			this.#changed();
		}
		return created.map(copyEntry);
	}

	async getEntry(conversationId: ConversationId, entryId: EntryId): Promise<EntryRecord | undefined> {
		this.#checkActive();
		const found = this.#records.visibleEntry(conversationId, entryId);
		return found ? copyEntry(found) : undefined;
	}

	async scanEntries(query: EntryQuery, limit: number, cursor?: Cursor): Promise<Page<EntryRecord, Cursor>> {
		this.#checkActive();
		limit = recordPageSize(limit);
		if (!limit) {
			this.#records.requireConversation(query.conversationId);
			return { items: [] };
		}
		const descending = query.order === "descending";
		const lower = Math.max(
			query.minEntryId ?? 1,
			!descending && cursor !== undefined ? readRecordCursor(cursor) + 1 : 1,
		);
		const upper = Math.min(
			query.maxEntryId ?? Infinity,
			descending && cursor !== undefined ? readRecordCursor(cursor) - 1 : Infinity,
		);
		const segments: { rows: EntryRecord[]; start: number; end: number }[] = [];
		let remaining = limit;
		this.#records.visitHistory(query.conversationId, lower, upper, (rows, start, end) => {
			segments.push({ rows, start, end });
			if (!descending) return false;
			remaining -= end - start;
			return remaining < 0;
		});
		const page: EntryRecord[] = [];
		for (let index = 0; index < segments.length; index++) {
			const { rows, start, end } = requireStored(
				segments[descending ? index : segments.length - 1 - index],
				"history segment",
			);
			for (let i = 0; i < end - start; i++) {
				if (page.length >= limit)
					return { items: page, next: String(requireStored(page.at(-1), "page cursor").id) };
				page.push(copyEntry(requireStored(rows[descending ? end - 1 - i : start + i], "entry")));
			}
		}
		return { items: page };
	}

	async latestEntryId(conversationId: ConversationId): Promise<EntryId | undefined> {
		this.#checkActive();
		const conv = this.#records.requireConversation(conversationId);
		return (
			requireStored(this.#records.entriesByConv.get(conversationId), "entry index").at(-1)?.id ?? conv.forkAtEntryId
		);
	}

	async findLatestHeadMarker(
		conversationId: ConversationId,
		atOrBeforeEntryId?: EntryId,
	): Promise<(EntryRecord & { readonly head: EntryId }) | undefined> {
		this.#checkActive();
		return this.#records.latestHeadMarker(conversationId, atOrBeforeEntryId);
	}

	getActiveRun(conversationId: ConversationId): Promise<ActiveRunRecord | undefined> {
		return getActiveRun(this.#records, conversationId);
	}

	clearActiveRun(conversationId: ConversationId, runId: string): Promise<boolean> {
		return clearActiveRun(this.#records, conversationId, runId);
	}

	acknowledgeRunDispatch(conversationId: ConversationId, runId: string): Promise<boolean> {
		return acknowledgeRunDispatch(this.#records, conversationId, runId);
	}

	listPendingRunDispatches(): Promise<readonly { readonly conversationId: ConversationId; readonly runId: string }[]> {
		return listPendingRunDispatches(this.#records);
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
		this.#checkActive();
		const admit = async (store: ConversationStore) => {
			if (
				draft.requestId === undefined ||
				!this.#records.submissionByRequest.has(`${conversationId}:${draft.requestId}`)
			)
				await updateSubmissionState(store, update);
			return store.admitSubmission(conversationId, draft, options);
		};
		if (!this.#bound) return this.transaction(({ store }) => admit(store));
		if (this.#bound === "read") throw new Error("Cannot mutate a read-only conversation store");
		const scope = useApplicationTransactionScope(this.#bound);
		try {
			return await admit(this);
		} catch (error) {
			scope.fail(error);
			throw error;
		}
	}

	admitSubmission(
		conversationId: ConversationId,
		draft: SubmissionDraft,
		options: { readonly now: number; readonly runIdFactory: () => string },
	): Promise<AdmitResult> {
		return admitSubmission(this.#records, conversationId, draft, options);
	}

	getSubmission(id: SubmissionId): Promise<SubmissionRecord | undefined> {
		return getSubmission(this.#records, id);
	}

	abortSubmission(
		id: SubmissionId,
		options?: { readonly conversationId?: ConversationId },
	): Promise<"aborted" | "already_placed" | "settled" | "not_found"> {
		return abortSubmission(this.#records, id, options);
	}

	drainBoundary(conversationId: ConversationId, options: DrainBoundaryOptions): Promise<DrainBoundaryResult> {
		return drainBoundary(this.#records, conversationId, options);
	}

	settleRun(conversationId: ConversationId, options: SettleRunOptions): Promise<SettleRunResult> {
		return settleRun(this.#records, conversationId, options);
	}

	withdrawQueuedSubmissions(
		conversationId: ConversationId,
		reason: "aborted" | "failed",
	): Promise<readonly SettledSubmissionRecord[]> {
		return withdrawQueuedSubmissions(this.#records, conversationId, reason);
	}

	getState<T = JsonValue>(
		conversationId: ConversationId,
		namespace: string,
		options?: { readonly atEntryId?: EntryId },
	): Promise<T | undefined> {
		return getState<T>(this.#records, conversationId, namespace, options);
	}

	listStateNamespaces(conversationId: ConversationId): Promise<readonly string[]> {
		return listStateNamespaces(this.#records, conversationId);
	}

	putState<T = JsonValue>(
		conversationId: ConversationId,
		namespace: string,
		value: T,
		options?: { readonly forkPolicy?: ForkStatePolicy; readonly idempotencyKey?: string },
	): Promise<void> {
		return putState<T>(this.#records, conversationId, namespace, value, options);
	}

	updateState<T = JsonValue>(
		conversationId: ConversationId,
		namespace: string,
		updater: (current: T | undefined) => T | undefined,
		options?: { readonly forkPolicy?: ForkStatePolicy; readonly idempotencyKey?: string },
	): Promise<T | undefined> {
		return updateState<T>(this.#records, conversationId, namespace, updater, options);
	}

	updateStateWithMemo<T = JsonValue, M = JsonValue>(
		conversationId: ConversationId,
		namespace: string,
		updater: (current: T | undefined) => T | undefined,
		memo: { readonly scopeKey: string; readonly value: M },
		options?: { readonly forkPolicy?: ForkStatePolicy },
	): Promise<{ readonly value: T | undefined; readonly memo: M; readonly created: boolean }> {
		return updateStateWithMemo<T, M>(this.#records, conversationId, namespace, updater, memo, options);
	}

	recordUsage(
		conversationId: ConversationId,
		bucket: "models" | "tools",
		key: string,
		usage: Usage,
		options?: { readonly idempotencyKey?: string },
	): Promise<void> {
		return recordUsage(this.#records, conversationId, bucket, key, usage, options);
	}

	getUsage(conversationId: ConversationId): Promise<UsageState> {
		return getUsage(this.#records, conversationId);
	}

	getMemo<T = JsonValue>(scopeKey: string): Promise<T | undefined> {
		return getMemo<T>(this.#records, scopeKey);
	}

	putMemo<T = JsonValue>(scopeKey: string, value: T, options?: { readonly ifAbsent?: boolean }): Promise<T> {
		return putMemo<T>(this.#records, scopeKey, value, options);
	}

	saveSignal(runId: string, signal: string, key: string, payload: JsonValue): Promise<"delivered" | "duplicate"> {
		return saveSignal(this.#records, runId, signal, key, payload);
	}

	consumeSignal<T extends JsonValue = JsonValue>(
		runId: string,
		subscriptions: readonly { readonly signal: string; readonly key: string }[],
		options?: { readonly consumerKey?: string },
	): Promise<SignalBufferOutcome<T>> {
		return consumeSignal<T>(this.#records, runId, subscriptions, options);
	}

	putProgress(
		conversationId: ConversationId,
		runId: string,
		key: string,
		payload: StreamProgressPayload,
		options?: { readonly now?: number },
	): Promise<void> {
		return putProgress(this.#records, conversationId, runId, key, payload, options);
	}

	getProgress(conversationId: ConversationId, runId: string, key: string): Promise<StreamProgressRecord | undefined> {
		return getProgress(this.#records, conversationId, runId, key);
	}

	listProgress(
		conversationId: ConversationId,
		options?: { readonly runId?: string },
	): Promise<readonly StreamProgressRecord[]> {
		return listProgress(this.#records, conversationId, options);
	}

	deleteProgress(conversationId: ConversationId, runId: string, key?: string): Promise<void> {
		return deleteProgress(this.#records, conversationId, runId, key);
	}

	async close(): Promise<void> {
		this.#checkActive();
		if (this.#bound) throw new Error("Cannot close a transaction-bound conversation store");
		await flushDeferredDocuments(this, { closing: true });
		this.#observers.clear();
	}
}
