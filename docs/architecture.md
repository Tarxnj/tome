# tome architecture

The [source guide](layout.md) explains agent turns and compaction. The [guide index](README.md) lists tutorials and operating instructions. The [API index](api/README.md) lists public entry points. The [runtime contract](runtime-contract.md) defines persistence, transactions, ownership, and live view guarantees.

tome separates deterministic agent orchestration from I/O, persistence, and live streaming. You can run an agent locally in one Node process without an external orchestration service, persist runs locally with `@tome/engine-sqlite`, or connect the same workflows and activities to an external durable execution engine.

Speech is an optional input path. `@tome/browser/voice` captures utterances and plays replies. `@tome/ai/audio` connects the host to a transcription service. The application submits recognized text to the same runtime as keyboard input. [Voice integration](building-an-agent.md#accept-spoken-requests)

## Custom background work

Use [checkpoint tasks](durable-workflows.md) to name the phases and the data saved between them. The compiler generates workflow and activity definitions for the selected engine. Use the lower-level workflow API when you need to control replay yourself.

## Shared state and execution

[Kit](../packages/kit/README.md) owns context, JSON, output handling, database adapters, observations and synchronization. It also hosts plugins and connects clients. It has no dependency on core, an agent or the workspace. A browser can import `@tome/kit/client` and `@tome/kit/state` without loading a server or SQLite driver.

Applications can store [versioned documents](../packages/kit/README.md#save-a-document) or use their own SQL tables. A [resource](../packages/kit/README.md#serve-a-resource) ties a view and a change to the same database and access decision. A local caller and an authenticated HTTP client use the same interface. The browser subscribes to a view. A host can use the optional [local recorder](../packages/kit/README.md#record-local-diagnostics) independently of execution history.

[Core](../packages/core/README.md) defines the engine contract and the rules for workflows, checkpoints, activities and schedules. The portable engine entry uses two small kit modules for JSON and observer delivery. Engine adapters choose their own persistence. Creating a service or mounting a new view does not create an engine.

[Tables](../packages/tables/README.md) gives an application typed rows inside the agent’s conversation store. The package uses conversation store types from agent, key ordering from core and JSON helpers from kit. Import it when a row must commit with a message or task. [Follow a ticket through all three layers](framework.md#save-a-ticket-and-open-a-chat).

The [state example](../examples/shared-state.ts) commits a note and its change in one transaction. A terminal and a browser can subscribe to the same view. A client that reconnects can read changes since its last cursor. The workspace itself uses live notifications and refreshes its authorized queries after a disconnect.

The [Notes route](../apps/workspace/plugins/notes/server/routes.ts) reads the current authorized groups before it computes a JSON delta. A client reconnects with a fresh snapshot if the host lost its cache. Only the host commits changes. The [draft queue](../packages/kit/README.md#save-a-draft-offline) handles unsent edits separately from durable task history. Open [text documents](../apps/workspace/docs/http-api.md#live-document-sync) and [drawing boards](../apps/workspace/docs/http-api.md#board-sync) use their own editing protocols inside those groups.

## Application host

The [workspace application](../apps/workspace/docs/architecture.md) supplies its own settings, credentials and handlers to the [reusable plugin host](../packages/kit/src/host/index.ts). Other applications can use the [same host and client](../examples/plugin-application.ts) with their own request types. A standalone application can register tools and hooks directly with `@tome/agent`. A request enters through the application's authenticated transport. The host dispatches it to an active service. When the user asks the agent to do the same job, the agent runtime invokes the tool registered by that plugin. The two paths can share a data source, as in the [ticket example](../apps/workspace/examples/plugin-host.ts).

The application decides who may access a resource. The host checks the resource contract and limits the available actions to the effective grant. Device events carry live updates. The store owns committed history and the engine tracks unfinished runs. Session workers can exit and reopen work from that history. Neither an open socket nor a worker process is the durable record.

## Application data and supervised conversations

The runtime and engine remain replaceable. The shared SQLite configuration gives the supervisor, conversation and app data a common commit and backup boundary. [Ownership guide and backend matrix](task-owned-conversations.md)

## What are workflows and activities?

Durable execution splits every agent run into two roles. A journaled activity result survives a worker restart. An activity interrupted before its result is journaled may run again, so custom activities must make external effects idempotent or explicitly reconcile an unknown outcome.

- **A workflow coordinates recorded steps.** `agentLoop` prepares a turn, requests model and tool calls, waits for approvals, and settles the input. `contextCompaction` selects older conversation entries, requests a summary, and commits it if the conversation head still matches. Both use the engine for time, IDs, and recorded results so a worker can resume an interrupted run.
- **An activity is one host-side unit of real I/O.** Every LLM request (`turn.callModel`), tool call (`tool.exec`), hook (`tool.gate`, `tool.afterTools`, `turn.onYield`), compaction step (`compaction.select`, `compaction.summarize`, `compaction.commit`, `compaction.fail`), and store commit (`turn.settleRun`) runs inside an activity. The workflow invokes an activity through `wf.step(stepKey, activityName, input)`.

Use `waitForAnyChild(wf, stepKey, runIds)` from `@tome/agent/workflows` to select one child outcome durably. The built-in SQLite and replay engines record the selection before returning it. Native `Promise.race()` over workflow operations does not record a winning decision and is not replay-safe on those engines. `Promise.all()` over independent keyed operations is supported.

Here is what happens during one turn:

1. `agentLoop` calls `wf.step("turn:0:model:1", "turn.callModel", input)`.
2. The engine runs the `"turn.callModel"` activity on a host worker. The activity calls `@tome/ai`, streams live token deltas to `LiveStreamSink`, commits the `AssistantEntry` to `ConversationStore`, and returns a small JSON summary (`assistantEntryId` and planned `toolCalls`).
3. The engine writes that JSON summary to its journal under `step:turn:0:model:1`.
4. If the worker dies during a later tool step, the next worker replays `agentLoop`. When replay reaches `wf.step("turn:0:model:1", "turn.callModel", ...)`, the engine returns the journaled JSON summary immediately instead of calling the LLM again. The unfinished tool step then follows its replay policy.

You do not need to write workflows or activities to build a chat agent. tome ships the built-in workflows and activities automatically when you call `createRuntime()`. For a job that pauses and resumes, start with [`defineCheckpointTask()`](durable-workflows.md). Each phase returns the state the next phase needs. Use `defineWorkflow()` for direct control of replayable operations. Register the workflow and its activities through a startup extension or `createRuntime()` options. Launch it with `runtime.startWorkflow()`. You only implement `WorkflowContext` if you build a custom `DurableEngine` adapter.

An `EngineFactory` creates an engine. At startup the [workspace](../apps/workspace/src/workspace-runtime.ts) calls [`sqliteEngineFactory.create`](../packages/engine-sqlite/src/node.ts) with its open database and supplies the result to `createRuntime()`. Reloading a tool leaves that engine running. Other applications can [supply an existing engine](engines.md) directly. Only a backend with a different interface needs translation.

A database adapter supplies SQL and transactions to both the conversation store and SQLite engine. Choosing a JSONL database backend, for example, retains the SQLite store and engine APIs while changing how their data persists.

## Agent loop and compaction

`agentLoop` prepares the current context and settings, then calls the model through an activity. Provider retries use recorded timers. Deferred model requests persist their handles and poll through activities. A tool response goes through its gate, execution, and any parked wait before the next model turn. After a tool round, the loop drains steering. When the model returns an answer, `turn.onYield` lets a hook propose a continuation. The store decides atomically during `turn.settleRun` whether to accept it or settle the submission. When an `afterRun` hook is due, the loop runs it and then calls `turn.finishRun`. The runtime can then become idle or start a queued successor.

An accepted continuation keeps the original input open. Queued user input or a reset takes precedence over the hook’s proposal. Hooks at `onYield` and `afterTools` can await [owned durable work](durable-hook-work.md). A submission's `wait()` can resolve before `afterRun` finishes. `waitForIdle()` waits for that boundary and successor runs.

Compaction changes the context supplied to the model without deleting transcript entries. `compaction.select` chooses an older range and a safe recent boundary. A `beforeCompact` hook can decline or supply a nonempty text summary. An invalid decision fails the compaction and preserves the existing context. If no hook decides, `compaction.summarize` calls the configured model and retries eligible errors. `compaction.commit` appends a summary with a head marker, or queues the summary as a write for background work. Its expected-head check discards a stale summary after a reset or competing head change.

The agent can start compaction before a model call when a configured threshold is reached, or after a context overflow. Manual `conversation.compact()` uses the same workflow. Each compaction selection, model result, retry timer, and commit crosses the engine contract, so a persistent engine can resume from committed work. The [compaction example](../examples/compaction-and-usage.ts) shows the public API.

## Design goals

1. Keep the orchestration plane pure. The runtime dependency graph of `@tome/agent/workflows` has zero Node built-ins, zero direct clock or randomness calls, and zero network or database imports. Workflows request host I/O through `WorkflowContext.step()`. Timers, signals, and child coordination use other engine operations. The package check follows that graph across domain folders, and the neutral bundle test verifies the public entry without external runtime imports.
2. Keep conversation storage separate from scheduling. `ConversationStore` stores append-only entries, submissions, typed state namespaces (`defineState`) with `asOf`, `current`, and `initial` fork policies, step memos, and buffered signals. The in-memory store is process-local. SQLite transactions coordinate workers sharing a database. Applications can also supply their own store.
3. Keep streaming out of band. Model token chunks and shell stdout flow through `LiveStreamSink` (`LiveStreamHub` by default) and never enter the durable workflow history. Reconnecting clients call `conv.snapshot({ limit, after })` and pass the result directly to `ConversationTranscript.merge()`.
4. Keep environment tooling pure TypeScript. `@tome/environments` exports `ExecutionEnv`, `NodeExecutionEnv`, and the environment conformance suite with context and output support from `@tome/kit`.

[tome Tunnel](../packages/tunnel/README.md) runs independently of the runtime. A host opens an outbound connection to a gateway and forwards traffic to a loopback listener. The application authenticates each device, controls what it may access and keeps its own data. The gateway has no dependency on the agent, engine or conversation store.

## Application services and agent execution

The [application host](../packages/kit/docs/live-application.md) can run without an agent or a model. Each plugin can publish routes, object services, or entries in a typed catalog. Consumers read a committed selection. A host authenticates each connection before the service resolves a key or authorizes a method.

A client can subscribe to a live object through an in-process connection, a WebSocket, or a worker channel. An HTTP route can expose the object's JSON view and JSON methods. A method with a byte input or result needs an object link that preserves typed arrays. The workspace uses live objects for worker diagnostics and [chat widgets](../apps/workspace/docs/chat-and-voice.md#use-a-widget-from-chat). The application owns the data and policy.

The host can run [application jobs](../packages/kit/src/jobs/index.ts) on SQLite. A job publishes its result with the related rows. A separate [engine factory](engines.md) supplies execution and storage for durable agent workflows. You can change that factory without changing the UI or plugin API.

## Execution planes

The source groups related behavior in `turns/`, `compaction/` and `tools/`, with shared deterministic helpers in `execution/` and host services in `runtime/`. Workflow files and host activity siblings share a domain folder while keeping separate import graphs. The public `workflows/index.ts` and `activities/index.ts` barrels preserve the adapter entry points. See the [source map](layout.md#agent-source-by-domain).

An agent application enters through `createRuntime()`. Extensions and runtime options contribute workflows and activities to one engine registration. Reloading an extension updates its job registrations on engines that support reconciliation. Hooks, tools and wrappers come from the registry. Applications can also register, start and signal jobs directly on the SQLite engine. That path needs only the engine, core, kit and telemetry packages from this repository. [Runtime composition](../packages/agent/src/runtime/create-runtime.ts) · [Engine-only example](../scripts/fixtures/engine-only.ts)

A workflow asks the engine to dispatch a host activity through `wf.step()`. The host performs model, tool, hook and store I/O. The built-in engine registration includes the agent loop, compaction and nested-tool workflows. [Registered workflows](../packages/agent/src/workflows/index.ts) · [Activity registration](../packages/agent/src/activities/index.ts)

A document watch reads committed versions from a store that supports subscriptions. With `includePending: true` a [store-local draft](../packages/agent/src/documents/pending-writes.ts) can update the display without advancing the saved cursor. Task-tree watches read a capable engine. Live model and tool events travel through a separate sink. [Watch implementation](../packages/agent/src/observations.ts) · [Live stream](../packages/agent/src/stream/) · [Turn flow](layout.md#follow-one-request)

A task graph combines all active roots, including detached children, and identifies known waits. The runtime recognizes conversation IDs from its own workflows. The app limits what a viewer may see. Read [task graph observation](../packages/agent/docs/observation.md#all-active-tasks) before exposing this data over a connection.

## Adapters and storage boundaries

The application chooses where a tool runs. A Node tool can call [`TerminalSessions`](../packages/environments/README.md#keep-a-terminal-running) for a long-lived local shell or [`SshMachine`](../packages/environments/README.md#run-a-remote-command) to run a command or [open a remote file and shell environment](../packages/environments/README.md#use-a-remote-workspace). Both are optional. They leave the workflow engine, conversation store and model provider unchanged. Record the result through the tool or activity before relying on it during replay.

[Run the same agent on two engines](engines.md#verify-an-engine-change) to verify the boundary. The SQLite worker uses [run leases](../packages/engine-sqlite/src/run-lease.ts) while executing and [run settlement](../packages/engine-sqlite/src/run-settlement.ts) to finish work, drain children and release waits.

A custom engine supplies the scheduling semantics behind `WorkflowContext`. The app can create the adapter with a factory and pass it to the runtime. The [engine guide](engines.md#connect-a-different-durable-engine) defines the required methods and optional capabilities.

The conversation store and engine can use one database while retaining different responsibilities. Conversation operations commit transcript, admission, state, and document data. Engine operations commit runs, journals, leases, timers, signals, and ownership. Native atomic admission and lifecycle participants explicitly join the relevant writes through one transaction owner. Independently opened connections to one filename are separate owners.

Your application creates a dedicated worker. Inside that worker, `openBrowserRuntime()` opens SQLite-WASM on OPFS by default or on IndexedDB by explicit choice, holds the writer Web Lock, and composes the runtime, store and engine on one adapter with the document lifecycle participant. The application owns page messaging and offline asset caching. [Browser host](../packages/browser/README.md)

An application can supply SQLite, PostgreSQL, Cloudflare Workflows, or its own engine. An application-owned browser worker can run the SQLite engine over either store. A Cloudflare Durable Object can run that engine with a host alarm. Cloudflare Workflows is a separate engine that delegates steps to the platform. An MCP extension can add tools from an external server through HTTP or a local stdio process. [Engine host guide](engines.md) · [MCP extension](../packages/mcp/README.md)

## Crash recovery and idempotency

A durable worker can crash after an activity commits to `ConversationStore` and before the engine records the step completion in its journal. tome defends against this window in four layers:

1. Every `appendEntries`, `drainBoundary`, `settleRun`, and `recordUsage` call passes an `idempotencyKey` derived from `(runId, stepKey)`. `ConversationStore` returns the committed records on retry instead of inserting duplicates.
2. Tools with `replay: "unsafe"` (the default) write a durable memo before calling `tool.execute()` and a done memo with the committed `entryId` after completion. If a worker crashes after the tool commits, replay reads the done memo and skips re-execution. If a worker crashes mid-execution, replay detects the started memo without a done memo, runs `tool.cancel()` if woken from a park, and records an interrupted error instead of silently running a non-idempotent side effect twice.
3. Mid-stream engine shutdown or lease loss checks `signal.throwIfAborted()` before committing aborted assistant responses so retries never read a poisoned `model-result` memo. In `@tome/engine-sqlite`, every in-pass journal, signal, retry-attempt, and child-creation transaction verifies `(status = 'running', lease_owner, lease_epoch)` so a stalled worker cannot corrupt a reclaimed run.
4. For [runtime-buffered signals](engines.md#1-implement-the-seven-durableengine-methods), the runtime saves the validated payload in `ConversationStore` before the adapter sends the event. A tool checks `signal.checkBuffered` before parking. Engines that advertise `buffersSignals: true` handle signals directly. For example, `SqliteDurableEngine` persists them in its own signal table. If a run settles permanently on the engine without completing `turn.settleRun` (such as `RESTART_LIMIT`), `AgentRuntime` reconciles the active run on poll or next submit so the conversation never wedges.

These guards wrap the built-in agent activities. Arbitrary custom activities have at-least-once invocation semantics: use a stable external idempotency key such as `JSON.stringify([activity.runId, activity.stepKey])`, never the retry attempt number. The external service must persist and honor that key. If it cannot return or reconcile a prior result, return an application-defined interrupted outcome instead of assuming the effect did not happen. The engine cannot atomically commit a remote effect and its journal. The source example `examples/custom-activity-idempotency.ts` exercises both policies offline.

### Recovering an admitted input

The built-in conversation stores record a pending dispatch in the same mutation that accepts an input. With the SQLite workflow engine, a restarted runtime recovers pending dispatches automatically. It uses the original run ID, so concurrent workers and redelivery with the same request ID converge on one run. The worker confirms it still owns the conversation before the first model or tool call. A queued successor keeps its parent run ID until the workflow hands it over.

During startup the runtime retries one failed pending-dispatch scan or reconciliation after one polling interval. It reports the first failure through `onReport`, reads the active reservation again and keeps the run ID. Closing the runtime cancels the delay. If the retry also fails, inspect the reported error and recover the pending reservation after fixing the host. An external operation still needs its own idempotency or reconciliation policy.

Older records without a pending dispatch keep their existing interruption semantics. Custom engines opt into recovery with `durableStartIds: true` only when repeated starts with one run ID are idempotent across processes and restarts. The engine must persist run identity and outcome so redelivery converges on that run, including after completion; an in-memory deduplication map is insufficient. Wrappers must preserve this capability when delegating starts and omit it when their backend does not guarantee it. Custom stores need to persist, list and acknowledge pending dispatches.

Applications also need stable keys before dispatch. With an idempotency key, `runtime.createConversation()` and `runtime.fromAgent()` commit initial agent state atomically on the built-in stores. Submission `requestId` deduplicates retries within a conversation. On the memory, SQLite and PostgreSQL stores, `submitWithState()` commits host conversation state with admission and skips the state callback on duplicate requests. The [runtime contract](runtime-contract.md#retry-identities) describes the different scopes and the [SQLite host transaction](runtime-contract.md#sqlite-host-transactions-and-an-application-outbox) API.

## Sleeping tool gates

Before a top-level or nested tool executes, a `beforeTool` hook can park the call for a signal or deadline. On wake, the hooks run again from the original arguments. An earlier approval can expire while a later hook waits. Argument rewrites apply once per pass.

With an engine that advertises `buffersSignals: true`, new parked gates also wake when the extension registry changes or the runtime reopens. tome records which call is waiting and wakes that call. Older journals and engines without buffered signals continue using their recorded signal or deadline. Once execution begins, the tool's result, park and replay policy govern recovery.

## Verification

Run `npm run verify` to check formatting, build the packages, type-check the code and examples, and run the framework and workspace unit tests. The [package checks](../scripts/check-packages.mjs) trace workflow imports and verify that each TypeScript project declares the packages its source imports. A package installed by a sibling workspace can mask a missing dependency during development.

Run `npm run test:app:browser` and `npm run test:webkit` separately for the [end-to-end app checks](../apps/workspace/docs/local-verification.md).

## Where a turn commits

The [workspace](../apps/workspace/docs/architecture.md#a-request-from-input-to-completion) can finish streaming a reply before the engine commits the final run status. SQL transactions join through an adapter identity. A managed binding can reconcile a reserved child using its stable instance ID across separate commits. [Ownership matrix](task-owned-conversations.md)
