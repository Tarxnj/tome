import { copyMetadata } from "./record-validation.ts";
import { requireStored } from "./require-stored.ts";
import { notifyObserver } from "@tome/core/watch";
import type { Usage } from "@tome/ai";
import type { SnapshotSource } from "@tome/core/observation";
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
import { copyJson, type JsonValue } from "@tome/core/json";
import { ResetEntry } from "../conversations/entries.ts";
import { ConversationBusy, ConversationIdle, ConversationNotFound, EntryNotVisible } from "../errors.ts";
import {
	entryId as parseEntryId,
	conversationId as parseConversationId,
	submissionId as parseSubmissionId,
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
	recordPageSize,
	duplicateAdmission,
	submissionFields,
	submissionStateStore,
	validateStorageKey,
	blocksContinuation,
	buildInputEntry,
	cloneJson,
	materializeEntry,
	isStaleWrite,
	nextChainedRunId,
	selectQueuedInputs,
	validateSubmissionNotify,
} from "./submission-admission.ts";

type StateVersion = {
	readonly seq: number;
	readonly value: JsonValue;
	readonly forkPolicy: ForkStatePolicy;
};

type SignalEntry = {
	readonly payload: JsonValue;
	consumed: boolean;
	consumedBy?: string;
};

function replaceMap<K, V>(target: Map<K, V>, source: Map<K, V>): void {
	target.clear();
	for (const [key, value] of structuredClone(source)) target.set(key, value);
}

function copyEntry(entry: EntryRecord): EntryRecord {
	const result = { ...entry };
	for (const key of Object.keys(result)) {
		const value = Reflect.get(result, key);
		if (typeof value === "object" && value !== null) Reflect.set(result, key, cloneJson(value));
	}
	return result;
}

function entryOffset(rows: readonly EntryRecord[], id: number): number {
	let low = 0,
		high = rows.length;
	while (low < high) {
		const mid = Math.floor((low + high) / 2);
		if (requireStored(rows[mid], "entry").id < id) low = mid + 1;
		else high = mid;
	}
	return low;
}

/** Keeps conversation data in this process. Closing the process loses the data. */
export class MemoryConversationStore implements ConversationStore {
	readonly documents: DocumentStorage;
	readonly #documentStorage: MemoryDocumentStorage;
	readonly #observationSource = globalThis.crypto.randomUUID();
	readonly #observers = new Set<() => void>();
	#observationRevision = 0;
	#notificationPending = false;
	#transactionTail: Promise<void> = Promise.resolve();
	#pendingLocks = 0;
	#inSerializedWrite = false;
	#active = true;
	#bound = false;
	#transactionSequence?: number;
	#lifecycleEpoch = 0;
	readonly #drafts = new WeakMap<ApplicationTransactionScope, MemoryConversationStore>();
	readonly #activeTransactions = new WeakMap<ApplicationTransactionScope, ConversationTransaction>();
	readonly #joinedTransactions = new WeakMap<ApplicationTransactionScope, Promise<ConversationTransaction>>();
	readonly supportsRetainedActiveRun = true;
	readonly supportsIdempotentConversationCreation = true;
	readonly supportsIdempotentForks = true;
	readonly supportsAtomicContinuations = true;
	readonly supportsAtomicSubmissionState = true;
	#nextSubmissionId = 1;
	#seq = 0;

	readonly #conversationKeys = new Map<string, ConversationId>();
	#conversations: ConversationRecord[] = [];
	readonly #entriesByConv = new Map<ConversationId, EntryRecord[]>();
	// Entry IDs are dense and one-based. Committed records never change or escape without a copy.
	#entries: EntryRecord[] = [];
	readonly #activeRuns = new Map<ConversationId, ActiveRunRecord>();
	readonly #submissions = new Map<SubmissionId, SubmissionRecord>();
	readonly #submissionsByConv = new Map<ConversationId, SubmissionId[]>();
	readonly #submissionByRequest = new Map<string, SubmissionId>();
	readonly #states = new Map<ConversationId, Map<string, StateVersion[]>>();
	readonly #usage = new Map<ConversationId, { models: Record<string, Usage>; tools: Record<string, Usage> }>();
	readonly #memos = new Map<string, JsonValue>();
	readonly #signals = new Map<string, SignalEntry>();
	readonly #progress = new Map<string, StreamProgressRecord>();
	readonly #appendIdempotency = new Map<string, readonly EntryRecord[]>();
	readonly #stateIdempotency = new Map<string, JsonValue | undefined>();
	readonly #usageIdempotency = new Set<string>();
	readonly #boundaryIdempotency = new Map<string, DrainBoundaryResult>();
	readonly #settleIdempotency = new Map<string, SettleRunResult>();

	constructor() {
		this.#documentStorage = new MemoryDocumentStorage({
			check: () => this.#checkActive(),
			write: (operation) => this.#documentWrite(operation),
			sequence: () => this.#nextSequence(),
			conversation: (id) => {
				this.#requireConversation(id);
			},
		});
		this.documents = this.#documentStorage;
	}

	#changed(): void {
		if (this.#bound) return;
		this.#observationRevision++;
		if (this.#notificationPending) return;
		this.#notificationPending = true;
		queueMicrotask(() => {
			this.#notificationPending = false;
			for (const listener of [...this.#observers]) {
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
			subscribe: (listener) => {
				this.#observers.add(listener);
				return () => {
					this.#observers.delete(listener);
				};
			},
		};
	}

	#checkActive(): void {
		if (!this.#active) throw new Error("Memory transaction handle is no longer active");
	}

	#nextSequence(): number {
		return this.#transactionSequence ?? ++this.#seq;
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
			const before = this.#seq;
			const result = operation();
			if (this.#seq !== before) this.#changed();
			return Promise.resolve(result);
		} catch (error) {
			return Promise.reject(error);
		}
	}

	#copyReadableTo(target: MemoryConversationStore): void {
		target.#conversations = this.#conversations.slice();
		target.#entries = this.#entries.slice();
		target.#entriesByConv.clear();
		for (const [id, rows] of this.#entriesByConv) target.#entriesByConv.set(id, rows.slice());
		replaceMap(target.#activeRuns, this.#activeRuns);
		replaceMap(target.#states, this.#states);
		replaceMap(target.#usage, this.#usage);
		replaceMap(target.#progress, this.#progress);
		target.#documentStorage.copyFrom(this.#documentStorage);
	}

	#copyTo(target: MemoryConversationStore): void {
		this.#copyReadableTo(target);
		target.#nextSubmissionId = this.#nextSubmissionId;
		target.#seq = this.#seq;
		replaceMap(target.#conversationKeys, this.#conversationKeys);
		replaceMap(target.#submissions, this.#submissions);
		replaceMap(target.#submissionsByConv, this.#submissionsByConv);
		replaceMap(target.#submissionByRequest, this.#submissionByRequest);
		replaceMap(target.#memos, this.#memos);
		replaceMap(target.#signals, this.#signals);
		target.#appendIdempotency.clear();
		for (const [key, rows] of this.#appendIdempotency) target.#appendIdempotency.set(key, rows);
		target.#usageIdempotency.clear();
		for (const key of this.#usageIdempotency) target.#usageIdempotency.add(key);
		replaceMap(target.#boundaryIdempotency, this.#boundaryIdempotency);
		replaceMap(target.#settleIdempotency, this.#settleIdempotency);
		replaceMap(target.#stateIdempotency, this.#stateIdempotency);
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
		draft.#bound = true;
		draft.#transactionSequence = ++draft.#seq;
		const control = createApplicationTransactionScope({ kind: "memory", owner: this });
		this.#drafts.set(control.scope, draft);
		const txHandle: ConversationTransaction = {
			store: draft,
			documents: transactionDocuments(this.documents, draft.documents, control.scope),
			sequence: draft.#transactionSequence,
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
				draft.#bound = true;
				const sequence = ++draft.#seq;
				draft.#transactionSequence = sequence;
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
		view.#bound = true;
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
		if (draft) {
			draft.#documentStorage.startTask(runId, options?.restart);
			return;
		}
		scope.stage(() => {
			this.#documentStorage.startTask(runId, options?.restart);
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

	#requireConversation(id: ConversationId): ConversationRecord {
		const conv = this.#conversations[id - 1];
		if (!conv) throw new ConversationNotFound(id);
		return conv;
	}

	#requireSubmission(id: SubmissionId) {
		return requireStored(this.#submissions.get(id), "submission");
	}

	#visibleEntry(conversationId: ConversationId, id: EntryId): EntryRecord | undefined {
		let current = this.#requireConversation(conversationId);
		const entry = this.#entries[id - 1];
		if (!entry || entry.id !== id) return undefined;
		while (current.id !== entry.conversationId) {
			if (current.parentId === undefined || current.forkAtEntryId === undefined || id > current.forkAtEntryId)
				return undefined;
			current = this.#requireConversation(current.parentId);
		}
		return entry;
	}

	#visitHistory(
		conversationId: ConversationId,
		lower: number,
		upper: number,
		visit: (rows: EntryRecord[], start: number, end: number) => boolean,
	) {
		let current = this.#requireConversation(conversationId);
		while (lower <= upper) {
			const rows = requireStored(this.#entriesByConv.get(current.id), "entry index");
			if (rows.length) {
				const start = lower === 1 ? 0 : entryOffset(rows, lower);
				const end = upper === Infinity ? rows.length : entryOffset(rows, upper + 1);
				if (start < end && visit(rows, start, end)) return;
			}
			if (current.parentId === undefined || current.forkAtEntryId === undefined) break;
			upper = Math.min(upper, current.forkAtEntryId);
			current = this.#requireConversation(current.parentId);
		}
	}

	#prepareEntries(conversationId: ConversationId, drafts: readonly EntryDraft[], now: number): EntryRecord[] {
		const created: EntryRecord[] = [];
		for (const draft of drafts) {
			const id = parseEntryId(this.#entries.length + created.length + 1);
			const seq = this.#transactionSequence ?? this.#seq + created.length + 1;
			created.push(materializeEntry(conversationId, id, seq, draft, now));
		}
		return created;
	}

	#commitEntries(conversationId: ConversationId, created: readonly EntryRecord[]): void {
		if (created[0] && created[0].id !== this.#entries.length + 1)
			throw new Error("Entry history changed during append");
		const list = requireStored(this.#entriesByConv.get(conversationId), "entry index");
		for (const entry of created) {
			list.push(entry);
			this.#entries.push(entry);
		}
		if (this.#transactionSequence === undefined) this.#seq += created.length;
		if (created.length > 0) this.#changed();
	}

	#appendOne(conversationId: ConversationId, draft: EntryDraft, now: number): EntryRecord {
		const id = parseEntryId(this.#entries.length + 1);
		const entry = materializeEntry(conversationId, id, this.#transactionSequence ?? this.#seq + 1, draft, now);
		this.#commitEntries(conversationId, [entry]);
		return copyEntry(entry);
	}

	#appendRaw(conversationId: ConversationId, drafts: readonly EntryDraft[], now: number): EntryRecord[] {
		const created = this.#prepareEntries(conversationId, drafts, now);
		this.#commitEntries(conversationId, created);
		return created.map(copyEntry);
	}

	#storeSubmission(id: SubmissionId, record: SubmissionRecord): void {
		this.#submissions.set(id, cloneJson(record));
		this.#changed();
	}

	#reuseConversation(
		options?: Pick<CreateConversationOptions, "idempotencyKey" | "ownerRunId">,
		parentId?: ConversationId,
		forkAt?: EntryId,
	) {
		if (options?.idempotencyKey !== undefined) {
			validateStorageKey(options.idempotencyKey, "Conversation creation key");
			const existing = this.#conversationKeys.get(options.idempotencyKey);
			if (existing !== undefined) {
				const record = this.#requireConversation(existing);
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
		if (id !== this.#conversations.length + 1) throw new Error("Store changed during conversation creation");
		this.#conversations.push(record);
		if (key !== undefined) this.#conversationKeys.set(key, id);
		this.#entriesByConv.set(id, []);
		this.#submissionsByConv.set(id, []);
		this.#states.set(id, states);
		this.#usage.set(id, { models: {}, tools: {} });
	}

	async createConversation(options?: CreateConversationOptions): Promise<ConversationRecord> {
		this.#checkActive();
		if (this.#pendingLocks > 0 && !this.#inSerializedWrite)
			return this.#serialize(() => this.createConversation(options));
		const prior = this.#reuseConversation(options);
		if (prior) return prior;
		const id = parseConversationId(this.#conversations.length + 1);
		const record = cloneJson<ConversationRecord>({
			id,
			createdAt: options?.now ?? Date.now(),
			...(options?.ownerRunId === undefined ? {} : { ownerRunId: options.ownerRunId }),
			...(options?.metadata === undefined ? {} : { metadata: copyMetadata(options.metadata) }),
		});
		const sequence = this.#seq;
		let initialSeq = sequence;
		const initialState = new Map<string, StateVersion[]>();
		for (const state of options?.initialState ?? []) {
			initialState.set(state.namespace, [
				{
					seq: this.#transactionSequence ?? ++initialSeq,
					value: copyJson(state.value, { omitUndefinedProperties: true }),
					forkPolicy: state.forkPolicy ?? "asOf",
				},
			]);
		}
		const key = options?.idempotencyKey;
		if (sequence !== this.#seq) throw new Error("State changed during conversation creation");
		this.#registerConversation(record, key, initialState);
		this.#seq = initialSeq;
		this.#changed();
		return cloneJson(record);
	}

	async forkConversation(
		parentId: ConversationId,
		atEntryId: EntryId,
		options?: Pick<CreateConversationOptions, "metadata" | "now" | "ownerRunId" | "idempotencyKey">,
	): Promise<ConversationRecord> {
		this.#checkActive();
		if (this.#pendingLocks > 0 && !this.#inSerializedWrite)
			return this.#serialize(() => this.forkConversation(parentId, atEntryId, options));
		const prior = this.#reuseConversation(options, parentId, atEntryId);
		if (prior) return prior;
		const target = this.#visibleEntry(parentId, atEntryId);
		if (!target) throw new EntryNotVisible(parentId, atEntryId);

		const id = parseConversationId(this.#conversations.length + 1);
		const record = cloneJson<ConversationRecord>({
			id,
			parentId,
			forkAtEntryId: atEntryId,
			createdAt: options?.now ?? Date.now(),
			...(options?.ownerRunId === undefined ? {} : { ownerRunId: options.ownerRunId }),
			...(options?.metadata === undefined ? {} : { metadata: copyMetadata(options.metadata) }),
		});
		const copiedStates = new Map<string, StateVersion[]>();
		const parentStates = this.#states.get(parentId);
		if (parentStates) {
			for (const [namespace, versions] of parentStates) {
				const latest = versions.at(-1);
				if (!latest || latest.forkPolicy === "initial") continue;
				const chosen =
					latest.forkPolicy === "current" ? latest : this.#resolveAsOfState(parentId, namespace, target.seq);
				if (chosen) {
					copiedStates.set(namespace, [
						{ seq: target.seq, value: copyJson(chosen.value), forkPolicy: latest.forkPolicy },
					]);
				}
			}
		}
		this.#registerConversation(record, options?.idempotencyKey, copiedStates);
		const ancestry: { id: ConversationId; maxSequence: number }[] = [];
		let ancestor: ConversationRecord | undefined = this.#requireConversation(parentId);
		let maxSequence = Number.MAX_SAFE_INTEGER;
		while (ancestor) {
			ancestry.push({ id: ancestor.id, maxSequence });
			if (ancestor.forkAtEntryId !== undefined)
				maxSequence = Math.min(
					maxSequence,
					requireStored(this.#entries[ancestor.forkAtEntryId - 1], "fork entry").seq,
				);
			ancestor = ancestor.parentId === undefined ? undefined : this.#conversations[ancestor.parentId - 1];
		}
		this.#documentStorage.fork(id, target.seq, ancestry);
		this.#changed();
		return cloneJson(record);
	}

	#resolveAsOfState(ownerConvId: ConversationId, namespace: string, maxSeq: number): StateVersion | undefined {
		let cur: ConversationId | undefined = ownerConvId;
		let seqLimit = maxSeq;
		while (cur !== undefined) {
			const versions = this.#states.get(cur)?.get(namespace);
			const found = versions?.findLast((version) => version.seq <= seqLimit);
			if (found) return cur === ownerConvId || found.forkPolicy === "asOf" ? found : undefined;
			const conv: ConversationRecord | undefined = this.#conversations[cur - 1];
			if (!conv || conv.parentId === undefined || conv.forkAtEntryId === undefined) break;
			const forkEntry = this.#entries[conv.forkAtEntryId - 1];
			if (!forkEntry) break;
			cur = conv.parentId;
			seqLimit = Math.min(seqLimit, forkEntry.seq);
		}
		return undefined;
	}

	async getConversation(id: ConversationId): Promise<ConversationRecord | undefined> {
		this.#checkActive();
		const conv = this.#conversations[id - 1];
		return conv ? cloneJson(conv) : undefined;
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
		this.#checkActive();
		const items: ConversationRecord[] = [];
		const size = recordPageSize(limit);
		if (!size) return { items };
		// IDs are one-based, so the last returned ID is the next array offset.
		for (let i = Math.max(0, Math.floor(Number(cursor ?? 0))); i < this.#conversations.length; i++) {
			const record = requireStored(this.#conversations[i], "conversation");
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
		this.#checkActive();
		if (this.#pendingLocks > 0 && !this.#inSerializedWrite)
			return this.#serialize(() => this.appendEntries(conversationId, drafts, options));
		this.#requireConversation(conversationId);
		const key = options?.idempotencyKey === undefined ? undefined : `${conversationId}:${options.idempotencyKey}`;
		const existing = key === undefined ? undefined : this.#appendIdempotency.get(key);
		if (existing) return existing.map(copyEntry);
		if (options?.expectedHead !== undefined) {
			const currentHead = this.#latestHeadMarker(conversationId)?.id ?? null;
			if (currentHead !== options.expectedHead) return [];
		}
		const created = this.#prepareEntries(conversationId, drafts, options?.now ?? Date.now());
		const usage = options?.usage;
		const counters = usage
			? requireStored(this.#usage.get(conversationId), "usage counters")[usage.bucket]
			: undefined;
		const nextUsage = usage && counters ? addUsage(counters[usage.key], cloneJson(usage.usage)) : undefined;
		const memo = options?.memo;
		const memoValue = memo
			? copyJson(memo.makeValue(created.map(copyEntry)), { omitUndefinedProperties: true })
			: undefined;
		this.#commitEntries(conversationId, created);
		if (usage && counters && nextUsage) {
			counters[usage.key] = nextUsage;
		}
		if (memo && memoValue !== undefined) this.#memos.set(memo.scopeKey, memoValue);
		if (key !== undefined) this.#appendIdempotency.set(key, created);
		if (created.length === 0 && ((usage && nextUsage) || (memo && memoValue !== undefined))) {
			this.#changed();
		}
		return created.map(copyEntry);
	}

	async getEntry(conversationId: ConversationId, entryId: EntryId): Promise<EntryRecord | undefined> {
		this.#checkActive();
		const found = this.#visibleEntry(conversationId, entryId);
		return found ? copyEntry(found) : undefined;
	}

	async scanEntries(query: EntryQuery, limit: number, cursor?: Cursor): Promise<Page<EntryRecord, Cursor>> {
		this.#checkActive();
		limit = recordPageSize(limit);
		if (!limit) {
			this.#requireConversation(query.conversationId);
			return { items: [] };
		}
		const descending = query.order === "descending";
		const lower = Math.max(query.minEntryId ?? 1, !descending && cursor !== undefined ? Number(cursor) + 1 : 1);
		const upper = Math.min(
			query.maxEntryId ?? Infinity,
			descending && cursor !== undefined ? Number(cursor) - 1 : Infinity,
		);
		const segments: { rows: EntryRecord[]; start: number; end: number }[] = [];
		let remaining = limit;
		this.#visitHistory(query.conversationId, lower, upper, (rows, start, end) => {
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
		const conv = this.#requireConversation(conversationId);
		return requireStored(this.#entriesByConv.get(conversationId), "entry index").at(-1)?.id ?? conv.forkAtEntryId;
	}

	async findLatestHeadMarker(
		conversationId: ConversationId,
		atOrBeforeEntryId?: EntryId,
	): Promise<(EntryRecord & { readonly head: EntryId }) | undefined> {
		this.#checkActive();
		return this.#latestHeadMarker(conversationId, atOrBeforeEntryId);
	}

	#latestHeadMarker(
		conversationId: ConversationId,
		atOrBeforeEntryId?: EntryId,
	): (EntryRecord & { readonly head: EntryId }) | undefined {
		let marker: (EntryRecord & { readonly head: EntryId }) | undefined;
		this.#visitHistory(conversationId, 1, atOrBeforeEntryId ?? Infinity, (rows, start, end) => {
			for (let i = end - 1; i >= start; i--) {
				const entry = requireStored(rows[i], "entry");
				if (entry.head !== undefined) {
					marker = cloneJson({ ...entry, head: entry.head });
					return true;
				}
			}
			return false;
		});
		return marker;
	}

	async getActiveRun(conversationId: ConversationId): Promise<ActiveRunRecord | undefined> {
		this.#checkActive();
		this.#requireConversation(conversationId);
		const active = this.#activeRuns.get(conversationId);
		return active ? cloneJson(active) : undefined;
	}

	async clearActiveRun(conversationId: ConversationId, runId: string): Promise<boolean> {
		this.#checkActive();
		if (this.#pendingLocks > 0 && !this.#inSerializedWrite)
			return this.#serialize(() => this.clearActiveRun(conversationId, runId));
		this.#requireConversation(conversationId);
		const active = this.#activeRuns.get(conversationId);
		if (!active || active.runId !== runId) return false;
		this.#activeRuns.delete(conversationId);
		this.#changed();
		return true;
	}

	async acknowledgeRunDispatch(conversationId: ConversationId, runId: string): Promise<boolean> {
		this.#checkActive();
		if (this.#pendingLocks > 0 && !this.#inSerializedWrite)
			return this.#serialize(() => this.acknowledgeRunDispatch(conversationId, runId));
		const active = this.#activeRuns.get(conversationId);
		if (active?.runId !== runId) return false;
		if (!active.pendingDispatch) return true;
		const { pendingDispatch: _pending, ...acknowledged } = active;
		this.#activeRuns.set(conversationId, acknowledged);
		this.#changed();
		return true;
	}

	async listPendingRunDispatches(): Promise<
		readonly { readonly conversationId: ConversationId; readonly runId: string }[]
	> {
		this.#checkActive();
		return [...this.#activeRuns]
			.filter(([, active]) => active.pendingDispatch)
			.map(([conversationId, active]) => ({ conversationId, runId: active.runId }));
	}

	async admitSubmissionWithState(
		conversationId: ConversationId,
		draft: SubmissionDraft,
		options: { readonly now: number; readonly runIdFactory: () => string },
		update: (store: SubmissionStateStore) => Promise<void>,
	): Promise<AdmitResult> {
		if (draft.requestId !== undefined) validateStorageKey(draft.requestId, "Submission request ID");
		this.#checkActive();
		if (this.#bound) {
			if (draft.requestId === undefined || !this.#submissionByRequest.has(`${conversationId}:${draft.requestId}`))
				await update(submissionStateStore(this));
			return this.admitSubmission(conversationId, draft, options);
		}
		return this.transaction(async ({ store }) => {
			if (draft.requestId === undefined || !this.#submissionByRequest.has(`${conversationId}:${draft.requestId}`))
				await update(submissionStateStore(store));
			return store.admitSubmission(conversationId, draft, options);
		});
	}

	#applyQueuedWrite(sub: SubmissionRecord, now: number, runId?: string) {
		const { draft, conversationId } = sub;
		if (draft.type !== "write") return;
		const conditional = draft.expectedHead !== undefined || typeof draft.entry.head === "number";
		if (conditional && isStaleWrite(draft, this.#latestHeadMarker(conversationId))) {
			const settled: SettledSubmissionRecord = {
				...sub,
				status: "unanswered",
				settlement: { status: "unanswered", reason: "stale" },
			};
			this.#storeSubmission(sub.id, settled);
			return { settled, entry: undefined };
		}
		const entry = this.#appendOne(conversationId, draft.entry, now);
		const settled: SettledSubmissionRecord = {
			...sub,
			status: "done",
			entryId: entry.id,
			...(runId === undefined ? {} : { runId }),
			settlement: { status: "done", entryId: entry.id },
		};
		this.#storeSubmission(sub.id, settled);
		return { settled, entry };
	}

	#drainForStart(conversationId: ConversationId, runId: string, now: number) {
		const drainedEntries: EntryRecord[] = [];
		const drainedSettled: SettledSubmissionRecord[] = [];
		let input: SubmissionRecord | undefined;
		let entry: EntryRecord | undefined;
		for (const id of this.#submissionsByConv.get(conversationId) ?? []) {
			const sub = this.#requireSubmission(id);
			if (sub.status !== "queued") continue;
			if (sub.draft.type === "input") {
				entry = this.#appendOne(conversationId, buildInputEntry(sub.draft, now), now);
				input = { ...sub, status: "placed", entryId: entry.id, runId };
				this.#storeSubmission(id, input);
				break;
			}
			const write = this.#applyQueuedWrite(sub, now, runId);
			if (!write) continue;
			drainedSettled.push(write.settled);
			if (write.entry) drainedEntries.push(write.entry);
		}
		const first = drainedEntries[0] ?? entry;
		return {
			input,
			firstEntry: first ? { firstEntryId: first.id } : {},
			events: {
				...(entry ? { entry } : {}),
				...(drainedEntries.length ? { drainedEntries } : {}),
				...(drainedSettled.length ? { drainedSettled } : {}),
			},
		};
	}

	async admitSubmission(
		conversationId: ConversationId,
		draft: SubmissionDraft,
		options: { readonly now: number; readonly runIdFactory: () => string },
	): Promise<AdmitResult> {
		this.#checkActive();
		if (this.#pendingLocks > 0 && !this.#inSerializedWrite)
			return this.#serialize(() => this.admitSubmission(conversationId, draft, options));
		this.#requireConversation(conversationId);
		validateSubmissionNotify(draft);
		if (draft.requestId !== undefined) {
			validateStorageKey(draft.requestId, "Submission request ID");
			const existingId = this.#submissionByRequest.get(`${conversationId}:${draft.requestId}`);
			if (existingId !== undefined) {
				const sub = this.#requireSubmission(existingId);
				const entry = sub.entryId === undefined ? undefined : this.#entries[sub.entryId - 1];
				return cloneJson(duplicateAdmission(sub, entry ? { entry } : {}, draft.type));
			}
		}

		draft = cloneJson(draft);
		const active = this.#activeRuns.get(conversationId);
		const id = parseSubmissionId(this.#nextSubmissionId);
		const base = submissionFields(id, conversationId, draft, options.now);
		const register = (
			fields: Pick<SubmissionRecord, "status" | "entryId" | "runId" | "settlement">,
		): SubmissionRecord => {
			const record = { ...base, ...fields };
			this.#storeSubmission(id, record);
			this.#nextSubmissionId++;
			requireStored(this.#submissionsByConv.get(conversationId), "submission index").push(id);
			if (draft.requestId !== undefined) this.#submissionByRequest.set(`${conversationId}:${draft.requestId}`, id);
			return record;
		};

		if (draft.type === "write") {
			if (draft.expectedHead !== undefined || (!active && typeof draft.entry.head === "number")) {
				const currentHead = this.#latestHeadMarker(conversationId);
				if (isStaleWrite(draft, currentHead, active ? "admission" : "placement")) {
					const stale = register({
						status: "unanswered",
						settlement: { status: "unanswered", reason: "stale" },
					});
					return { action: "stale", submission: stale, duplicate: false };
				}
			}
			if (!active) {
				const entry = this.#appendOne(conversationId, draft.entry, options.now);
				const done = register({
					status: "done",
					entryId: entry.id,
					settlement: { status: "done", entryId: entry.id },
				});
				return { action: "done", submission: done, entry, duplicate: false };
			}
			const queued = register({
				status: "queued",
			});
			return { action: "queued", submission: queued, duplicate: false };
		}

		if (draft.type === "continue") {
			if (active) throw new ConversationBusy(conversationId);
			const runId = options.runIdFactory();
			const start = this.#drainForStart(conversationId, runId, options.now);
			const placed = register({
				status: "placed",
				runId,
			});
			this.#activeRuns.set(conversationId, {
				runId,
				pendingDispatch: true,
				startedAt: options.now,
				turn: 0,
				submissions: start.input ? [start.input.id, id] : [id],
				...start.firstEntry,
			});
			return { action: "start_run", submission: placed, runId, ...start.events, duplicate: false };
		}

		const delivery = draft.whenBusy ?? "followUp";
		if (active) {
			if (delivery === "reject") throw new ConversationBusy(conversationId);
			buildInputEntry(draft, options.now);
			const queued = register({
				status: "queued",
			});
			return { action: "queued", submission: queued, duplicate: false };
		}

		if (draft.whenIdle === "reject") throw new ConversationIdle(conversationId);
		if (this.#submissionsByConv.get(conversationId)?.some((sid) => this.#submissions.get(sid)?.status === "queued")) {
			buildInputEntry(draft, options.now);
			const runId = options.runIdFactory();
			const queuedNew = register({
				status: "queued",
			});
			const start = this.#drainForStart(conversationId, runId, options.now);
			const placed = requireStored(start.input, "queued input");
			this.#activeRuns.set(conversationId, {
				runId,
				pendingDispatch: true,
				startedAt: options.now,
				turn: 0,
				submissions: [placed.id],
				...start.firstEntry,
			});
			return {
				action: "start_run",
				submission: placed.id === queuedNew.id ? placed : queuedNew,
				runId,
				...start.events,
				duplicate: false,
			};
		}

		const entryDraft = buildInputEntry(draft, options.now);
		const runId = options.runIdFactory();
		const entry = this.#appendOne(conversationId, entryDraft, options.now);
		const placed = register({
			status: "placed",
			entryId: entry.id,
			runId,
		});
		this.#activeRuns.set(conversationId, {
			runId,
			pendingDispatch: true,
			startedAt: options.now,
			turn: 0,
			submissions: [id],
			firstEntryId: entry.id,
		});
		return { action: "start_run", submission: placed, runId, entry, duplicate: false };
	}

	async getSubmission(id: SubmissionId): Promise<SubmissionRecord | undefined> {
		this.#checkActive();
		const sub = this.#submissions.get(id);
		return sub ? cloneJson(sub) : undefined;
	}

	async abortSubmission(
		id: SubmissionId,
		options?: { readonly conversationId?: ConversationId },
	): Promise<"aborted" | "already_placed" | "settled" | "not_found"> {
		this.#checkActive();
		if (this.#pendingLocks > 0 && !this.#inSerializedWrite)
			return this.#serialize(() => this.abortSubmission(id, options));
		const sub = this.#submissions.get(id);
		if (!sub || (options?.conversationId !== undefined && sub.conversationId !== options.conversationId)) {
			return "not_found";
		}
		if (sub.status === "done" || sub.status === "unanswered") return "settled";
		if (sub.status === "placed") return "already_placed";
		this.#storeSubmission(id, {
			...sub,
			status: "unanswered",
			settlement: { status: "unanswered", reason: "aborted" },
		});
		return "aborted";
	}

	async drainBoundary(conversationId: ConversationId, options: DrainBoundaryOptions): Promise<DrainBoundaryResult> {
		if (options.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
		this.#checkActive();
		if (this.#pendingLocks > 0 && !this.#inSerializedWrite)
			return this.#serialize(() => this.drainBoundary(conversationId, options));
		this.#requireConversation(conversationId);
		if (options.idempotencyKey !== undefined) {
			const cached = this.#boundaryIdempotency.get(`${conversationId}:${options.idempotencyKey}`);
			if (cached) return cloneJson(cached);
		}

		const active = this.#activeRuns.get(conversationId);
		const placed: SubmissionRecord[] = [];
		const entries: EntryRecord[] = [];
		const stale: SettledSubmissionRecord[] = [];
		let reset = false;

		if (!active || active.runId !== options.runId) {
			const empty: DrainBoundaryResult = { placed, entries, stale, reset };
			if (options.idempotencyKey !== undefined) {
				this.#boundaryIdempotency.set(`${conversationId}:${options.idempotencyKey}`, cloneJson(empty));
			}
			return empty;
		}

		const subIds = this.#submissionsByConv.get(conversationId) ?? [];
		const queued = subIds.map((sid) => this.#requireSubmission(sid)).filter((s) => s.status === "queued");

		for (const sub of queued) {
			const write = this.#applyQueuedWrite(sub, options.now, options.runId);
			if (!write) continue;
			if (!write.entry) {
				stale.push(write.settled);
				continue;
			}
			entries.push(write.entry);
			placed.push(write.settled);
			if (ResetEntry.is(write.entry)) {
				reset = true;
				break;
			}
		}

		if (!reset) {
			const chosen = selectQueuedInputs(queued, options);

			const addedSubIds: SubmissionId[] = [];
			for (const sub of chosen) {
				const entryDraft = buildInputEntry(sub.draft, options.now);
				const entry = this.#appendOne(conversationId, entryDraft, options.now);
				entries.push(entry);
				const updated: SubmissionRecord = {
					...sub,
					status: "placed",
					entryId: entry.id,
					runId: options.runId,
				};
				this.#storeSubmission(sub.id, updated);
				placed.push(updated);
				addedSubIds.push(sub.id);
			}
			if (addedSubIds.length > 0) {
				this.#activeRuns.set(conversationId, {
					...active,
					submissions: [...active.submissions, ...addedSubIds],
				});
			}
		}

		const result: DrainBoundaryResult = { placed, entries, stale, reset };
		if (options.idempotencyKey !== undefined) {
			this.#boundaryIdempotency.set(`${conversationId}:${options.idempotencyKey}`, cloneJson(result));
		}
		return result;
	}

	#chainInputs(
		conversationId: ConversationId,
		inputs: ReturnType<typeof selectQueuedInputs>,
		now: number,
		parentRunId: string,
	): SettleRunResult["nextRun"] {
		const first = inputs[0];
		if (first === undefined) return undefined;
		const runId = nextChainedRunId(conversationId, first.id);
		const entries = this.#appendRaw(
			conversationId,
			inputs.map((submission) => buildInputEntry(submission.draft, now)),
			now,
		);
		const firstEntry = requireStored(entries[0], "first chained entry");
		const placed = inputs.map((submission, index): SubmissionRecord => {
			const record: SubmissionRecord = {
				...submission,
				status: "placed",
				entryId: requireStored(entries[index], "submission entry").id,
				runId,
			};
			this.#storeSubmission(submission.id, record);
			return record;
		});
		this.#activeRuns.set(conversationId, {
			runId,
			pendingDispatch: { parentRunId },
			startedAt: now,
			turn: 0,
			submissions: inputs.map((submission) => submission.id),
			firstEntryId: firstEntry.id,
		});
		return {
			runId,
			submission: requireStored(placed[0], "placed submission"),
			entry: firstEntry,
			...(entries.length > 1 ? { entries } : {}),
		};
	}

	async settleRun(conversationId: ConversationId, options: SettleRunOptions): Promise<SettleRunResult> {
		if (options.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
		this.#checkActive();
		if (this.#pendingLocks > 0 && !this.#inSerializedWrite)
			return this.#serialize(() => this.settleRun(conversationId, options));
		this.#requireConversation(conversationId);
		if (options.idempotencyKey !== undefined) {
			const cached = this.#settleIdempotency.get(`${conversationId}:${options.idempotencyKey}`);
			if (cached) return cloneJson(cached);
		}
		options = cloneJson(options);
		const active = this.#activeRuns.get(conversationId);
		const ownsRun = active?.runId === options.runId;

		const settled: SettledSubmissionRecord[] = [];
		const subIds = this.#submissionsByConv.get(conversationId) ?? [];
		if (ownsRun && options.settlement.status === "done" && options.continuation !== undefined) {
			const queued = subIds
				.map((id) => this.#requireSubmission(id))
				.filter((submission) => submission.status === "queued");
			if (!queued.some(blocksContinuation)) {
				const continuation = buildInputEntry({ type: "input", content: options.continuation }, options.now);
				const entries: EntryRecord[] = [];
				for (const submission of queued) {
					const write = this.#applyQueuedWrite(submission, options.now);
					if (!write) continue;
					settled.push(write.settled);
					if (write.entry) entries.push(write.entry);
				}
				entries.push(this.#appendOne(conversationId, continuation, options.now));
				const result: SettleRunResult = { settled, appendedEntries: entries, continued: true };
				if (options.idempotencyKey !== undefined)
					this.#settleIdempotency.set(`${conversationId}:${options.idempotencyKey}`, cloneJson(result));
				return result;
			}
		}
		for (const sid of subIds) {
			const sub = this.#requireSubmission(sid);
			if (sub.status === "placed" && sub.runId === options.runId) {
				const done: SettledSubmissionRecord = {
					...sub,
					status: options.settlement.status,
					settlement: options.settlement,
				};
				this.#storeSubmission(sid, done);
				settled.push(done);
			}
		}

		const retained = ownsRun && options.retainActiveRun === true;
		if (ownsRun && !retained) {
			this.#activeRuns.delete(conversationId);
			for (const [compound, record] of this.#progress) {
				if (record.conversationId === conversationId && record.runId === options.runId) {
					this.#progress.delete(compound);
				}
			}
			this.#changed();
		}

		const isAborted = options.settlement.status === "unanswered" && options.settlement.reason === "aborted";
		const shouldWithdrawInputs =
			options.settlement.status === "unanswered" && (isAborted || options.afterFailedRun === "withdraw");
		if (ownsRun && !retained && shouldWithdrawInputs) {
			const reason = isAborted ? "aborted" : "failed";
			for (const sid of subIds) {
				const sub = this.#requireSubmission(sid);
				if (sub.status === "queued" && sub.draft.type === "input") {
					if (isAborted && sub.draft.onAbort === "keep") continue;
					const withdrawn: SettledSubmissionRecord = {
						...sub,
						status: "unanswered",
						settlement: { status: "unanswered", reason },
					};
					this.#storeSubmission(sid, withdrawn);
					settled.push(withdrawn);
				}
			}
		}

		const shouldChainInputs =
			options.settlement.status === "done" || (!isAborted && options.afterFailedRun === "drain");

		let nextRun: SettleRunResult["nextRun"];
		const appendedEntries: EntryRecord[] = [];
		if (ownsRun && !retained) {
			const queued = subIds
				.map((id) => this.#requireSubmission(id))
				.filter((submission) => submission.status === "queued");
			const batched = options.steeringMode !== undefined || options.followUpMode !== undefined;
			const selected = shouldChainInputs
				? selectQueuedInputs(queued, {
						at: "final",
						steeringMode: options.steeringMode ?? (batched ? "one-at-a-time" : "all"),
						followUpMode: options.followUpMode ?? (batched ? "one-at-a-time" : "all"),
					})
				: [];
			const inputs = batched ? selected : selected.slice(0, 1);
			for (const sub of queued) {
				if (!batched && sub.id === inputs[0]?.id) break;
				const write = this.#applyQueuedWrite(sub, options.now);
				if (!write) continue;
				settled.push(write.settled);
				if (write.entry) appendedEntries.push(write.entry);
			}
			nextRun = this.#chainInputs(conversationId, inputs, options.now, options.runId);
		}

		const result: SettleRunResult = {
			settled,
			...(retained ? { retainedActiveRun: true } : {}),
			...(appendedEntries.length > 0 ? { appendedEntries } : {}),
			...(nextRun === undefined ? {} : { nextRun }),
		};
		if (options.idempotencyKey !== undefined) {
			this.#settleIdempotency.set(`${conversationId}:${options.idempotencyKey}`, cloneJson(result));
		}
		return result;
	}

	async withdrawQueuedSubmissions(
		conversationId: ConversationId,
		reason: "aborted" | "failed",
	): Promise<readonly SettledSubmissionRecord[]> {
		this.#checkActive();
		if (this.#pendingLocks > 0 && !this.#inSerializedWrite)
			return this.#serialize(() => this.withdrawQueuedSubmissions(conversationId, reason));
		this.#requireConversation(conversationId);
		const withdrawn: SettledSubmissionRecord[] = [];
		for (const sid of this.#submissionsByConv.get(conversationId) ?? []) {
			const sub = this.#requireSubmission(sid);
			if (sub.status === "queued" && sub.type === "input") {
				const done: SettledSubmissionRecord = {
					...sub,
					status: "unanswered",
					settlement: { status: "unanswered", reason },
				};
				this.#storeSubmission(sid, done);
				withdrawn.push(done);
			}
		}
		return withdrawn;
	}

	async getState<T = JsonValue>(
		conversationId: ConversationId,
		namespace: string,
		options?: { readonly atEntryId?: EntryId },
	): Promise<T | undefined> {
		this.#checkActive();
		this.#requireConversation(conversationId);
		const versions = this.#states.get(conversationId)?.get(namespace);
		if (options?.atEntryId === undefined) {
			const latest = versions?.at(-1);
			return latest ? (copyJson(latest.value) as T) : undefined;
		}
		const target = this.#visibleEntry(conversationId, options.atEntryId);
		if (!target) throw new EntryNotVisible(conversationId, options.atEntryId);
		const chosen = this.#resolveAsOfState(conversationId, namespace, target.seq);
		return chosen ? (copyJson(chosen.value) as T) : undefined;
	}

	async listStateNamespaces(conversationId: ConversationId): Promise<readonly string[]> {
		this.#checkActive();
		this.#requireConversation(conversationId);
		const map = this.#states.get(conversationId);
		return map ? [...map.keys()].sort() : [];
	}

	async putState<T = JsonValue>(
		conversationId: ConversationId,
		namespace: string,
		value: T,
		options?: { readonly forkPolicy?: ForkStatePolicy; readonly idempotencyKey?: string },
	): Promise<void> {
		if (options?.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
		this.#checkActive();
		if (this.#pendingLocks > 0 && !this.#inSerializedWrite)
			return this.#serialize(() => this.putState<T>(conversationId, namespace, value, options));
		this.#putState(conversationId, namespace, value, options);
	}

	#putState<T>(
		conversationId: ConversationId,
		namespace: string,
		value: T,
		options?: { readonly forkPolicy?: ForkStatePolicy; readonly idempotencyKey?: string },
	): void {
		this.#requireConversation(conversationId);
		const key =
			options?.idempotencyKey === undefined
				? undefined
				: JSON.stringify([conversationId, namespace, options.idempotencyKey]);
		if (key !== undefined && this.#stateIdempotency.has(key)) return;
		const cloned = copyJson(value, { omitUndefinedProperties: true });
		const map = requireStored(this.#states.get(conversationId), "state index");
		const list = map.get(namespace) ?? [];
		const forkPolicy = options?.forkPolicy ?? list.at(-1)?.forkPolicy ?? "asOf";
		const seq = this.#nextSequence();
		if (forkPolicy === "asOf") {
			list.push({ seq, value: cloned, forkPolicy });
		} else {
			const historicalAsOf = list.filter((entry) => entry.forkPolicy === "asOf");
			list.length = 0;
			list.push(...historicalAsOf, { seq, value: cloned, forkPolicy });
		}
		map.set(namespace, list);
		if (key !== undefined) this.#stateIdempotency.set(key, cloned);
		this.#changed();
	}

	async updateState<T = JsonValue>(
		conversationId: ConversationId,
		namespace: string,
		updater: (current: T | undefined) => T | undefined,
		options?: { readonly forkPolicy?: ForkStatePolicy; readonly idempotencyKey?: string },
	): Promise<T | undefined> {
		if (options?.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
		this.#checkActive();
		if (this.#pendingLocks > 0 && !this.#inSerializedWrite)
			return this.#serialize(() => this.updateState<T>(conversationId, namespace, updater, options));
		this.#requireConversation(conversationId);
		const map = requireStored(this.#states.get(conversationId), "state index");
		const list = map.get(namespace) ?? [];
		const latest = list.at(-1);
		const current = latest ? (copyJson(latest.value) as T) : undefined;
		const idKey =
			options?.idempotencyKey === undefined
				? undefined
				: JSON.stringify([conversationId, namespace, options.idempotencyKey]);
		if (idKey !== undefined && this.#stateIdempotency.has(idKey)) {
			const recorded = this.#stateIdempotency.get(idKey);
			return recorded === undefined ? undefined : (copyJson(recorded) as T);
		}
		const next = updater(current);
		if (next === undefined) {
			if (idKey !== undefined) {
				this.#stateIdempotency.set(idKey, current === undefined ? undefined : copyJson(current));
				this.#changed();
			}
			return current;
		}
		this.#putState(conversationId, namespace, next, options);
		return copyJson(next, { omitUndefinedProperties: true }) as T;
	}

	async updateStateWithMemo<T = JsonValue, M = JsonValue>(
		conversationId: ConversationId,
		namespace: string,
		updater: (current: T | undefined) => T | undefined,
		memo: { readonly scopeKey: string; readonly value: M },
		options?: { readonly forkPolicy?: ForkStatePolicy },
	): Promise<{ readonly value: T | undefined; readonly memo: M; readonly created: boolean }> {
		validateStorageKey(memo.scopeKey, "Memo scope key");
		this.#checkActive();
		if (this.#pendingLocks > 0 && !this.#inSerializedWrite)
			return this.#serialize(() =>
				this.updateStateWithMemo<T, M>(conversationId, namespace, updater, memo, options),
			);
		this.#requireConversation(conversationId);
		const stored = this.#states.get(conversationId)?.get(namespace)?.at(-1);
		const current = stored === undefined ? undefined : (cloneJson(stored.value) as T);
		if (this.#memos.has(memo.scopeKey)) {
			return { value: current, memo: cloneJson(this.#memos.get(memo.scopeKey)) as M, created: false };
		}
		const next = updater(current);
		const cloned = cloneJson(memo.value);
		if (next !== undefined) this.#putState(conversationId, namespace, next, options);
		this.#memos.set(memo.scopeKey, cloned as JsonValue);
		this.#changed();
		return { value: next === undefined ? current : cloneJson(next), memo: cloneJson(cloned), created: true };
	}

	async recordUsage(
		conversationId: ConversationId,
		bucket: "models" | "tools",
		key: string,
		usage: Usage,
		options?: { readonly idempotencyKey?: string },
	): Promise<void> {
		if (options?.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
		this.#checkActive();
		if (this.#pendingLocks > 0 && !this.#inSerializedWrite)
			return this.#serialize(() => this.recordUsage(conversationId, bucket, key, usage, options));
		this.#requireConversation(conversationId);
		const idKey =
			options?.idempotencyKey === undefined
				? undefined
				: JSON.stringify([conversationId, bucket, key, options.idempotencyKey]);
		if (idKey !== undefined && this.#usageIdempotency.has(idKey)) return;
		const store = requireStored(this.#usage.get(conversationId), "usage counters")[bucket];
		const next = addUsage(store[key], cloneJson(usage));
		store[key] = next;
		if (idKey !== undefined) this.#usageIdempotency.add(idKey);
		this.#changed();
	}

	async getUsage(conversationId: ConversationId): Promise<UsageState> {
		this.#checkActive();
		this.#requireConversation(conversationId);
		const u = requireStored(this.#usage.get(conversationId), "usage counters");
		return cloneJson(u);
	}

	async getMemo<T = JsonValue>(scopeKey: string): Promise<T | undefined> {
		validateStorageKey(scopeKey, "Memo scope key");
		this.#checkActive();
		const value = this.#memos.get(scopeKey);
		return value === undefined ? undefined : (copyJson(value) as T);
	}

	async putMemo<T = JsonValue>(scopeKey: string, value: T, options?: { readonly ifAbsent?: boolean }): Promise<T> {
		validateStorageKey(scopeKey, "Memo scope key");
		this.#checkActive();
		if (this.#pendingLocks > 0 && !this.#inSerializedWrite)
			return this.#serialize(() => this.putMemo<T>(scopeKey, value, options));
		if (options?.ifAbsent) {
			const existing = this.#memos.get(scopeKey);
			if (existing !== undefined) return copyJson(existing) as T;
		}
		const cloned = copyJson(value, { omitUndefinedProperties: true });
		this.#memos.set(scopeKey, cloned);
		this.#changed();
		return copyJson(cloned) as T;
	}

	async saveSignal(
		runId: string,
		signal: string,
		key: string,
		payload: JsonValue,
	): Promise<"delivered" | "duplicate"> {
		this.#checkActive();
		if (this.#pendingLocks > 0 && !this.#inSerializedWrite)
			return this.#serialize(() => this.saveSignal(runId, signal, key, payload));
		const compound = JSON.stringify([runId, signal, key]);
		if (this.#signals.has(compound)) return "duplicate";
		this.#signals.set(compound, { payload: copyJson(payload), consumed: false });
		this.#changed();
		return "delivered";
	}

	async consumeSignal<T extends JsonValue = JsonValue>(
		runId: string,
		subscriptions: readonly { readonly signal: string; readonly key: string }[],
		options?: { readonly consumerKey?: string },
	): Promise<SignalBufferOutcome<T>> {
		this.#checkActive();
		if (this.#pendingLocks > 0 && !this.#inSerializedWrite)
			return this.#serialize(() => this.consumeSignal<T>(runId, subscriptions, options));
		if (options?.consumerKey !== undefined) {
			for (const sub of subscriptions) {
				const compound = JSON.stringify([runId, sub.signal, sub.key]);
				const found = this.#signals.get(compound);
				if (found?.consumed && found.consumedBy === options.consumerKey) {
					return { kind: "signal", signal: sub.signal, key: sub.key, value: copyJson(found.payload) as T };
				}
			}
		}
		for (const sub of subscriptions) {
			const compound = JSON.stringify([runId, sub.signal, sub.key]);
			const found = this.#signals.get(compound);
			if (found && !found.consumed) {
				found.consumed = true;
				if (options?.consumerKey !== undefined) found.consumedBy = options.consumerKey;
				this.#changed();
				return { kind: "signal", signal: sub.signal, key: sub.key, value: copyJson(found.payload) as T };
			}
		}
		return undefined;
	}

	async putProgress(
		conversationId: ConversationId,
		runId: string,
		key: string,
		payload: StreamProgressPayload,
		options?: { readonly now?: number },
	): Promise<void> {
		this.#checkActive();
		if (this.#pendingLocks > 0 && !this.#inSerializedWrite)
			return this.#serialize(() => this.putProgress(conversationId, runId, key, payload, options));
		const compound = JSON.stringify([conversationId, runId, key]);
		const record: StreamProgressRecord = {
			conversationId,
			runId,
			key,
			payload: copyJson(payload, {
				omitUndefinedProperties: true,
			}) as unknown as StreamProgressPayload,
			updatedAt: options?.now ?? Date.now(),
		};
		this.#progress.set(compound, record);
		this.#changed();
	}

	async getProgress(
		conversationId: ConversationId,
		runId: string,
		key: string,
	): Promise<StreamProgressRecord | undefined> {
		this.#checkActive();
		const found = this.#progress.get(JSON.stringify([conversationId, runId, key]));
		return found ? structuredClone(found) : undefined;
	}

	async listProgress(
		conversationId: ConversationId,
		options?: { readonly runId?: string },
	): Promise<readonly StreamProgressRecord[]> {
		this.#checkActive();
		const items: StreamProgressRecord[] = [];
		for (const record of this.#progress.values()) {
			if (record.conversationId !== conversationId) continue;
			if (options?.runId !== undefined && record.runId !== options.runId) continue;
			items.push(structuredClone(record));
		}
		items.sort((a, b) => a.updatedAt - b.updatedAt || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
		return items;
	}

	async deleteProgress(conversationId: ConversationId, runId: string, key?: string): Promise<void> {
		this.#checkActive();
		if (this.#pendingLocks > 0 && !this.#inSerializedWrite)
			return this.#serialize(() => this.deleteProgress(conversationId, runId, key));
		let deleted = false;
		if (key !== undefined) {
			deleted = this.#progress.delete(JSON.stringify([conversationId, runId, key]));
		} else {
			for (const [compound, record] of this.#progress) {
				if (record.conversationId === conversationId && record.runId === runId) {
					this.#progress.delete(compound);
					deleted = true;
				}
			}
		}
		if (deleted) this.#changed();
	}

	async close(): Promise<void> {
		await flushDeferredDocuments(this);
		this.#checkActive();
		this.#observers.clear();
	}
}
