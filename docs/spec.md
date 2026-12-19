# tome behavioral specification

This reference defines the component boundaries and indexes their detailed contracts. Use the [guide](README.md) for tasks, the [API index](api/README.md) for exported symbols and signatures, and the linked tests for executable contract cases. Package names and public subpaths come from the workspace manifests.

## Contract index

| Area                                                                                 | Detailed contract                                                                                                               | Public reference                                                 | Executable cases                                                                        |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Context, JSON, output, watch, SQLite, and generic engine interfaces                  | [Core guide](../packages/core/README.md), [JSONL persistence](../packages/core/docs/sqlite-jsonl.md), and engine sections below | [Core API](api/core/README.md)                                   | [Core tests](../packages/core/test/)                                                    |
| Providers, streams, tools-as-data, authentication, catalogs, images, and classifiers | [AI contracts](../packages/ai/docs/spec.md) and its linked specialist guides                                                    | [AI API](api/ai/README.md)                                       | [AI tests](../packages/ai/test/)                                                        |
| Conversations, submissions, tools, hooks, and replay                                 | [Runtime contract](runtime-contract.md)                                                                                         | [Agent API](api/agent/README.md)                                 | [Agent tests](../packages/agent/test/)                                                  |
| Typed documents and application transactions                                         | [Document contract](documents.md), [atomic job admission](atomic-workflow-admission.md)                                         | [Agent API](api/agent/README.md), [core API](api/core/README.md) | [Agent tests](../packages/agent/test/), [engine tests](../packages/engine-sqlite/test/) |
| Committed documents and task trees                                                   | [Observation contract](../packages/agent/docs/observation.md)                                                                   | [Agent API](api/agent/README.md), [core API](api/core/README.md) | [Agent tests](../packages/agent/test/), [engine tests](../packages/engine-sqlite/test/) |
| Durable scheduling and operator behavior                                             | [SQLite engine guide](../packages/engine-sqlite/README.md), [runtime contract](runtime-contract.md), and engine sections below  | [Engine API](api/engine-sqlite/README.md)                        | [Engine tests](../packages/engine-sqlite/test/)                                         |
| Browser-worker persistence and ownership                                             | [Browser host contract](../packages/browser/README.md)                                                                          | [Browser API](api/browser/README.md)                             | [Browser tests](../packages/browser/test/), `npm run test:browser`                      |
| File, shell, and environment resources                                               | [Environment guide](../packages/environments/README.md)                                                                         | [Environment API](api/environments/README.md)                    | [Environment tests](../packages/environments/test/)                                     |
| Agent-facing coding, search, codemode, and image-fit extensions                      | [Tools guide](../packages/tools/README.md)                                                                                      | [Tools API](api/tools/README.md)                                 | [Tools tests](../packages/tools/test/)                                                  |
| QuickJS execution, host calls, replay, and limits                                    | [Codemode specification](../packages/codemode/docs/spec.md)                                                                     | [Codemode API](api/codemode/README.md)                           | [Codemode tests](../packages/codemode/test/)                                            |
| Image inspection and resizing                                                        | [Images guide](../packages/images/README.md), [AI image operations](../packages/ai/docs/images.md)                              | [Images API](api/images/README.md)                               | [Images tests](../packages/images/test/)                                                |
| Spans, metrics, propagation, and recording                                           | [Telemetry specification](../packages/telemetry/docs/spec.md)                                                                   | [Telemetry API](api/telemetry/README.md)                         | [Telemetry tests](../packages/telemetry/test/)                                          |

## Conversation ownership and application tables

The runtime checks the specified owner run when creating a conversation. Once recorded, the owner remains available through completion, cancellation and a full database restore. A new turn attaches to the current live owner. A later turn in a historically owned conversation can run independently. A fork takes ownership from its own options. New tasks use their configured supervision policy.

On native shared stores, one transaction can admit the supervisor, create its conversation and write application rows or transcript entries. Rows and entries committed together carry the same sequence. The memory, SQLite and [PostgreSQL](../packages/engine-postgres/test/transactions.test.ts) suites exercise rollback. The SQLite suite also reopens a full backup and resumes a restored task. [Guide and backend matrix](task-owned-conversations.md) · [Ownership tests](../packages/agent/test/conversation-ownership.test.ts) · [Shared-store tests](../packages/tables/test/shared-store.test.ts)

Managed Cloudflare Workflows require a shared [ownership coordinator](../packages/engine-cloudflare/README.md#own-a-conversation) for task-owned conversations. Closing an owner prevents further child reservations. A successful draining workflow waits for reserved children. A later turn in the historical conversation runs independently after the owner settles. The external binding and the coordinator have separate commits.

## Runtime defaults and ownership

`createRuntime({ models })` constructs a memory conversation store, in-process engine, owned extension registry, and live stream hub. Its default memory store and engine lose their data when the process exits. Supplying a persistent conversation store alone does not make unfinished workflows recoverable. Supplying a persistent engine alone does not persist an in-memory conversation store.

Application-supplied engines and stores default to caller ownership. Explicit ownership flags determine what runtime close releases. Node database factory openers own their connections. Components opened over a supplied database leave that connection caller-owned unless configured otherwise. [Shutdown contract](runtime-contract.md#shutdown-and-restart)

The model registry supplies inference operations. The runtime owns the agent loop. An execution environment supplies file, shell, and host capabilities. A model provider does not itself execute tome tools, and the default Node environment is not an OS sandbox.

The [in-memory engines](runtime-contract.md#component-ownership) keep a run ID and its input together through asynchronous start hooks. Concurrent calls with the same ID can create only one run. If the first start fails, the next waiting caller can start it. [Start and supervision checks](../packages/agent/test/project-supervision.test.ts)

## Portable engine contract

A `DurableEngine` requires `register`, `startRun`, `sendSignal`, `getRun`, `waitForRun`, `cancelRun`, and `close`. An `EngineFactory` is a named factory returning that interface. A runtime can also take an existing engine directly. The Node SQLite factory takes either `{ path }` and owns the connection or `{ db }` and leaves it open on shutdown. The application chooses its engine independently of the host's enabled plugins. Ordinary agents and background jobs can use this contract without adopting every optional native capability.

Workflow inputs and outputs cross the engine as JSON-compatible data. A workflow calls named activities through stable keys and obtains time and generated IDs through its context. It does not perform filesystem, network, database, or unrecorded clock/random operations directly. Independent keyed operations may run concurrently. A native promise race does not itself persist a winning decision.

The workflow context includes keyed activity, timer, signal, child-start, and child-wait operations. A committed activity result is reused on replay. An activity interrupted before its result is committed can run again. External effects require their own stable idempotency key or reconciliation. Retry attempts and heartbeats do not establish a remote transaction boundary.

Signals are deduplicated by run ID, signal name, and key. A start with an existing run ID selects that engine's existing run. `durableStartIds: true` additionally promises that identity across processes and restarts, including terminal outcomes. `buffersSignals` identifies an engine that buffers incoming signals for the lifetime of its runs. The file-backed SQLite engine preserves them across restarts. Wrappers forward only guarantees their backend actually provides. [Engine adapter contract](engines.md)

The [engine switch example](engines.md#verify-an-engine-change) verifies the same agent on two runtimes. Persisted history belongs to its backend.

## Native scheduling and recovery

The in-process, SQLite and PostgreSQL engines capture a schedule definition or patch at submission. The stored workflow, input, metadata, interval and next deadline reflect that same request, even when the caller changes an object while the database is busy. Creation requires a JSON input. Use `null` for an empty input. On update, omitting `input` preserves it and sending `null` replaces it. Blank workflow names are invalid. Cron steps and interval lengths must be positive safe integers. `nextScheduleRun` rejects an interval if its next timestamp exceeds the safe integer range.

The SQLite engine persists workflow inputs, detailed scheduling state, keyed journal results, signals, retry attempts, timers, parent relationships, concurrency reservations, and leases. Detailed states include `queued`, `running`, `suspended`, `completing`, and terminal outcomes. Portable `getRun()` reports unfinished states as `running`. For serverless and Durable Object hosts without persistent timers, `hostTimers: false`, `onWake`, `nextWake()`, and `drive()` hand wakeup scheduling to the host alarm system.

Workflow upgrades support multi-version registration for draining in-flight runs, atomic state migration via `WorkflowDefinition.migrate` or `migrateRun()`, and deterministic in-workflow gates via `wf.version()`. On SQLite and PostgreSQL, migrations return synchronously. Explicit migration commits the version, input, journal and buffered signals together or leaves the run unchanged. [Workflow upgrades](operations.md#upgrade-in-flight-workflows)

A workflow can declare signal validators with `WorkflowDefinition.signals` and `defineSignal()`. The registered validator takes precedence. The engine rejects a mismatched sender name or version and invalid payloads with `SignalValidationError` before delivery. See [signal delivery](engines.md) for separate senders and replay checks.

The in-process, SQLite, PostgreSQL and Cloudflare Workflows engines use a five-minute default deadline for each activity attempt. Set `defaultStepTimeoutMs` to zero or positive infinity to disable this default. Negative values and `NaN` raise a range error. A per-step `timeoutMs` or `heartbeatTimeoutMs` must be finite and nonnegative. Zero disables that deadline. [Step options](../packages/core/test/step-options.test.ts)

Worker claims and in-pass mutations are fenced by the active lease owner and epoch. Expired workers can be reclaimed. Repeated unacknowledged worker interruptions count against the whole-run reclaim ceiling. Graceful close and normal suspension do not charge that counter. Operator requeue resets the reclaim count and selected journal state according to its options. [Operator behavior](operations.md)

A file-backed database can advertise persistent starts. In-memory and temporary databases do not. The JSONL database declares persistence but has its own one-owner, SQL, integrity, and memory limits. Browser persistence depends on the selected origin storage and worker host. No engine journal atomically commits a remote service's effect.

SQLite and PostgreSQL release abandoned signal waits when a run settles. SQLite performs the same cleanup after waiting for owned children or terminal hooks. [SQLite cancellation](../packages/engine-sqlite/test/signal-deadlines.test.ts) · [PostgreSQL cancellation](../packages/engine-postgres/test/postgres-engine-and-store.test.ts) · [Group commit and lock failures](../packages/core/test/group-commit-and-read-locks.test.ts)

## Children, cancellation, and cleanup

[SQLite worker partitions](../test/sqlite-worker-partitions.test.ts) route cleanup by the same workflow version and partition rules as ordinary work. A cancellation request can be acknowledged while another partition is offline. Its worker processes any queued cleanup when it reconnects. Wait for the run outcome to confirm completion.

A child relationship records ownership and a parent close policy. A detached `parentClosePolicy: "abandon"` branch can continue independently. On native engines new runs default to `supervision: "drain"`, which retains the body's candidate outcome until owned work has settled; ordinary child failure does not silently replace that chosen outcome. Engines advertise this optional capability through `supervisedChildren`.

`joinChildren()` explicitly joins a supplied owned group. Its `allSettled` policy returns all outcomes. Its `failFast` policy cancels and drains that group after a non-completed outcome. A tool's `ToolPark` child wait observes named runs without adopting them. Nested tool calls are owned by their calling tool. Cancelling a result waiter alone does not cancel that work. [Ownership rules](runtime-contract.md#child-waits-and-ownership)

For a delayed Stop button, pass the displayed run ID to [targeted cancellation](runtime-contract.md#cancellation). Cancelling a run requests cleanup. Closing a durable engine preserves unfinished work for recovery. With PostgreSQL and Cloudflare Workflows, closing the engine also rejects pending and new `waitForRun()` calls. Aborting one wait leaves the job and its other callers alone. Portable `withCleanup()` passes an explicit context for protected operations. Cleanup still stops on engine shutdown or lease loss. Legacy `nonCancellable()` callback capture requires host support. [Browser cleanup contract](../packages/browser/README.md)

## Conversations, entries, and submissions

`ConversationId`, `EntryId`, and `SubmissionId` are distinct numeric types. Their constructors accept nonnegative safe integers. A valid ID can refer to a record that does not exist in a particular store. [Record ID contract](../packages/agent/src/conversations/record-ids.ts)

Conversation history is stored as entries, with model contributions, head markers, and context edits. Context assembly and compaction can change what the next request sees while earlier transcript entries remain stored. Compaction selects a range, obtains or accepts a summary, and commits against its expected head. A stale summary is discarded or rejected at placement.

Conversation store idempotency keys, memo scope keys and submission request IDs must be non-empty, well-formed Unicode without NUL. A creation key belongs to a conversation store. A submission request ID belongs to a conversation. Retries of the same type return the saved submission even if the payload changes. Reusing that ID for another type rejects with `TypeError` before a state update or dispatch. A workflow run ID belongs to an engine. Retrying a keyed create returns the original conversation without resetting its current configuration. `fromAgent()` and `run()` create new conversations. [Identity table](runtime-contract.md#retry-identities)

Accepted inputs can start, steer, queue behind, or reject against active work according to their submission policy. An `onYield` continuation keeps original inputs open only when queued user input or a reset does not take precedence. `afterRun` can keep the conversation busy after its answered submission has settled. `waitForIdle()` includes that boundary and successor work. An idle check that began before a caller started waiting cannot release that caller. Each waiting call allows only one storage poll at a time. Cancelling a wait stops its polling without cancelling the run.

The memory, SQLite and PostgreSQL stores admit a message and its conversation-state changes in one transaction. Duplicate request IDs skip the callback. A callback error or rejected admission rolls back both changes. [Admission contract](runtime-contract.md#atomic-message-admission-and-host-state)

## Speech input and playback

A browser recognition failure such as a permission or network error stops automatic restart and reports the cause. The browser call accepts a transcriber or uses the browser's own speech recognition service. It delivers a completed utterance to the application's callback. The host decides how to submit the text. Muting stops new input. Closing the call releases its media resources and cancels outstanding transcription. A task already accepted by the conversation has its own lifetime. The HTTP transcriber takes a recording, an optional language, and a cancellation signal. Credentials belong on the server. [Voice integration](building-an-agent.md#accept-spoken-requests) · [Browser voice tests](../packages/browser/test/voice-call.test.ts)

## Checkpoint tasks

`defineCheckpointTask()` produces one workflow and a set of activities. Register both on each host. When a task resumes it uses the journaled phase result and saved wait. External actions with no recorded outcome may repeat. The [two-process example](../examples/checkpoint-task.ts) verifies that a completed preparation phase runs once across a restart.

## Application plugin lifecycle

The workspace binds its context to `@tome/spine`. A configured plugin replaces the built-in with the same name. Disabling its name suppresses both definitions. The client rejects paths outside the application origin, checks typed responses, and leaves failed writes to the caller. On socket reconnection the workspace reads current state again.

The [workspace host](../packages/spine/src/host.ts) orders plugins by dependency, rejects duplicate names and cycles, and closes active services in reverse startup order. A failed service startup releases already started services. A live replacement preserves the previous registration if preparation fails and waits for outstanding handlers and tracked reads before closing the old service. Shared items and their actions must have unique IDs within their scope. A grant cannot turn a read-only item into a writable one.

A session pool obtains runnable IDs from the application. A coordinated update stages the files on each active worker before recording the selection. Failed preparation or publication triggers rollback. After publication, a worker that cannot activate the selection retires. New workers receive the recorded files. The application owns persistence of that selection. The pool supplies no workflow storage.

## Agent tools and extensions

During turn preparation, [`selectModel`](building-an-agent.md#choose-a-model-for-one-request) hooks run in extension order on the configured model and conversation messages. The last returned model reference controls context sizing, model execution and deferred polling for that preparation. No hook changes the saved default through this return value. A selection error ends preparation and an unavailable final model produces `no_model`. A completed preparation replays its recorded choice.

Tool argument schemas describe and validate completed calls. Tools can provide bounded progress, structured output, diagnostics, usage, state, and replay memos. A tool's `callers` policy distinguishes model and nested-tool access. Deferred tool availability is explicit.

A tool may identify a [nested call target](runtime-contract.md#nested-call-targets) from its approved arguments. The saved result retains that target independently of any shortened preview. Only expose fields safe for a transcript.

Top-level and nested tool execution passes through the gate chain. Hook errors fail closed. Sleeping gates reevaluate on their wake conditions. Built-in safe tools can execute again after an uncommitted interruption. Unsafe tools record a started execution and return an interrupted result when recovery cannot find a committed outcome; that policy cannot determine a remote effect's result.

An extension groups tools, prompt sections, hooks, wrappers, workflows and activities. A runtime registers jobs from its initial configuration and resynchronizes them on registry changes. The built-in registry validates a whole reload before making it visible. A missing `run` function, empty workflow name or duplicate signal name rejects the reload. At startup the runtime checks the jobs contributed by all agent definitions before adding their missing extensions to a supplied registry. When `fromAgent()` needs several new extensions, the built-in registry publishes one batch. A rejected batch leaves its snapshot and version unchanged. A custom registry needs `reload` for writes and `beforeChange` for pre-publication validation. New calls to `runtime.startWorkflow()` by name select the highest currently registered version unless you request a specific registered version. Retiring a version blocks new starts through this API. Existing runs keep their recorded version and step results. Keep older definitions available across restarts while those runs drain. [Extension jobs](../packages/agent/test/extension-jobs.test.ts) and [reload tests](../packages/agent/test/extension-job-reload.test.ts)

A nested call with `namespace` resolves only callable tools in that namespace. Exact member names take priority. An alternative spelling must have a unique match. The first declaration of a namespace determines its connection status. The active tool supplies its own namespace or inherits its extension's group. Without explicit metadata, the longest declared prefix followed by `__` applies. A declared pending namespace can wait up to 60 seconds for registration. The stored deadline survives registry changes and replay. Cancellation or a shorter enclosing timeout can end the wait earlier. A keyed call binds the namespace, request and resolved tool identity. The gate sees the registered name. See [connecting an app](building-an-agent.md#call-a-tool-while-an-app-connects).

## Documents and atomic application work

Typed documents have a definition, scope/owner, optional key, schema version, and incarnation. Session scopes are explicit application namespaces. Conversation documents follow their fork policy. Task documents require a live native owner and retire with its terminal transaction.

Memory, SQLite and PostgreSQL support shared application writes. Native transactions stage conversation, state, document, and application writes together. SQLite additionally exposes its SQL executor. Transaction-bound handles expire and cannot be replaced with copied or foreign scope tokens. `startRunInTransaction()` is an optional native extension of the engine contract, not a requirement imposed on a seven-method engine. Inside activities, `ActivityContext.commit()` and `ConversationStore.joinTransaction()` commit application data and the step's journal row in one fenced engine transaction.

Task lifecycle atomicity requires the store and engine to use the same database adapter identity with the lifecycle participant registered. Independently opened connections to an equal filename do not provide that shared transaction. Definition migrations expose a current validated value without writing it until the user's next write; physical snapshots and history retain stored schema versions. [Document specification](documents.md) · [Atomic admission](atomic-workflow-admission.md)

A [deferred document](documents.md#save-progress-less-often) holds replaceable progress in memory. Only current, latest-only conversation documents with initial fork policy are eligible. A live read or opted-in watch on the same document storage can see the pending value. The stored sequence and observation cursor advance only on persistence. The earliest deadline groups outstanding drafts in the same store into one atomic commit. A current document accessed by identity through `tx.documents` joins the transaction with its captured draft. `commitWith()` captures the writer at call time, including a clean writer. Later edits remain pending. A failed commit preserves the draft for retry. Concurrent model and tool checkpoints queued in the same turn share a transaction when supported. Owner decisions and tool results use ordinary commits.

## Views and streams

Conversation `watchView()` acquires committed fields and combines local progress events with the store’s last committed model and tool batches. Native SQLite reads its committed fields coherently, refreshes immediately on local notifications, and polls the database's committed observation revision (`pollIntervalMs`, default `200`, or `0` to disable) to pick up writes from other processes. The active run’s saved batches are available after reopening through `liveProgress()` and `watchView()`. Unflushed updates can be lost. Settlement clears the temporary progress records. By default an interrupted model call preserves a flushed draft as an aborted transcript entry and submits a fresh provider request when retries remain.

Committed document and task-tree observations have full values, source/revision cursors, and `initial`, `continuous`, or `reset` continuity. Native persistent observations poll committed revisions and can work through separate read-only connections. Expired or foreign cursors produce a new complete baseline. Listeners do not overlap, and slow listeners can receive coalesced latest values. These watches do not promise every intermediate patch.

Read-only adapters validate existing schema and metadata without migration or mutation. Their restrictions cannot be widened by a wrapper. Raw writes outside the observed adapter do not participate in its revision contract. Missing optional observation capabilities reject explicitly. [Observation specification](../packages/agent/docs/observation.md)

## Models and host resources

The [AI specification](../packages/ai/docs/spec.md) defines collections, authentication, event order, terminal results, tool declarations, validation, deferred requests, and session cleanup. A catalog entry records declared model capabilities, not live account entitlement. Applications inspect terminal results and own credential persistence and session lifetime. [Catalog review](../packages/ai/docs/catalog.md) validates a proposed bundle separately. Review runs never change a running process or install an update.

Codemode scripts run in a fresh QuickJS VM and reach host capabilities only through registered functions. The host owns authorization, tool implementations, persistence, deadlines, cancellation, and resource limits. Its VM boundary is not an OS sandbox for a host function. [Codemode specification](../packages/codemode/docs/spec.md)

Node execution resources, image processors, browser workers, and telemetry adapters retain their documented owners and host constraints. The browser host does not download a local model, keep a closed browser executing, or automatically cache application assets. Telemetry uses explicit callback spans and optional metrics/propagation; recording prompt content is not an implicit requirement. Consult the component contracts above for exact limits and cleanup.

The Node [environment adapters](../packages/environments/README.md) expose optional named terminal and remote command operations. The caller chooses the terminal scope and which environment variables the shell inherits. A tmux session belongs to its OS account and can survive application restart. A host reboot ends it. A local forward binds only to loopback and its owner closes it. Remote commands require key-based or other noninteractive authentication and a verified host. A disconnect leaves the external outcome uncertain. Use application-level reconciliation before repeating a command with side effects.

A failed or cancelled directory page does not consume its entries. A retry on the same open Node reader returns buffered entries first, even if the page size changes. A file removed before inspection is skipped. Closing the handle or restarting its worker discards the buffer.

## Verification scope

`npm run verify` checks the source build, types, import boundaries, and unit/integration suites. `npm run examples` exercises the repository applications. Workers, packed consumers, and browser acceptance have additional commands in [installation](install.md). Passing a source build is separate from proving package export/declaration resolution, a restart boundary, or a live provider account. The linked contracts and executable cases identify which behavior each check covers.

## Execution location and history

A [forked helper](task-owned-conversations.md#start-a-helper-with-history) inherits history through the requested entry. Ownership still follows the spawning run. An [SSH environment](../packages/environments/README.md#use-a-remote-workspace) changes where file and shell tools run. The application selects the host and decides which tools can use it.
