# Runtime contract

This reference describes the guarantees behind the [agent guide](building-an-agent.md). The [source guide](layout.md) explains an agent turn and compaction. The [engine guide](engines.md) covers adapter implementation.

A running task can own a conversation. The [conversation ownership contract](task-owned-conversations.md) covers active and historical owners, atomic setup, shared application tables and adapter support.

## Component ownership

| Component           | Owns                                                                                                                             |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `AgentRuntime`      | Registers agents, extensions, workflows, and activities. Accepts conversation submissions, dispatches runs, and exposes handles. |
| `ConversationStore` | Entries, submissions, conversation state, usage, replay memos, and pending dispatch records.                                     |
| `DurableEngine`     | Workflow scheduling, keyed step results, timers, signals, child relationships, and cancellation.                                 |
| `EngineFactory`     | A named `create(options)` factory that returns an engine. The engine determines persistence and scheduling.                      |
| `SqliteDatabase`    | SQL execution and transactions used independently by the store and engine. Sharing a database does not merge their APIs.         |
| `LiveStreamSink`    | Process-local progress notifications. Committed entries remain the source of recovered transcript content.                       |

`createRuntime({ models })` supplies `MemoryConversationStore` and `InProcessEngine`. Both lose their state when the process exits. A persistent store alone preserves conversations, but does not recover an interrupted workflow. A persistent engine alone does not preserve an in-memory conversation store.

## Persistence capabilities

The in-process engine and the replay test engine [capture a start request](../packages/agent/src/engine/memory-admission.ts) before waiting for a start hook. Each accepted run uses the submitted ID, input and trace. If a hook rejects a start, a caller waiting on that ID can retry. For a [transactional start](../packages/agent/test/transactional-admission.test.ts), the store publishes the run only on commit.

`SqliteDurableEngine` advertises `durableStartIds: true` only when its database declares `persistent: true`. The Node SQLite adapter detects file backing through SQLite. In-memory and temporary databases do not advertise persistent start IDs. A custom database adapter declares persistence explicitly.

`durableStartIds` means that repeated starts with one run ID converge on the same run across processes and restarts, including after settlement. The runtime uses this capability to recover an accepted submission whose dispatch was interrupted. A wrapper forwards the backend's capability rather than assuming it.

For Node SQLite, `synchronous: "FULL"` requests an fsync at each commit. Persistence across process restarts and durability during power loss are separate properties. The filesystem must honor the requested synchronization.

The optional [`@tome/core/sqlite/jsonl/node` backend](../packages/core/docs/sqlite-jsonl.md) implements the same database contract with a JSONL journal and an in-memory SQLite query engine. It has one local writer, replays the journal at open, and supports a restricted SQL subset. Its guide defines its locking, recovery, and memory limits. It does not provide concurrent store connections or multi-host coordination.

Conversation entries accept finite timestamps and JSON data. Omit `data` when the value is absent or use `null` to store an explicit JSON null. A nested `undefined` is invalid. If one entry in an append batch fails validation, the store must leave the previous head and history intact. Changing the input after an append cannot change the stored record.

## Retry identities

| Identity                                 | Scope                   | Repeated operation                                                                            |
| ---------------------------------------- | ----------------------- | --------------------------------------------------------------------------------------------- |
| `createConversation({ idempotencyKey })` | One conversation store  | Returns the original conversation and preserves its current agent configuration and metadata. |
| Submission `requestId`                   | One conversation        | Returns the original submission for the same type. A different type raises `TypeError`.       |
| Workflow `runId`                         | One engine              | Reuses the engine's existing run. Persistent reuse requires `durableStartIds`.                |
| Workflow `stepKey`                       | One workflow run        | Reuses a committed step result rather than invoking its activity again.                       |
| Signal `key`                             | One run and signal name | Deduplicates delivery of that signal.                                                         |

Conversation store idempotency keys, memo scope keys and submission request IDs must be non-empty, well-formed Unicode strings with no NUL characters. tome compares them exactly. `createConversation({ agent: blueprint.config, idempotencyKey })` commits initial agent state with the keyed creation on the built-in stores. Reusing the key does not reset later configuration. `agents: [blueprint]` still registers its tools and hooks at runtime startup. `fromAgent()` and `run()` create a fresh conversation on every call.

The memory store retains creation keys only for its lifetime. SQLite retains them across reopen and resolves concurrent keyed creates on separate connections. Custom stores must advertise `supportsIdempotentConversationCreation`; the runtime rejects a keyed create otherwise.

Accepted inputs include a pending dispatch record. With a capable persistent store and engine, startup recovers that dispatch with its original run ID. No transaction spans a remote service and the engine journal.

## Atomic message admission and host state

`conversation.submitWithState(draft, update)` runs state changes and submission admission in one store transaction. Its callback receives only `getState`, `putState`, and `updateState`. Each method takes a conversation ID. A duplicate `requestId` skips the callback. A callback error or rejected admission rolls back both state and admission, and runtime notifications follow the commit. Any submission draft (`input`, `write`, or `continue`) can include `notify: { runId, key, signal? }` to deliver a durable workflow signal (defaulting to `SUBMISSION_SETTLED_SIGNAL`, `"tome.submissionSettled"`) carrying a `SubmissionSettledSignal` payload when that submission settles, including across restarts, writes, and aborts.

This capability requires `supportsAtomicSubmissionState: true` and `admitSubmissionWithState`. The built-in memory, SQLite and PostgreSQL stores implement it. A file-backed SQLite store retains the committed state and request IDs across restarts. Unsupported stores reject the operation before calling the callback.

With `conversation` from the [persistent agent setup](building-an-agent.md#3-open-the-persistent-runtime), an accepted webhook can increment state once:

```ts
const submission = await conversation.submitWithState(
	{ type: "input", content: "Check order 42", requestId: "webhook:event-7" },
	async (tx) => {
		await tx.updateState<number>(conversation.id, "webhook.count", (count) => (count ?? 0) + 1);
	},
);
const settled = await submission.wait();
console.log(settled.settlement);
```

Callbacks use only their supplied transaction handles. Calling the outer store, database, or conversation from inside a callback can wait on the transaction that is already held. Network calls cannot roll back with local state. A callback can run again after an unacknowledged transaction outcome, so keep external effects outside it.

The [workspace inbox](../apps/workspace/docs/background-tasks.md) implements scheduling and delivery for the tome app. The following example is for an independent application with its own database table.

### SQLite host transactions and an application outbox

`SqliteConversationStore.transaction()` supplies `{ store, sql, sequence }` for application SQL and conversation operations on one database transaction. All conversation writes in that transaction share its state sequence. The supplied handles belong to that callback. Nested conversation transactions are rejected.

For an existing SQLite `db`, `store`, and `conversation`, this transaction records an audit entry and a pending delivery together:

```ts
await db.exec("CREATE TABLE IF NOT EXISTS app_outbox (id TEXT PRIMARY KEY, body TEXT NOT NULL)");
await store.transaction(async ({ store: tx, sql }) => {
	await tx.appendEntries(conversation.id, [{ kind: "delivery_requested", data: { deliveryId: "delivery-7" } }], {
		idempotencyKey: "delivery-7",
	});
	await sql.run(
		"INSERT INTO app_outbox (id, body) VALUES (?, ?) ON CONFLICT(id) DO NOTHING",
		"delivery-7",
		JSON.stringify({ destination: "customer-42", text: "Your order shipped" }),
	);
});
```

tome does not claim or deliver these application outbox rows. An application dispatcher owns row claims, retries, and acknowledgments. It passes the stable delivery ID to a receiver that honors idempotency, or reconciles an uncertain result. Committing a row does not make the remote effect exactly once. Store-level submission admission also does not itself dispatch a runtime run.

## Application documents and job admission

Use `store.transaction()` to commit scoped documents and application data together. On the native engines, `engine.startRunInTransaction(tx, options)` can admit a job in that same commit. For task-scoped documents, the engine binds their creation and retirement to the run lifecycle. [Document scopes and history](documents.md) · [Atomic admission](atomic-workflow-admission.md) · [Review and approval example](../examples/document-review.ts)

## Activities, tools, and replay

The workflow engine records an activity's JSON result after the activity returns. An interruption after a remote effect and before that record can invoke the activity again. External idempotency keys derive from `(runId, stepKey)`, not the attempt number. Activity heartbeats and deadlines do not roll back remote work. For local SQLite application tables, conversation state, or scoped documents sharing the engine's database, wrap the mutation in `ActivityContext.commit(fn)` and `store.joinTransaction(tx)` so the application write and workflow step journal commit or roll back in one transaction. [Atomic commits](atomic-workflow-admission.md)

Built-in agent writes use stable store keys. Each direct or nested tool records its replay policy before the body runs. Recovery can repeat an interrupted execution only when both the original and the current definition specify `replay: "safe"`. If either definition uses `"unsafe"` (the default), an interrupted call returns an `interrupted` error. A saved result or a committed park takes precedence. Waking from a park starts a separate execution round. The application still needs to check whether a remote effect succeeded.

Older stores can contain a start token for an unsafe call or a restart count for a safe call. Recovery respects both. If an older adapter recorded neither, the store cannot distinguish an attempt from a first invocation. Drain those calls before changing replay policies.

Top-level and nested calls run their `beforeTool` hooks before execution. A sleeping gate checks the entire hook chain again on a signal or deadline, using the original arguments. New waits on engines with buffered signals also recheck on registry publication or runtime reopen. After execution begins, recovery uses the committed decision, result or park. Hook callbacks can replay before their activity result is journaled. At `onYield`, `afterTools`, and `afterRun`, a hook can start an owned workflow for durable work (`HookApi.runWorkflow`), and tools can start tool-owned child workflows (`ToolExecutionApi.runWorkflow`). Both hooks and tools can inspect persisted history via `entry()` and `entries()`, and `RunSummary.firstEntryId` identifies the run's starting entry. [Durable hook and tool workflows](durable-hook-work.md)

## Child waits and ownership

Native engines drain owned work by default. A child inherits its parent’s supervision setting unless its workflow overrides it. Use `supervision: "manual"` to choose when to join, or `parentClosePolicy: "abandon"` to detach one child. While a supervised parent is `completing` it waits for its owned children. Its candidate outcome survives a SQLite restart. [Supervised job example](../examples/supervised-workflow.ts)

A supervised child waiting for that parent would prevent both from finishing. Native child waits check explicit waits and automatic ownership waits together, even while the parent is still running. They reject a cycle with `WAIT_CYCLE`. For example, pass the required input to the child when starting it instead of asking it to wait for the parent’s final result.

In the in-process and replay test engines, a call to a child handle’s `result()` registers a wait for as long as the call is pending. This applies to workflow and activity handles, including manual supervision. Cancelling an owner or closing the engine signals its owned children first. A repeated start that finds the original completed child returns its saved outcome without adding it back to the parent's live children. In-process retention limits still apply. Unrelated runs with the same concurrency key wait in admission order. A descendant can run alongside its ancestors so the owner can wait for its result. Siblings with the same key take turns.

`joinChildren(wf, key, children, options)` from `@tome/agent/workflows` joins a group of `ChildRunHandle` values that the caller explicitly owns:

- `allSettled`, the default, waits for every outcome.
- `failFast` cancels the supplied group after the first failed or cancelled child, then waits for every child to settle.
- Run cancellation during the join cancels and drains that group in `nonCancellable()` before propagating the cancellation.

Results follow the input order. The helper does not discover or adopt other runs. Pass only handles whose cancellation belongs to this parent. The native engines also drain owned work when the parent returns. A child started with `parentClosePolicy: "abandon"` can outlive its parent.

`waitForAnyChild(wf, key, runIds)` records one selected outcome on the built-in replay engines. Native `Promise.race()` does not record the winner. Adapters without a native recorded selection must provide equivalent deterministic completion ordering before claiming replay-safe wait-any behavior.

A tool's `{ kind: "wait", runIds, policy }` observes existing runs without taking ownership. `allSettled` returns all outcomes in input order. `any` returns one terminal outcome. `failFast` wakes on the first non-completed outcome or after all complete. These waits leave other runs running, including when the waiting tool is cancelled.

Nested calls made by `api.executeTool()` are owned by the calling tool. Returning from or cancelling that tool cancels and drains its unfinished nested calls. A safe parent can reattach after restart by using the same nested call key. An interrupted unsafe parent does not rerun its body and cancels its owned nested work. Aborting the context passed to one `NestedToolCall.result(context)` detaches that waiter only. It does not cancel the child or other result waiters.

### Nested call targets

An optional `subject(args)` on a registered tool returns a small JSON object. The runtime calls this synchronous function for a nested invocation that passed validation and its gates. It uses a copy of the approved arguments, including rewrites made after a wait. A rejected call and a direct model call have no subject. A subject identifies the intended target even when execution fails. Check the result before reporting success.

The target is saved with the nested result. A committed replay reads that value. A retry before commit may run the projection again, so keep it deterministic and free of effects. Undefined object fields are omitted. If the projection throws, produces invalid data or exceeds 1,024 UTF-16 code units in compact JSON, the runtime omits it and adds a `subject_dropped` warning. Tool success and output stay unchanged. [Limits and replay](../packages/agent/test/nested-subject.test.ts) · [Gate rewrites](../packages/agent/test/nested-gates.test.ts)

A tool using `policy: "any"` can set `until` to an absolute integer timestamp in milliseconds. The first child result disarms the timer. If the timer wins, the tool wakes with `kind: "timeout"`. The same deadline applies across restarts. With `cancelRemaining`, pending owned runs are cancelled and drained before the tool resumes.

Code Mode uses `ToolExecutionApi.suspendedNestedRunIds(keys)` when all outstanding calls are durable nested tools. The runtime checks the task tree and releases the activity’s local result waiters. The workflow continues waiting by run ID. Engines without this capability keep the live VM. [Engine integration](engines.md#hand-off-a-nested-wait)

Nested `tool_parked` events contain the child's `runId` and its `parentRunId`. The child ID is the address for its signals. Persist that ID with a pending approval so a restarted application can signal the same child.

## Committed document and task-tree views

`runtime.watchDocument()`, `runtime.watchDocuments()` and `runtime.watchTaskTree()` return complete committed snapshots with a cursor by default. Document watches with `includePending: true` also report [unsaved progress](../packages/agent/docs/observation.md#show-unsaved-progress) on the same store. On SQLite, a second process can open a read-only handle, observe changes, and resume after a disconnect. An expired cursor gives the reader a fresh baseline. [Observation guide](../packages/agent/docs/observation.md)

## Conversation views and live progress

`await conversation.watchView({ limit, after, namespaces, pollIntervalMs })` acquires a full `ConversationView` before it returns. The handle's `value` contains the initial entries, usage, active run, selected state namespaces, and `live` progress. `start()` receives subsequent full values. `observeView(observer, options)` exposes the same acquisition through `NativeObserver`.

```ts
const watch = await conversation.watchView({ namespaces: ["webhook.count"] });
console.log(watch.value.entries);
watch.start(async (call) => {
	if (call.kind === "value") console.log(call.value.state, call.value.live);
});
await conversation.waitForIdle();
await watch.stop();
```

SQLite reads the committed fields in one read transaction. Successful commits through that store handle refresh the view, including `store.transaction()` writes. Runtime notifications also refresh it. Custom stores retain their own consistency unless they implement `readTransaction`; direct writes need `subscribeCommits` to notify views.

On persistent SQLite stores, `watchView()` also polls the database observation revision (`pollIntervalMs`, default 200 ms; set `0` to disable polling) so committed entries, state, usage, and active-run updates written by another process or separate store handle refresh automatically. Slow listeners receive the newest pending full value, and callbacks never overlap. Views are not an ordered event log or a patch protocol. Stop the watch or detach the observation when the consumer closes.

`live` retains assistant generation and tool progress from the current run's local events and durably batched store checkpoints (`progress.partialIntervalMs`, `progress.outputIntervalMs`, `progress.persist`, default `100` ms / `true`), so a consumer can attach during a long generation or tool call and recover partial output across restarts via `conversation.liveProgress()` and `ConversationView.live`. Tool progress obeys the tool's output limits. When a process crashes or restarts mid-generation, `progress.interruptedModelStream` controls recovery (`"commit_partial"` commits the last persisted partial assistant message marked `stopReason: "aborted"`, `"commit_and_retry"` commits it and retries, `"retry"` re-runs the call from scratch). When an unsafe tool is interrupted mid-execution, tome attaches the last persisted partial output to the interrupted tool result (`details.partialOutput`) so the model sees how far the command progressed. The runtime clears draft progress after committing the result. If cleanup fails, the committed result stands. The host receives a `store.deleteProgress` diagnostic and stale draft rows may remain. Committed entries, state, usage, and active run recover from storage. Reconnect by acquiring a new view and merging its snapshot with `ConversationTranscript`.

If the last checkpoint write fails during interruption, `onReport` receives `host_error` with callback `store.putProgress`. A failed tool progress cleanup reports `store.deleteProgress`. Keep the reporting hook synchronous and nonthrowing. The original interruption still reaches the caller, and recovery can use only the progress already stored.

## Completing a turn

An answer and a tool that ends the turn both wait for unfinished owned subagents. Input accepted during settlement can continue the same run with a fresh turn budget. If the worker's `turn.afterRun` activity rejects, the workflow runs `turn.finishRun` before reporting the failure. A rejection without a reason still counts as a failure. This applies to errors that escape the activity. An extension can also report a hook error without failing the activity.

When the context reaches a configured summary threshold, the runtime looks for a boundary that keeps tool requests with their results. A failed background summary leaves the current request running. A failed blocking summary stops the request. If the provider rejects an oversized prompt and the recovery summary fails, the request retains the provider's original error.

## Cancellation

`conversation.abort({ runId, reason })` checks the active run for this conversation. An idle conversation or a different run ID makes the operation a no-op. The optional reason is a string. The runtime targets the selected run during cleanup. Calling `abort()` or `abort(reason)` selects the current run when handling the request.

When a parent reloads delegated work, it matches each child by conversation ID. Two children can share a display ID and still have independent outcomes.

When a parent stops, cleanup cancels its unfinished owned subagents and waits for running children to stop. If a child started before the parent recorded its run ID, cleanup looks up the active run in the child's conversation. It skips finished children, detached children and children of other runs. A failed cancellation is reported through the host error callback and does not prevent cleanup of the other children.

Cancellation requests a stop. It cannot undo an external action that already took effect. A queued input survives cancellation when submitted with `onAbort: "keep"`. Refresh the conversation snapshot after stopping to see any successor.

## Shutdown and restart

When an application supplies a store or engine, runtime ownership defaults to false. Set `ownsEngine` or `ownsStore` when the runtime should close that component. `SqliteConversationStore.open(db)` and `SqliteDurableEngine.open(db)` default to `ownsDb: false`. Node factory openers own their database by default. If `SqliteConversationStore.open(db, { ownsDb: true })` fails during setup, the store closes the connection. If closing also fails, the resulting `AggregateError` retains the setup error as its cause and lists both failures in order. A borrowed connection stays with its caller. [Database ownership tests](../packages/agent/test/host-transactions.test.ts)

Close the runtime before closing the shared database. Graceful SQLite engine shutdown releases local runs for recovery and preserves parked waits. Cancellation is a different operation: it requests cancellation and runs the relevant cleanup. `nonCancellable()` shields cleanup from run cancellation, but engine shutdown and lease loss can still interrupt it.

On restart, open the same persistent data and register the same agents, extensions, custom workflows, and activities before recovery. Reacquire conversations with `openConversation()`, submissions with `runtime.submission()`, and custom workflows with `runtime.workflow(runId)`. Persisted workflow names, activity names, and step keys require compatible code, side-by-side multi-version registration, `wf.version()`, or an explicit migration (`WorkflowDefinition.migrate` or `engine.migrateRun()`). [Upgrading in-flight workflows](operations.md#upgrade-in-flight-workflows)

## PostgreSQL transactions and managed workflows

Use one PostgreSQL adapter object for the engine and store in each process. An application transaction and an activity commit can both include document writes, conversation changes and native run admission. Do all work through the bound handle. [Transaction guide](atomic-workflow-admission.md)

Managed Cloudflare Workflows can supervise owned turns when the handler and client share a persistent coordinator. The service binding and coordinator commit independently. [Managed ownership](../packages/engine-cloudflare/README.md#own-a-conversation)

## Retrying a conversation fork

Stores advertising `supportsIdempotentForks` must honor `idempotencyKey` for creation and fork in the same key space. Check the owner, parent and fork entry on reuse. Persist the key in the transaction that creates the conversation. Repeating the initial agent configuration must preserve later changes. [Fork a helper](task-owned-conversations.md#start-a-helper-with-history).
