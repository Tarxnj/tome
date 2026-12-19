import type { ConversationStore } from "./conversation-store.ts";
type ProgressWrite = Parameters<NonNullable<ConversationStore["putProgress"]>>;
const batches = new WeakMap<ConversationStore, { writes: ProgressWrite[]; saved: Promise<void> }>();

function save(store: ConversationStore, args: ProgressWrite) {
	if (!store.putProgress) throw new Error("Conversation store does not support streaming progress.");
	return store.putProgress(...args);
}

// Keep the existing per-stream throttle. Combine checkpoints due in the same turn.
export function saveStreamProgress(store: ConversationStore, ...write: ProgressWrite) {
	if (!store.transaction) return save(store, write);
	let batch = batches.get(store);
	if (!batch) {
		const transaction = store.transaction.bind(store);
		const writes: ProgressWrite[] = [];
		const saved = Promise.resolve().then(async () => {
			batches.delete(store);
			if (writes.length === 1) return save(store, write);
			await transaction(async (tx) => {
				for (const args of writes) await save(tx.store, args);
			});
		});
		batch = { writes, saved };
		batches.set(store, batch);
	}
	batch.writes.push(write);
	return batch.saved;
}
