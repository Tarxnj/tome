# `@tome/engine-sqlite`

`@tome/engine-sqlite` implements `DurableEngine` from `@tome/core/engine` on top of `@tome/kit/sqlite`. It runs deterministic workflows with crash recovery, durable timers, signals, child workflows, concurrency keys, worker leases, and activity retries inside a single SQLite database. Its production dependencies do not include `@tome/agent` or model SDKs.

Use the [agent guide](../../docs/building-an-agent.md) to pair it with an installed agent runtime. The [runtime contract](../../docs/runtime-contract.md) defines persistent starts, atomic admission, child ownership, and shutdown.

## Install and choose an entry

Use a tome workspace or local release tarballs with Node.js `>=22.19.0 <26 || >=26.15.1`. This package depends on `@tome/core` and `@tome/kit` and has no optional npm dependencies. The root entry accepts a `SqliteDatabase` supplied by the host and does not open a Node database itself. `/node` uses `node:sqlite` and owns the database it opens.

| Entry point                | Use                                                                                                                                       |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `@tome/engine-sqlite`      | `SqliteDurableEngine.open(database, options)`, run and history types, and engine error classes.                                           |
| `@tome/engine-sqlite/node` | `openNodeSqliteEngine(path, options)` opens a standalone database. `sqliteEngineFactory.create` accepts a path or an existing connection. |

Standalone workflows can use the engine directly:

```ts
import type { WorkflowDefinition } from "@tome/core/engine";
import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";

const activities = { double: async (input: number) => input * 2 };
const workflow: WorkflowDefinition<number, number, typeof activities> = {
	name: "double",
	async run(context, input) {
		return context.step("double", "double", input);
	},
};
const engine = await openNodeSqliteEngine("./jobs.sqlite");
engine.register({ workflows: [workflow], activities });
try {
	await engine.startRun({ runId: "double-21", workflow: workflow.name, input: 21 });
	console.log(await engine.waitForRun("double-21")); // { status: "completed", value: 42 }
} finally {
	await engine.close();
}
```

## Capabilities

- **[Cron and interval schedules](../../docs/engines.md#native-cron-schedules-and-phase-checkpoint-tasks).** Each start, any cancellation of an earlier run and the updated run count share one SQLite transaction. If the schedule row cannot be updated, the start rolls back. When the adapter retries, only the committed attempt can notify a waiting caller of cancellation. [Recovery tests](test/schedule-receipts.test.ts) cover manual and automatic updates, run limits and skipped occurrences.
- **Replay journal.** Persists `now`, `uuid`, `step`, `sleepUntil`, `waitForSignal`, `startChild`, `waitForChild`, `waitForAnyChild`, and `version` results in `tome_engine_journal` so resumed runs skip completed steps.
- **Atomic step commits.** Activities can call `ctx.commit(async (tx) => ...)` to commit application SQLite mutations, store writes via `store.joinTransaction(tx)`, and the step journal row in one fenced SQLite transaction.
- **Checkpoint warnings.** In a read transaction, `readCheckpointWarning(sql, runId, prefix)` returns the matching step range for a [possible loop](../../docs/durable-workflows.md#check-for-a-possible-loop). The default prefix is `tome_engine_`. A running task must have four consecutive matching phase results. Inspection skips cancelled work and results larger than 64 KiB each. [Restart tests](test/checkpoint-warning.test.ts)
- **[Workflow upgrades](../../docs/operations.md#upgrade-in-flight-workflows).** Register multiple versions of one workflow name to drain in-flight runs alongside new ones, attach `migrate()` to a newer `WorkflowDefinition` or call `migrateRun()` for atomic state migration, or patch in place with `wf.version()`. Rolling-deploy workers skip runs created by newer versions instead of failing them.
- **Signals and timers.** Stores signals idempotently by `(run_id, signal, key)` with `consumed_by` tracking, validates payloads against `WorkflowDefinition.signals` (throwing `SignalValidationError` on invalid input), and wakes suspended runs on signal delivery or `wake_at` deadlines.
- **Host alarms for serverless workers.** Pass `hostTimers: false` and `onWake` (such as `createDurableObjectAlarmScheduler(ctx.storage)` on Cloudflare Durable Objects), then call `engine.drive()` in request and alarm handlers to drain runnable work and schedule the next wakeup via `nextWake()`. Pausing, resuming, editing or deleting a schedule refreshes the host alarm. An idle scan checks for due work without opening a write transaction. A failed alarm read or write rejects an explicit `drive()`. Background notification failures reach `onError`. Retry the drive after storage recovers.
- **Child workflows.** Supports `startChild`, `waitForChild`, and `parentClosePolicy` (`"cancel"` or `"abandon"`).
- **Concurrency keys.** Serializes unrelated runs and sibling branches that share a `concurrencyKey`, including suspended runs and runs queued for replay. Ancestors and descendants can reenter the same key at any depth. Distinct keys run in parallel up to `concurrency`.
- **Worker leases, fencing, crash recovery, and poison-pill protection.** Claims runs atomically with `leaseMs` expiration, renews leases on heartbeats, fences every in-pass journal, signal, retry-attempt, and child-creation write on `(status = 'running', lease_owner, lease_epoch)`, reclaims expired leases on another worker after `SIGKILL`, and fails crash-looping runs with code `RESTART_LIMIT` once reclaims exceed `maxReclaims` (default `5`).
- **Split API and worker mode.** Pass `worker: false` on API servers to submit runs, send signals, and await outcomes without claiming workflow execution slots.
- **Operator tools.** Inspect runs with `listRuns`, `getRunRecord`, and `getRunHistory`, requeue failed runs with `requeueFailedRun`, reclaim leases with `recover`, and delete old settled rows with `purgeSettledRuns`.

## Usage

`SqliteConversationStore` uses the `tome_` table prefix and `SqliteDurableEngine` uses the `tome_engine_` prefix. Both can share one SQLite file or one `NodeSqliteDatabase` handle.

```ts
import { createRuntime, SqliteConversationStore } from "@tome/agent";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import { SqliteDurableEngine } from "@tome/engine-sqlite";

const db = await openNodeSqliteDatabase("./tome.sqlite");
const store = await SqliteConversationStore.open(db);
const engine = await SqliteDurableEngine.open(db, {
	leaseMs: 30_000,
	pollIntervalMs: 200,
	concurrency: 16,
	ownsDb: false,
});

const runtime = createRuntime({ models, store, engine, ownsStore: false, ownsEngine: true });
try {
	// Run registered agents and workflows here.
} finally {
	await runtime.close();
	await store.close();
	await db.close();
}
```

This composition excerpt assumes an application-owned `models` collection. `openNodeSqliteEngine()` owns its database; `SqliteDurableEngine.open(db)` defaults to `ownsDb: false`. Close active runtimes before their engine, store, and shared database.

The engine advertises `durableStartIds` only when its database declares `persistent: true`. The Node adapter detects file backing from SQLite itself; memory and temporary databases do not advertise IDs that survive process restarts. Durable Object SQLite declares persistence. Custom adapters must explicitly declare persistence when their committed data survives reopening in another process.

The optional [`@tome/kit/sqlite/jsonl/node` backend](../kit/docs/sqlite-jsonl.md) also declares persistence and can share one adapter between the engine and store. It supports one local writer and a restricted SQL subset. It cannot use the split-connection worker mode described above. Its guide defines commit, lock, recovery, and memory limits.

When a host already has an open `SqliteDatabase`, pass it to `await sqliteEngineFactory.create({ db })`. The engine borrows that exact connection. The caller closes it after the engine and store finish. With `{ path }` the engine opens and owns the connection. Supply exactly one of `db` and `path`. See the [shared connection example](../../docs/engines.md#use-tomeengine-sqlite).

To open a standalone Node database for the engine alone, import `openNodeSqliteEngine` or `sqliteEngineFactory` from `@tome/engine-sqlite/node`. Pass `synchronous: "FULL"` when you require power-loss fsync durability on every commit (default is `"NORMAL"`). Pass a stable `workerId` with `reclaimOwnLeasesOnOpen: true` when a single worker restarts after `SIGKILL` and needs to reclaim its own leases without waiting `leaseMs`.

```ts
import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";

const engine = await openNodeSqliteEngine("./tome-engine.sqlite", {
	worker: true,
	workerId: "worker-primary",
	reclaimOwnLeasesOnOpen: true,
	concurrency: 8,
	synchronous: "FULL",
});
try {
	console.log(await engine.listRuns());
} finally {
	await engine.close();
}
```

## Configure workers and readers

For work whose original caller goes away on restart, [open a run session](../../docs/engines.md#cancel-temporary-work-after-a-restart) before registering workers. Use the same name at each startup. Ordinary durable runs resume as usual.

Concurrent calls to `drive()` share the worker's active scan. With `hostTimers: false`, aborting the last driver stops new claims. The worker releases a claim if the driver stops during acquisition. Already running activities keep their own cancellation signals. A new request during that scan asks it to check again. If a worker releases a claim after an execution failure, it yields for up to one poll interval, capped at 100 ms. This lets other workers, timers and shutdown requests make progress even if the database keeps failing.

A failed database write can leave a run ready to retry. For example, if SQLite refuses the record that links an activity to a child it is waiting for, the engine reports the error to `onError` and retries with the same child. If the error persists, `drive()` can keep retrying. Use `drive({ signal })` to limit how long the host waits. The durable run remains available to another driver.

The worker rejects non-finite values for `leaseMs`, `pollIntervalMs`, `heartbeatThrottleMs` and `concurrency`. The default worker has `concurrency: 16`, `leaseMs: 30_000`, `pollIntervalMs: 200`, and `maxReclaims: 5`. Use a non-negative safe integer for `maxReclaims`, or explicit `Infinity` to remove the recovery limit. The worker reads the earliest timer, lease expiration and schedule deadline together when planning a wake. A worker considers only schedules it can start with its registered workflows and versions. An observer sees deadlines across all workflows. `prefix` defaults to `tome_engine_`. Use a unique prefix when unrelated engines share a database. `workerId` identifies lease ownership; `reclaimOwnLeasesOnOpen` is appropriate only when a new worker replaces the previous owner of that ID. `onError` receives worker errors.

For a [read-only agent runtime](../agent/docs/observation.md#persistence-and-readers), open both the conversation store and the engine with `mode: "read-only"`. The viewer can observe a pending run while a separate writer handles it.

`worker: false` keeps a writable API connection that can start runs and send signals without executing workflows. It does not make the connection read-only. For a viewer, use `openNodeSqliteEngine(path, { mode: "read-only" })`; `readOnly: true` also selects a physically read-only connection. Conflicting explicit options reject before opening the file. Read-only openers validate an existing current schema without migration, lease recovery, or mutation. An older database needs a writer upgrade first.

Applications that also install `@tome/agent` can call `watchTaskTree(engine, runId)` from that package for committed task state. Stop the watch before closing its engine. Register `terminalParticipants: [documentLifecycle(store)]` when an injected engine must own tome task-document lifecycle, using the same database adapter for the store and engine. The default in-process runtime with a memory store and the browser host supply this integration themselves. Passing an already-open engine to `createRuntime()` does not add it. See [atomic workflow admission](../../docs/atomic-workflow-admission.md) before combining document writes and run creation in one store transaction.

A duplicate run ID returns `created: false`. A refused insert with no saved run raises an error. The engine records a child and its history entry in one transaction and saves a parent outcome before cancelling owned children. If a start hook fails, the enclosing transaction rolls back even when the caller catches the error. This also applies when attaching a child to an owner. Cancelling an unclaimed supervised owner leaves it in `completing` until its children settle. A worker can finish that cancellation without loading the parent workflow. [Lifecycle tests](test/run-lifecycle-admission.test.ts)

Configure the same `terminalParticipants` on every worker that can settle a run. The worker saves the workflow result before calling `beforeTerminal`. If a hook rejects, the worker retries the hook transaction without rerunning the workflow, even after a restart. A manual parent can finish while its children retry cancellation hooks. If an owner is already cancelling its children, a newly attached run goes straight to `completing` with a saved cancellation. A worker can finish its terminal hooks without claiming the run or matching its partition. Calling `cancelRun` directly on an unclaimed childless run still rolls back if its hook rejects. [Settlement tests](test/supervision-recovery.test.ts)

## Operational notes

If SQLite interrupts an automatic migration, the worker reports the error through `onError`. A worker can retry after lease recovery, subject to `maxReclaims`. A migration that throws or returns invalid state fails the run with `WORKFLOW_MIGRATION_FAILED`. [Migration recovery tests](test/claim-recovery.test.ts)

`sendSignal` returns `"duplicate"` only when a matching signal receipt exists. The receipt and any required wakeup commit together. If either write fails, retry with the same run ID, signal name and key after storage recovers. A saved receipt keeps its original payload across reopen and consumption. The worker records the wait result and marks its signal consumed in one transaction. [Signal acceptance tests](test/signal-acceptance.test.ts)

When a child settles, the engine saves its outcome for any registered workflow wait and wakes the waiting run in the same transaction. Retrying the child before the waiting workflow resumes preserves the first outcome. If storage skips the cancellation or requeue of a run, the call rejects and its previous history remains intact. [Transaction tests](test/transaction-failures.test.ts)

Activity children stay attached to their step during retry backoff. Use the same key to resume the child. The worker releases unclaimed work before committing, even when admission finishes late. See [child waits and ownership](../../docs/runtime-contract.md#child-waits-and-ownership).

If the worker observes cancellation or shutdown while reading a step’s retry state, it skips that pending invocation. An activity that already started must still honor its abort signal. A failed read of the journal, retry state or child dependencies interrupts replay even if the workflow catches the error and returns a fallback. The worker can retry from the last committed step. A workflow can still catch a `WaitCycleError` when the dependency check finds a cycle. [Recovery tests](test/journal-read-recovery.test.ts)

- **Concurrent step results.** A saved step wins if its journal row appears while an activity is running. The worker checks the recorded activity before using the result. An activity mismatch fails replay. A saved failure stays a failure even if a late attempt succeeds. [Atomic commit tests](test/atomic-step-commit.test.ts)
- **External effects.** Custom activities may run more than once when a worker stops after an external effect and before journaling its result. Use a durable external idempotency key derived from `(runId, stepKey)`, or return an explicit interrupted outcome when the external result cannot be reconciled. The engine does not provide exactly-once external effects. Built-in unsafe agent tools use a separate started/done memo policy.
- **Durable selection.** This engine implements `wf.waitForAnyChild(key, runIds)`, which journals `{ runId, outcome }` before workflow code observes a winner. The `waitForAnyChild(wf, key, runIds)` helper from `@tome/agent/workflows` also supports older adapters. Existing per-child wait journal rows with keys `${key}:${index}` can seed an upgraded selection only if the current workflow pass has not used them for an explicit wait. Plain promise races over workflow operations are not replay-safe.
- **Owned groups.** `joinChildren()` from `@tome/agent/workflows` cancels and drains an explicitly supplied group on join cancellation, or on a non-completed result under `failFast`. It does not discover other children or join automatically when the parent returns. `parentClosePolicy` controls child behavior at parent closure. Tool waits on run IDs observe independent jobs without cancelling them. See [child ownership](../../docs/runtime-contract.md#child-waits-and-ownership).
- **Activity heartbeat deadline.** `step(..., { heartbeatTimeoutMs })` aborts an attempt if no activity heartbeat arrives before the deadline, then follows the activity retry policy. Every heartbeat resets that deadline; metadata throttling and automatic worker lease renewal are separate. `timeoutMs` remains a total per-attempt limit, and late heartbeats from finished attempts are ignored.
- **Replayed errors.** Activity errors are persisted with `message`, `name`, and `code`, and rethrown on replay as `JournaledStepError` with those fields preserved. Branch on `error.code` or `error.name` rather than `instanceof` custom classes across worker restarts.
- **Requeuing and purging runs.** `requeueFailedRun(runId)` clears failed journal rows, child wait outcomes, `step_attempts`, and resets `reclaim_count` to `0`. It releases the old concurrency reservation while preserving the fencing epoch, so several same-key requeues can be admitted serially after restart. Pass `{ resetJournal: true }` to clear all journal rows and reset consumed signals for a full replay from step zero. `purgeSettledRuns()` retains settled children of unsettled parents and every ancestor needed by a live descendant, including settled intermediate runs and their journals. Those ancestors become eligible for purge once their descendant work settles.
- **Schema upgrades.** Concurrency reservations are stored separately from lease epochs. Upgrading a version-two database restores reservations for running and suspended runs; old queued rows are readmitted when claimed. Fencing epochs continue increasing across operator requeues and upgrades.
- **Cancellation cleanup.** `withCleanup(wf, async cleanup => ...)` from `@tome/agent/engine` supplies a context that ignores user cancellation while still aborting on engine shutdown or lease loss. Use that supplied context after every `await`. Node also supports callback-only `nonCancellable()` through async context. A non-Node host requires an explicit cleanup scope.
- **Heartbeat throttling.** Activity `heartbeat(details)` calls are throttled by `heartbeatThrottleMs` (coalescing bursts while flushing the latest payload before step exit). Each call snapshots its details. Mutating the original object later cannot change saved progress.
- **Recovery metadata.** Activities receive optional `ActivityContext.recovery` with the current run's `reclaims` count and configured `maxReclaims` ceiling. Graceful close and normal suspension leave the count unchanged. Built-in safe agent tools use this metadata to end a repeatedly interrupted execution with a `restart_limit` result. Arbitrary workflows retain the whole-run `RESTART_LIMIT` behavior. This metadata does not extend or reset the operator ceiling.

## Schema tables

`SqliteDurableEngine.open()` runs forward migrations on writable connections. Its primary scheduling tables use the configured `prefix` (default `tome_engine_`):

| Table                   | Role                                                                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `<prefix>runs`          | Run status, input, outcome, concurrency key, parent relation, lease owner, lease expiry, reclaim count, heartbeat, and wake metadata |
| `<prefix>run_sessions`  | Current token for each named caller with temporary work                                                                              |
| `<prefix>signal_waits`  | Signal wait deadlines by run and step                                                                                                |
| `<prefix>schedules`     | Cron and interval definitions, next start and run counts                                                                             |
| `<prefix>journal`       | Completed step, clock, UUID, sleep, signal, child, and child-wait records                                                            |
| `<prefix>signals`       | Idempotent signals keyed by `(run_id, signal, key)` with `consumed` and `consumed_by` columns                                        |
| `<prefix>waiters`       | Child waits for suspended workflows and active activities                                                                            |
| `<prefix>step_attempts` | Durable retry attempt counts and `next_retry_at` backoff timestamps                                                                  |

Schema-version metadata and the shared observation journal are maintained alongside those tables. Treat the schema as owned by the adapters rather than writing scheduling rows directly.

If a run does not progress, check that a worker has the workflow and activity definitions, inspect its wait and lease state, and verify that the matching signal targets the correct run ID. `RESTART_LIMIT` means recovery exhausted the reclaim budget; investigate repeated worker exits before requeueing. The tarball includes [engine methods](dist/sqlite-engine.d.ts), [options and run records](dist/engine-api.d.ts), and the [public API reference](../../docs/api/engine-sqlite/README.md).

## Route jobs to dedicated workers

Leave `workerPartition` unset for the usual shared worker. To split work across processes, configure every worker on the database with the same top-level input field. For example, a host can open with `workerPartition: { field: "session", value: null }` and use `await engine.listRunnablePartitions()` to discover which worker IDs to start. A worker with `{ field: "session", value: 7 }` only claims jobs whose input has the positive integer `session: 7`. Use a unique worker ID per live process. Register the workflows and activities on the host as well so discovery recognizes waiting work.

Discovery returns distinct IDs for running jobs, due timers and eligible queued or resumed jobs. The null partition handles other inputs, including missing fields, strings and unsafe integers. The field must be a simple identifier. Work submitted to a partition with no worker waits for a suitable worker.

Children are routed by their own input. Propagate the field when they should share a worker. When an activity awaits `child.result()`, the child’s worker can see the wait in the shared database. After the parent restarts, it can rejoin the child with the same activity key. [Activity routing test](test/activity-child-partitions.test.ts)

Concurrency keys, timers, maintenance, lease recovery and cancellation apply database-wide. If part of a cancelled tree needs another worker, `cancelRun` acknowledges the saved request while cleanup continues. An offline partition can delay the parent’s final result. Use `waitForRun` to observe that result. [Cancellation test](test/partition-cancellation.test.ts)

Routing controls execution and provides no access control over the shared database.

[Routing and signal tests](../../test/sqlite-worker-partitions.test.ts)

## Follow a worker claim

The [engine](src/sqlite-engine.ts) selects eligible workflows and available worker capacity. [Run claims](src/run-claims.ts) check for work before requesting a write transaction, reclaim expired leases, wake due timers and assign the next eligible run. [Lease renewal](src/run-lease.ts) and [settlement](src/run-settlement.ts) handle later transitions. A reclaimed run may replay activities. Give external effects a stable idempotency key.

## Watch unfinished work

`engine.taskGraphSource()` reads active run metadata and child waits with the observed SQLite cursor in one transaction. The query projects the conversation ID without returning complete workflow inputs. A second connection can reopen the graph after a worker exits. Use [the agent observer](../agent/docs/observation.md#all-active-tasks) for subscriptions and conversation associations.
