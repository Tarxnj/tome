# Operate persistent jobs and agents

This guide uses the native SQLite engine. [Custom engines](engines.md) keep their own scheduling and operator procedures. Start the [draft in a persistent file](durable-workflows.md#3-start-and-approve-in-separate-processes). Run the inspection below between the start and approval commands to see the pending decision.

## Assign storage and workers

Keep the database path stable across restarts. Persist both the conversation store and the workflow engine. For [atomic job admission](atomic-workflow-admission.md), open them on the same SQLite connection. If you also use task documents, register `documentLifecycle(store)` on each engine that manages those tasks. [Lifecycle contract](documents.md#native-task-ownership)

Use distinct `workerId` values for simultaneously running workers, or accept the generated IDs. A worker may execute a run only while it owns its current lease and fencing epoch. A suspended run can retain its concurrency reservation without consuming an execution slot.

With the Node SQLite adapter in WAL mode, transcript, document and state reads on another connection see the last committed version while a writer is active. Use `store.readTransaction()` to read several values from one snapshot. Use `store.transaction()` when the operation writes.

For an API process that submits work without executing workflows, use `worker: false`. This mode is writable. For an inspection process that must not migrate, recover, or mutate data, use a read-only opener. A read-only process needs a database already initialized at the current schema by a writer. Engine schema version 5 records deadlines per signal wait. When upgrading version 4 or earlier, start a worker with the original workflow definitions before reopening traffic. It replays previously parked timed signal waits to register their individual deadlines. Until a wait is registered, a writer can acknowledge a buffered signal. Its receipt time still determines whether it can satisfy that wait.

Engine schema version 6 updates the two built-in workflow IDs in existing run records to `tome.agentLoop` and `tome.contextCompaction`. Stop older workers before a writer upgrades the database, then start workers with the updated definitions. A resumed run uses its original run ID, parent linkage, and journaled step results. New runs and historical run inspection use the new workflow IDs. External engines that persist workflow names manage this migration in their own storage.

The SQLite conversation store has its own schema history. Version 6 adds a partial index for conversations with an active run. The first writable open builds the index from existing rows. Open a writer before starting read-only clients against an older store.

The local JSONL adapter permits one open owner, so it cannot use independent API, worker, and read-only connections. [JSONL limits](../packages/kit/docs/sqlite-jsonl.md)

## Group concurrent SQLite writes

On a Node host with many simultaneous requests, test `openNodeSqliteDatabase(path, { synchronous: "FULL", groupCommit: { maxDelayMs: 0 } })`. With a zero delay, Node starts the first batch at the next `setImmediate` callback. Writes queued by promise continuations can join it without a fixed timer. The adapter defaults to batching off. The workspace enables zero-delay batching with `synchronous: "NORMAL"`. Set `TOME_SQLITE_SYNCHRONOUS=FULL` on the workspace host to sync each commit. Setting `groupCommit: true` allows up to 32 transactions per batch with a 2 ms delay.

Each callback uses its own savepoint. A callback failure rolls back its changes. Successful callbacks resolve only after the shared commit. If SQLite cannot begin or commit the batch, every caller in it receives a rejection. Await a save before depending on its result. For changes that must succeed or fail together, use a single transaction. [Deferred documents](documents.md#when-progress-becomes-durable) have a separate save deadline. Check `db.groupCommitStats` for batch and transaction counts. Measure throughput and tail latency with your own mix of serial and concurrent operations. A batch cannot reduce the cost of a sequence that waits for each write before starting the next.

## Inspect before changing a run

Read `await runtime.taskGraph()` for the [active roots and waits](../packages/agent/docs/observation.md#all-active-tasks). A run blocked on a signal, approval or timer can remain idle until its wake condition arrives. Preserve its run ID before investigating historical outcomes.

Save this as `inspect-job.ts` beside the application manifest. It reads the tutorial database without scheduling work:

```ts
import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";

const path = process.argv[2] ?? "./review.sqlite";
const runId = process.argv[3] ?? "draft-1";
const engine = await openNodeSqliteEngine(path, { mode: "read-only" });
try {
	console.log(await engine.getRunRecord(runId));
	console.log(await engine.getRunHistory(runId));
} finally {
	await engine.close();
}
```

Run `node inspect-job.ts "$folder/review.sqlite" draft-1`. Inspect `status`, `waitingSignals`, `wakeAt`, child relationships, `candidateOutcome`, the lease, reclaim count, and the journaled steps. `getRun()` deliberately reports all unfinished scheduling states as `running`. `getRunRecord()` exposes the detailed native scheduling state.

The SQLite and PostgreSQL readers reject corrupt scheduling records. A stored cancellation flag must be 0 or 1. Supervision can be unset, `manual` or `drain`. Timestamps returned as text must contain decimal integers within the safe JavaScript range. A malformed value fails inspection so an operator can investigate it before resuming the run.

`listRuns({ status, workflow, concurrencyKey, parentRunId, limit, cursor })` lists native records and returns a next cursor when more exist. A `suspended` run may be waiting normally. A supervised parent in `completing` has finished its body and still owns unfinished work. A `failed` outcome has an error to inspect before retrying. [Ownership and waits](runtime-contract.md#child-waits-and-ownership)

On a SQLite or PostgreSQL worker, `getRunRecord()` and `listRuns()` can show `missingWorkflowVersion` for a queued run. That worker lacks code for the saved version and is waiting for compatible code. Register the saved version or [supply a migration](#upgrade-in-flight-workflows). A peer may already have the right code. The shared task graph and non-worker readers omit this local diagnosis.

For UI observation, use [committed task/document watches](../packages/agent/docs/observation.md). A watch supplies full values and cursors. The workflow journal records keyed execution history.

## Resume normal work

After a process restart, open the same data and register compatible workflows, activities, agents, and extensions before the worker executes recovered work. Reuse a workflow's `runId`, a conversation creation key, and a submission's `requestId` for retries of the same operation. Use new identities for distinct work. [Identity scopes](runtime-contract.md#retry-identities)

A persistent worker automatically claims unfinished runs when it starts again. A completed activity replays its saved result. An activity interrupted before its result commits can run again. Mark agent tools that can safely repeat as `replay: "safe"`. For an interrupted unsafe tool, the agent receives an error explaining that the external action may already have happened. Supply an idempotency key to external services that support one. For machine outages, use a durable volume and select `synchronous: "FULL"` on the Node SQLite adapter when each acknowledged commit must be synced to storage. Your host must restart the worker after reboot.

Send a pending approval to the run ID that owns its wait. A parked nested tool or hook workflow has its own child run ID. Sending to the parent addresses the parent's waits. Signal deduplication is scoped to run ID, signal name, and key.

A timer wakes when a worker is available after its deadline. Persistent timers and waits survive an offline interval, but do not keep a stopped process executing.

## Distinguish shutdown from cancellation

Close the runtime before its shared database. When the runtime owns the supplied engine but not the store or database, use:

```ts
await runtime.close();
await store.close();
await db.close();
```

Use the supplied executor in a Node SQLite transaction, for example `await db.transaction(tx => tx.run(sql, value))`. The adapter rejects calls through the same connection inside a `transaction()` callback because they would wait for that transaction. A `readTransaction()` snapshot can still queue a separate write. Wait for that write only after the snapshot ends.

Calling `close()` on a Node SQLite connection stops new reads, writes and transactions immediately. The returned promise waits for calls already accepted, including any partial write batch. Repeated calls wait on the same shutdown. Await the individual writes as well to catch a failed transaction.

An application-supplied engine or store defaults to caller ownership. Set `ownsEngine` and `ownsStore` intentionally. Node factory openers own the database they create; `SqliteConversationStore.open(db)` and `SqliteDurableEngine.open(db)` leave the supplied database caller-owned by default.

Graceful engine close releases local execution for recovery and preserves parked work. It does not mean that the application cancelled the run. To cancel a job, call `engine.cancelRun(runId, reason)` or its workflow handle's `cancel()`. For a conversation, use `conversation.abort()` and its submission policies.

Cancellation requests cleanup. Use the portable `withCleanup(wf, cleanup => ...)` helper for protected workflow operations, and use the supplied cleanup context inside that callback. Cleanup still stops on engine shutdown or lease loss. Cancelling one result waiter detaches that waiter; it does not cancel the underlying child. [Cancellation boundaries](runtime-contract.md#child-waits-and-ownership)

Stop watches, close readers, and release any application execution environments separately. `NodeExecutionEnv.cleanup()` owns commands whose `exec()` calls are still pending, not background descendants of already completed calls. [Environment ownership](../packages/environments/README.md)

## Handle errors after a save

A commit can succeed before a listener fails. Keep writes that the job requires inside the transaction. Use listeners for progress updates and diagnostics. Use `onReport` on the runtime and `onError` on the engine to record failures they report.

When you reload extensions, `onReload` runs after the registry accepts the change. If the callback fails, the reloader reports the error through `onError` and keeps the new version. If loading or validation fails, `reload()` rejects and the previous version stays active.

## Recover interrupted or failed runs

Use the native methods according to the observed condition:

| Condition                                                              | Action and effect                                                                                                                                                                                                       |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A worker died and its lease expired                                    | Normal scheduling or `engine.recover()` reclaims eligible expired leases.                                                                                                                                               |
| A single known worker restarted before its old lease expired           | Reuse its stable ID with `reclaimOwnLeasesOnOpen: true` only after the previous owner has stopped.                                                                                                                      |
| All old owners are stopped and an operator needs immediate reclamation | `recover({ forceReclaimAll: true })` can reclaim other running records. Fencing does not undo an external effect already in progress.                                                                                   |
| A failed or cancelled run is ready to retry                            | `requeueFailedRun(runId)` returns whether it requeued that record. It clears failed and child-wait journal results, retry attempts, cancellation state, and reclaim count while preserving successful activity results. |
| A complete replay is deliberately required                             | `requeueFailedRun(runId, { resetJournal: true })` also clears successful journal rows and resets consumed signals. Earlier activities can execute again.                                                                |
| A run repeatedly loses workers                                         | Inspect `RESTART_LIMIT`, the reclaim history, and the failing activity before changing `maxReclaims`.                                                                                                                   |

Do not use requeue to disguise an unknown remote outcome. Reconcile payments, messages, or other external writes first. Activity timeout, missing heartbeat, cancellation, and lease loss do not prove that a remote effect rolled back. [Activity idempotency example](../examples/custom-activity-idempotency.ts)

Requeue opens a new task-resource incarnation. Retired task documents remain retired, and old handles do not become valid again. [Task document lifecycle](documents.md#native-task-ownership)

## Retain, back up, and upgrade data

For a self-contained file revision, first take a consistent database snapshot. Include it with stable files when calling [`writeReplica`](../packages/kit/README.md#save-an-incremental-backup). Preserve a separate copy of the key. The encrypted replica protects the bytes you supplied. The receiving application must verify its own schema and paths, stop the original writers, and decide which permissions and external operations can resume. The [desktop host](../apps/workspace/docs/recovery.md) implements those steps for the workspace.

`purgeSettledRuns({ olderThanMs, statuses })` removes eligible engine runs and their journals, signals, waiters, and attempt rows. It retains ancestors and child records still needed by live work. This is engine retention, not deletion of conversation entries or automatic compaction of document history. Purging a run also removes the persistent identity that made a repeated start converge on that run.

Choose retention with application retry windows and audit needs in mind. tome provides both programmatic and CLI backup, export, import, and inspection tools:

- **Consistent online SQLite backups:** call `backupNodeSqliteDatabase(sourcePathOrDb, destPath, { overwrite, verifyIntegrity })` from `@tome/kit/sqlite/node`, or run `tome-store backup <source.sqlite> <dest.sqlite>`. tome runs `VACUUM INTO` on a sibling temporary file and checks it with `PRAGMA integrity_check`. WAL writers can continue. For a new destination, tome publishes the snapshot with a hard link. On filesystems without hard links, it uses an exclusive copy. Wait for completion before reading the file. If a copy is interrupted, verify the destination before using it. A new destination must also be free of leftover SQLite journals. An explicit overwrite uses a rename and requires an offline destination. tome checks the open source database and protects its journal files even when the caller supplied a file URI.
- **Portable conversation export and import:** call `exportConversationStore(store)` and `importConversationStore(store, archive)` from `@tome/agent/store` (JSON or JSONL with SHA-256 integrity checksums, preserving fork lineage, head markers, state namespaces, and token usage idempotently), or run `tome-store export <source.sqlite> --out archive.jsonl --format jsonl` and `tome-store import <dest.sqlite> archive.jsonl`.
- Run `tome-store inspect <db.sqlite> --json` to see conversations, entries, active runs, progress checkpoints, engine runs by status, and schedules. Set `--store-prefix` and `--engine-prefix` for custom table names. Prefixes follow SQLite’s case-insensitive identifier rules. Missing tables count as zero.

By default, `exportConversationStore(store)` includes every conversation. To export one branch and its ancestors, pass `{ conversationIds: [branch.id] }` as the second argument. An empty list exports no conversations. If a custom store cannot list state namespaces, pass extra names in `stateNamespaces` to include that state.

Use `parseStoreArchive` for JSON or JSONL before you pass a file to `importConversationStore`. The parser checks conversation IDs, entry ownership, messages, edits, state, and usage records. Import rejects duplicate conversation and entry IDs. The `--no-verify` flag skips the checksum comparison. It leaves record validation in place. Unless you supply your own `idempotencyPrefix`, the store computes its import key from the conversations. A retry with identical content reuses the original mappings. Edited conversations get a new import key even if the file still lists an older checksum.

Before writing a portable archive, export checks that an importer can reconstruct the history. For example, a custom head pointing to a missing entry prevents portable export. Use a full database backup to preserve that store.

Import captures the data and options before verifying the archive. It rejects duplicate state namespaces, invalid usage, and out-of-order entries. It checks fork boundaries, head markers and edit targets before writing any conversations. A fork can refer only to entries visible in its parent at the branch point. Disabling checksum verification still runs these checks.

If an import stops, retry the same archive against the same destination. The built-in stores reuse the conversations and forks they already created, even if the import stopped before recording a fork’s new ID. When using a custom store, check that it supports idempotent creation and forks. If you provide an `idempotencyPrefix`, keep it unchanged on retry and use a different prefix for each distinct archive.

Use a new path for `tome-store export --out`. The CLI requests owner-only permissions (0600 on POSIX) and refuses to overwrite an existing file. Redirecting standard output leaves file permissions to the shell. A SQLite backup verifies the snapshot by default and fails on a failed integrity check. With `--no-verify` or `verifyIntegrity: false`, the result reports `integrityOk: false` because the check was skipped.

A complete SQLite backup retains application table rows, conversation owner IDs and the engine records they refer to. Portable transcript imports leave the new conversations independent. [Ownership and restore](task-owned-conversations.md#choose-the-storage-boundary)

The [JSONL guide](../packages/kit/docs/sqlite-jsonl.md#single-writer-and-ownership) describes its closed-file backup boundary.

Writer openers apply forward migrations. Read-only openers validate current schema without upgrading it. Back up and test recovery before replacing code against valuable data.

## Upgrade in-flight workflows

tome supports three ways to evolve workflows without breaking runs that are already waiting on signals, timers, or retries:

1. **Drain old versions alongside new ones.** Register every still-active version in `engine.register({ workflows: [orderV1, orderV2], activities })` or `createRuntime({ workflows: [orderV1, orderV2], activities })`. New runs default to the highest registered version, while in-flight `v1` runs continue executing on `orderV1`. During rolling deploys, workers do not claim or fail runs recorded at a version higher than the highest version they have registered.
2. **Migrate persisted state to a new version.** On SQLite and PostgreSQL, add `migrate(context)` to the newer `WorkflowDefinition` or call `engine.migrateRun(runId, { toVersion, migrate })` on a queued or suspended run. Both adapters reject unknown journal kinds and statuses before invoking the callback. The callback receives the run identity, both versions, input, journal and buffered unconsumed signals. Return an object of plain JSON data properties synchronously. The engine captures the result before validating replacement fields. Supply only the fields to replace. Use arrays for `journal` and `signals`. Give any replacement signal a safe integer `createdAt` in milliseconds or omit it to use the migration time. The engine commits the replacements and version together. A thrown error, promise or invalid result rejects an explicit migration without changing the run. During automatic migration, the engine reports a failed run with `WORKFLOW_MIGRATION_FAILED`. When neither matching code nor a migration is available, the default policy waits. With `missingCodePolicy: "fail"`, an older unavailable version fails with `WORKFLOW_VERSION_MISMATCH`.
3. **Branch on a recorded version.** Use `wf.version(changeId, minSupported, maxSupported)` to branch during replay. The SQLite and PostgreSQL engines record the workflow revision when they admit a run. The Cloudflare Workflows adapter carries it in the instance payload. An existing recorded gate wins. At an unrecorded gate, a matching revision selects the maximum supported version. An older or unknown revision selects 1. A result outside the supported range fails with `WORKFLOW_VERSION_MISMATCH`. Workers use a digest of the workflow function by default. Set `revision` explicitly when a change lives in a helper, closure or configuration, and deploy the same identifier on all hosts for that build.

Changes to activity names, step keys, document schemas, or adapter semantics still need a compatibility or migration plan. Upgrading the package version alone does not rewrite in-flight histories or stored document schemas.

For a pure rename on SQLite or PostgreSQL, `wf.step("bill", "charge", input, { previousActivity: "pay" })` can read a result saved for `"pay"` at the same step key. New work calls `"charge"`. This accepts the old result or error as final, so use it only when the operation and its stored result are still equivalent. Checkpoint tasks apply this rule automatically when reading older journals with unversioned activity names.

## Measure workload throughput

Run `npm run benchmark` to measure JSON updates on 5,000 rows, single-step workflows (`PRAGMA synchronous = NORMAL` and `FULL`), atomic `ctx.commit()` steps, schema-validated signal roundtrips, document retirement under load, and full scripted agent turns on your machine's storage. Pass flags through npm with `--`, for example `npm run benchmark -- --dir=/var/tmp --trials=5 --json`.

Set `--trials` to a positive integer. To time a subset, use `--only=in_process_workflow,sqlite_atomic_step_commit`. An unknown workload, invalid count, failed operation or incorrect result count stops the run, including during warmup.
