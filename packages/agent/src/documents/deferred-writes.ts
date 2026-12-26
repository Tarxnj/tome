import { ListenerSet, notifyObserver } from "@tome/spine/observer";
import { commitGroup, requireOpenWriter, type Checkpoint } from "./commit-group.ts";
import { documentKey } from "./document-records.ts";
import { cloneJson, jsonEqual } from "@tome/spine/json";
import type { ConversationStore, ConversationTransaction } from "../store/conversation-store.ts";
import type { DocumentDefinition, DocumentHandle, DocumentValue } from "./document-contracts.ts";
import { pendingWriter } from "./pending-writes.ts";
import { parseValue } from "./document-service.ts";

/** Local view of edits awaiting a grouped commit. */
export interface DeferredDocument<T> {
	read(): T;
	write(value: T): void;
	update(change: (current: T) => T): void;
	subscribe(listener: (value: T) => void): () => void;
	flush(): Promise<void>;
	commitWith<R>(work: (transaction: ConversationTransaction) => Promise<R>): Promise<R>;
	close(): Promise<void>;
}

/** Open a document for grouped writes. Await a flush before relying on the value after restart. */
export async function openDeferredDocument<D extends DocumentDefinition>(
	store: ConversationStore,
	handle: DocumentHandle<D>,
	{ withinMs = 1000, onError = console.error }: { withinMs?: number; onError?: (error: unknown) => void } = {},
): Promise<DeferredDocument<DocumentValue<D>>> {
	if (!store.transaction || !store.documents) throw new Error("Deferred writes require transactional documents");
	const storage = store.documents;
	requireOpenWriter(storage);
	const group = commitGroup(store);
	if (withinMs !== Infinity && (!Number.isInteger(withinMs) || withinMs < 0 || withinMs > 2147483647))
		throw new RangeError("Invalid deferred write interval");
	const record = await storage.snapshot(handle.identity);
	requireOpenWriter(storage);
	if (!record || record.retired || record.incarnation !== handle.incarnation)
		throw new Error("Document handle expired");
	if (
		record.identity.scope.kind !== "conversation" ||
		record.history !== "latest" ||
		record.forkPolicy !== "initial" ||
		record.version !== handle.definition.version
	)
		throw new Error("Deferred writes require a current, latest-only conversation document with initial fork policy");
	type Value = DocumentValue<D>;
	let value = parseValue(handle.definition, record.value);
	let base = record;
	const publish = pendingWriter(storage, record);
	let revision = 0,
		saved = 0;
	let closed = false;
	let pending: Checkpoint | undefined;
	const key = documentKey(handle.identity);
	const listeners = new ListenerSet<[Value]>();
	const deliveries: [Value, ReturnType<typeof listeners.snapshot>][] = [];
	const read = () => cloneJson(value);
	async function flush() {
		if (pending) await group.commit([pending]);
	}
	function capture(batch: number, data: Value): Checkpoint {
		const item: Checkpoint = {
			key,
			onError,
			deadline: Math.min(pending?.deadline ?? Infinity, Date.now() + withinMs),
			async stage(documents) {
				if (saved >= batch) return () => {};
				const snapshot = await documents.snapshot(handle);
				if (snapshot.sequence !== base.sequence || !jsonEqual(snapshot.value, base.value))
					throw new Error("Document changed since the last flush");
				await documents.write(handle, data);
				const next = await documents.snapshot(handle);
				return () => {
					if (saved >= batch) return;
					base = { ...base, sequence: next.sequence, value: next.value };
					saved = batch;
					if (revision === batch) {
						group.drop(item);
						pending = undefined;
						publish(base);
					} else publish(base, value);
				};
			},
		};
		return item;
	}
	function checkOpen() {
		if (closed) throw new Error("Deferred document closed");
		requireOpenWriter(storage);
	}
	function write(next: Value) {
		checkOpen();
		const parsed = parseValue(handle.definition, next);
		publish(base, parsed);
		value = parsed;
		revision++;
		pending = capture(revision, value);
		group.add(pending);
		if (!listeners.size || deliveries.push([value, listeners.snapshot()]) > 1) return;
		try {
			for (const [edit, observers] of deliveries) {
				for (const listener of observers) notifyObserver(() => listener(cloneJson(edit)), onError);
			}
		} finally {
			deliveries.length = 0;
		}
	}
	return {
		read,
		write,
		flush,
		update(change) {
			checkOpen();
			write(change(read()));
		},
		subscribe(listener) {
			checkOpen();
			return listeners.subscribe(listener);
		},
		async commitWith<R>(work: (tx: ConversationTransaction) => Promise<R>) {
			checkOpen();
			const expected = value;
			const batch = pending;
			// Pin even a saved revision so the transaction cannot enlist a later edit of this document.
			return group.commit([batch ?? capture(revision, expected)], async (tx) => {
				const before = await tx.documents.snapshot(handle);
				if (!batch && (before.sequence !== base.sequence || !jsonEqual(before.value, base.value)))
					throw new Error("Document changed since the last flush");
				const result = await work(tx);
				if (!jsonEqual((await tx.documents.snapshot(handle)).value, expected))
					throw new Error("Use the deferred writer for this document");
				return result;
			});
		},
		close() {
			closed = true;
			listeners.clear();
			return flush().finally(() => {
				if (pending) group.drop(pending);
				publish(base);
			});
		},
	};
}
