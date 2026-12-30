# `@tome/engine-postgres`

Multi-host PostgreSQL durable execution engine (`PostgresDurableEngine`) and conversation store (`PostgresConversationStore`) for tome agents and workflows.

The store uses the same `@tome/agent/store/records` queue, entry and usage helpers as the local stores. Its engine uses `@tome/core/engine` to select a registered workflow version and decode terminal outcomes. The driver still owns SQL binding, locks and notifications.

Call `await postgresEngineFactory.create({ db })` with an existing database adapter to get a `PostgresDurableEngine`. Pass that engine to the runtime. The [engine guide](../../docs/engines.md) explains when to supply a conversation store as well.

## Features

- Driver-agnostic `PostgresDatabase` adapter with built-in helpers for `pg` (`fromPgPool`), `postgres.js` (`fromPostgresJs`), and `@electric-sql/pglite` (`fromPglite`).
- Multi-host worker claiming via PostgreSQL `FOR UPDATE SKIP LOCKED` leases with epoch fencing and automatic lease renewal/reclamation.
- Cross-host wakeups via PostgreSQL `LISTEN` / `NOTIFY` with polling fallback.
- [Cron and interval schedules](../../docs/engines.md#native-cron-schedules-and-phase-checkpoint-tasks) with `skip`, `allow`, and `cancel_previous` overlap policies. Admission, predecessor cancellation and the run count commit together. Only the committed attempt can notify a waiting caller of cancellation. [Schedule tests](test/schedule-policies.test.ts)
- Full `ConversationStore` implementation (`@tome/engine-postgres/store`) including durable batched streaming progress checkpoints.

A worker allows five interruption recoveries per run by default. Set `maxReclaims` to a non-negative safe integer or `Infinity` for unlimited recovery. Invalid values fail at setup.

## Upgrade a workflow

The idle timer and row locks use the same worker filters. A worker skips queues and schedules for versions it cannot run. A suspended run can migrate when only its new definition is installed. Keeping both definitions leaves its original wait intact. [Worker tests](test/worker-deadlines.test.ts)

Register active versions side by side, use a recorded `wf.version()` gate or migrate the saved history. `migrateRun()` locks a queued or suspended run and validates its journal before calling your synchronous migration. The transaction updates the version, input, journal and pending signals together. [Workflow upgrades](../../docs/operations.md#upgrade-in-flight-workflows)

If an automatic migration throws or returns invalid data, the run fails with `WORKFLOW_MIGRATION_FAILED`. If the database or driver fails, the worker reports the error through `onError` and stops the attempt. After lease expiry, recovery uses the stored version. It repeats the migration only if the upgrade did not commit. [Worker recovery tests](test/worker-recovery.test.ts)

## Reading conversation history

Use `getEntry` for a known entry and `scanEntries` for a page. The store restricts reads to the requested IDs and follows each ancestor only up to the inherited fork boundary. It rejects a missing, unrelated or unreachable boundary before returning inherited entries or copying documents and state. It fetches at most one extra row to check for another page and decodes only the entries it returns. Always reuse the same order with a continuation cursor. A malformed entry still fails a read that includes it.

## Retry conversation writes

When you provide an idempotency key, the store commits the result with the change. This applies to conversation creation and forks, appends, state updates, usage, message delivery at a run boundary and settlement. If PostgreSQL skips a required receipt, a task document owner change or a state or usage write, the transaction rolls back without notifying subscribers. Retry with the same key after storage recovers. The [receipt tests](test/idempotency-receipts.test.ts) also cover two clients using one key.

A [required memo write](test/memo-receipts.test.ts) must also return a stored row. If a database trigger skips the insert or update, earlier changes in the same transaction roll back. With `ifAbsent`, an existing memo still wins.

## Prune expired memos and retry keys

Call `store.pruneMaintenanceData({ maxAgeMs })` when all conversations in the store are idle. The default age is seven days. Choose an age that covers your application's retry window. The store keeps conversation creation and fork keys.

If any conversation has an active run, even one waiting for a signal, the call returns zero deletions. Memos can belong to nested tools and lack a separate run ID. Pruning them during recovery could repeat an unsafe tool call. Try again after the runs settle.

## Waiting and shutdown

Each `waitForRun()` caller receives its own result. Aborting one wait leaves other callers and the run intact. Closing the engine rejects outstanding and new waits. Keep the run ID to resume observation on another engine connected to the same database. Use `cancelRun()` to request cancellation. When the worker observes cancellation during a retry lookup, it skips the pending handler. Running handlers still need to honor their abort signal.

A failed retry lookup or a failed write to the step journal, signal checkpoint, retry state or suspension record interrupts the worker attempt. A workflow fallback cannot replace that failed operation. After lease expiry another attempt can resume from the journal. External effects can repeat if the worker did the work but could not record it. Use an idempotency key for those operations. [Recovery tests](test/postgres-engine-and-store.test.ts)

If your `ctx.commit` callback throws, its writes roll back and the activity can handle the error. If the driver reports a failure after PostgreSQL commits, the worker stops the attempt. Recovery reads the saved result and skips the activity. [Worker recovery tests](test/worker-recovery.test.ts)

A worker claim increments the run’s lease epoch. Progress writes and releases require the same worker ID and epoch. Only one renewal per attempt can run at a time. The engine waits for that renewal before shutting down. If a peer requeues a run, the original worker waits for its local attempt to finish before claiming that run again. [Ownership tests](test/lease-scope.test.ts)

Once a worker has claimed the run, even its first signal wait can require cancellation cleanup. Repeated cancellation keeps that work eligible to replay after a restart. A worker must have the workflow registered to finish its cleanup. A protected cleanup wait can suspend across a restart. Closing the worker aborts the workflow signal, including during cleanup. Let the replacement worker resume the run.

Cancelling an unclaimed run skips its workflow. If an owner is already cancelling its children, a newly attached run goes straight to `completing` with a saved cancellation. A worker can finish its terminal hooks without claiming the run. By default, a parent waits in `completing` until its owned children settle. A parent with `supervision: "manual"` requests cancellation of remaining owned children and can finish before their cleanup ends.

With either policy, the worker saves the workflow outcome before it calls terminal participants. If a participant fails, a worker retries the saved outcome without running the workflow body again. Configure the same participants on every worker. [Cancellation and restart tests](test/worker-recovery.test.ts)

Use finite values for `leaseMs`, `pollIntervalMs` and `concurrency`. A worker can reclaim an expired lease until the restart limit is reached. Recovery preserves a previously requested cancellation and its reason at that limit. With terminal participants, `recover()` saves a `RESTART_LIMIT` outcome for a worker to settle. One failed participant cannot roll back recovery of other expired runs. Even `recover({ forceReclaimAll: true })` skips executions still active on the calling engine. An operator retry resets that count. The default retry also clears earlier child waits so a retried parent can see a child's new outcome. Pass at least one run ID to `waitForAnyChild`.

When retrying `store.consumeSignal`, pass the same consumer key and targets. Concurrent retries return the same delivery and leave later signals available to other consumers. Signal and progress addresses, state namespaces and usage keys must be non-empty Unicode text without NUL. [Store boundary tests](test/transaction-boundaries.test.ts)

`store.saveSignal` and `engine.sendSignal` return `"duplicate"` only when a matching signal receipt exists. The engine commits the receipt and any required wakeup together. If either write fails, retry with the same run ID, signal name and key after storage recovers. A duplicate preserves the first payload, including after consumption. When a [signal wait](test/parallel-waits.test.ts) finds a buffered answer stamped at or after its deadline, it leaves that answer for a later wait. A default retry of a failed run preserves recorded signal timeouts. Use `requeueFailedRun(runId, { resetJournal: true })` for a full replay. [Signal acceptance tests](test/signal-acceptance.test.ts)

Queued input decisions lock the matching rows in ID order. If one client aborts an input while another withdraws the queue, the second client waits for the first transaction and withdraws only inputs that remain queued.

Creating, resuming or updating an active [schedule](test/schedule-policies.test.ts) wakes listening workers after the change commits. Channel names are case sensitive. Use the same `notifyChannel` on every worker. Pass `onError` when you open the engine to record failed peer notifications, lease renewals and errors returned by a listener’s cleanup function. The pool adapter handles a failed `UNLISTEN` by discarding the connection. That error stays with the pool. If a notification fails after a commit, polling still finds the saved work. Check the run or schedule by ID before you submit it again.

## Waiting for a child

An activity that starts a child should await its result, cancel it or hand it off. The worker cleans up unclaimed children before the step commits. A [retry](../../docs/runtime-contract.md#child-waits-and-ownership) can reattach using the same key. The [child launcher](src/child-runs.ts) checks the parent lease before admitting or cancelling work.

With `concurrency: 1`, a blocked parent can lend its slot to a child for execution or cancellation cleanup. The [claim query](src/run-claim.ts) follows the child's waits and its unfinished owned work during drain. Detached siblings do not borrow that slot during drain. [Child admission tests](test/child-admission.test.ts)

A workflow can catch an unknown child ID or a `WaitCycleError`. If PostgreSQL cannot register a child wait, the worker interrupts the attempt. Recovery retries the wait even if the workflow caught the database error and returned a fallback. [Recovery tests](test/child-admission.test.ts)

After `waitForChild` registers a wait, a child’s settlement saves its outcome for replay and wakes the waiting workflow in the same transaction. A retry of the child preserves that first outcome. With `waitForAnyChild`, the transaction also records the winning ID and removes the other candidates from that wait. They can continue running independently while the observer is offline. [Worker recovery tests](test/worker-recovery.test.ts)

With a pool that allows idle connections to exit, a waiting caller keeps the polling timer alive. Close the engine and release your database resources when the last caller is done.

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

Open both components over the same adapter in each process. Register the workflow before admitting a new run. Retrying a committed run ID returns `created: false` even before registration. Use `store.transaction(async tx => ...)` with `tx.documents`, `tx.store` and `engine.startRunInTransaction(tx, options)`. Their writes commit together. A new workflow becomes runnable after the commit. The same adapter can atomically attach turns to a live owner. Table helpers use the document store. The bound transaction expires at the end of the callback.

Inside a step, call `ctx.commit` and await `store.joinTransaction(step)` to get a bound conversation transaction. Returning from the commit records the value in the step journal. A lost lease or a thrown callback rolls back the writes. Keep these transactions short. Standalone writes and explicit transactions lock the store's sequence counter before other rows. Use `tx.store` for every store write inside the callback. A separate writer on the same store waits until the transaction ends. Retry the entire operation after a database deadlock using stable identifiers.

Back up the database before upgrading. Store schema version 5 builds an index on document scope, collection name and key. Allow time for the index build on large collections. It leaves existing records intact. A page of active documents uses one repeatable read even when the reader must skip retired keys.

Store schema version 4 adds document history and task lifecycle tables. Configure the lifecycle participant on every process that starts, claims, requeues or settles tasks. Session and conversation documents work without that participant. A read transaction uses a repeatable read snapshot for the revision and its data. Observe changes from other processes by polling.

If your adapter retries the transaction callback, each attempt gets a new scope. The store runs rollback handlers for the discarded attempt before starting the next one. Only the committed attempt publishes its changes. Keep external effects outside the callback.

[Transaction tests](test/transactions.test.ts) · [Shared workflow admission](../../docs/atomic-workflow-admission.md)

## Upgrade the engine schema

Engine schema version 4 adds [run sessions](../../docs/engines.md#cancel-temporary-work-after-a-restart). A caller can replace its temporary jobs without cancelling other hosts’ work. Existing jobs keep their original lifetimes.

Engine schema version 3 stores workflow versions, schedule versions, run counts and run limits as `BIGINT`. The engine returns JavaScript numbers. Use positive safe integers for `version` and `maxRuns`.

Back up the database and stop older workers before upgrading. When upgrading from before version 3, the first `PostgresDurableEngine.open()` rewrites the runs and schedules tables under exclusive locks. Allow time for this on large databases. Older engines cannot reopen the upgraded schema. [Upgrade and restart tests](test/engine-schema.test.ts)

For a custom schema, give `applyPostgresMigrations` a list of strictly increasing positive versions up to 2,147,483,647. Gaps are allowed. The adapter captures the statements before waiting for a connection and uses the same lock for different capitalizations of an unquoted table name. It reads the version back after each step. A missing or altered version rolls back the transaction, including the schema changes.

## Schedule IDs

Separate clients can create the same schedule concurrently. Both receive the definition that won the insert. Use `updateSchedule` to change it. Invalid overlap policies, misfire policies and run limits raise a `RangeError` before a write. [Scheduling guide](../../docs/engines.md)

## Test a PostgreSQL server

The engine tests use an embedded database by default. Run [`npm run test:postgres`](../../docs/install.md#memory-and-recovery-tests) from the repository root for worker recovery, cancellation, child admission, replay and transaction tests against a disposable cluster. The [concurrency tests](test/postgres-engine-and-store.test.ts) need separate PostgreSQL connections. They check the queue race and a child finishing while its parent enters a wait. To exercise real connections, leases and notifications, provide an empty test database and a role allowed to create schemas. Run this from the repository root with the usual PostgreSQL connection settings. Each test drops its own randomly named schema on exit.

```sh
driver=$(mktemp -d)
npm install --prefix "$driver" pg
NODE_PATH="$driver/node_modules" PGDATABASE=tome_test TOME_TEST_POSTGRES=1 npm run test:framework -- packages/engine-postgres/test/postgres-engine-and-store.test.ts
```

## Pooled connections

`fromPgPool` uses a dedicated connection for a subscription. A failed subscribe or unsubscribe discards the connection. A disconnect after a successful subscription triggers reconnection. Close the subscription to stop retries. Repeated calls to the same unsubscribe function wait for the same cleanup. See the [pool lifecycle tests](test/postgres-transactions.test.ts).

A notification callback can throw or return a rejected promise. Pass `onListenerError` to `fromPgPool` to record that failure. The connection keeps serving new notifications. An empty payload after a reconnect tells the listener to check the database for missed work. [Listener tests](test/postgres-listener.test.ts)

A transaction can commit before releasing its connection fails. In that case the adapter reports the release error and leaves the commit intact. Check the recorded outcome before repeating a write.

## Observe outstanding runs

`engine.taskTreeSource(rootRunId)` follows a run, its owned descendants and their outcomes. It returns a missing root before admission or after removal. Detached branches appear as links. For a live view use [`watchTaskTree`](../agent/docs/observation.md#task-trees).

`engine.taskGraphSource()` reads unfinished rows and child waits in a repeatable-read transaction. An observer checks row versions to detect changes across workers. Its cursor belongs to that observation source. Acquire a new snapshot after reconnecting. The [active task guide](../agent/docs/observation.md#all-active-tasks) covers the information available to a caller.
