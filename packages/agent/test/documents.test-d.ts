import { Type } from "typebox";
import { createDocuments, defineDocument, MemoryConversationStore, type ConversationId } from "../src/index.ts";

async function documentTypes(conversationId: ConversationId): Promise<void> {
	const docs = createDocuments(new MemoryConversationStore());
	const latest = defineDocument({
		name: "latest",
		scope: "conversation",
		history: "latest",
		schema: Type.Object({ count: Type.Integer() }),
		initial: () => ({ count: 0 }),
	});
	const handle = await docs.acquire(latest, { conversationId });
	const value = await docs.read(handle);
	const count: number = value.count;
	void count;
	// @ts-expect-error Latest documents do not promise historical access.
	await docs.readAt(handle, 1);
	// @ts-expect-error The schema determines the write value type.
	await docs.write(handle, { count: "wrong" });
	const family = defineDocument({ ...latest, name: "family", keyed: true });
	// @ts-expect-error A keyed document requires a key.
	await docs.acquire(family, { conversationId });
	// @ts-expect-error A conversation definition requires a conversation address.
	await docs.acquire(latest, { runId: "wrong" });
}
void documentTypes;

const documentSettings = { name: "stats", schema: Type.Number(), initial: () => 0 };
defineDocument({ ...documentSettings, scope: "conversation", history: "latest", forkPolicy: "current" });
// @ts-expect-error Session data is shared independently of conversation forks.
defineDocument({ ...documentSettings, scope: "session", forkPolicy: "current" });
// @ts-expect-error A task cannot copy history from a conversation branch.
defineDocument({ ...documentSettings, scope: "task", forkPolicy: "asOf" });
// @ts-expect-error Latest-only storage cannot provide the value at an earlier fork point.
defineDocument({ ...documentSettings, scope: "conversation", history: "latest", forkPolicy: "asOf" });
