# Start a workflow with application writes

Use `startRunInTransaction(tx, options)` on the SQLite, PostgreSQL or in-process engine to commit a custom workflow with application state and documents.
Await every operation inside `store.transaction()`. The admission result becomes final when the outer transaction resolves.

```ts
import { Type } from "typebox";
import { defineDocument, documentLifecycle, SqliteConversationStore } from "@tome/agent";
import { openNodeSqliteDatabase } from "@tome/core/sqlite/node";
import { SqliteDurableEngine } from "@tome/engine-sqlite";

const request = defineDocument({
	name: "request",
	scope: "task",
	schema: Type.Object({ orderId: Type.String() }),
	initial: () => ({ orderId: "" }),
});
const db = await openNodeSqliteDatabase("orders.sqlite");
const store = await SqliteConversationStore.open(db);
const engine = await SqliteDurableEngine.open(db, {
	terminalParticipants: [documentLifecycle(store)],
});
engine.register({
	workflows: [
		{
			name: "process-order",
			async run(wf, input) {
				return wf.step("process", "process", input);
			},
		},
	],
	activities: {
		async process(input) {
			return input;
		},
	},
});
try {
	await db.exec("CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY)");

	const admitted = await store.transaction(async (tx) => {
		const admission = await engine.startRunInTransaction(tx, {
			runId: "order:42",
			workflow: "process-order",
			input: { orderId: "42" },
		});
		if (!admission.created) return admission;
		await tx.sql.run("INSERT INTO orders VALUES (?)", "42");
		const handle = await tx.documents.acquire(request, { runId: admission.runId });
		await tx.documents.write(handle, { orderId: "42" });
		return admission;
	});
	console.log(await engine.waitForRun(admitted.runId));
} finally {
	await engine.close();
	await store.close();
	await db.close();
}
```

If the callback or admission hook fails, the transaction rolls back the run, task scope, documents, and host writes.
An admission hook failure also rejects the outer transaction when the callback catches that failure.
The engine dispatches the workflow after commit. The example waits for its outcome and closes its components. Put network calls and other external effects in activities.

Use the same underlying `SqliteDatabase` connection for the store and engine. Observation wrappers preserve its identity.
Separate connections to one file are different transaction owners.
Store and engine table prefixes can differ. Admission writes to the selected engine's configured prefix.
Transaction handles expire after the callback's transaction finishes.

For PostgreSQL, supply [the same adapter](../packages/engine-postgres/README.md#share-application-writes) to the store and engine. Use the bound conversation and document APIs. A second pool wrapper does not join that transaction. If the callback fails, the database discards its writes and the worker receives no start notification.

For memory storage, construct `MemoryConversationStore` and `InProcessEngine` with `documentLifecycle(store)` and use the same callback.
Use `tx.store` and `tx.documents` for application writes. Memory transactions do not expose `tx.sql`.
If another start claims a new run ID before the memory transaction commits, the transaction rejects and discards its writes. Retry the whole transaction.

Ordinary engines still need only the `DurableEngine` methods. `TransactionalDurableEngine` in `@tome/core/engine` describes this optional native capability.

## Commit application writes with a workflow step

Use `ctx.commit(async (tx) => ...)` inside an activity to commit application SQLite mutations and the step's durable journal entry in one transaction. If the process crashes before commit, SQLite rolls back both writes and recovery runs the step once. If the process crashes after commit, the journal row is already present and replay returns the committed value without running the activity again.

```ts
const activities = {
	async charge(input: { readonly orderId: string; readonly amount: number }, ctx: ActivityContext) {
		return ctx.commit!(async (tx) => {
			if (tx.kind !== "sqlite") throw new Error("Expected a SQLite step transaction");
			await tx.sql.run("UPDATE ledger SET balance = balance - ? WHERE order_id = ?", input.amount, input.orderId);
			return { charged: input.amount };
		});
	},
};
```

To update conversation state, documents, or admit a follow-up workflow inside the same step commit, join the conversation store with `store.joinTransaction(tx)`. Pass the returned handle to `joined.store`, `joined.documents`, or `engine.startRunInTransaction(joined, ...)`. `PostgresConversationStore` with `PostgresDurableEngine`, `SqliteConversationStore` (with `SqliteDurableEngine`) and `MemoryConversationStore` (with `InProcessEngine` or `ReplayTestEngine`) support `joinTransaction(tx)`.

`ctx.commit()` checks lease ownership before committing in SQLite and PostgreSQL, so a stale worker rolls back its application writes when another worker has reclaimed the run. Once `ctx.commit()` commits, the committed result becomes the step's replay-deterministic return value. Do not place external network calls inside the `ctx.commit()` callback.
