# `@tome/core`

Use this package to define the work an engine executes. The engine implementation owns storage, retries and recovery. The [agent](../agent/README.md) supplies the conversation loop and model calls.

## Install and choose an entry

In a source checkout run `npm run build`. For another application, [install the local tarballs together](../../docs/install.md#use-packages-in-another-application). Core depends on `@tome/kit`, which supplies the shared data contracts and utilities. The portable engine entry loads only the JSON and observer helpers from kit.

## Subpath exports

| Entry               | Purpose                                                                                                                                 |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `@tome/core/engine` | Engine and workflow interfaces, factories, checkpoints, transactions, replay, signals, schedules and run records.                       |
| `@tome/core`        | `snapshotScheduleOptions` captures schedule input before a write. `watchActivityDeadlines` tracks one attempt's timeout and heartbeats. |

`resolveMaxReclaims` validates the recovery limit used by both SQL workers. The default allows five interruptions. Set `0` to fail the first reclaim or `Infinity` to retry without a limit. Other values must be non-negative safe integers.

`resolveStepOptions` captures retry and timeout settings for one step. Use those values for each attempt. `watchActivityDeadlines` returns `heartbeat()` to renew the idle deadline and `close()` to release both timers. If the runner waits for an activity to finish after cancellation, pass a separate wait controller as the fifth argument. The deadline also interrupts that wait. [Engine guide](../../docs/engines.md)

## Start with a checkpoint

For a custom durable task, start with `defineCheckpointTask` from `@tome/core/engine`. Register its workflow and activities on your chosen engine. The phase result records what should happen next. Use `wf.step()` for direct control of replay. The [checkpoint example](../../examples/checkpoint-task.ts) restarts between a request and a decision.

Set `onNoProgress: "fail"` for a task that must advance its saved state, declare progress or wait. An unmarked repeat fails with `CHECKPOINT_STALLED`. By default, tasks can repeat.

Use `checkpointWarning(history)` from the same entry point to [inspect a possible loop](../../docs/durable-workflows.md#check-for-a-possible-loop). It returns only the first and last step numbers of a repeated sequence. See the [journal tests](test/checkpoint-warning.test.ts).

## Implement an engine

Engine authors can call `registerWorkflowDefinitions(registry, workflows, activities)` to validate a batch before updating the workflow map. Install the returned activity handlers. Reading the original object again can call a getter twice or throw after the workflow has changed.

`selectWorkflowVersion()` uses an exact version when requested and otherwise selects the highest registered version. `decodeRunOutcome()` reads terminal fields from trusted SQL records and returns `undefined` for unfinished work. `compareRecordKeys()` gives task and document keys the same code point ordering. These helpers live in `@tome/core/engine`.

Use `snapshotRunOptions()` and `snapshotSignalWait()` before yielding control. The engine then uses the same run, signal name and key it validated. Workflow children may use `cancel` or `abandon` as their parent close policy. Activity children must stay owned.

Create a fresh application transaction scope for each attempt. Register checks and writes inside the callback. Call `validate()` once to close the participant list and run the checks. Then call `apply()` inside the storage transaction. After storage commits, call `commit()` to deliver effects once. If a check, staged write or storage operation fails, call `rollback()` to undo staged changes in reverse order. [Transaction tests](test/application-transactions.test.ts)

For schedules, use `snapshotScheduleOptions()` from `@tome/core` before writing a definition or patch. Use `assertScheduleId()` for lookups and mutations and `snapshotScheduleFilter()` for list queries. Schedule IDs, workflow names and concurrency keys must be well-formed Unicode text without NUL. Versions and run limits must be positive safe integers. When reading [SQL schedule rows](test/engine-records.test.ts), `decodeScheduleRecord()` rejects invalid counters, pause flags and integers that JavaScript cannot represent exactly. A patch can use `null` to clear the version, concurrency key, run limit or metadata.

Use `scheduleRunOptions(record, scheduledFor)` from `@tome/core/engine` for a timer. Pass a fresh nonce as the third argument for a manual trigger. Only count a new run and cancel its predecessor after successful admission. In a SQL engine, `scheduleRunValues(record, runId, now, due)` returns the timestamp, run ID, count, pause flag, next run time, update time and schedule ID for that transaction. Pass `{ scheduledFor, following }` for a timer. Omit `due` for a manual run to preserve the timer. Reaching the run limit pauses either kind of schedule. [Scheduling rules](../../docs/spec.md#native-scheduling-and-recovery)

Cron schedules advance in local time. When the clock moves back, `nextScheduleRun()` skips any minute on that date at or before the supplied local time. For example, a job scheduled at 01:00 and 01:30 skips the repeated 01:00 after running at 01:30. [Clock change tests](test/schedules-and-checkpoints.test.ts)

When implementing a SQL adapter, call `prepareRunMigration()` before opening the transaction, then check `applies()` against the locked run. `buildWorkflowMigration()` decodes the stored steps, runs the synchronous migration and returns the replacements for the adapter to commit together. [Workflow upgrades](../../docs/operations.md#upgrade-in-flight-workflows)

Engine adapters can use `@tome/core/engine` without installing the agent runtime or model SDKs. The existing `@tome/agent` and `@tome/agent/engine` exports remain available; the in-process and replay-test implementations stay in agent.

`EngineFactory` is a named factory for a `DurableEngine`. `defineEngineFactory()` reads the name and creation function once, validates them and freezes the definition. The function stays bound to the original factory. The engine owns scheduling and recovery. The [engine guide](../../docs/engines.md) describes engine selection, capability forwarding, activity-owned children, and conformance.

Use [kit](../kit/README.md) directly for cancellation, JSON, output limits, SQLite and reactive views. To connect an existing engine, see [engine factories](src/engine/engine-factory.ts) and the [public API](../../docs/api/core/README.md).

## Manage activity children

The [activity child helper](src/engine/activity-children.ts) joins late admissions, keeps one cancellation per run and releases local waits during handoff. Engine adapters own storage, leases and scheduling. The [adapter guide](../../docs/engines.md#use-the-shared-adapter-helpers) explains when to call `finish()` and how to restore child keys during a retry.

## Report active work

The optional `DurableEngine.taskGraphSource()` reports unfinished work across roots. `taskGraph(nodes)` orders the active identifiers, classifies detached children and removes execution payloads. `persistedTaskNodes` combines known timer, signal and child waits. Return a snapshot and its matching position together. Keep `taskTreeSource(runId)` for the descendants and outcomes of a particular root. See [the observer guide](../agent/docs/observation.md#all-active-tasks).
