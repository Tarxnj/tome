# Run an agent in a native mobile app

A React Native app can own its conversation history and work queue on the device. The app supplies [Expo SQLite](https://docs.expo.dev/versions/latest/sdk/sqlite/), the model registry, credentials and tools. The adapter is experimental. A phone connected to a server over HTTP needs no local database.

## Open one runtime per database

Install `expo-sqlite` in the app and use the same tome release for `@tome/agent`, `@tome/ai`, `@tome/spine`, `@tome/core` and `@tome/engine-sqlite`. Use a dedicated connection. Do all database access through the adapter so an unrelated query cannot enter a transaction while its callback awaits.

```js
import { openDatabaseAsync } from "expo-sqlite";
import { openExpoSqliteDatabase } from "@tome/spine/sqlite/expo";
import { openObservedSqliteDatabase } from "@tome/spine/sqlite";
import { documentLifecycle } from "@tome/agent/documents";
import { createRuntime, SqliteConversationStore } from "@tome/agent";
import { SqliteDurableEngine } from "@tome/engine-sqlite";

export async function openAgent(models) {
	const connection = await openDatabaseAsync("agent.db", { useNewConnection: true });
	const raw = await openExpoSqliteDatabase(connection);
	let db, store, engine;
	try {
		db = await openObservedSqliteDatabase(raw);
		store = await SqliteConversationStore.open(db, { ownsDb: false });
		engine = await SqliteDurableEngine.open(db, {
			ownsDb: false,
			terminalParticipants: [documentLifecycle(store)],
		});
		const runtime = createRuntime({ models, store, engine, ownsEngine: true, ownsStore: true });
		return {
			runtime,
			async close() {
				try {
					await runtime.close();
				} finally {
					await db.close();
				}
			},
		};
	} catch (error) {
		await engine?.close().catch(() => {});
		await store?.close().catch(() => {});
		await (db ?? raw).close();
		throw error;
	}
}
```

Pass a configured model registry to `openAgent`. Keep the handle for the app’s lifetime and call `close()` at shutdown when possible. Save the ID returned by `runtime.createConversation()`. On restart, register the same models and extensions, then call `runtime.openConversation(id)` on the new runtime. A suspended tool waiting for a signal still needs that signal. Start with the [durable SQLite example](../examples/durable-sqlite-agent.ts) for the call sequence.

## Host requirements and limits

- Use a host with secure `crypto.randomUUID()`, `structuredClone`, `Promise.withResolvers`, text encoders and the abort APIs your tools use. Supply missing APIs before importing tome. Some Metro configurations need `@babel/plugin-transform-export-namespace-from` for dependencies. Use explicit cleanup scopes on hosts without Node async context.
- The adapter enables WAL, full synchronous writes and foreign keys. It serializes access, uses read transactions for snapshots and rejects bigint parameters outside JavaScript’s safe integer range. Store larger identifiers as text. Use a file name for persistence.
- Await each call on the transaction handle. If a statement fails, the adapter checks `isInTransactionAsync()` before another statement can run. A custom connection without that method aborts on a statement error, even when the callback catches it. Close and reopen the database if rollback fails.
- Phone suspension pauses execution. Reopening committed work cannot guarantee a tool’s external effects ran exactly once. Use idempotency keys for remote writes. A remote model still needs connectivity. Keep long-running unattended work on a host that can stay awake.

## Verify a device build

Run `npm run test:framework -- test/mobile-sqlite.test.ts` to check the [connection contract](../test/mobile-sqlite.test.ts) and a parked conversation reopened against a real SQLite file through a Node test bridge. That test does not run the Expo native module. On each target phone, run the same approval flow, terminate the app while waiting, reopen it, send the signal once and verify a single result. Check storage isolation, permission prompts and provider streaming separately.
