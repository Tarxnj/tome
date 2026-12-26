# @tome/tables

Store typed application rows alongside conversations in tome. A support app can record a ticket, write the first transcript entry and admit its supervising task in one transaction. A failed transaction rolls back all three.

```ts
import { MemoryConversationStore } from "@tome/agent/store";
import { defineTable } from "@tome/tables";
import { Type } from "typebox";

const tickets = defineTable(
	"support.tickets",
	Type.Object({
		title: Type.String(),
		conversationId: Type.Integer(),
	}),
);
const store = new MemoryConversationStore();
try {
	await store.transaction(async (tx) => {
		const chat = await tx.store.createConversation();
		await tickets.put(tx.store, "42", { title: "Invoice question", conversationId: chat.id });
		await tx.store.appendEntries(chat.id, [{ kind: "support.opened", data: { ticket: "42" } }]);
	});
	console.log(await tickets.get(store, "42"));
} finally {
	await store.close();
}
```

Choose a stable, application-qualified table name without surrounding whitespace. Use nonempty Unicode text without NUL for names and keys. The schema validates JSON on writes and reads. `get` returns the value or `undefined`. `list` returns current rows in ascending Unicode code point order by key, with each row’s commit sequence. `delete` returns whether a live row existed. Use `tx.store` for every operation that belongs in the same commit. Use `store.observationSource(read => tickets.list(read))` to build a committed view on stores that support observation.

Memory, SQLite and PostgreSQL conversation stores supply the document operations used by tables. Browser SQLite uses the same representation. A complete SQLite backup includes rows, task history, transcript entries and their original identifiers. Use `backupNodeSqliteDatabase` from `@tome/spine/sqlite/node` or `tome-store backup` on a Node host. The transcript JSON/JSONL export has a narrower scope.

[Task ownership and application tables](../../docs/task-owned-conversations.md) · [Runnable support ticket example](../../examples/task-owned-conversation.ts) · [API reference](../../docs/api/tables/index.md)
