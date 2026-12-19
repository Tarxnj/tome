import type { DurableEngine } from "@tome/core/engine";
import type {
	ConversationStore,
	ConversationTransaction,
	CreateConversationOptions,
} from "../store/conversation-store.ts";
import type { ConversationRecord } from "../conversations/conversation-records.ts";

async function checkConversationOwner(
	engine: DurableEngine,
	store: ConversationStore,
	ownerRunId: string,
	transaction?: ConversationTransaction,
): Promise<boolean> {
	if (!ownerRunId.trim()) throw new TypeError("Conversation owner run ID must not be empty");
	if (!engine.startRunForOwner || !engine.canOwnConversation || !store.listOwnedConversations)
		throw new Error("This engine and store must support task-owned conversations");
	const active = await engine.canOwnConversation(ownerRunId, transaction?.scope);
	if (active === undefined) return false;
	if (!active) throw new Error(`Unknown or inactive conversation owner run: ${ownerRunId}`);
	return true;
}

export async function writeConversation(
	engine: DurableEngine,
	store: ConversationStore,
	owner: string | undefined,
	write: (store: ConversationStore) => Promise<ConversationRecord>,
): Promise<ConversationRecord> {
	if (owner === undefined) return write(store);
	if (store.transaction) {
		const created = await store.transaction(async (tx) => {
			if (await checkConversationOwner(engine, tx.store, owner, tx)) return write(tx.store);
			return undefined;
		});
		if (created) return created;
	}
	if (!(await checkConversationOwner(engine, store, owner)))
		throw new Error("Engine cannot verify the conversation owner");
	return write(store);
}

/** Create a conversation for an existing or newly staged run in the same transaction. */
export async function createOwnedConversation(
	engine: DurableEngine,
	transaction: ConversationTransaction,
	options: CreateConversationOptions & { readonly ownerRunId: string },
): Promise<ConversationRecord> {
	if (!(await checkConversationOwner(engine, transaction.store, options.ownerRunId, transaction)))
		throw new Error("The owner and conversation must share the same store transaction");
	return transaction.store.createConversation(options);
}
