# Connect a durable engine

Start with [a checkpoint task](durable-workflows.md) for a custom job. Choose the engine separately. Both the phase-based and low-level APIs use the same engine contract.

Start with `createRuntime({ models })` to run an agent in memory. Pass `store` and `engine` when your application needs a different persistence or scheduling policy. Existing agent definitions and tools work with an adapter that implements the engine operations they use.

The public `@tome/agent/workflows` and `@tome/agent/activities` imports assemble files grouped by turn, compaction and tool behavior. An adapter's workflow bundle follows only the pure runtime imports, even where a workflow and its host activities share a source folder. See the [agent source map](layout.md#agent-source-by-domain).

An engine executes workflows. An `EngineFactory` is a named factory that creates an engine. `SqliteDatabase` is a lower-level SQL adapter used by the engine and conversation store. The [runtime contract](runtime-contract.md) defines their separate ownership and capabilities.

If your engine already implements `DurableEngine`, pass the instance to `createRuntime({ models, engine })`. An adapter is needed only when a backend has a different interface or execution model. For example, its adapter might implement `sendSignal` by adding an event to that backend's durable queue. Choosing an engine happens before the runtime starts. The [workspace host](../apps/workspace/docs/app-extensions.md#how-the-workspace-runs-plugins) manages the app’s plugins independently of that choice.

The seven required engine methods support ordinary agents and jobs. New in-process, SQLite and PostgreSQL workflows keep their parent open until its owned children finish. Select `parentClosePolicy: "abandon"` when starting work that should outlive its parent. Existing durable runs retain their stored policy. A workflow can set `supervision: "manual"` to join children itself. A manual parent that returns successfully requests cancellation of remaining owned children without waiting for cleanup. An activity cannot request detachment. Use `supervision: "drain"` to require supervision from a pluggable engine. tome checks the adapter's `supervisedChildren` capability before registering such a workflow. An adapter wrapping another engine should forward only the capabilities it implements.

## Register workflows and activities together

Call `engine.register({ workflows, activities })` with the whole update. Each activity needs a function and a nonempty, well-formed Unicode name without a NUL character. Omit `version` to use version 1. If supplied, `supervision` must be `"drain"` or `"manual"`, `signals` must be an array of validators with unique names and `migrate` must be a function. If a getter throws or a definition fails validation, the previous workflows and activities remain available. Fix the bad definition and retry the batch.

The Cloudflare client and worker validate their own registrations. A worker takes its default activities when you create the handler. An override applies only to that invocation.

## Cancel temporary work after a restart

Use a run session when only the current caller can use the result, such as a preview for an open window. SQLite and PostgreSQL support sessions. Choose a stable, nonempty name of up to 256 characters for each independent caller. When your process starts, open that name before registering its workers.

```ts
const screen = await engine.openRunSession("main-window");
engine.register({ workflows: [renderPreview], activities });
await screen.startRun({ runId: crypto.randomUUID(), workflow: renderPreview.name, input: "index.html" });
```

Opening the same name again atomically requests cancellation for the previous roots and their owned children. A stale handle cannot start work or close its replacement. Detached children, other sessions and ordinary `engine.startRun` calls keep their lifetimes. Reusing a run ID returns the original admission and never changes its session. An operator who requeues a failed or cancelled run starts it independently.

Call `await screen.close()` when the window closes. Closing the engine alone preserves the recorded session until the next handover. A session is scoped to the engine database and table prefix. Processes sharing a database must coordinate who may take over each name. Workers on other machines can continue until they observe the cancellation. Use `engine.waitForRun` to wait for cleanup and keep external operations idempotent.

## Verify an engine change

Run these commands from an installed source checkout.

```sh
npm run build
node examples/custom-engine-factory.ts
node examples/durable-sqlite-agent.ts
```

The [first program](../examples/custom-engine-factory.ts) passes the same agent and prompt to two runtimes. It checks the answer on the default runtime and on a custom engine that forwards calls to SQLite. It verifies that the wrapper saw a run and closed, then reopens the saved conversation. The [second program](../examples/durable-sqlite-agent.ts) stops at an approval, reopens the database and sends a signal. Expect one earlier charge.

Pick the engine when creating a runtime. Keep the same agent and tools. Choose a persistent conversation store if messages must survive a restart. Changing the factory does not copy data or translate an existing run history. Finish existing runs on their original backend or plan a migration before routing new submissions elsewhere.

For an adapter of your own, run the [conformance suite and factory checks](#connect-a-different-durable-engine). Test a process restart, interrupted activity, duplicate start, missing code, cancellation and every optional guarantee your application relies on. A wrapper that forwards ordinary agent calls still needs explicit support for features such as task ownership and atomic writes.

## Choose a host and storage model

Choose scheduling and storage separately:

| Host and data                            | Shipped path                                                                               | Ownership and recovery                                                                                                          |
| ---------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| One Node process, no restart persistence | Default runtime, or `InProcessEngine` with a memory store                                  | The process owns its data and active continuations.                                                                             |
| Node with a persistent SQLite file       | `SqliteDurableEngine` and, for agents, `SqliteConversationStore`                           | Workers can reopen committed runs and conversations. Use the same database adapter when a transaction spans components.         |
| Multi-host PostgreSQL cluster            | `@tome/engine-postgres` (`PostgresDurableEngine` and `PostgresConversationStore`)          | Multiple hosts claim runs atomically via `FOR UPDATE SKIP LOCKED`, wake via `LISTEN`/`NOTIFY`, and fire durable cron schedules. |
| Node with a local JSONL journal          | `SqliteConversationStore` and `SqliteDurableEngine` over `openNodeJsonlDatabase()`         | One open local owner. Follow the JSONL SQL and resource limits.                                                                 |
| Native mobile app with Expo SQLite       | [Expo SQLite adapter](mobile.md) and the SQLite engine                                     | The app opens a private connection on launch. Committed work survives a restart. Timers need a running app.                     |
| Browser worker with OPFS or IndexedDB    | `openBrowserRuntime()` from `@tome/browser`                                                | The host supplies model/runtime functions and local assets; the package owns the origin-local database lock until close.        |
| Cloudflare Workflows                     | `@tome/engine-cloudflare` (`CloudflareWorkflowsEngine`, `createCloudflareWorkflowHandler`) | The Workflows binding runs the workflow. The host supplies storage for conversation data.                                       |
| Cloudflare Durable Objects               | `SqliteDurableEngine` over Durable Object SQLite with `createDurableObjectAlarmScheduler`  | The object drives the SQLite engine from request and alarm handlers.                                                            |
| Another scheduler or database            | A custom `DurableEngine`, `ConversationStore`, or both                                     | The adapter establishes the required persistence, replay, and transaction semantics.                                            |

A background workflow can use the SQLite engine without an agent or model. Start with the [offline restart tutorial](durable-workflows.md). An agent needs a conversation store as well as an engine. For task documents on an injected native engine, register `documentLifecycle(store)` with its terminal participants and reuse the same database adapter. The [document contract](documents.md#native-task-ownership) defines that boundary.

## Choose an engine mode

| Mode                 | Package                                                 | When to use                                                                                                                            |
| -------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| In-process           | `@tome/agent/engine` (`InProcessEngine`)                | Local scripts, prototypes, and unit tests with zero database setup                                                                     |
| SQLite durable       | `@tome/engine-sqlite` (`SqliteDurableEngine`)           | Single-node or multi-worker agents and services that need crash recovery, timers, signals, cron schedules, and leases without a broker |
| PostgreSQL durable   | `@tome/engine-postgres` (`PostgresDurableEngine`)       | Multi-host clusters with `pg` or `postgres.js`, or an embedded database with `PGlite`.                                                 |
| Cloudflare Workflows | `@tome/engine-cloudflare` (`CloudflareWorkflowsEngine`) | Cloudflare Workers using a Workflows binding. For Durable Object SQLite and alarms, use `@tome/engine-sqlite`.                         |
| External durable     | Your adapter implementing `DurableEngine`               | An application that supplies another scheduler and verifies its contract.                                                              |

## Use `@tome/engine-sqlite`

The engine supports [handing off nested waits](#hand-off-a-nested-wait) even with a single worker slot.

Share one SQLite database between `SqliteConversationStore` (`tome_` tables) and `SqliteDurableEngine` (`tome_engine_` tables). This complete example opens the components, lists conversations, and closes them without a model request. Add models, agents, extensions, or custom workflows at runtime creation for your application:

```ts
import { createRuntime, documentLifecycle, SqliteConversationStore } from "@tome/agent";
import { createModels } from "@tome/ai";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import { sqliteEngineFactory } from "@tome/engine-sqlite/node";

const db = await openNodeSqliteDatabase("./agent.sqlite", { synchronous: "FULL" });
const store = await SqliteConversationStore.open(db, { ownsDb: false });
const engine = await sqliteEngineFactory.create({
	db,
	concurrency: 16,
	leaseMs: 30_000,
	maxReclaims: 5,
	pollIntervalMs: 200,
	terminalParticipants: [documentLifecycle(store)],
});

const runtime = createRuntime({
	models: createModels(),
	store,
	engine,
	ownsStore: false,
	ownsEngine: true,
});
try {
	console.log(await runtime.listConversations());
} finally {
	await runtime.close();
	await store.close();
	await db.close();
}
```

The [desktop workspace](../apps/workspace/src/workspace-runtime.ts) uses the same `db` option. The engine borrows that connection and the application closes it last. When the engine needs its own connection instead, use `await sqliteEngineFactory.create({ path: "./jobs.sqlite" })`. Closing that engine also closes its connection.

To split HTTP or agent webhook servers from background workers on the same SQLite database, set `worker: false` on the API server engine and `worker: true` on the worker process engine. The API server submits runs, delivers signals, and waits on outcomes via store polling without claiming execution slots. When a worker repeatedly crashes on the same run, `maxReclaims` (default `5`) transitions the run to `failed` with code `RESTART_LIMIT` instead of looping indefinitely. In both SQL engines, a committed cancellation takes precedence over the restart limit. Recovery returns the cancellation and its saved reason without running the workflow again when the limit has been reached.

## Connect a different durable engine

For asynchronous adapters, import `snapshotRunOptions`, `snapshotSignalOptions` and `snapshotSignalWait` from `@tome/core/engine`. Call each helper before the first await in the corresponding operation. Copy a list of candidate child IDs before reading the journal. Use the same values for validation, persistence and execution. [Executable adapter checks](../test/run-snapshots.ts) cover reused inputs, activity traces, wait targets and child selection.

Before waiting for storage, capture the fields used by the operation. For `wf.step()`, include the nested retry policy, both timeouts and `previousActivity`. For `scanEntries()`, keep the conversation ID, both bounds and the sort order together.

Implement `DurableEngine` from `@tome/core/engine`. To expose a reusable named factory, wrap it with `defineEngineFactory()`. These contracts and the factory helper are also reexported from `@tome/agent/engine` and `@tome/agent` for existing callers. An adapter can depend on core without installing the agent runtime or model SDKs.

### 1. Implement the seven `DurableEngine` methods

1. `register({ workflows, activities })` stores pure workflow definitions and host activity handlers on your worker or workflow bundle. Each workflow needs a positive safe integer version (default 1) and unique signal names. The supplied engines validate the entire workflow batch before replacing any version. Custom adapters can reuse `registerWorkflowDefinitions` from `@tome/core/engine`. Use `BUILTIN_WORKFLOWS` from `@tome/agent/workflows` to register all built-in workflows, including owned nested tools, with `createAgentActivities(options).activities`.
2. `startRun({ runId, workflow, concurrencyKey, input, trace })` starts a workflow idempotently by `runId` and returns `{ runId, created }`. Serialize runs sharing the same `concurrencyKey`. The Cloudflare adapter forwards this key to the workflow payload. To serialize different run IDs on that adapter, coordinate admission in the host.
3. `sendSignal({ runId, signal, key, payload })` delivers an idempotent signal keyed by `(runId, signal, key)` and returns `"delivered"`, `"duplicate"`, `"not_found"`, or `"closed"`. A direct Cloudflare send needs a caller-supplied buffer to detect duplicates.
4. `getRun(runId)` returns `{ status: "running" }`, a settled `RunOutcome`, or `undefined` if unknown.
5. `waitForRun(runId, signal)` resolves with the settled `RunOutcome` or rejects when `signal` aborts. If SQLite cannot read the run while registering a waiter, that wait rejects with the storage error. Retry the wait with the same run ID. The failed read leaves the run itself unchanged.
6. `cancelRun(runId, reason)` requests cancellation and returns `"cancelled"`, `"settled"`, or `"not_found"`. A worker can still have cleanup pending after `"cancelled"`. Use `waitForRun()` to confirm completion.
7. `close()` drains local workers and releases handles without failing in-flight runs on other workers. A closed engine rejects new workflow registrations and run starts.

Set `buffersSignals: true` when the engine retains signals received before a workflow waits for them. The in-process and replay-test engines retain them for the lifetime of the run in memory. SQLite keeps them in the engine database. For adapters without native buffering, `runtime.sendSignal()` can save the accepted value in the conversation store before dispatch. The built-in tool and gate waits check this buffer before parking. A custom workflow using `wf.waitForSignal()` directly relies on its engine for delivery.

Set `validatesSignals: true` when the engine checks workflow declarations and applies their transformations. If the engine needs runtime buffering, also set `supportsSignalBufferCallback: true`. After validation, await `options.buffer?.(payload)` with the transformed value. Return `"duplicate"` without dispatch when the callback returns `"duplicate"`. Propagate callback errors. Without this callback capability, a validating engine receives the original request directly and must handle early signals itself. An engine without validation receives the value parsed by the sender's validator, if supplied.

For runtime-buffered signals, retry an interrupted delivery with the same run ID, name, key and payload. Transactional conversation stores save the buffered value and the pending delivery together. A retry returns `"duplicate"` while the run is open if the store has recorded delivery or the validated value differs. A signal saved before this feature has no pending delivery record and also counts as a duplicate. The store and a remote event service commit separately. If a reply is lost or independent senders race, the service may receive the same value again. Use an idempotent receiver. Direct Cloudflare `engine.sendSignal()` calls have no runtime buffer or delivery receipt. [Local delivery tests](../packages/engine-cloudflare/test/instance-lifecycle.test.ts)

The same rules apply to [settlement notifications](runtime-contract.md#settlement-notifications) that use the runtime buffer. Give each submission its own signal key. If delivery fails, resubmit the original draft with its `requestId`. A different settlement cannot replace the buffered value.

Set `durableStartIds: true` only when repeated `startRun()` calls with the same run ID converge on the same persistent run across processes and restarts, including after completion. This enables recovery of accepted inputs whose dispatch was interrupted. Process-local deduplication does not satisfy this guarantee. Wrappers must forward the backend's `durableStartIds`, `buffersSignals`, `validatesSignals` and `supportsSignalBufferCallback` capabilities along with all signal options. Preserve omitted or false flags. The runnable custom engine example checks capability forwarding against SQLite.

SQLite sets `durableStartIds` only when `SqliteDatabase.persistent === true`. File-backed Node SQLite and the [local JSONL adapter](../packages/kit/docs/sqlite-jsonl.md) declare persistence. In-memory and temporary databases do not. JSONL permits one open local writer and does not support the split-connection worker setup above. Use its guide to check SQL and resource limits.

### Optional capabilities

The base methods stay sufficient for ordinary agents and jobs. Extra application behaviors require these contracts:

| Capability                                                                        | Required for                                                                         | Behavior when absent                                                                                              |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `durableStartIds`                                                                 | Restart-safe recovery of an accepted input's interrupted dispatch                    | The runtime does not assume persistent start identity.                                                            |
| `buffersSignals`                                                                  | Engine-owned signal buffering and gate rechecks                                      | The runtime can buffer signals for tools and gates. See the validation requirements above.                        |
| `supervisedChildren`                                                              | A workflow with `supervision: "drain"`                                               | Runtime registration rejects that workflow.                                                                       |
| `ActivityContext.startChild`                                                      | Activity-owned nested parking and durable hook workflows                             | Hook `runWorkflow` is unavailable; a nested sleeping gate fails closed. Ordinary nested execution can still work. |
| `ActivityContext.commit` and `ConversationStore.joinTransaction`                  | Atomic application writes alongside a step's journal commit                          | Activities write application data separately and deduplicate retries with idempotency keys.                       |
| `WorkflowContext.waitForAnyChild` or equivalent deterministic completion ordering | Replay-stable winner selection                                                       | The helper delegates to the adapter's existing per-child waits. The adapter must establish recorded ordering.     |
| `WorkflowContext.version`                                                         | Deterministic in-workflow patch gates for in-flight runs                             | Upgrade in-flight runs by registering multiple workflow versions or migrating runs explicitly.                    |
| `WorkflowContext.withCleanup`                                                     | Explicit branch-local protected operations on portable hosts                         | The helper uses the adapter's legacy `nonCancellable` behavior.                                                   |
| `WorkflowDefinition.signals` and `defineSignal()`                                 | Schema validation of incoming signal payloads before storage                         | Incoming signals store any JSON payload without schema checking.                                                  |
| `WorkflowDefinition.migrate` and `migrateRun()`                                   | Atomic input, journal and pending signal migration                                   | Keep older definitions registered to drain existing runs. Missing-code behavior depends on the adapter.           |
| `taskGraphSource`                                                                 | [All active roots and waits](../packages/agent/docs/observation.md#all-active-tasks) | A missing source rejects the graph request.                                                                       |
| Detailed records and `taskTreeSource`                                             | Native task-tree observations with committed cursors                                 | Public committed observation rejects unsupported sources.                                                         |
| `TransactionalDurableEngine.startRunInTransaction`                                | Job admission inside an application transaction                                      | Ordinary engine start remains a separate operation.                                                               |

Native lifecycle participants and observation sources have their own transaction requirements. A wrapper around a backend forwards a capability only when it preserves that guarantee. Merely declaring a flag does not establish it. [Runtime specification](spec.md#portable-engine-contract) · [Observations](../packages/agent/docs/observation.md)

### 2. Map `WorkflowContext` inside your workflow runner

Inside each workflow execution, pass a `WorkflowContext` backed by your engine's deterministic APIs:

- `now(stepKey)` returns a recorded epoch millisecond timestamp.
- `uuid(stepKey)` returns a recorded UUID string.
- `step(stepKey, activity, input, options)` invokes the named host activity, applies `options.retry` and `options.timeoutMs`, and journals the JSON output.
- When a replay in SQLite, PostgreSQL or `ReplayTestEngine` finds a step with a recorded activity name, the name must match. To rename `load` to `fetch` without repeating work, keep the step key and pass `{ previousActivity: "load" }` to `wf.step`. This reuses the saved result or error. Use a new key for a different operation.
- Before a new activity starts, the built-in engines capture its deadline settings and reject negative or nonfinite timeouts, delays and backoff coefficients. `maxAttempts` must be a nonnegative safe integer. Both zero and one run the activity once. With retries enabled, the default initial delay is 100 ms and doubles up to 5 seconds. Set `retry.maxDelayMs` to override the cap. The replay test engine skips the wait. [Cloudflare Workflows](../packages/engine-cloudflare/README.md) schedules retries through its native policy.
- `options.heartbeatTimeoutMs` limits time since activity invocation or its most recent `heartbeat()`. Missing the deadline aborts that attempt and follows its retry policy. A running attempt can renew its idle deadline even when SQLite limits metadata writes. Worker lease renewal leaves the idle deadline unchanged. A late heartbeat after cancellation cannot extend the wait.
- `sleepUntil(stepKey, timestampMs)` suspends durably until `timestampMs`.
- `waitForSignal(stepKey, subscriptions, options)` suspends until a matching `(signal, key)` arrives or the absolute `deadlineMs` expires. The in-process, replay-test, SQLite and PostgreSQL engines check the receipt time even for signals buffered before the wait. A signal received strictly before the deadline can win even when the worker resumes later. Once all declared waits for a key have expired, a new delivery returns `"closed"`, including at the exact deadline.

   Cloudflare Workflows applies the deadline to the event wait. Its sender checks the workflow instance status and can still send an event after that wait expires. Custom engines define how they handle late sends. The runtime can buffer a signal in the conversation store before an adapter returns `"closed"`. Built-in tools and gates check this buffer before calling `waitForSignal()` and can consume a value after the deadline without checking its arrival time.

   Use a fresh key for each new decision in a run. Retrying the same decision uses the original key. A wait with no targets needs a deadline. In the in-process, replay-test, SQLite and PostgreSQL engines, a wait also fails when every target has already been consumed and there is no deadline. A fresh alternative or an absolute deadline keeps the wait valid.
- `nonCancellable(fn)` protects cleanup steps such as `turn.abortCleanup` and `tool.cancel` when the workflow handles cancellation. A [managed workflow](../packages/engine-cloudflare/README.md#cancellation-and-recovery) can terminate before those steps run.
- `startChild(stepKey, options)` starts a child workflow honoring `options.parentClosePolicy` (`"cancel"` or `"abandon"`) and `options.concurrencyKey`.
- `waitForChild(stepKey, runId)` suspends until `runId` settles and returns its `RunOutcome`.
- `waitForAnyChild(stepKey, runIds)` records one child selection and returns `{ runId, outcome }`. A parked SQLite wait elects the first terminal child commit; if children are already settled when the wait starts, it selects the first available input. Replays return the recorded selection even after all children settle.
- `version(changeId, minSupported, maxSupported)` records a branch in the journal. Give each change a stable, nonempty ID and a range of positive safe integers. On first encounter, a run created on the current revision picks the maximum. An older run reaching a new gate picks version 1. Replays use the recorded value. A selected or recorded value outside the supported range fails with `WORKFLOW_VERSION_MISMATCH`. Keep the older branches available until those runs finish. Engine adapters can reuse `workflowVersionGate` from `@tome/core/engine`.

Call the exported `waitForAnyChild` helper to support both new and existing adapters:

```ts
import { waitForAnyChild } from "@tome/agent/workflows";

const selected = await waitForAnyChild(wf, "first-result", [slow.runId, fast.runId]);
await wf.step("publish", "publishResult", selected);
```

The context method is optional so existing custom adapters still compile. When it is absent, the helper keeps the previous `${stepKey}:${index}` child wait keys and delegates racing to that adapter's own deterministic promise scheduler. An adapter without recorded completion ordering must implement the method before claiming replay-safe wait-any support. SQLite upgrades can seed a selection from the earliest existing child-wait journal row for those keys. No journal reset is needed.

On the built-in replay engines, use this helper rather than native `Promise.race()` over child handles, timers or signals. Plain promise races do not persist their winning decision. Shared concurrency keys are reentrant along an ownership ancestry chain; unrelated roots and sibling branches remain serialized through suspension and wakeup.

On serverless or Durable Object hosts that evict idle instances instead of running background timers, open `SqliteDurableEngine` with `hostTimers: false` and an `onWake` handler. Call `engine.drive()` inside request and `alarm()` handlers to drain runnable work until quiescent and schedule the next wakeup timestamp. On Cloudflare Durable Objects, pass `onWake: createDurableObjectAlarmScheduler(this.ctx.storage)` from `@tome/kit/sqlite/cloudflare`.

A typed signal subscription uses `definition.key(key)`. An empty or whitespace-only key raises a `TypeError` before the workflow starts waiting. For a valid key, the exact string identifies the subscription.

To validate public or webhook signal payloads, define signals with `defineSignal({ name, schema })` from `@tome/agent` and attach them to `WorkflowDefinition.signals`. You can also pass a `SignalDefinition` directly to `runtime.sendSignal()` or `workflowHandle.signal()`. The registered validator checks and transforms the payload. A sender that supplies a validator must use the same signal name and version. Omitted versions default to `1`. A mismatch or rejected payload raises `SignalValidationError` before delivery.

SQLite and PostgreSQL save the signal declarations with the run. A sender without the workflow definition must supply a matching validator for a declared signal. A matching name and version cannot establish that independently written validators behave alike. Share the same definition across processes. For runs without a saved declaration, a worker can still validate a raw signal when the workflow reaches its wait.

On replay, a saved signal must match the name and key in a current subscription. A saved child selection must identify a child in the requested set. If these checks fail, inspect the stored record and the deployed workflow version before retrying.

For an explicitly owned group, use `joinChildren(wf, key, children, { policy: "failFast" })` from `@tome/agent/workflows`. It cancels and drains the supplied group on failure or cancellation. The default `allSettled` waits for all outcomes. The helper returns outcomes in input order and does not adopt other runs or add an automatic join at parent return. `parentClosePolicy` controls child behavior when the parent closes. A tool's `ToolPark` wait observes run IDs without owning their cancellation. See [child waits and ownership](runtime-contract.md#child-waits-and-ownership).

Adapters can expose `ActivityContext.startChild(key, options)` for nested tools and durable hook work. Journal creation under the activity key and preserve the child input on replay. Await the outcome, cancel the child or transfer the wait to the parent workflow before committing the step. Engines may defer child execution until `handle.result()` is called. The runtime's [hook guide](durable-hook-work.md) describes where the capability is used.

The [architecture guide](architecture.md) explains the workflow/activity boundary. Use `@tome/engine-sqlite`, `@tome/engine-postgres`, or `@tome/engine-cloudflare` out of the box, or map each operation to another scheduler while preserving tome result envelopes, signal identities, ownership, cancellation, retry, and replay ordering.

### Read run state safely

Use `getRun` for a quick result check. A nonterminal run appears as `running` there. Engines with `getRunRecord` also expose `queued`, `suspended` and `completing`. Narrow the record by `status` before reading its outcome. A failed run has an error, a cancelled run may have a reason and a completed run has a value. A parent draining children may expose `candidateOutcome` while it is still completing.

When a parent waits for its children, the SQL engines record a candidate outcome. They validate that result before showing or committing it. A completed run requires a JSON value, a failure requires a message, and a cancellation can include a reason. Contradictory fields or a malformed failure stop decoding. Inspect the stored row and restore from a verified backup before retrying.

`RunId<Result>` is a string at runtime. Keep the ID from a workflow or child handle to preserve the result type when calling `waitForRun`. After loading an untyped string from storage, validate any result you plan to treat as a specific shape. For signals, use the key returned by `defineSignal` to infer the payload in `waitForSignal`.

For SQL adapters, `decodeRunSummary` accepts the shared columns in `RunSummaryRow`. It rejects unknown statuses and invalid parent policies. The [run record decoder](../packages/core/src/engine/run-record.ts) and [state tests](../packages/core/test/run-state.test.ts) show the expected mapping.

### Finish an activity transaction

An adapter that supports `ctx.commit` must observe the same promise it returns to the activity. Keep the transaction valid only for the callback. If the activity exits early, cancel an unfinished callback and wait for rollback before saving an alternate result. If storage has already committed, prefer the recorded result. The [activity tests](../test/activity-child-cases.ts) cover both a caller that observes cancellation and one that drops the promise.

### Use the shared adapter helpers

Use `createActivityChildren(stepKey, owner)` from `@tome/core/engine` to track the children of an activity. The helper rejects `parentClosePolicy: "abandon"` before starting a child. The adapter checks ownership on admission and checks the worker lease before changing stored work. Supply its `startChild` to the activity context. Call `await children.finish()` before recording a result or a final failure, including the explicit commit path. For a retry, call `await children.finish("retry")` and invalidate the receipts listed in `children.cancelled`. In memory, pass `children.pending` into the next attempt. The SQL adapters call `recordedActivityChildren(journal)` once per pass and use `.get(stepKey)` to recover pending admissions. Even a normal worker shutdown can interrupt an activity before its result is recorded, without increasing the attempt or crash count. [Ownership rules](runtime-contract.md#child-waits-and-ownership)

For a named activity, declare its input and return value on the function. Pass `typeof activities` as the third type argument of `WorkflowDefinition` so `wf.step` checks the input and infers the result. The engine stores a step that returns no value as `null`. An untyped workflow receives a JSON result and must check its shape. A standalone `ActivityHandler` defaults to JSON input and output. Use `ActivityHandler<Input, Output>` to describe a narrower handler.

An engine reading an activity name from a saved step can use `resolveActivity(activities, name)` from `@tome/core/engine`. It returns `undefined` for missing, inherited or non-callable properties. Follow the engine’s missing-code policy in that case. The handler receives JSON. Check the expected input shape before side effects and validate the returned value before journaling. A dynamic lookup cannot recover the original TypeScript types.

Call `registerWorkflowDefinitions` from `@tome/core/engine` to update a worker’s workflow map. The helper checks the full batch before replacing a version. Each definition needs a nonblank name, a callable `run` method, a positive safe integer version if specified, and distinct signal names. If any definition fails these checks, the map retains its previous values. [Batch registration tests](../packages/core/test/engine-records.test.ts)

`@tome/core/engine` exports `selectWorkflowVersion`, `decodeRunOutcome` and `compareRecordKeys`. An explicit version must match exactly. Omitting it selects the highest registered version. Use the decoder for trusted run rows with the built-in SQL field names. The helper returns `undefined` for unfinished rows. The [record tests](../packages/core/test/engine-records.test.ts) cover missing versions, terminal outcomes and ordering.

A custom conversation store can import `selectQueuedInputs`, `buildInputEntry`, `isStaleWrite` and `addUsage` from `@tome/agent/store/records`. Use `recordPageSize` from the same entry point to truncate fractional limits and reserve space for one lookahead row. Nonpositive limits and `NaN` give zero. Larger limits are capped at `Number.MAX_SAFE_INTEGER - 1`. Pass the returned cursor back with the same query and sort order. The built-in stores reject malformed cursors on reads with a positive page size. For a numeric store, `readRecordCursor` validates the token. Fetch one extra row, then use `recordPage(rows, size, decode)` to return the requested records with a cursor only when more rows exist.

An application that only sends prompts can keep using `@tome/agent`.

## Native cron schedules and phase-checkpoint tasks

In the in-process engine each schedule admits one trigger at a time. Simultaneous triggers share the same overlap and `maxRuns` checks. Other schedules can start independently. A timer that belongs to a replaced, paused or deleted schedule can no longer launch that old occurrence.

With `cancel_previous`, the old run stays active until the engine accepts a replacement. For example, if a manual trigger names an unavailable workflow, fix the name and retry. The failed trigger leaves the remaining run count unchanged. If a timer finds its run ID already in use, it advances to the next deadline and leaves both runs alone.

Engines advertising `supportsSchedules: true` (`InProcessEngine`, `SqliteDurableEngine`, `PostgresDurableEngine`) expose recurring schedules (`createSchedule`, `getSchedule`, `listSchedules`, `updateSchedule`, `pauseSchedule`, `resumeSchedule`, `deleteSchedule`, `triggerSchedule`, all forwarded on `AgentRuntime`). The in-process engine keeps schedules in memory. To keep them across restarts, use persistent SQLite or PostgreSQL storage. Schedules support timezone-aware 5-field cron expressions (`parseCronExpression`, `nextScheduleRun`), fixed intervals, overlap policies (`"skip"`, `"allow"`, `"cancel_previous"`), misfire policies (`"fire_once"`, `"skip"`), and `maxRuns` caps. Use a positive safe integer for the step in a cron field such as `*/15`. For an interval, both `everyMs` and the next timestamp must fit in the safe integer range.

For a single weekday followed by `/n`, `SUN` and numeric `7` normalize to `0` before stepping through weekdays `0`–`6`. Thus `MON/2` selects Monday, Wednesday and Friday. `7/2`, `0/2` and `SUN/2` select Sunday, Tuesday, Thursday and Saturday. Explicit ranges expand their written bounds before normalizing Sunday, so `6-7` selects Saturday and Sunday.

Creating the same schedule ID concurrently returns the stored definition to both callers. Updating a schedule is a separate operation. The in-process, SQLite and PostgreSQL engines capture and validate each request before waiting for storage. Definitions and patches must use plain JSON data properties. Accessors are rejected without invoking them. If a caller reuses an input object, later edits cannot change the pending write. In a custom engine, call `snapshotScheduleOptions(request)` from `@tome/core` before the first await. Use the returned copy both to calculate the next deadline and to save the record. From `@tome/core/engine`, use `assertScheduleId` for operations on a stored ID, `snapshotScheduleFilter` for listing schedules and `validateScheduleOptions` for a policy check alone. [Schedule contract](../packages/core/src/engine/schedules.ts)

Engine authors can use `createScheduleRecord` and `updateScheduleRecord` from `@tome/core/engine` with the validated snapshot and the engine clock. A metadata update keeps the current deadline. A new schedule specification or a resume recalculates it. A schedule at its run limit stays paused. Set `maxRuns: null` and `paused: false` together to remove that limit and resume. Assigning `input: null` replaces the workflow input with JSON null. [Record and storage helpers](../packages/core/src/engine/schedule-record.ts)

For workflows that prefer explicit state-machine checkpoints without writing deterministic replay bodies by hand, use `defineCheckpointTask()` from `@tome/core/engine` (re-exported from `@tome/agent`). Each phase handler runs inside a journaled activity and returns a serializable transition (`running`, `sleeping`, `waiting`, `completed`, or `failed`), so phase bodies can call non-deterministic APIs freely while retaining tome's crash recovery, signals, timers, and cancellation.

New tasks journal the value returned by `initial(input)` before the first phase. An engine with versioned replay can also reopen tasks written by the earlier initializer. Give external writes in a phase an idempotency key whenever the write and the returned checkpoint use different transactions. An interruption between them can repeat the write.

### 3. Wrap with `defineEngineFactory()` and plug into `createRuntime()`

`defineEngineFactory()` validates the name and freezes the factory. Call `create()` to open an engine. For example, this Node program gives the engine its own SQLite connection.

```ts
import { sqliteEngineFactory } from "@tome/engine-sqlite/node";

const engine = await sqliteEngineFactory.create({ path: "./jobs.sqlite", synchronous: "FULL" });
console.log(engine.durableStartIds); // true for this file-backed database
await engine.close();
```

Pass a created engine to `createRuntime({ models, store, engine, ownsEngine: true })`, or use it directly for core-only workflows as shown in the [SQLite package guide](../packages/engine-sqlite/README.md). When sharing an open connection with a conversation store, pass `{ db }` to the factory. The caller closes the shared connection after both users finish. Run [examples/custom-engine-factory.ts](../examples/custom-engine-factory.ts) for a complete engine wrapper with capability forwarding.

### 4. Verify with the conformance suite

Run `registerEngineConformance()` from `@tome/agent/conformance` against your adapter. It uses `node:assert/strict` and works with Vitest, `node:test`, Jest, or Bun:

```ts
import { registerEngineConformance } from "@tome/agent/conformance";
import { describe, it } from "vitest";
import { myEngineFactory } from "./my-engine.ts";

registerEngineConformance({ describe, it }, "MyEngine", async (use) => {
	const engine = await myEngineFactory.create({ endpoint: "localhost:7233" });
	try {
		await use(engine);
	} finally {
		await engine.close();
	}
});
```

If you also write a custom `ConversationStore`, verify it with `registerStoreConformance()` from `@tome/agent/conformance`. Exercise the optional capabilities your application uses, installed-package imports and declarations, and the scheduler's real interruption/restart boundary separately. A delegating wrapper example does not establish a vendor integration. See [API reference](api/README.md) and [operator recovery](operations.md).

## Missing activities and patch revisions

SQLite and PostgreSQL default to `missingCodePolicy: "wait"`. An unavailable activity parks the run. A worker with the matching workflow and activity can claim it after registration or restart. An unavailable workflow version stays pending for a compatible worker or migration. Operators can select `"fail"` for older unavailable versions and missing activities. An older worker leaves newer versions to compatible workers.

For a patch within one numbered workflow version, set `revision` to a stable deployment identifier when helpers, configuration, or different bundles influence replay. A recorded `wf.version()` choice survives future deployments. Pre-upgrade database rows and Cloudflare instances created without revision metadata take branch 1 at their first unrecorded gate. On Cloudflare, register definitions on both the submitting engine and the executing handler. [Workflow upgrade examples](../packages/engine-sqlite/test/workflow-upgrades.test.ts)

SQLite and PostgreSQL support `supervision: "drain"` on a workflow definition. The parent stays in `completing` until its owned children settle. A tool that observes independent runs can opt into cancelling and draining the others with `cancelRemaining: true` on an `any` or `failFast` wait. An owned subagent uses its own conversation and has a separate cancellation lifecycle. [Subagent API](api/agent/subagents.md)

When a SQLite or PostgreSQL migration supplies a replacement journal, removing a signal wait makes its consumed signal available again. Removing a step resets its retry bookkeeping. Keeping the journal preserves recorded results. The engine commits the replacement history and run version together. [PostgreSQL replay example](../packages/engine-postgres/test/run-migration.test.ts)

## Pick a transaction boundary

- For application writes and the journal entry of a step, use [native transactions](atomic-workflow-admission.md). On PostgreSQL, pass the same [adapter](../packages/engine-postgres/README.md#share-application-writes) object to the engine and store. Each worker can use its own pool.
- For managed Cloudflare Workflows, use [shared ownership](../packages/engine-cloudflare/README.md#own-a-conversation) when a supervising task must wait for conversation turns. The workflow binding creates instances outside SQL. If a single local database commit is essential, use the SQLite engine in a Durable Object with alarms.

## Split SQLite execution across processes

Use [worker partitions](../packages/engine-sqlite/README.md#route-jobs-to-dedicated-workers) to assign work by a positive integer in the job input. tome agent turns, compaction and nested tool runs supply `conversationId`. A supervisor can handle unassigned work on the null partition and start a process for each active conversation. Keep approvals and credentials under the host’s control.

## Hand off a nested wait

An activity can launch a child and await its result locally. If a tool suspends while its nested calls are waiting, the owning workflow can take over the wait. The engine keeps the child linked to the parent for completion and cancellation.

To support VM release, provide a task tree that can report durable waits and implement `ChildRunHandle.handoff()` for activity children. Handing off must release the local result waiter without cancelling the child. A suspended parent waiting by run ID must let a signalled child run after a worker restart, including with one worker slot. The normal cancellation path must still drain owned work. See [nested tool waits](runtime-contract.md#activities-tools-and-replay) and the [recovery test](../packages/tools/test/codemode-parking.test.ts).

A worker can stop after the tool saves its wait but before the engine journals the step. When retrying a step with previous child admissions, expose `ActivityContext.restoreChildHandoffs(runIds)`. The agent supplies the IDs it saved for that tool. Keep only matching children from that step alive during cleanup. Ignore unrelated IDs and continue to require a fresh handoff for any child opened on this attempt. The [engine tests](../test/activity-child-cases.ts) exercise both paths.

The in-process, SQLite and PostgreSQL engines implement handoff. An adapter without the required observations or handle method can keep the existing local waiter. Only a persistent engine and store can resume after the process exits.
