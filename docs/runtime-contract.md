# Runtime contract

This reference describes the guarantees behind the [agent guide](building-an-agent.md). The [source guide](layout.md) explains an agent turn and compaction. The [engine guide](engines.md) covers adapter implementation.

A running task can own a conversation. The [conversation ownership contract](task-owned-conversations.md) covers active and historical owners, atomic setup, shared application tables and adapter support.

## Queued storage requests

`scanEntries()` captures the conversation ID, inclusive entry bounds and sort order when called. Reusing the query cannot redirect a pending scan, including one inside `readTransaction()`.

Conversation creation, forks, entry batches, state writes and memo writes capture the supplied data and retry keys before waiting for a writer. An append uses one captured retry key, usage record and memo destination throughout validation and commit. Reusing a request object after making one of these calls does not change the queued data. Callback functions such as a memo builder still run inside the transaction. Treat their captured variables as immutable until the call settles.

Close the store you opened. A store borrowed from `transaction` is valid for the callback and rejects `close()`. Await joined work before returning. A conflicting task lifecycle change in memory invalidates the draft so a retry can read fresh state.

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

For Node SQLite, a process restart preserves committed changes. With the default `synchronous: "NORMAL"`, losing power can erase recent commits, including a signal that woke a waiting workflow. With `synchronous: "FULL"`, SQLite requests a sync at each commit. The filesystem must honor that request. In either mode an external effect can succeed before the engine saves its result. Give the destination a stable request key if retries must have only one effect.

The optional [`@tome/kit/sqlite/jsonl/node` backend](../packages/kit/docs/sqlite-jsonl.md) implements the same database contract with a JSONL journal and an in-memory SQLite query engine. It has one local writer, replays the journal at open, and supports a restricted SQL subset. Its guide defines its locking, recovery, and memory limits. It does not provide concurrent store connections or multi-host coordination.

Conversation creation, submission and entry timestamps use safe integer milliseconds. Entries accept JSON data. Omit `data` when the value is absent or use `null` to store an explicit JSON null. A nested `undefined` is invalid. If one entry in an append batch fails validation, the store must leave the previous head and history intact. Changing the input after an append cannot change the stored record.

If caller code writes to the same memory store during an append, a state update, a memo write or a usage charge, the store rejects the outer write when its snapshot is stale. This check covers callbacks and JSON validation. The store leaves the rejected operation's retry key available and never replays the callback. Inside a transaction, catching the rejection permits successful inner writes to commit. Propagating the error rolls back the transaction. [Memory reentry tests](../packages/agent/test/memory-reentry.test.ts)

`readContext` scopes cached ranges to the store and conversation that supplied them. Reusing a `ContextCache` across stores cannot combine chats with matching IDs. A forward history cutoff hides intervening entries in both cached and fresh reads. The cache holds up to 64 conversations by default. Set its size to zero to bypass storage.

## Retry identities

A run submission captures its ID, JSON input, trace and execution options before asynchronous dispatch. A signal delivery captures its destination and payload together. Signal waits use the requested addresses and deadline, and a child selection uses the list passed at the call site. Reusing a request or a list after making the call cannot redirect pending work. Across replays the workflow must still reconstruct the same requests from recorded state.

| Identity                                 | Scope                   | Repeated operation                                                                                             |
| ---------------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------- |
| `createConversation({ idempotencyKey })` | One conversation store  | Returns the original conversation and preserves its current agent configuration and metadata.                  |
| Submission `requestId`                   | One conversation        | Returns the original submission for the same type. A different type raises `TypeError`.                        |
| Workflow `runId`                         | One engine              | Reuses the engine's existing run. Persistent reuse requires `durableStartIds`.                                 |
| Workflow `stepKey`                       | One workflow run        | Reuses a committed step result rather than invoking its activity again.                                        |
| Signal `key`                             | One run and signal name | Deduplicates the accepted value. See [remote retries](engines.md#1-implement-the-seven-durableengine-methods). |

SQLite and PostgreSQL signal acceptance requires a stored receipt before returning `"duplicate"`, in both engines and conversation stores. A suppressed insertion with no matching receipt rejects without acknowledging delivery. Retry the same address after storage recovers. Genuine duplicates preserve the first payload, and consumption retains the receipt for later retries.

Conversation store idempotency keys, memo scope keys and submission request IDs must be non-empty, well-formed Unicode strings with no NUL characters. tome compares them exactly. `createConversation({ agent: blueprint.config, idempotencyKey })` and `fromAgent(blueprint, { idempotencyKey })` share creation keys in the same store. Both commit the initial agent state with the conversation. Retrying a key preserves later configuration changes. Register `agents: [blueprint]` at runtime startup so recovered work can use its tools and hooks. Without a key, both methods create a new conversation. `run()` always creates a new conversation.

The memory store retains creation keys only for its lifetime. Persistent SQLite and PostgreSQL databases retain them across restarts. SQLite also resolves concurrent keyed creates on separate connections. Both creation methods reject a key if a custom store does not advertise `supportsIdempotentConversationCreation`.

PostgreSQL [maintenance](../packages/engine-postgres/README.md#prune-expired-memos-and-retry-keys) preserves creation and fork keys. While any conversation in the store has an active run, maintenance leaves all memos and retry keys intact.

On SQLite, `getConversationIdByCreationKey(key)` looks up an existing conversation ID without creating a conversation or claiming the key. A missing key returns `undefined`. Validate the caller and compare the original request before returning any stored result.

For usage recorded directly or with an entry, token counts must be nonnegative safe integers and costs must be finite and nonnegative. The built-in memory, SQLite and PostgreSQL stores validate the incoming record and aggregate totals before committing. A rejected write leaves its retry key available. Older rows remain readable, but an invalid aggregate must be corrected before another charge can be added.

Accepted inputs include a pending dispatch record. With a capable persistent store and engine, startup recovers that dispatch with its original run ID. No transaction spans a remote service and the engine journal.

Stores that implement `acknowledgeRunDispatch` must return `true` for repeated checks by the current run and `false` when ownership has changed. Before the first turn, the worker reports a store error and retries this check once with the same run ID. It stops immediately on lost ownership, cancellation or engine interruption. A second store error prevents the model call.

## Atomic message admission and host state

The built-in stores check each draft against the schema they use to read saved submissions. A malformed draft raises a `TypeError` before the store reserves a request ID, starts a run or invokes the state callback. You can correct it and retry with the same request ID. Use `whenBusy: "followUp"` to queue input, `"steer"` to direct a running turn or `"reject"` to refuse a busy conversation. Withdrawing a queued request keeps its original receipt. Use a fresh request ID to send that message again.

`conversation.submitWithState(draft, update)` runs state changes and submission admission in one store transaction. Its callback receives only `getState`, `putState`, and `updateState`. Each method takes a conversation ID. A duplicate `requestId` skips the callback. A callback error or rejected admission rolls back both state and admission.

The built-in memory, SQLite and PostgreSQL stores support this operation. A file-backed SQLite store retains the committed state and request IDs across restarts. A custom store must expose both `supportsAtomicSubmissionState: true` and `admitSubmissionWithState`. If a task-owned conversation admits work through `tx.store`, that store needs both capabilities too.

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

### Settlement notifications

An `input`, `write` or `continue` draft can include `notify: { runId, key }`. After settlement, the runtime tries to send a `SubmissionSettledSignal` payload to that workflow. The default signal name is `SUBMISSION_SETTLED_SIGNAL` (`"tome.submissionSettled"`). Set `notify.signal` to use a different name.

Settlement and signal delivery are separate writes. A crash between them can leave a workflow waiting even after restart. A closed or missing target leaves the submission settled.

`handle.wait()` and `handle.status()` reject if the saved submission disappears. Closing a runtime rejects pending submission waits immediately. A caller can stop waiting without cancelling the run. If `conversation.abort()` loses the worker connection before it confirms cancellation, it rejects. Recheck the run before assuming the work stopped.

Save the submission ID. If the signal is missing, look up the handle with `await runtime.submission(id)` and check `await handle.status()` if it exists. To retry notification after settlement, submit the same draft in the same conversation with its original `requestId`. The runtime uses the saved result, target and key and skips the state callback.

### SQLite host transactions and an application outbox

The [workspace inbox](../apps/workspace/docs/background-tasks.md) implements scheduling and delivery for the tome app. The following example is for an independent application with its own database table.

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

Failed runs expose `error.message`. Use `error.name` and `error.code` when present. A custom engine or a failure recorded by an earlier engine can omit either field.

The workflow engine records an activity's JSON result after the activity returns. An interruption after a remote effect and before that record can invoke the activity again. External idempotency keys derive from `(runId, stepKey)`, not the attempt number. Activity heartbeats and deadlines do not roll back remote work. For local SQLite application tables, conversation state, or scoped documents sharing the engine's database, wrap the mutation in `ActivityContext.commit(fn)` and `store.joinTransaction(tx)` so the application write and workflow step journal commit or roll back in one transaction. [Atomic commits](atomic-workflow-admission.md)

Built-in agent writes use stable store keys. Each direct or nested tool records its replay policy before the body runs. Recovery can repeat an interrupted execution only when both the original and the current definition specify `replay: "safe"`. If either definition uses `"unsafe"` (the default), an interrupted call returns an `interrupted` error. A saved result or a committed park takes precedence. Waking from a park starts a separate execution round.

Tool memos keep the same logical call scope across wakes. New memo addresses encode the run ID, logical step key and memo key as separate JSON tuple members, so `:` inside an ID or key cannot join two scopes. When a current memo is absent, reads check version 2 addresses and earlier round-specific records while retaining the old records. Saved nested intents keep their invocation and usage identities. An unfinished unsafe intent follows interruption recovery. Earlier delimiter-based addresses can already be ambiguous; a conflicting saved nested request fails instead of repeating the action. After version 3 records are written, resume those runs only on upgraded workers. [Memo scope and migration tests](../packages/agent/test/tool-memo-scopes.test.ts)

A submission can finish with `status: "done"` after the model receives an interrupted tool result. Check the tool result and confirm the remote effect before retrying.

A conversation store must append a tool result and its completion record atomically when the append includes `memo`. The runtime checks the saved call, tool name, entry ID and error status before publishing that completion. A missing result stops the batch before `afterTools` can change the conversation. [Checkpoint tests](../packages/agent/test/tool-checkpoints.test.ts)

Await tool writes before returning. After execution settles, the runtime rejects new state and memo writes through that execution API, progress updates, nested calls and workflow launches. A listener receives a copy of streamed diagnostics. Output limits trim text while preserving the positions of images and the retained labels. [Tool lifetime tests](../packages/agent/test/tool-lifetime.test.ts) · [Result tests](../packages/agent/test/tool-results.test.ts)

If recovery finds a cancelled nested tool that can still run, concurrent workers use a single recorded retry ID. A tool waiting for permission can restart before execution begins. Recovery rejoins a running instance under its original ID. If an unsafe attempt started and stopped without a result, recovery reports the interruption and any available partial output.

Older stores can contain a start token for an unsafe call or a restart count for a safe call. Recovery respects both. If an older adapter recorded neither, the store cannot distinguish an attempt from a first invocation. Drain those calls before changing replay policies.

Top-level and nested calls run their `beforeTool` hooks before execution. A sleeping gate checks the entire hook chain again on a signal or deadline, using the original arguments. New waits on engines with buffered signals also recheck on registry publication or runtime reopen. After execution begins, recovery uses the committed decision, result or park. Hook callbacks can replay before their activity result is journaled. At `onYield`, `afterTools`, and `afterRun`, a hook can start an owned workflow for durable work (`HookApi.runWorkflow`), and tools can start tool-owned child workflows (`ToolExecutionApi.runWorkflow`). Both hooks and tools can inspect persisted history via `entry()` and `entries()`, and `RunSummary.firstEntryId` identifies the run's starting entry. [Durable hook and tool workflows](durable-hook-work.md)

Tools and gates must provide a finite sleep deadline or a list of signal and key pairs. A child wait requires unique nonblank run IDs. Only `any` permits an absolute child deadline, given as integer milliseconds. A malformed wait produces a tool diagnostic before the runtime arms a timer.

When an engine exposes `ctx.commit`, await it inside the activity. The callback can join the application transaction and return the result to record alongside its writes. Once that transaction commits, its result wins even if the activity throws afterward. In the built-in memory, replay, SQLite and PostgreSQL engines, returning while the callback is still waiting cancels the pending save and closes its transaction. A callback that later resumes cannot reuse that transaction. Cancellation cannot undo a network request the callback already sent.

## Child waits and ownership

An activity can start only owned children. To detach a child, use `wf.startChild()` in the workflow with `parentClosePolicy: "abandon"`.

In an activity, await `handle.result()`, cancel with `await handle.cancel(reason)`, or call `handle.handoff()` before returning the ID to the workflow. Check for handoff support first. The built-in memory, replay, SQLite and PostgreSQL engines cancel unclaimed children before a step commits or ends. A commit closes child admission. Even a manually supervised workflow cannot use an activity to claim another run’s child.

An ordinary retry keeps the child attached to its activity key. Reusing the key rejoins the admitted run. To replace it, cancel it explicitly and supply a fresh run ID on the next attempt. A final attempt that skips a previously started child releases it during cleanup unless the activity restores a saved handoff.

A tool that parks hands its nested workflows to the parent until it wakes. If the worker stops between saving the park and recording the step result, the agent [restores the handoff](engines.md#hand-off-a-nested-wait) before returning the saved result. A nested tool waiting for approval keeps its original request. See the [shared engine tests](../test/activity-child-cases.ts) and the [host restart tests](../apps/workspace/test/host/power-recovery.test.ts).

If the user cancels during that interval, the agent reads the saved checkpoint and calls the parked tool’s cancellation handler. It skips that handler if the current execution never saved a park or already saved a final result.

Native engines drain owned work by default. A child inherits its parent’s supervision setting unless its workflow overrides it. Use `supervision: "manual"` to choose when to join. When a manual parent returns successfully, native engines request cancellation of any remaining owned children. The parent can finish before their cleanup completes. To let a child outlive the parent, set `parentClosePolicy: "abandon"` explicitly when the workflow starts that child. An activity cannot detach children. While a supervised parent is `completing` it waits for its owned children. Its candidate outcome survives a SQLite restart. [Supervised job example](../examples/supervised-workflow.ts)

A supervised child waiting for that parent would prevent both from finishing. Native child waits check explicit waits and automatic ownership waits together, even while the parent is still running. They reject a cycle with `WAIT_CYCLE`. For example, pass the required input to the child when starting it instead of asking it to wait for the parent’s final result.

In the in-process and replay test engines, a call to a child handle’s `result()` registers a wait for as long as the call is pending. This applies to workflow and activity handles, including manual supervision. Cancelling an owner or closing the engine signals its owned children first. A repeated start that finds the original completed child returns its saved outcome without adding it back to the parent's live children. In-process retention limits still apply. Unrelated runs with the same concurrency key wait in admission order. A descendant can run alongside its ancestors so the owner can wait for its result. Siblings with the same key take turns.

`joinChildren(wf, key, children, options)` from `@tome/agent/workflows` joins a group of `ChildRunHandle` values that the caller explicitly owns:

- `allSettled`, the default, waits for every outcome.
- `failFast` cancels the supplied group after the first failed or cancelled child, then waits for every child to settle.
- If the run stops during the join, the helper cancels and drains the group inside `withCleanup()` before propagating the cancellation.

Results follow the input order. The helper does not discover or adopt other runs. Pass only handles whose cancellation belongs to this parent. The native engines also drain owned work when the parent returns. A child started with `parentClosePolicy: "abandon"` can outlive its parent.

`waitForAnyChild(wf, key, runIds)` records one selected outcome on the built-in replay engines. For checkpoint tasks and agent workflows, an adapter must return the ID of a child in the requested set. A reply naming an unrelated child fails the wait before the next phase can run. Native `Promise.race()` does not record the winner. Adapters without a native recorded selection must provide equivalent deterministic completion ordering before claiming replay-safe wait-any behavior.

A tool's `{ kind: "wait", runIds, policy }` observes existing runs without taking ownership. `allSettled` returns all outcomes in input order. `any` returns one terminal outcome. `failFast` wakes on the first non-completed outcome or after all complete. By default, cancelling the wait leaves independent runs alone.

With `policy: "any"`, `until` sets an absolute deadline in integer milliseconds. The deadline survives restarts. The first child result disarms the timer. If the timer wins, the tool wakes with `kind: "timeout"`.

With `cancelRemaining: true`, `any` cancels and drains the other named runs after a result or timeout. `failFast` does so after a failure or cancellation. This can [stop independent jobs](../packages/agent/test/parked-tool-siblings.test.ts).

A tool owns the nested calls it starts through `api.executeTool()`. Calls with distinct keys can overlap. Without a key, the runtime identifies a call by its position in the current execution round. A wake starts a new round. To rejoin a call across rounds, reuse its explicit key, name, namespace and arguments. [Nested call tests](../packages/agent/test/nested-rounds.test.ts)

When the parent tool returns or is cancelled, the runtime cancels and drains unfinished nested calls. A safe parent can reattach after restart by using the same nested call key. An interrupted unsafe parent does not rerun its body and cancels its owned nested work. Aborting the context passed to one `NestedToolCall.result(context)` detaches that waiter only. It does not cancel the child or other result waiters.

### Nested call targets

An optional `subject(args)` on a registered tool returns a small JSON object. The runtime calls this synchronous function for a nested invocation that passed validation and its gates. It uses a copy of the approved arguments, including rewrites made after a wait. A rejected call and a direct model call have no subject. A subject identifies the intended target even when execution fails. Check the result before reporting success.

The target is saved with the nested result. A committed replay reads that value. A retry before commit may run the projection again, so keep it deterministic and free of effects. Undefined object fields are omitted. If the projection throws, produces invalid data or exceeds 1,024 UTF-16 code units in compact JSON, the runtime omits it and adds a `subject_dropped` warning. Tool success and output stay unchanged. [Limits and replay](../packages/agent/test/nested-subject.test.ts) · [Gate rewrites](../packages/agent/test/nested-gates.test.ts)

Code Mode uses `ToolExecutionApi.suspendedNestedRunIds(keys)` when all outstanding calls are durable nested tools. The runtime checks the task tree and releases the activity’s local result waiters. The workflow continues waiting by run ID. Engines without this capability keep the live VM. [Engine integration](engines.md#hand-off-a-nested-wait)

Nested `tool_parked` events contain the child's `runId` and its `parentRunId`. The child ID is the address for its signals. Persist that ID with a pending approval so a restarted application can signal the same child.

## Committed document and task-tree views

`runtime.watchDocument()`, `runtime.watchDocuments()` and `runtime.watchTaskTree()` return complete committed snapshots with a cursor by default. Document watches with `includePending: true` also report [unsaved progress](../packages/agent/docs/observation.md#show-unsaved-progress) on the same store. On SQLite, a second process can open a read-only handle, observe changes, and resume after a disconnect. An expired cursor gives the reader a fresh baseline. [Observation guide](../packages/agent/docs/observation.md)

With a read-only engine and store, `createRuntime()` skips workflow registration, pending dispatch recovery and approval gate checks. Pairing a read-only adapter with a writable one is an error. [Open a viewer](../packages/agent/docs/observation.md#persistence-and-readers) to inspect committed data without starting a worker.

## Conversation views and live progress

A [transcript window](../packages/agent/README.md#conversation-views) without a cursor requests the latest entries. With a cursor, a snapshot returns the next entries in ascending order. Merge that snapshot before requesting another page whenever `hasMore` is true. A watch with an `after` cursor starts with the same page. Once that range overflows, the watch switches to the latest bounded window even if no more writes occur. Merge its initial value and subsequent updates into the same transcript. The transcript marks any gaps so the reader can fetch them. Call `snapshot` repeatedly when every intervening page needs processing in order.

`await conversation.watchView({ limit, retain, after, namespaces, pollIntervalMs })` acquires a full `ConversationView` before it returns. The handle's `value` contains the initial entries, usage, active run, selected state namespaces, and `live` progress. `start()` receives subsequent full values. `observeView(observer, options)` exposes the same acquisition through `NativeObserver`.

```ts
const watch = await conversation.watchView({ namespaces: ["webhook.count"] });
console.log(watch.value.entries);
watch.start(async (call) => {
	if (call.kind === "value") console.log(call.value.state, call.value.live);
});
await conversation.waitForIdle();
await watch.stop();
```

For a bookmarked view, pass `startAt` in place of `after`. Give it a positive entry ID. If the requested range fits, the first view includes every visible entry from that ID onward. When the range exceeds `limit`, the view starts at the newest `retain` entries (`limit` by default). If `startAt` lies beyond the end, the view starts empty. `before` identifies the preceding visible entry when one exists. The bookmark applies only at attachment. Every subsequent append is eligible, even if its ID is below the original bookmark.

SQLite reads the committed fields in one read transaction. Successful commits through that store handle refresh the view, including `store.transaction()` writes. Runtime notifications also refresh it. The memory store sends direct writes to open views. Custom stores control consistency through `readTransaction`. Views use `subscribeCommits` when available and otherwise subscribe to the store’s observation source.

On persistent SQLite stores, `watchView()` also polls the database observation revision (`pollIntervalMs`, default 200 ms; set `0` to disable polling) so committed entries, state, usage, and active-run updates written by another process or separate store handle refresh automatically. Use a whole number of milliseconds up to 2,147,483,647. A temporary cursor failure still allows the first snapshot. Five consecutive polling failures close the view with a failed status. Slow listeners receive the newest pending full value, and callbacks never overlap. Views are not an ordered event log or a patch protocol. Stop the watch or detach the observation when the consumer closes. At shutdown the runtime drains pending updates for started listeners and releases watches that never started.

`live` retains assistant generation and tool progress from the current run's local events and durably batched store checkpoints (`progress.partialIntervalMs`, `progress.outputIntervalMs`, `progress.persist`, default `100` ms / `true`), so a consumer can attach during a long generation or tool call and recover partial output across restarts via `conversation.liveProgress()` and `ConversationView.live`. When storage names a new active run, the view discards earlier local progress even before the first new checkpoint. A late response or top-level tool event from another run cannot replace progress in the current run. `entry_appended` events for assistant replies include their `runId`. Only a matching save can replace the active reply in the chat. Nested tool calls use `parentRunId` for their immediate parent and `conversationRunId` when the owner is further up the tree. `conversation.liveProgress()` filters drafts to the current run and omits output suppressed by `progress: false`. The store can retain that draft for interruption recovery.

Before upgrading, let pending nested tool calls finish. Earlier drafts can lack their conversation owner or the flag that suppressed output. Those details cannot always be recovered after a restart.

Tool progress obeys the tool's output limits. An explicit provider cancellation settles the request as unanswered with reason `aborted`, even if its message mentions a transient error. When a process crashes or restarts mid-generation, `progress.interruptedModelStream` controls recovery (`"commit_partial"` commits the last persisted partial assistant message marked `stopReason: "aborted"`, `"commit_and_retry"` commits it and retries, `"retry"` re-runs the call from scratch). When an unsafe tool is interrupted mid-execution, tome attaches the last persisted partial output to the interrupted tool result (`details.partialOutput`) so the model sees how far the command progressed. The runtime clears draft progress after committing the result. If a worker stops between those writes, replay of the saved model step clears only its own draft. If cleanup fails, the committed result stands. The host receives a `store.deleteProgress` diagnostic and stale draft rows may remain. Committed entries, state, usage, and active run recover from storage. Reconnect by acquiring a new view and merging its snapshot with `ConversationTranscript`.

If the last checkpoint write fails during interruption, `onReport` receives `host_error` with callback `store.putProgress`. A failed tool progress cleanup reports `store.deleteProgress`. Keep the reporting hook synchronous and nonthrowing. The original interruption still reaches the caller, and recovery can use only the progress already stored.

## Completing a turn

A provider that defers a response must return a JSON handle with the selected provider and model ID, a nonempty API name and a response ID. The runtime checks these fields when recording the handle and again before polling or cancelling. An invalid handle fails the request without saving a successful answer. Cancellation is best effort. The host reports failures through `models.cancelDeferred`.

When the runtime starts the next input from a queue, it publishes earlier queued writes before that input. Use the entry sequence numbers to merge those events with a saved snapshot. A failure to launch the run leaves the writes that the store already committed intact. If the profile lookup for a failed run also fails, the runtime reports it and uses the runtime's `afterFailedRun` policy.

A reset accepted at the end of a tool round settles the old input as `unanswered` with reason `reset`. The reset write itself succeeds. The store selects queued steering and follow-up messages for the new context in the same transaction that closes the old run. The agent's queue modes still apply. `afterFailedRun` governs failures, and `onAbort` governs cancellation. Neither setting discards input on reset.

An answer and a tool that ends the turn both wait for unfinished owned subagents. If a delegated input queues behind other work, the parent checks that input again when the earlier run ends. The parent submission stays open until the delegated input settles, including across a worker restart.

An accepted `onYield` continuation keeps the original submission open in the same run with a fresh turn budget. Queued user input or a reset takes precedence. If either prevents a continuation, the parent still waits for its owned subagents before the queue advances.

If the worker's `turn.afterRun` activity rejects, the workflow runs `turn.finishRun` before reporting the failure. A rejection without a reason still counts as a failure. This applies to errors that escape the activity. An extension can also report a hook error without failing the activity.

When the context reaches a configured summary threshold, the runtime looks for a boundary that keeps tool requests with their results. A failed background summary leaves the current request running. A failed blocking summary stops the request. If the provider rejects an oversized prompt and the recovery summary fails, the request retains the provider's original error.

## Cancellation

Pass a context with an abort signal as the second argument to `conversation.abort(target, context)` to limit the wait for a pending launch, a cancellation request or the engine's status check. Cancelling that wait rejects the call. A request already accepted by the engine may still take effect. Check the run again before deciding whether to retry. A caller leaving the wait cannot settle an active job.

`conversation.abort({ runId, reason })` checks the active run for this conversation. An idle conversation or a different run ID makes the operation a no-op. The optional reason is a string. The runtime targets the selected run during cleanup. Calling `abort()` or `abort(reason)` selects the current run when handling the request.

When a parent reloads delegated work, it matches each child by conversation ID. Two children can share a display ID and still have independent outcomes. When the original submission includes an answer entry, recovery reads through that entry so a follow-up cannot replace the delegated answer. If reading or saving a result fails, `handle.wait()` reports the storage error. Retry `parent.subagents()` to reconcile the parent from the saved child.

A task graph captures the parent conversation, node inputs, dependencies and agent settings when submitted. A failed checkpoint stops active work, including children parked for a later wake or restored from a previous run. The runtime passes separate copies of results to progress listeners and dependent input callbacks. Editing those copies cannot change the stored result or the work other nodes receive. Tool implementations and callback functions remain shared.

The `cancel_subagent` tool rejects an empty or ambiguous ID. Omit the ID to cancel all active owned children. Cancelling a queued delegation withdraws just its submission. Once the run starts, cancellation targets its recorded run ID. A stale handle cannot stop a later run in the same conversation. A task graph issues one stop request per active child and reports checkpoint and cleanup failures together.

When a parent stops, cleanup cancels its unfinished owned subagents and waits for running children to stop. If a child started before the parent recorded its run ID, cleanup looks up the active run in the child's conversation. It skips finished children, detached children and children of other runs. A failed cancellation is reported through the host error callback and does not prevent cleanup of the other children.

Cancellation requests a stop. It cannot undo an external action that already took effect. A custom provider that ignores its abort signal can keep the run waiting until its callback returns. Pass the signal through to network requests and release pending waits on abort, including waits in scripted test providers.

Stopping a run during `onYield` review or an owned subagent wait settles the open input as `unanswered` with reason `aborted`. A late hook result cannot start another turn. Stopping `afterRun` preserves the settled answer. Check `(await submission.wait()).settlement` even if `run_end` reports cancellation.

Queued inputs with `onAbort: "keep"` stay queued. Other queued inputs settle as `unanswered` with reason `aborted`. Refresh the conversation snapshot after stopping to see any successor.

## Shutdown and restart

When an application supplies a store or engine, runtime ownership defaults to false. Set `ownsEngine` or `ownsStore` when the runtime should close that component. `SqliteConversationStore.open(db)` and `SqliteDurableEngine.open(db)` default to `ownsDb: false`. `openNodeSqliteStore(path)` and `openNodeSqliteEngine(path)` always own the connections they open. Pass an existing connection to the store or engine to share it. If `SqliteConversationStore.open(db, { ownsDb: true })` fails during setup, the store closes the connection. If closing also fails, the resulting `AggregateError` retains the setup error as its cause and lists both failures in order. A borrowed connection stays with its caller. [Database ownership tests](../packages/agent/test/host-transactions.test.ts)

Close the runtime before closing the shared database. Concurrent calls to `runtime.close()` share a single cleanup, including a call made by an unsubscribe handler. The first caller supplies the cleanup context. Pending `waitForIdle()` calls reject on runtime shutdown even when a caller-owned engine stays open. When a SQLite or PostgreSQL engine starts closing, pending `waitForRun()` calls reject even if the initial database query is still waiting. Await `close()` to finish cleanup. Graceful SQLite shutdown releases local runs for recovery and preserves parked waits. On the in-process, SQLite and PostgreSQL engines, a cancelled workflow can run cleanup. `nonCancellable()` shields cleanup from run cancellation, but engine shutdown and lease loss can still interrupt it. [Managed workflow cancellation](../packages/engine-cloudflare/README.md#cancellation-and-recovery) can terminate the instance before cleanup runs.

On restart, open the same persistent data and register the same agents, extensions, custom workflows, and activities before recovery. Reacquire conversations with `openConversation()`, submissions with `runtime.submission()`, and custom workflows with `runtime.workflow(runId)`. Persisted workflow names, activity names, and step keys require compatible code, side-by-side multi-version registration, `wf.version()`, or an explicit migration (`WorkflowDefinition.migrate` or `engine.migrateRun()`). [Upgrading in-flight workflows](operations.md#upgrade-in-flight-workflows)

## PostgreSQL transactions and managed workflows

Use one PostgreSQL adapter object for the engine and store in each process. An application transaction and an activity commit can both include document writes, conversation changes and native run admission. A separate store write on the same table prefix waits for the transaction's sequence lock. Keep the callback short and use `tx.store` for its conversation writes. [PostgreSQL transactions](../packages/engine-postgres/README.md#share-application-writes) · [Transaction guide](atomic-workflow-admission.md)

Managed Cloudflare Workflows can supervise owned turns when the handler and client share a persistent coordinator. The service binding and coordinator commit independently. [Managed ownership](../packages/engine-cloudflare/README.md#own-a-conversation)

## Retrying a conversation fork

`conversation.fork()` captures the owner, metadata, key and agent overrides before checking ownership. If the runtime rejects the agent settings, it creates no child. You can correct the settings and reuse the key.

For SQL stores, `readForkHistory` in `@tome/agent/store/records` checks each parent and fork entry in the same transaction. A branch can name an inherited entry only if every intervening branch includes it. A missing parent, a cycle or an entry from a different history fails the read. Use the returned limits for both entries and state. `readForkDocuments` applies the [copy policy](documents.md#conversation-forks) to the same history, including retired keys.

Stores advertising `supportsIdempotentForks` must honor `idempotencyKey` for creation and fork in the same key space. Check the owner, parent and fork entry on reuse. Persist the key in the transaction that creates the conversation. Repeating the initial agent configuration must preserve later changes. [Fork a helper](task-owned-conversations.md#start-a-helper-with-history).
