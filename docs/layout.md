# Finding your way around tome

Start in `@tome/agent` when building an agent. Its public `defineAgent` describes an agent and `createRuntime` runs it. The default runtime keeps conversations in memory. For an agent that must resume after a process restart, configure the SQLite conversation store and workflow engine together. [Persistent agent example](../examples/durable-sqlite-agent.ts)

[The workspace application](../apps/workspace/docs/source-layout.md) lives under `apps/workspace/`. Framework code lives under `packages/`. Both use the root lockfile and build. Application services can depend on the framework. Framework imports and the standalone installation kit stay independent of the application.

## Choose the pieces for your application

Run `npm run build` in a prepared checkout. Each row is an independent starting point.

| Goal                            | What the application owns                                                                                                                                                             | Try it from the repository root          |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| A regular agent                 | Choose a model and tools. `@tome/agent` runs the conversation in memory.                                                                                                              | `node examples/read-only-agent.ts`       |
| An agent that survives restarts | Give the same runtime a persistent engine and store. The engine follows the contracts in `@tome/core`.                                                                                | `node examples/durable-sqlite-agent.ts`  |
| Your own engine                 | Implement the [engine contract](../packages/core/src/engine/durable-engine.ts) and expose its constructor through an [engine factory](../packages/core/src/engine/engine-factory.ts). | `node examples/custom-engine-factory.ts` |
| A service and a client          | `@tome/kit` hosts plugins, serves authorized data and delivers changes to clients. A model is optional.                                                                               | `node examples/plugin-application.ts`    |
| A client and background worker  | Use `@tome/kit/jobs` for the work queue and a subscription for the result.                                                                                                            | `node examples/live-application.ts`      |

The [workspace](../apps/workspace/docs/source-layout.md) combines these building blocks. A tool belongs to an agent extension. A plugin can provide that extension together with a service and views. The app chooses which plugins to load and which requests each user may make. Use [`@tome/tables`](../packages/tables/README.md) when a typed row must commit with a conversation.

## Start with the API you need

| I want to…                                          | Use                                                                                    | Follow the implementation                                                                                                      |
| --------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Talk to an agent                                    | `createRuntime()`, `defineAgent()`, and `conversation.prompt()` from `@tome/agent`     | [Conversation runtime](../packages/agent/src/runtime/create-runtime.ts)                                                        |
| Extend the workspace                                | `definePlugin()` from [`@tome/server/v1`](../apps/workspace/src/extensions/v1.ts)      | [Workspace registry](../apps/workspace/src/extensions/app-registry.ts)                                                         |
| Give the agent a capability                         | `defineTool()` and `defineExtension()` from `@tome/agent`                              | [Extension definitions](../packages/agent/src/extensions/agent-definitions.ts)                                                 |
| Delegate to another agent with its own conversation | `conversation.spawnSubagent()`                                                         | [Subagent lifecycle and ownership](../packages/agent/src/subagents/subagent-lifecycle.ts)                                      |
| Coordinate agents with dependencies                 | `runTaskGraph()` from `@tome/agent/subagents`                                          | [Task graph](../packages/agent/src/subagents/task-graph.ts)                                                                    |
| Run a job that survives a restart                   | `defineCheckpointTask()` and a persistent engine                                       | [Draft review](../examples/checkpoint-task.ts)                                                                                 |
| Control replay directly                             | `defineWorkflow()` and `wf.step()`                                                     | [Background workflow](../examples/background-workflow.ts)                                                                      |
| Add a plugin to your own app                        | `definePlugin()` and `PluginHost` from `@tome/kit`                                     | [Standalone host](../examples/plugin-application.ts)                                                                           |
| Start a child job from a workflow                   | `wf.startChild()`                                                                      | [Supervised workflow](../examples/supervised-workflow.ts)                                                                      |
| Store typed rows beside a supervised conversation   | `defineTable()` from `@tome/tables` and `createOwnedConversation()` from `@tome/agent` | [Table implementation](../packages/tables/src/index.ts) · [Ownership](../packages/agent/src/runtime/conversation-ownership.ts) |
| Implement a model or read messages                  | `import type { Model, AssistantMessage, ToolCall } from "@tome/ai/types"`              | [Models](../packages/ai/src/model-types.ts) · [Messages](../packages/ai/src/message-types.ts)                                  |
| Implement an engine                                 | `import type { DurableEngine, WorkflowContext } from "@tome/core/engine"`              | [Engine contract](../packages/core/src/engine/durable-engine.ts) · [Engine factory](../examples/custom-engine-factory.ts)      |

[Tool namespaces](../packages/agent/src/tools/namespaces.ts) associate each tool with its current extension. [Nested tool resolution](../packages/agent/src/tools/resolve-nested-tool.ts) selects a callable member and waits for registration when requested.

A **subagent** has agent instructions, a model, and a conversation. A **child** is a run with a parent. An invoice export can be a child without involving a model. A **workflow** chooses the next operation. An **activity** executes a named operation that can touch a file, database, or external service. Application code that just prompts an agent can let TypeScript infer all four through the runtime.

The workspace consumes these packages as a client. Its [storage adapters and transport](../apps/workspace/docs/source-layout.md#where-a-request-runs) belong to the app. A new application chooses its own storage for settings, policy for exposing routes and view code.

## Choose an extension point

Imagine adding ticket lookup. In the [working example](../apps/workspace/examples/plugin-host.ts), one `support` plugin answers requests from the app and gives the agent a `lookup_ticket` tool. Each part has one job.

1. The [plugin host](../packages/kit/src/host/index.ts) calls `start()` to start the service. Its `extensions()` method collects the optional `agent` field from each plugin.
2. The [agent registry](../packages/agent/src/extensions/extension-registry.ts) makes those tools and hooks available to the runtime. A standalone agent can receive extensions directly and skip the host.
3. The [runtime](../packages/agent/src/runtime/create-runtime.ts) uses one engine to execute the work and a store to remember the conversation. The example starts a temporary [workspace](../apps/workspace/src/workspace-runtime.ts) with its own SQLite database. A standalone runtime defaults to memory.

The application calls [`EngineFactory.create()`](../packages/core/src/engine/engine-factory.ts) once when it builds a runtime. Adding a tool leaves the running engine in place.

| When the app needs…                           | Define                                                                   | Where it runs                                                                                                                                                              |
| --------------------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A new tool or a hook for a conversation       | `defineExtension` from `@tome/agent`                                     | Register it with the runtime and allow it on the [agent blueprint](building-an-agent.md#choose-a-model-for-one-request).                                                   |
| A reusable application service                | `definePlugin` from `@tome/kit/plugins`                                  | Start it with `PluginHost` from `@tome/kit/host`.                                                                                                                          |
| A workspace service with optional agent tools | `definePlugin` from `@tome/server/v1`                                    | Pass the plugin to `appExtensions` when starting the workspace. The [ticket example](../apps/workspace/examples/plugin-host.ts) uses one definition for both.              |
| An execution backend                          | A `DurableEngine` instance or a factory built with `defineEngineFactory` | Call the factory once and pass the instance to `createRuntime({ models, engine, store })`. The [engine example](../examples/custom-engine-factory.ts) also runs in memory. |

Use `@tome/server/v1` in a built workspace checkout. The [workspace entry point](../apps/workspace/src/extensions/v1.ts) binds `definePlugin` to its request, database and session types. The [framework bundle](install.md#install-a-private-release-bundle) excludes the workspace packages. For your own application, use [kit](../packages/kit/README.md) to host services. Bind your own request and context types. For agent tools alone, use the agent registry directly. A developer who already has an engine implementing the [engine contract](../packages/core/src/engine/durable-engine.ts) can supply it directly. The plugin host does not load engines.

## Inside kit

Import public entry points such as `@tome/kit/client`. The directories below organize the source inside one package.

| Change                                                                       | Where it belongs                                          |
| ---------------------------------------------------------------------------- | --------------------------------------------------------- |
| Define an object, open a view, forward it or revoke a connection             | [objects](../packages/kit/src/objects/)                   |
| Submit work, claim a lease, report progress or recover after a worker exit   | [jobs](../packages/kit/src/jobs/)                         |
| Start, replace or stop a service, manage worker lifetimes or validate grants | [host](../packages/kit/src/host/)                         |
| Bind React, run a terminal, subscribe to a view or queue edits               | [client](../packages/kit/src/client/)                     |
| Track revisions, apply JSON edits or publish immutable values                | [state](../packages/kit/src/state/)                       |
| Validate shared values, deliver events and send live resource updates        | [transport](../packages/kit/src/transport/)               |
| Serve pages, handle Web Requests or run a Node listener                      | [http](../packages/kit/src/http/)                         |
| Manage transactions, documents, change feeds and adapters                    | [sqlite](../packages/kit/src/sqlite/)                     |
| Carry a deadline or cancellation through an operation                        | [context](../packages/kit/src/context/)                   |
| Check host tokens, pair devices and redeem invitations                       | [auth](../packages/kit/src/auth/node.ts)                  |
| Back up a file set and recover a revision                                    | [backup](../packages/kit/src/backup/node.ts)              |
| Publish per-connection references and invalidate client views                | [references](../packages/kit/src/transport/references.ts) |
| Choose message translations, format plurals and interpolate values           | [messages](../packages/kit/src/client/messages.ts)        |
| Bound and store opt-in diagnostic events                                     | [diagnostics](../packages/kit/src/diagnostics/)           |

The workspace still owns sign-in, grants, endpoint paths, database migrations for its own tables and every screen. The engine factory belongs to [core](../packages/core/src/engine/engine-factory.ts).

## Naming files and types

Name a module for the behavior a reader is looking for. The [child-runs module](../packages/agent/src/execution/child-runs.ts) joins and supervises workflow runs. The [subagent lifecycle](../packages/agent/src/subagents/subagent-lifecycle.ts) creates and manages agent conversations. Keep a type beside the code or schema that owns its meaning. When packages share a public contract, export it from the package that defines the behavior. Use the public package entry point in application imports.

Name a test for the behavior it protects. For example, [child waits and draining](../packages/engine-sqlite/test/child-waits-and-draining.test.ts) covers what happens when a workflow waits for its children. Split a file where the code has distinct callers or responsibilities that can be tested independently.

Use `*.test.ts` for behavior, `*.test-d.ts` for examples the compiler must accept or reject, and `*.browser.mjs` for workspace browser scenarios. The [queue and recovery tests](../packages/agent/test/submission-queue-and-recovery.test.ts) exercise a running agent. The [plugin consumer](../apps/workspace/test/types/plugin-consumer.test-d.ts) checks public imports with exact optional properties. Run `npm run build` before `npm run check` so the consumer sees the current declarations.

tome checks the framework and workspace with `exactOptionalPropertyTypes`. When a field is optional, leave it out to express absence. Enable `exactOptionalPropertyTypes` in a TypeScript consumer to catch explicit `undefined` where the API expects omission. A tool that returns an output has no `kind`. A tool that suspends execution sets `kind` to `"sleep"` or `"wait"`. Use `isToolPark` to distinguish them.

Use lowercase names with hyphens for source files. Name types and components in PascalCase and functions in camelCase. Keep the exact property names required by a provider or storage format, even when those names use underscores. The [lint rules](../biome.json) check identifiers and type imports while allowing those external keys.

Use the same vocabulary in a module and its callers. The [turn activities](../packages/agent/src/turns/turn-activities.ts) perform host work for an agent turn. The [tool activities](../packages/agent/src/tools/tool-activities.ts) execute tool calls. Each has its own file so a search for the filename identifies the operation.

### Validate a value where it enters the program

Read external data as `unknown`. When a TypeBox schema defines the format, validate the value and derive its type with `Static`. For example, the [backup importer](../apps/workspace/plugins/backups/server/archive-inserts.ts) selects the chat fields it accepts from `ChannelSummarySchema`.

Use `conversationId`, `entryId`, or `submissionId` to give a validated number its record type. The [compiler tests](../packages/agent/test/record-ids.test-d.ts) show which combinations TypeScript rejects.

For a lookup that can miss, handle the empty result before you use it. Biome rejects postfix `!` in source code and tests. If a test requires a fixture, use [assertPresent](../test/expect-present.ts) to narrow the value. Use `expectCapability` before you call an optional method on its owner.

## Checking external declarations

The [build](../scripts/build.mjs) prepares a local copy of two WebAssembly dependencies’ declarations before type checking. [The corrections](../scripts/dependency-types.mjs) give the image bindings numeric array results and preserve the VM exception’s optional stack accessor. The build stops if the expected signatures change. Review the new declarations on upgrade and remove each correction once the upstream package compiles. Runtime resolution and installed packages still use the original dependencies.

## Imports and package boundaries

Use a relative path inside a package and a documented `@tome/…` entry point across packages. A package’s `exports` map defines what an application can import. For example, import `createRuntime` from `@tome/agent`. The implementation can move without changing that import.

The framework and the workspace inherit [the strict TypeScript settings](../tsconfig.strict.json). Use `import type` and `export type` for dependencies erased at build time. For a runtime dependency, import the value and any related types together. Under `verbatimModuleSyntax`, even `import { type T }` can evaluate the imported module.

Keep the runtime dependencies of shared workspace contracts independent of server and browser implementations. Browser modules can use shared contracts and other browser modules. Server modules can use shared contracts and other server modules. The package check rejects direct imports across those boundaries, including Node built-ins in browser or shared code. Put shared declarations in a contract file and use `import type` for erased dependencies.

Run `npm run check:packages` to check package names, declared dependencies, source boundaries, workflow imports and documentation links. The [dependency reader](../scripts/module-dependencies.ts) follows module syntax, including re-exports and literal dynamic imports. A replayable workflow must use a literal relative path for runtime imports so the checker can follow the entire chain. Run `npm run docs:api` after moving a public declaration, then `npm run check` to verify the generated reference and callers.

## Follow one request

1. The [runtime](../packages/agent/src/runtime/create-runtime.ts) connects the model registry and engine. [Agent lifecycle](../packages/agent/src/runtime/agent-lifecycle.ts) opens or reloads the conversation. The [submission service](../packages/agent/src/runtime/submission-service.ts) accepts the prompt, reserves its run and starts the agent loop.
2. The loop asks an activity to prepare the conversation, then another to [stream a model response](../packages/agent/src/turns/model-response.ts). A model can return an answer immediately or request a tool. [Agent loop](../packages/agent/src/turns/agent-loop.ts) · [Turn activities](../packages/agent/src/turns/turn-activities.ts)
3. If the model requests `read`, the loop checks the tool gate. The tool activity invokes the registered implementation, which reads the file through the configured execution environment. Its result becomes a conversation entry. [Tool activities](../packages/agent/src/tools/tool-activities.ts) · [Read tool](../packages/tools/src/coding/read.ts)
4. The loop calls the model again with the tool result. When the model returns an answer, an `onYield` hook can propose a continuation. The store accepts it only if queued user input or a reset does not take priority. An accepted continuation keeps the same submission open. A queued follow-up can start its own run and receive its own answer. [Runnable local coding example](../examples/local-coding-agent.ts)

The **agent loop** owns those decisions. A **workflow** records its decisions through named steps on the engine. An **activity** performs one step on the host, such as calling a provider or committing entries. This boundary lets the SQLite engine reuse a recorded step result when the process restarts. External effects need the tool or service’s own retry policy. [Custom activity example](../examples/custom-activity-idempotency.ts)

A tool can call another tool. If the nested tool pauses for a timer or signal, the engine tracks that wait as a child workflow. The [nested invocation](../packages/agent/src/tools/nested-invocation.ts) records the child’s result. The [receipt reader](../packages/agent/src/tools/tool-receipts.ts) rejects malformed journal data before it can drive another call. The runtime registers the agent loop, compaction and nested tool execution as its three built-in workflows. [Workflow registry](../packages/agent/src/workflows/index.ts) · [Nested tool workflow](../packages/agent/src/tools/nested-tool-workflow.ts)

When a tool asks to terminate, the runtime can go straight to settlement. An accepted continuation returns to preparation. If `afterRun` is due, the runtime calls it before `finishRun`. An already finalized run can leave the conversation idle or hand it to the next input.

The [SQLite example](../examples/durable-sqlite-agent.ts) reopens a suspended job and delivers the signal it was waiting for. The engine reuses the completed tool result. If an external action finishes before the engine saves its result, follow the [recovery guide](architecture.md#crash-recovery-and-idempotency).

## What compaction does

A long conversation can exceed a model’s context window. The **compaction workflow** selects an older stretch of history, obtains a summary and commits it against the conversation head it selected. The next model request can use that summary with the recent messages. Earlier entries remain available in the transcript.

Automatic compaction uses the model selected for that turn. A manual request uses the agent’s saved model. A later compaction starts from the active summary and the messages it retained, even when the summary was written last. If another summary or reset has already advanced the head, a queued background request skips the outdated work.

For example, after a long debugging session, the model can receive a summary of the symptoms and fixes alongside the latest error and tool result. If the conversation was reset during summarization, the outdated summary is discarded. An application can request compaction with `conversation.compact()`. The runtime can also start compaction as its configured context limits approach. [Compaction workflow](../packages/agent/src/compaction/context-compaction.ts) · [Selection, summarization and commit](../packages/agent/src/compaction/compaction-activities.ts) · [Runnable example](../examples/compaction-and-usage.ts)

With automatic compaction enabled, the runtime can pause a turn to summarize older messages when the estimated token count exceeds the model's context window minus `reserveTokens`. It needs a range of messages it can summarize while keeping recent context. A summary has its own request. It uses `settings.stream.maxTokens` if you set one, or the provider's default output budget. A model may spend some of that budget on reasoning. If it runs out before finishing, the runtime keeps the original messages so you can retry.

## Agent source by domain

Related workflow and host code live together under `packages/agent/src/`. A workflow file coordinates recorded operations; its activity sibling performs the host work. Public `@tome/agent/workflows` and `@tome/agent/activities` imports still enter through their existing barrels. File placement does not define purity: the package check follows runtime imports transitively from the workflows export and rejects external runtime dependencies or imports outside the agent source.

| Files                                                                             | Responsibility                                                                                         |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `runtime/agent-extensions.ts`                                                     | Collect missing extensions for the agent and install them together.                                    |
| `runtime/workflow-registration.ts`                                                | Check workflow versions and activity names before replacing registered jobs.                           |
| `runtime/agent-runtime.ts`, `runtime/runtime-options.ts`                          | Declare runtime and conversation handles, creation options and report callbacks.                       |
| `agents/agent-options.ts`, `conversations/conversation-records.ts`                | Describe agent settings and saved messages.                                                            |
| `extensions/agent-extension.ts`, `extensions/hooks.ts`, `tools/tool-execution.ts` | Define registration, hook input and tool execution.                                                    |
| `turns/agent-loop.ts`, `turns/turn-activities.ts`                                 | Coordinate an agent turn and perform its model, context, hook and settlement steps.                    |
| `compaction/context-compaction.ts`, `compaction/compaction-activities.ts`         | Coordinate selection, summarization and commit of a conversation summary.                              |
| `tools/nested-tool-workflow.ts`, `tools/nested-tool-activities.ts`                | Resume an owned nested tool through gates, execution and parked waits.                                 |
| `tools/tool-activities.ts`, `tools/invocation.ts`, `tools/nested-runs.ts`         | Execute tool gates and calls, commit results and track owned nested work.                              |
| `execution/parking.ts`                                                            | Wait for a timer, signal or child result and produce a tool's wake payload.                            |
| `execution/child-runs.ts`, `execution/interruption.ts`                            | Join children and recognize worker interruption.                                                       |
| `execution/workflow-steps.ts`, `execution/workflow-definition.ts`                 | Define workflow/activity contracts and custom workflows without host imports.                          |
| `runtime/activity-host.ts`, `runtime/hook-workflow.ts`                            | Supply host services and adapt hook-owned durable work to the activity context.                        |
| `documents/`, `observations.ts`                                                   | Define and store scoped documents, watch committed documents and task trees, and resume from a cursor. |
| `workflows/index.ts`, `activities/index.ts`                                       | Preserve the public workflow and activity APIs and assemble built-in registrations.                    |

## Where a change belongs

| To change                                                                 | Open                                                              |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| The order of model calls and tool rounds                                  | [Turn loop](../packages/agent/src/turns/agent-loop.ts)            |
| Context summarization and its host steps                                  | [Compaction](../packages/agent/src/compaction/)                   |
| Tool gates, execution and nested tool runs                                | [Tools](../packages/agent/src/tools/)                             |
| Model calls, turn hooks and settlement on the host                        | [Turn activities](../packages/agent/src/turns/turn-activities.ts) |
| Shared deterministic waits and child joins                                | [Execution helpers](../packages/agent/src/execution/)             |
| How transcript entries are assembled for the next model request           | [Model context](../packages/agent/src/agents/model-context.ts)    |
| Conversation entries, submissions, state, memos or their SQLite schema    | [Conversation store](../packages/agent/src/store/)                |
| Engine interfaces and factories                                           | [Core engine contract](../packages/core/src/engine/)              |
| How SQLite schedules jobs, holds leases, journals steps and wakes waiters | [SQLite workflow engine](../packages/engine-sqlite/src/)          |

### Follow a job through the code

[Memory admission](../packages/agent/src/engine/memory-admission.ts) captures a start request, checks its parent and serializes concurrent starts with the same run ID. [In-process execution](../packages/agent/src/engine/in-process-engine.ts) and [replay tests](../packages/agent/src/engine/replay-test-engine.ts) share a [concurrency queue](../packages/agent/src/engine/memory-run-queue.ts). Each engine runs the workflow in its own context. They share [wait checks, cancellation and completion](../packages/agent/src/engine/memory-runs.ts).

1. A conversation accepts a message. [SQLite submissions](../packages/agent/src/store/sqlite/submissions.ts) and [PostgreSQL submissions](../packages/engine-postgres/src/submissions.ts) save the input and check whether it has already been accepted.
2. A worker checks the lease and claims a run in [SQLite](../packages/engine-sqlite/src/run-claims.ts) or [PostgreSQL](../packages/engine-postgres/src/run-claim.ts). Look in the [SQLite engine](../packages/engine-sqlite/src/sqlite-engine.ts) or [PostgreSQL engine](../packages/engine-postgres/src/postgres-engine.ts) for scheduling, lease ownership and shutdown.
3. The worker runs the workflow against its history. [SQLite replay](../packages/engine-sqlite/src/execute-run.ts) and [PostgreSQL replay](../packages/engine-postgres/src/execute-run.ts) implement the workflow context. For an individual SQLite step, follow [step execution](../packages/engine-sqlite/src/execute-step.ts). [SQLite suspension](../packages/engine-sqlite/src/suspend-run.ts) records when work should resume. The run host in each engine supplies the database, clock and worker operations. For local runs without a database, the [in-process engine](../packages/agent/src/engine/in-process-engine.ts) manages the run and its [workflow context](../packages/agent/src/engine/in-process-context.ts) handles steps, waits and children.
4. An activity performs the work. For example, [Node file listing](../packages/environments/src/node/file-listing.ts) walks a directory. A [managed MCP connection](../packages/mcp/src/server-manager.ts) discovers the tools provided by another application.

These files are internal. Use the package entrypoints above in application code. Keep shared behavior in the [engine contract](../packages/core/src/engine/durable-engine.ts) and its conformance tests. A change to a SQL query belongs in the adapter that runs it.

The SQLite store and engine can share one database file. Atomic document and job writes require the same adapter and transaction owner. Independent connections to the same filename have separate transaction scopes. The conversation store answers “What did the user and agent say?” The workflow engine answers “Which step should the worker run next?”

The activity host supplies the store, models, hooks and environment to host steps. The Node environment keeps its filesystem, shell and watch code together. [Activity host](../packages/agent/src/runtime/activity-host.ts) · [Environment contract](../packages/environments/src/execution-env.ts) · [Node implementation](../packages/environments/src/node/) · [Conversation SQLite implementation](../packages/agent/src/store/sqlite/)

## Tool execution boundaries

`@tome/codemode` owns the standalone QuickJS sandbox. Its `src/node.ts` launches Node worker threads; `src/cloudflare.ts` adapts it to Cloudflare, and `src/portable.ts` exposes the Node-free interfaces. The Cloudflare example keeps its counter session in `examples/cloudflare/session/` and its VM in a separate `sandbox/` Worker.

`@tome/tools` adapts that sandbox to an agent tool in `src/codemode/execute-code.ts`. [Script calls](../packages/tools/src/codemode/script-calls.ts) dispatch nested actions. [Script history](../packages/tools/src/codemode/script-history.ts) checks the saved sequence before replay. Its coding tools share Bash and PowerShell execution in `src/coding/shell.ts`. These source names do not change the public `@tome/codemode`, `@tome/tools/codemode` or `@tome/tools/coding` imports.

## Packages

| Package                   | Owns                                                                                    |
| ------------------------- | --------------------------------------------------------------------------------------- |
| `@tome/agent`             | Agents, conversations, workflows, activities, store contracts and the in-process engine |
| `@tome/ai`                | Model providers, streaming, model catalogs and provider authentication                  |
| `@tome/kit`               | Shared state, storage, clients, plugin services, resource grants and workers            |
| `@tome/tables`            | Typed rows backed by a conversation store’s document operations                         |
| `@tome/engine-sqlite`     | SQLite-backed runs, leases, timers and schedules                                        |
| `@tome/engine-postgres`   | PostgreSQL worker, durable jobs, notifications and conversation storage                 |
| `@tome/engine-cloudflare` | Cloudflare Workflows binding and worker handler                                         |
| `@tome/mcp`               | MCP client, browser sign-in, transports and extension registration                      |
| `@tome/browser`           | Browser voice calls on the main thread, worker-owned SQLite/WASM on OPFS or IndexedDB   |
| `@tome/tools`             | Model-facing tools such as read, edit, write and shell                                  |
| `@tome/evals`             | Repeatable agent trials, grading and paired comparisons                                 |
| `@tome/environments`      | The execution environment contract and its Node file, shell and watch implementations   |
| `@tome/tunnel`            | Optional gateway, host connection and enrollment for self-hosted remote access          |
| `@tome/codemode`          | The QuickJS sandbox used by the code-execution tool                                     |
| `@tome/images`            | Image inspection and resizing                                                           |
| `@tome/core`              | Engine factories, checkpoint tasks, workflow contracts and scheduling                   |
| `@tome/telemetry`         | Traces and metrics                                                                      |

In the repository, each package lives in `packages/<name>/`. Use its exported subpaths in application code. For example, the Node conversation store factory is available from `@tome/agent/store/sqlite/node`. Code shared by Node and Workers can import model and message-content types from `@tome/ai/types`. Workflow names, activity names and step keys are also part of persisted execution history. See the [engine guide](engines.md) before changing them.

At the repository root, `examples/` contains runnable applications, `docs/` contains guides, and `scripts/` builds and verifies the release. Each package keeps its source in `src/` and its tests in `test/`. Workspace-level module tests live in the root `test/` directory.

## Where a type is defined

Application code imports from the package or its documented subpath. These source links are for readers working on the framework.

| Package                   | Start here                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@tome/agent`             | [Runtime and conversation handles](../packages/agent/src/runtime/agent-runtime.ts), [settings](../packages/agent/src/agents/agent-options.ts), [tools and parked calls](../packages/agent/src/tools/tool-execution.ts), [hooks](../packages/agent/src/extensions/hooks.ts), [extensions and registries](../packages/agent/src/extensions/agent-extension.ts), [conversation records](../packages/agent/src/conversations/conversation-records.ts), [document contracts](../packages/agent/src/documents/document-contracts.ts) |
| `@tome/ai`                | [Model contracts](../packages/ai/src/model-types.ts), [messages](../packages/ai/src/message-types.ts), [JSON values](../packages/ai/src/json-types.ts), [request options](../packages/ai/src/provider-options.ts), [sign-in methods](../packages/ai/src/auth/auth-provider.ts) and [OAuth callbacks](../packages/ai/src/oauth.ts)                                                                                                                                                                                              |
| `@tome/kit`               | [State](../packages/kit/src/state/index.ts), [change feeds](../packages/kit/src/sqlite/change-feed.ts), [plugin definitions](../packages/kit/src/host/plugins.ts), [host](../packages/kit/src/host/index.ts), [client](../packages/kit/src/client/index.ts), [wire schemas](../packages/kit/src/transport/protocol.ts) and [worker contracts](../packages/kit/src/host/workers.ts)                                                                                                                                             |
| `@tome/tables`            | [Table rows, schemas and store operations](../packages/tables/src/index.ts)                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `@tome/core`              | [Engine and workflow interfaces](../packages/core/src/engine/durable-engine.ts), [persisted run records](../packages/core/src/engine/run-record.ts) and [workflow migrations](../packages/core/src/engine/workflow-migration.ts)                                                                                                                                                                                                                                                                                               |
| `@tome/engine-sqlite`     | [Caller options and query results](../packages/engine-sqlite/src/engine-api.ts), [database row decoding](../packages/engine-sqlite/src/engine-records.ts) and [run migration](../packages/engine-sqlite/src/run-migration.ts)                                                                                                                                                                                                                                                                                                  |
| `@tome/engine-postgres`   | [Driver contract](../packages/engine-postgres/src/database.ts), [database row decoding](../packages/engine-postgres/src/engine-records.ts) and [run migration](../packages/engine-postgres/src/run-migration.ts)                                                                                                                                                                                                                                                                                                               |
| `@tome/engine-cloudflare` | [Bindings, events, steps and handler options](../packages/engine-cloudflare/src/workflow-bindings.ts)                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `@tome/browser`           | [Browser voice sessions](../packages/browser/src/voice.ts) and [worker-owned SQLite](../packages/browser/src/sqlite.ts)                                                                                                                                                                                                                                                                                                                                                                                                        |
| `@tome/codemode`          | [Sandbox calls, results and resource limits](../packages/codemode/src/sandbox/sandbox-types.ts)                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `@tome/environments`      | [Execution environment](../packages/environments/src/execution-env.ts), [filesystem](../packages/environments/src/filesystem.ts), [shell](../packages/environments/src/shell.ts), [result handling](../packages/environments/src/result.ts) and [adapter test fixtures](../packages/environments/src/conformance/contract.ts)                                                                                                                                                                                                  |
| `@tome/tunnel`            | [Gateway settings](../packages/tunnel/src/gateway.ts), [host connection and status](../packages/tunnel/src/host.ts) and [one-time enrollment](../packages/tunnel/src/grants.ts)                                                                                                                                                                                                                                                                                                                                                |
| `@tome/images`            | [Image processor interface](../packages/images/src/processor.ts)                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `@tome/mcp`               | [Protocol messages](../packages/mcp/src/mcp-messages.ts), [OAuth](../packages/mcp/src/oauth.ts) and [transport contracts](../packages/mcp/src/transports.ts)                                                                                                                                                                                                                                                                                                                                                                   |
| `@tome/telemetry`         | [Trace and metric contracts](../packages/telemetry/src/index.ts) and [adapter test fixtures](../packages/telemetry/src/conformance/adapter-fixture.ts)                                                                                                                                                                                                                                                                                                                                                                         |
| `@tome/tools`             | Each tool keeps its input schema and inferred input type together. See [read](../packages/tools/src/coding/read.ts) and [shell](../packages/tools/src/coding/shell.ts).                                                                                                                                                                                                                                                                                                                                                        |
| `@tome/evals`             | [Evaluation plans](../packages/evals/src/plan.ts) define inputs and budgets. [Reports](../packages/evals/src/index.ts) hold trial outcomes and paired grades.                                                                                                                                                                                                                                                                                                                                                                  |

A workflow without explicit generics receives JSON input and returns JSON output. A bare `ToolExecutionApi` exposes an unknown checkpoint. Give the tool a checkpoint type when its implementation needs to read specific fields. [Typed checkpoint example](../examples/parallel-subagents.ts)

For individual runtime events, follow [the stream event variants](../packages/agent/src/stream/agent-stream-events.ts). Host error reports, environment selection and the runtime options live in [runtime options](../packages/agent/src/runtime/runtime-options.ts). [Identifier constructors](../packages/agent/src/conversations/record-ids.ts) validate conversation, submission and entry IDs.

A conversation opened from `AgentRuntime<Tool>` retains the runtime's registered tool type when you fork, reload an agent, start a subagent or open its child conversation. Set that type on the runtime and let TypeScript infer the conversation methods. [Compile-time example](../packages/agent/test/conversation-tools.test-d.ts)

## Worker and database internals

The [workflow registry](../packages/core/src/engine/workflow-registry.ts) selects workflow versions. The [run record decoder](../packages/core/src/engine/run-record.ts) checks run states and reads SQL outcomes. The [conversation store helpers](../packages/agent/src/store/submission-admission.ts) build input entries, validate queued work and combine usage. Engine packages keep driver-specific SQL and transaction handling. Use `@tome/agent/store/records` when implementing a store adapter.

| Change                                                            | Start here                                                                                                                                                                                                               |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Choose a runnable workflow or lend a slot to a waiting child      | [Workflow eligibility](../packages/engine-sqlite/src/run-eligibility.ts), [worker capacity](../packages/engine-sqlite/src/worker-capacity.ts) and [PostgreSQL child runs](../packages/engine-postgres/src/child-runs.ts) |
| Finish a run, drain children or release interrupted waits         | [SQLite run settlement](../packages/engine-sqlite/src/run-settlement.ts) checks ownership and saves the terminal state. The worker sends notifications after commit.                                                     |
| Renew or release a worker's execution lease                       | [SQLite run leases](../packages/engine-sqlite/src/run-lease.ts). The execution launcher stops the renewal timer when the attempt exits, including after a failed replay-journal read.                                    |
| Deliver a signal, consume it once or record a timeout             | [SQLite signal delivery](../packages/engine-sqlite/src/signal-delivery.ts)                                                                                                                                               |
| Detect a child wait cycle or wake a parent after a child finishes | [SQLite child waits](../packages/engine-sqlite/src/child-waits.ts)                                                                                                                                                       |
| Read the committed subtree for a root run                         | [SQLite](../packages/engine-sqlite/src/task-tree.ts) · [PostgreSQL](../packages/engine-postgres/src/task-views.ts)                                                                                                       |
| Create, edit or pause a recurring schedule                        | [SQLite schedule store](../packages/engine-sqlite/src/schedule-store.ts) and [PostgreSQL schedule store](../packages/engine-postgres/src/schedule-store.ts). Each worker dispatches due runs in its engine transaction.  |
| Decode PostgreSQL conversation, submission or progress rows       | [PostgreSQL conversation records](../packages/engine-postgres/src/conversation-records.ts)                                                                                                                               |

For a tool whose result was lost or truncated, follow [result preparation and commit](../packages/agent/src/tools/tool-results.ts).

## Transaction and extension entry points

The [PostgreSQL transaction adapter](../packages/engine-postgres/src/transactions.ts) binds the conversation store to a worker commit. [Document records](../packages/engine-postgres/src/documents.ts) handle scope, history and forks. [Managed workflow ownership](../packages/engine-cloudflare/src/conversation-ownership.ts) records reserved children.

For a change that has to survive an upgrade, start with the stored or transmitted data. [Object history](../packages/kit/src/objects/history.ts) compares contracts and identifies mappings an older client needs. [Job versions](../packages/kit/src/jobs/versions.ts) adapt saved calls. [JSON edits](../packages/kit/src/state/delta.ts) describe changes to a value when the reader and writer agree on a base.

For a plugin with required dependencies, follow [group preparation](../packages/kit/src/host/package-group.ts) into the [installation transaction](../packages/kit/src/host/package-transaction.ts). The workspace owns the [review and activation flow](../apps/workspace/src/extensions/package-installs.ts).

The [module watcher](../packages/kit/src/host/watch-modules.ts) tracks trusted local entry points and their relative imports. The [agent adapter](../packages/agent/src/extensions/watch-node.ts) reads extensions from those modules. The [registry reloader](../packages/agent/src/extensions/hot-reload.ts) checks which installed objects it may replace.
