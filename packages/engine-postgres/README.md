# `@tome/engine-postgres`

Multi-host PostgreSQL durable execution engine (`PostgresDurableEngine`) and conversation store (`PostgresConversationStore`) for tome agents and workflows.

The store uses the same `@tome/agent/store/records` queue, entry and usage helpers as the local stores. Its engine uses `@tome/core/engine` to select a registered workflow version and decode terminal outcomes. The driver still owns SQL binding, locks and notifications.

Call `await postgresEngineFactory.create({ db })` with an existing database adapter to get a `PostgresDurableEngine`. Pass that engine to the runtime. The [engine guide](../../docs/engines.md) explains when to supply a conversation store as well.

## Features

- Driver-agnostic `PostgresDatabase` adapter with built-in helpers for `pg` (`fromPgPool`), `postgres.js` (`fromPostgresJs`), and `@electric-sql/pglite` (`fromPglite`).
- Multi-host worker claiming via PostgreSQL `FOR UPDATE SKIP LOCKED` leases with epoch fencing and automatic lease renewal/reclamation.
- Cross-host wakeups via PostgreSQL `LISTEN` / `NOTIFY` with polling fallback.
- Native durable cron and interval schedules with `skip`, `allow`, and `cancel_previous` overlap policies.
- Full `ConversationStore` implementation (`@tome/engine-postgres/store`) including durable batched streaming progress checkpoints.

## Reading conversation history

Use `getEntry` for a known entry and `scanEntries` for a page. The store restricts reads to the requested IDs and follows each ancestor only up to the inherited fork boundary. It fetches at most one extra row to check for another page and decodes only the entries it returns. Always reuse the same order with a continuation cursor. A malformed entry still fails a read that includes it.

## Waiting and shutdown

Each `waitForRun()` caller receives its own result. Aborting one wait leaves other callers and the run intact. Closing the engine rejects outstanding and new waits. Keep the run ID to resume observation on another engine connected to the same database. Use `cancelRun()` to request cancellation. When the worker observes cancellation during a retry lookup, it skips the pending handler. Running handlers still need to honor their abort signal.

A failed retry lookup or failed step journal or retry-state insert interrupts the worker attempt. A workflow fallback cannot replace that failed operation. After lease expiry another attempt can resume from the journal. External effects can repeat if the worker did the work but could not record it. Use an idempotency key for those operations. [Recovery tests](test/postgres-engine-and-store.test.ts)

A worker claim increments the run’s lease epoch. Once a worker has claimed the run, even its first signal wait can require cancellation cleanup. Repeated cancellation keeps that work eligible to replay after a restart. A worker must be running with the workflow registered to finish cleanup.

Use finite values for `leaseMs`, `pollIntervalMs` and `concurrency`. A worker can reclaim an expired lease until the restart limit is reached. An operator retry resets that count. The default retry also clears earlier child waits so a retried parent can see a child's new outcome. Pass at least one run ID to `waitForAnyChild`.

Queued input decisions lock the matching rows in ID order. If one client aborts an input while another withdraws the queue, the second client waits for the first transaction and withdraws only inputs that remain queued.

Pass `onError` when you open the engine to record failed peer notifications, lease renewals, and listener cleanup. If a notification fails after a commit, polling still finds the saved work. Check the run or schedule by ID before you submit it again.

## Share application writes

```ts
import { documentLifecycle } from "@tome/agent";
import { fromPgPool, PostgresConversationStore, PostgresDurableEngine } from "@tome/engine-postgres";

const db = fromPgPool(pool);
const store = await PostgresConversationStore.open(db);
const engine = await PostgresDurableEngine.open(db, {
	terminalParticipants: [documentLifecycle(store)],
});
```

Open both components over the same adapter in each process. Register the workflow before admitting it. Use `store.transaction(async tx => ...)` with `tx.documents`, `tx.store` and `engine.startRunInTransaction(tx, options)`. Their writes commit together. A new workflow becomes runnable after the commit. The same adapter can atomically attach turns to a live owner. Table helpers use the document store. The bound transaction expires at the end of the callback.

Inside a step, call `ctx.commit` and await `store.joinTransaction(step)` to get a bound conversation transaction. Returning from the commit records the value in the step journal. A lost lease or a thrown callback rolls back the writes. Keep these transactions short. Sequence allocation serializes application writes. Retry the entire operation after a database deadlock using stable identifiers.

Store schema version 4 adds document history and task lifecycle tables. Back up the database before upgrading. Configure the lifecycle participant on every process that starts, claims, requeues or settles tasks. Session and conversation documents work without that participant. A read transaction uses a repeatable read snapshot for the revision and its data. Observe changes from other processes by polling.

[Transaction tests](test/transactions.test.ts) · [Shared workflow admission](../../docs/atomic-workflow-admission.md)

## Schedule IDs

Separate clients can create the same schedule concurrently. Both receive the definition that won the insert. Use `updateSchedule` to change it. Invalid overlap policies, misfire policies and run limits raise a `RangeError` before a write. [Scheduling guide](../../docs/engines.md)

## Test a PostgreSQL server

The engine tests use an embedded database by default. The [concurrency tests](test/postgres-engine-and-store.test.ts) need separate PostgreSQL connections. They check the queue race and a child finishing while its parent enters a wait. To exercise real connections, leases and notifications, provide an empty test database and a role allowed to create schemas. Run this from the repository root with the usual PostgreSQL connection settings. Each test drops its own randomly named schema on exit.

```sh
driver=$(mktemp -d)
npm install --prefix "$driver" pg
NODE_PATH="$driver/node_modules" PGDATABASE=tome_test TOME_TEST_POSTGRES=1 npm run test:framework -- packages/engine-postgres/test/postgres-engine-and-store.test.ts
```

## Pooled connections

`fromPgPool` uses a dedicated connection for a subscription. A failed subscribe or unsubscribe discards the connection. A disconnect after a successful subscription triggers reconnection. Close the subscription to stop retries. See the [pool lifecycle tests](test/postgres-transactions.test.ts).

A transaction can commit before releasing its connection fails. In that case the adapter reports the release error and leaves the commit intact. Check the recorded outcome before repeating a write.
