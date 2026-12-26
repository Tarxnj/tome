import assert from "node:assert/strict";
import { createOwnedConversation, SqliteConversationStore } from "@tome/agent";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { SqliteDurableEngine } from "@tome/engine-sqlite";
import { defineTable } from "@tome/tables";
import { Type } from "typebox";

const tickets = defineTable("support.tickets", Type.Object({ title: Type.String(), conversationId: Type.Integer() }));
const db = await openNodeSqliteDatabase(":memory:");
const store = await SqliteConversationStore.open(db);
const engine = await SqliteDurableEngine.open(db, { pollIntervalMs: 10 });
engine.register({
	workflows: [
		{
			name: "support.review",
			async run(wf) {
				await wf.waitForSignal("resolution", [{ signal: "resolved", key: "ticket" }]);
				return "resolved";
			},
		},
	],
	activities: {},
});
try {
	const { id, sequence } = await store.transaction(async (tx) => {
		await engine.startRunInTransaction(tx, { runId: "review-42", workflow: "support.review", input: null });
		const chat = await createOwnedConversation(engine, tx, { ownerRunId: "review-42", idempotencyKey: "chat-42" });
		await tickets.put(tx.store, "42", { title: "Invoice question", conversationId: chat.id });
		await tx.store.appendEntries(chat.id, [{ kind: "support.opened", data: { ticket: "42" } }]);
		return { id: chat.id, sequence: tx.sequence };
	});
	const [ticket] = await tickets.list(store);
	const transcript = await store.scanEntries({ conversationId: id }, 10);
	assert.equal(ticket?.sequence, sequence);
	assert.equal(transcript.items[0]?.seq, sequence);
	assert.equal((await store.listOwnedConversations("review-42")).items[0]?.id, id);
	await engine.sendSignal({ runId: "review-42", signal: "resolved", key: "ticket", payload: null });
	assert.equal((await engine.waitForRun("review-42", AbortSignal.timeout(5000))).status, "completed");
	assert.equal((await store.getConversation(id))?.ownerRunId, "review-42");
	console.log("Committed ticket, transcript and supervisor together at sequence", sequence);
} finally {
	await engine.close();
	await store.close();
	await db.close();
}
