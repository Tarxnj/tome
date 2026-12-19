import { notifyObserver } from "@tome/core/watch";
import { useApplicationTransactionScope, type ApplicationTransactionScope } from "@tome/core/engine";
import type { ConversationStore, ConversationTransaction } from "../store/conversation-store.ts";
import type { DocumentIdentity, DocumentStorage } from "./document-contracts.ts";
import { Documents } from "./document-service.ts";
import { documentKey } from "./document-records.ts";

export interface Checkpoint {
	key: string;
	deadline: number;
	onError(error: unknown): void;
	stage(documents: Documents): Promise<() => void>;
}

const groups = new WeakMap<DocumentStorage, CommitGroup>();
const dependencies = new WeakMap<Documents, Map<string, Checkpoint>>();

export function commitGroup(store: ConversationStore) {
	const storage = store.documents;
	if (!storage || !store.transaction) throw new Error("Grouped commits require transactional document storage.");
	let group = groups.get(storage);
	if (!group) {
		group = new CommitGroup(store.transaction.bind(store));
		groups.set(storage, group);
	}
	return group;
}

/** Wait for pending writes on this store to reach storage. */
export async function flushDeferredDocuments(store: Pick<ConversationStore, "documents">) {
	const group = store.documents && groups.get(store.documents);
	if (group) await group.drain();
}

class CommitGroup {
	readonly dirty = new Map<string, Checkpoint>();
	#timer?: ReturnType<typeof setTimeout>;
	#next = Infinity;
	#tail = Promise.resolve();
	#transaction: NonNullable<ConversationStore["transaction"]>;
	constructor(transaction: NonNullable<ConversationStore["transaction"]>) {
		this.#transaction = transaction;
	}
	add(item: Checkpoint) {
		this.dirty.set(item.key, item);
		if (item.deadline < this.#next) this.#arm(item.deadline);
	}
	drop(item: Checkpoint) {
		if (this.dirty.get(item.key) !== item) return;
		this.dirty.delete(item.key);
		if (item.deadline === this.#next && this.#next !== Infinity) this.#reschedule();
	}
	#reschedule() {
		let next = Infinity;
		for (const item of this.dirty.values()) next = Math.min(next, item.deadline);
		this.#arm(next);
	}
	#arm(next: number) {
		clearTimeout(this.#timer);
		this.#next = next;
		if (next === Infinity) return;
		this.#timer = setTimeout(
			() => {
				const batch = [...this.dirty.values()];
				this.#next = Infinity;
				for (const item of batch) item.deadline = Infinity;
				void this.commit(batch).catch((error) => {
					for (const item of batch) notifyObserver(() => item.onError(error));
				});
			},
			Math.max(0, next - Date.now()),
		);
	}
	commit<R>(batch: Checkpoint[], work?: (tx: ConversationTransaction) => Promise<R>) {
		const promise = this.#tail.then(async () => {
			const done: Array<() => void> = [];
			const result = await this.#transaction(async (tx) => {
				for (const item of batch) {
					// Explicit flushes keep the value captured at the call, even if another edit arrived.
					dependencies.get(tx.documents)?.delete(item.key);
					done.push(await item.stage(tx.documents));
				}
				return work?.(tx);
			});
			for (const ack of done) ack();
			return result;
		});
		this.#tail = promise.then(
			() => {},
			() => {},
		);
		return promise;
	}
	async drain() {
		while (this.dirty.size) await this.commit([...this.dirty.values()]);
		await this.#tail;
	}
}

// Bind the dependency set when a transaction starts. A rollback never acknowledges a checkpoint.
/** Access documents in the caller's transaction, including deferred changes to the same identities. */
export function transactionDocuments(
	owner: DocumentStorage,
	bound: DocumentStorage,
	scope: ApplicationTransactionScope,
) {
	const raw = new Documents({ documents: bound });
	const dirty = groups.get(owner)?.dirty;
	if (!dirty?.size) return raw;
	const captured = new Map(dirty);
	const staged = new Map<string, Promise<void>>();
	const hooks = useApplicationTransactionScope(scope);
	function enlist(identity: DocumentIdentity) {
		const key = documentKey(identity);
		const item = captured.get(key);
		if (!item) return;
		let pending = staged.get(key);
		if (!pending) {
			pending = item.stage(raw).then(
				(ack) => hooks.afterCommit(ack),
				(error) => {
					hooks.fail(error);
					throw error;
				},
			);
			staged.set(key, pending);
		}
		return pending;
	}
	const documents = new Documents({
		documents: {
			async snapshot(identity, options) {
				if (options?.atSequence === undefined) await enlist(identity);
				return bound.snapshot(identity, options);
			},
			async mutate(identity, change) {
				await enlist(identity);
				return bound.mutate(identity, change);
			},
			scan: bound.scan.bind(bound),
		},
	});
	dependencies.set(documents, captured);
	return documents;
}
