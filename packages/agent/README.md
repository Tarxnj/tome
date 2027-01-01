# @tome/agent

Use `@tome/agent` to define an agent, start a conversation and run tools. The runtime stores messages and executes tasks in memory by default. [Run a first agent](../../docs/framework.md#run-an-agent) with a scripted model, then [choose a persistent engine](../../docs/engines.md) if work must survive a restart.

The engine contract and `defineEngineFactory` live in `@tome/core/engine`. This package also exports them from `@tome/agent` and `@tome/agent/engine`. An engine author can depend on core alone. For coding tools, tool search, Code Mode and image fitting, use `@tome/tools`. For standalone image processing, use `@tome/images`.

Start with the [persistent agent guide](../../docs/building-an-agent.md). The [runtime contract](../../docs/runtime-contract.md) defines replay guarantees, transaction callbacks, child ownership, views, and restart behavior.

Use a live task to own a conversation through `runtime.createConversation({ ownerRunId })`. Open the [ownership guide](../../docs/task-owned-conversations.md) to commit the conversation, a workflow and an application row together.

## Run a credential-free agent

Use a tome workspace or the local release tarballs with Node.js `>=22.19.0 <26 || >=26.15.1`. The package installs its declared tome dependencies and TypeBox. Tool extensions, Node SQLite durability, and the browser host are separate package choices.

```ts
import { createRuntime, defineAgent } from "@tome/agent";
import { createModels, fauxAssistantMessage, fauxProvider } from "@tome/ai";

const scripted = fauxProvider();
scripted.setResponses([fauxAssistantMessage("Hello from tome.")]);
const models = createModels();
models.setProvider(scripted.provider);
const model = scripted.getModel();
const agent = defineAgent({
	name: "greeter",
	model: { provider: model.provider, modelId: model.id },
});
const runtime = createRuntime({ models, agents: [agent] });
try {
	const result = await runtime.run(agent, "Hello");
	console.log(result.submission.status); // done
	console.log(result.answer?.content);
} finally {
	await runtime.close();
}
```

The defaults use an in-memory conversation store and in-process engine. Their state does not survive a process restart. A persistent agent needs both a persistent store and a durable engine. The [repository example catalog](../../examples/README.md) maps runnable examples to expected results. This package's release includes the agent, runtime, document, and engine guides.

## Choose the type that matches the operation

| You want to                    | Use                                                                                                                                      |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Start or reopen a conversation | `createRuntime` returns an `AgentRuntime`. Keep the `ConversationId` to open the same chat later.                                        |
| Supply a few defaults          | Pass `RuntimeSettings`. Use `resolveSettings` to get a complete `ResolvedRuntimeSettings`.                                               |
| Read a saved entry             | Check its kind with `entry.is(record)` to narrow the data on `EntryRecord`. A draft with the kind supplied separately is an `EntryBody`. |
| Wrap a tool                    | Pass its definition to `wrapTool` so the wrapper receives the schema's argument type. A string name alone cannot recover the schema.     |
| Submit custom input            | Supply `content`, `entry` or both for an input submission. Use a continue submission to resume without new input.                        |
| Wait for a result              | Keep the typed `runId` from its handle. [Run states](../../docs/engines.md#read-run-state-safely) explain which results are final.       |

## Exports

| Entry point                     | Contents                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@tome/agent`                   | `createRuntime`, `defineAgent`, `defineExtension`, `defineTool`, `defineState`, `defineWorkflow`, `defineSignal`, `SignalValidationError`, `SUBMISSION_SETTLED_SIGNAL`, `SubmissionNotify`, `SubmissionSettledSignal`, `section`, `wrapTool`, `wrapSection`, `createRegistry`, `conversationId`, `entryId`, `submissionId`, `ConversationTranscript`, built-in entries, error classes, default engines and stores |
| `@tome/agent/engine`            | `DurableEngine`, `WorkflowContext`, `ActivityContext`, `StepCommitTransaction`, `SignalValidator`, `SignalDefinition`, `SignalValidationError`, `defineEngineFactory`, `defineWorkflow`, `defineSignal`, `withCleanup`, `InProcessEngine`, `ReplayTestEngine`                                                                                                                                                     |
| `@tome/agent/workflows`         | Pure workflows, `BUILTIN_WORKFLOWS`, `defineWorkflow`, `waitForAnyChild`, and `joinChildren`                                                                                                                                                                                                                                                                                                                      |
| `@tome/agent/activities`        | `createAgentActivities` for host workers                                                                                                                                                                                                                                                                                                                                                                          |
| `@tome/agent/store`             | `ConversationStore`, `MemoryConversationStore`, `SqliteConversationStore`                                                                                                                                                                                                                                                                                                                                         |
| `@tome/agent/store/records`     | Store adapter helpers for queued inputs, head checks, usage totals and entry creation                                                                                                                                                                                                                                                                                                                             |
| `@tome/agent/store/sqlite/node` | `openNodeSqliteStore` backed by `node:sqlite`                                                                                                                                                                                                                                                                                                                                                                     |
| `@tome/agent/stream`            | `LiveStreamHub`, `LiveStreamSink`                                                                                                                                                                                                                                                                                                                                                                                 |
| `@tome/agent/documents`         | Scoped, typed documents with versioned history and transactional writes                                                                                                                                                                                                                                                                                                                                           |
| `@tome/agent/conformance`       | `registerStoreConformance`, `registerEngineConformance`                                                                                                                                                                                                                                                                                                                                                           |

## Configure ownership and platform

`createRuntime()` requires `models`, either a collection or a getter. `agents` and `extensions` register definitions at startup. `settings` sets default agent behavior; an agent's configuration can override it. `env` supplies file and shell capabilities, directly or through a resolver. `telemetry` records operations. If an adapter throws, [telemetry isolation](../telemetry/docs/spec.md#adapter-failure-handling) preserves the operation’s result. `onReport` receives runtime diagnostics. To inspect a request, supply `onPrompt(observation)`. It receives the conversation, run, step, attempt, model, time and the result of `describePrompt` after request hooks and before provider encoding. The optional callback is awaited. Its failures go to `onReport` and leave the model call intact. Keep it fast and limit access to its output. The observer excludes user messages and tool results but prompt sections can quote personal data. `redactPromptSecrets` masks common credential patterns only. `workflows` and `activities` register custom durable work.

The runtime closes a store or engine that it creates. An injected `store` or `engine` stays caller-owned unless `ownsStore` or `ownsEngine` is true. Close the runtime before closing its adapters or execution environment. A supplied `env` remains caller-owned. Stop watches and subscriptions when their consumer ends.

Use `@tome/agent/workflows` for an isolated workflow bundle. The root runtime is host code. On Node, use `openNodeSqliteStore` and `@tome/engine-sqlite`; for a browser worker, use `@tome/browser` with OPFS or IndexedDB. A model provider and host tool implementation must also support the chosen platform.

## Authoring tools, extensions, and agents

Pass either `extensions` or `registry` to `createRuntime`. If you need to change the list later, pass `registry: createRegistry(extensions)`. Supplying a separate nonempty list alongside a registry raises an error at startup.

With `defineAgent()`, list the extensions that agent can use in `extensions`. Installing an extension in the registry alone does not give it to every agent. Use `registry.reload([replacement])` to update a definition under the same name. The next turn uses the replacement. If validation fails, the previous version stays active. Use `registry.uninstall(name)` to remove the current registration. A loader that owns a particular definition can call `registry.uninstall(definition)` instead. That returns `false` if a newer definition has taken its place.

`runtime.reloadAgent(blueprint)` updates the extensions without rewriting existing conversations. Use `conversations: "matching"` to target chats with that agent name, or pass a list of conversation IDs. `preserveFields` keeps the selected settings as they stand when the store applies the update. When you target conversations, the runtime validates the remaining settings before replacing extensions. It then updates each existing ID once. A storage error can interrupt those writes after the extensions have changed.

For prompt attribution, pass the resolved agent from the same turn to `describePrompt(messages, agent)`. It keeps the names of the extensions that provided its tools and sections even when a later reload reuses those registrations.

Use `defineTool()` to declare a typed tool with a TypeBox schema. Mark side-effecting tools `replay: "unsafe"` (the default) so `tool.exec` guards them with durable started and done memos across worker crashes. Mark pure or idempotent tools `replay: "safe"` to allow execution again after an uncommitted interruption.

Use `structuredOutputSchema` for machine-readable output. TypeScript infers the value of `structuredOutput` separately from the tool’s private `details`. An explicit result type takes the form `ToolExecutionResult<Details, Output>`. Wrapping the tool preserves the types of arguments and results. A `prepareArguments` callback can receive and return unknown data. The runtime validates the prepared arguments against the parameter schema before it calls `execute`.

Recovery repeats a started call only when the saved and current tool definitions both allow safe replay. Otherwise, a call with no committed result returns `interrupted` with any saved partial output. This also applies when the tool has disappeared. A missing tool that never started returns `tool_unavailable`. A remote change may already have succeeded. Verify it with the service before retrying or use a service-supported idempotency key.

The following charge implementation is a stub that demonstrates its declaration and gate. A payment integration supplies the actual operation and its reconciliation policy.

```ts
import { Type } from "@tome/ai";
import { defineExtension, defineTool, section } from "@tome/agent";

const chargeCard = defineTool({
	name: "charge_card",
	description: "Charge a customer payment method.",
	parameters: Type.Object({ amountCents: Type.Number() }),
	replay: "unsafe",
	async execute({ amountCents }) {
		return { output: [{ type: "text", text: `Charged ${amountCents} cents` }] };
	},
});

export const billingExtension = defineExtension({
	name: "billing",
	tools: [chargeCard],
	sections: [section("billing-rules", () => "Confirm amounts before charging.")],
	hooks: {
		beforeTool(call) {
			if (call.name === "charge_card" && Number(call.arguments.amountCents) > 50_000) {
				return { kind: "block", reason: "Charges above 500 USD require manual review." };
			}
			return undefined;
		},
	},
});
```

`beforeTool` gates fail closed. An ordinary hook error or malformed decision blocks the call and records an error result. A committed denial and any `afterTool` control survive a worker restart. Aborting a sleeping gate removes it from the list of approvals to recheck.

Keep `cancel` callbacks idempotent. The runtime skips a callback after it saves the cancellation receipt. A worker can still stop after an external effect and before saving that receipt.

Tools receive `ToolExecutionApi`, which supports bounded streaming output (`api.output`, `api.outputWindow`), runtime diagnostics (`api.diagnostic`), structured output validation (`structuredOutputSchema`), persisted entry inspection (`api.entry`, `api.entries`), per-call replay memos (`api.getMemo`, `api.putMemo`), typed conversation state (`api.readState`, `api.writeState`, `api.updateState`), owned child workflows (`api.runWorkflow`), and synchronous or non-blocking nested tool calls (`api.executeTool(..., { wait: false })`). For built-in file, shell, tool-search, QuickJS codemode, and image-fitting extensions, see [packages/tools/README.md](../tools/README.md).

Keep the execution API inside the tool callback. Await state and memo writes before returning. The runtime closes those writes, progress reporting and child launches when the call settles. A cancellation during setup prevents the runtime from starting `execute`. When a parked tool needs cleanup, `cancel` receives its own API. Finish cleanup writes before returning from `cancel`. A stored completion identifies the original tool and call even when a worker reconnects. See the [runtime contract](../../docs/runtime-contract.md).

Use `const result = await api.executeTool("readNote", {}, ctx, { namespace: "notes", key: "load-note" })` to call a member of one extension group. Inspect `result.structured` and `result.structuredOutput` for typed tool data, or read the output blocks and diagnostics. Reuse the same explicit key and request to rejoin the call after a wake. See [connecting an app](../../docs/building-an-agent.md#call-a-tool-while-an-app-connects).

Set `toolExecution: "sequential"` on the agent or `executionMode: "sequential"` on a tool to run the calls in one model response in order. Inside a tool, [nested calls](../../docs/runtime-contract.md#child-waits-and-ownership) can overlap. If a read depends on a write, await the write before starting the read.

### Reload a trusted module

Use `loadExtensionModule(path)` for an explicit import. `watchExtensionModules({ registry, paths })` installs an initial set and watches its entry files and relative ESM imports. Both are available from `@tome/agent/hot-reload/node`. For services without a registry, [watch trusted modules directly with kit](../kit/README.md#watch-trusted-local-modules).

After the initial load, if a new relative import fails, fixing or creating that helper triggers another reload. The previous generation stays installed during the repair. Call `watcher.close()` when the host stops. Pending and future reloads reject immediately, even if an import is still running. Its result is discarded. To provide the same shutdown boundary to `createExtensionReloader` directly, pass an `AbortSignal` as `signal`.

The reloader runs one load at a time. Requests made during a load share one follow-up run, even when the loader itself requests a refresh. A rejected load keeps the last valid registry and the queued refresh still runs. The reloader replaces its definitions together at the first position it still owns. Later tool overrides keep their priority. If it owns no remaining registrations, it appends the batch. A name conflict with another owner rejects the reload.

Each wrapper needs a nonblank tool name or section key. The registry checks that `wrap` and any declared hook callbacks are functions. Use `registry.beforeChange` for synchronous validation. Throw to reject a proposed batch. Returning a promise or changing the same registry inside a validator rejects the update. Complete asynchronous checks in the loader before returning the extensions.

Importing code can produce side effects. Only watch files controlled by trusted authors. Restart for package dependency changes.

The first declaration of a namespace specifies whether its tools are still connecting. Explicit tool and extension groups take precedence over a declared name prefix. [Nested calls](../../docs/building-an-agent.md#call-a-tool-while-an-app-connects)

### Render a prompt with arguments

Use `expandPositionalPrompt("Check $2", "safety tests")` for commands whose arguments are all positional. The result is `{ text: "Check tests\nsafety", positions: [] }`. The helper keeps extra values on a new line and treats `owner=sam` as one word. Use `$@` or `$ARGUMENTS` for all words, `${@:2:3}` for up to three starting at the second, and `${1:-today}` for a missing or empty value. Pass ordered `{ start, text }` selections as the third argument. Each result position is the first UTF-16 offset of that selection in the output.

Use `renderPromptTemplate` from `@tome/agent/prompts` to expand a reviewed template. The helper accepts a string of arguments or the result of `parsePromptArguments`. Positional indices start at one. Named values use `name=value`. Names start with an ASCII letter and can contain up to 64 ASCII letters, digits, hyphens or underscores in total. Single quotes group words at the start of an argument or immediately after `=`. Apostrophes in words such as `don't` are literal. Use double quotes for a group that contains an apostrophe. A default applies to a missing value, including a missing slice. An explicit empty string stays empty.

```ts
import { renderPromptTemplate } from "@tome/agent/prompts";

const text = renderPromptTemplate("Check {{1}} for {{audience|maintainers}}. Cover {{2..}}.", '"the build" tests logs');
console.log(text); // Check the build for maintainers. Cover tests logs.
```

Use `previewPromptTemplate(template, input)` to inspect the rendered `text` and the `unused` arguments before sending. Each unused argument has a `value` and either a one-based positional `index` or a parameter `name`. If you supply `PromptArguments.order` yourself, include each one-based position and name exactly once. For example, use `["1", "team", "2"]` for `review team=ops today`. Passing `"include"` as the third argument appends unused values in input order and keeps names as `name=value`. The default `"omit"` gives the same text as `renderPromptTemplate`. Neither choice allows the template to omit a selection.

For selections such as file or chat names, call `parsePromptArguments(input, selections)`. Supply each `{ start, text }` in order. The zero-based `start` is a UTF-16 offset into the original input. Selected text stays together inside its value, including spaces, quotes and equals signs. Pass the returned arguments to `renderPromptTemplate`. The renderer checks that the template uses every selected parameter. An outdated or omitted selection raises `PromptTemplateError` with code `invalid-arguments`.

The parser accepts 64 arguments and 16,384 input characters. Each template is limited to 16,384 characters and each result to 32,768. `PromptTemplateError.code` distinguishes invalid arguments, invalid syntax, missing arguments and size limits. Substitution happens once. A value containing `{{another}}` remains literal. See the [workspace template guide](../../apps/workspace/docs/connections-and-skills.md#prompt-templates) for quoting and slice syntax.

## Answer and hook boundaries

A final answer settles the current run's inputs. Queued inputs start a successor run and receive that run's answer. A final boundary selects inputs from both queues according to `steeringMode` and `followUpMode`, then places them in submission order. Each setting defaults to `"one-at-a-time"`. The workspace selects `"all"` for both so a burst of corrections reaches the same step and remaining follow-ups share one answer.

An `onYield` hook can return `{ continue: content }` to keep the original inputs open for another turn. The store takes that continuation only when no user input or reset is queued. Queued user input or a reset takes precedence, including input admitted while the hook runs.

`afterRun` runs after a successful answer or a terminating tool round. Its `RunSummary` includes `firstEntryId` and `answerEntryId`, and its `HookApi` exposes `entry()`, `entries()`, and `runWorkflow()` for durable post-run workflows. The answered submission's `wait()` resolves before the callbacks finish, while the conversation remains busy. Inputs queue during the callbacks, `whenBusy: "reject"` and `continue` reject, and `waitForIdle()` waits for the callbacks and any successor run. Aborting the callbacks preserves the answered submission and applies the queued inputs' `onAbort` policies. A callback can run again after a crash before its activity result reaches the engine journal, so external effects in callbacks need idempotency.

Custom stores that support `afterRun` declare `supportsRetainedActiveRun: true` and implement retained settlement plus a separate release. Stores that support `onYield` continuations declare `supportsAtomicContinuations: true` and choose between continuation and queued work atomically. The runtime reports an error when a hook needs an unsupported store capability. The memory, SQLite and PostgreSQL stores implement these contracts.

For an input with a custom `entry`, separate `content` supplies the user message when `entry.model` is omitted. An explicit `entry.model`, including an empty array, takes precedence.

A write submission whose numeric `entry.head` precedes the current kept entry settles `unanswered` with reason `stale` and appends nothing. Equal or forward targets and `head: "self"` remain supported. Deferred writes check the range when placed, including head changes from earlier queued writes. `expectedHead` independently compares the latest marker's ID. Historical context reads, forks, and lower-level `appendEntries` keep their existing behavior.

A head that points past its own entry is valid at runtime but prevents [portable export](../../docs/operations.md#retain-back-up-and-upgrade-data). Use a full SQLite backup to preserve that history.

Nested tools can return `ToolPark` to sleep until a deadline, await a signal, or join workflow runs. The built-in engines execute each nested call in an owned child workflow. While the parent stays live, it waits for the parked child without repeating the code before `executeTool()`. A replay-safe parent can reattach to that child after restart, with the same keyed call, tool memos, checkpoint, and child run ID. An interrupted unsafe parent does not execute again and cancels its owned children. Returning from a parent also cancels and drains unfinished background nested calls.

Nested tools pass through `beforeTool` gates. A committed gate decision survives replay even when a safe nested execution must repeat. Aborting one `NestedToolCall.result(context)` wait detaches only that waiter. The owning tool's cancellation or return controls cancellation of unfinished nested work.

When you abort a parked tool or interrupt its wake, its `cancel` callback receives the last park checkpoint. The callback must tolerate retries if the worker stops before it records cleanup. An abort before the first park signals the running tool through `api.signal`.

Give a tool a `subject` when a caller needs to identify the record it touched. For example, `subject: ({ issueId }) => ({ issueId })` keeps just the ID. Read `result.subject` on the nested result, including a failed execution. The function receives a copy of the final approved arguments. Exclude credentials and private content. [Storage and replay rules](../../docs/runtime-contract.md#nested-call-targets)

A `ToolPark` wait names existing workflow run IDs and does not take ownership of them. `allSettled` returns every outcome in input order. `any` returns the first terminal run. `failFast` wakes on the first failure or cancellation, or after every run completes. Other runs continue by default. Set `cancelRemaining: true` with `any` or `failFast` only if you intend to stop those runs.

For an owned workflow group, `joinChildren(wf, key, handles, { policy: "failFast" })` cancels and drains the supplied handles after a failed or cancelled child. The default `allSettled` waits for all outcomes. The group and result order follow the list you supplied when the join began. Cancellation of the join drains that group before propagating. It does not find other children or add an automatic join at parent return. See [child waits and ownership](../../docs/runtime-contract.md#child-waits-and-ownership).

A nested tool's `api.runId` and `tool_parked.runId` identify its own workflow and signal address. Different parents can reuse the same local call ID. Group output by `parentRunId`, `parentCallId` and `callId` when present. Nested calls in a conversation view’s `live.tools` carry the same parent IDs as their progress events. Use the child’s run ID from the event when signaling it.

A parked event reports a wait. Match the child run and call to a pending deployment in your application. After an authorized operator approves that deployment, pass the matching event and their identity to this handler. The tool in this example waits for the `approved` signal with key `deploy`.

```ts
import type { AgentRuntime, AgentStreamEvent } from "@tome/agent";

export function approveDeployment(
	runtime: AgentRuntime,
	event: Extract<AgentStreamEvent, { type: "tool_parked" }>,
	operator: string,
) {
	if (!event.parentRunId || event.kind !== "sleep") throw new Error("Expected a nested tool awaiting a signal");
	return runtime.sendSignal(event.runId, "approved", "deploy", { by: operator });
}
```

For SQLite recovery, save the child run ID with your application's pending approval. After opening the same store and engine, pass that saved ID to `runtime.sendSignal()`; the child retains its persisted wait and checkpoint. Sending to the parent ID addresses the parent's waits. Custom engine adapters support nested parking through the optional `ActivityContext.startChild()` bridge; engines without that bridge retain ordinary nested execution.

## Workflows and activities

An ordinary agent uses the in-process engine. Closing the process loses its queued work. The replay test engine runs a workflow again from recorded activity results and interrupts outstanding sleeps and signal waits from the previous pass. It is useful for finding replay errors before deploying to a [persistent engine](../../docs/engines.md). Use stable step keys and put external effects in activities.

The source keeps turn code in `src/turns/`, compaction in `src/compaction/`, tool execution in `src/tools/`, and shared deterministic helpers in `src/execution/`. Related workflow and activity files sit together. The public imports below remain stable. The [source guide](../../docs/layout.md#agent-source-by-domain) maps each responsibility to its files.

`agentLoop` coordinates model turns, tool calls, waits, and settlement. `contextCompaction` summarizes older conversation entries for the next model request. These definitions are **workflows**. They call **activities** to reach a provider, execute a tool, or write to the conversation store. `createRuntime()` registers the definitions and the tools and hooks supplied through `agents` or `extensions`. For custom background jobs, register workflows and activities at startup, call `runtime.startWorkflow()` to start a job, and use `runtime.workflow(runId)` to reopen its handle. [How a turn runs](../../docs/layout.md#follow-one-request)

Register `BUILTIN_WORKFLOWS` from `@tome/agent/workflows` with the `AgentActivityMap` from `createAgentActivities(options).activities`. This includes the conversation loop, context compaction and nested tool calls. `createRuntime()` registers them together. You can import `agentLoop` and `contextCompaction` individually when testing a single workflow.

The built-in workflow IDs are `tome.agentLoop`, `tome.contextCompaction` and `tome.agent.nested-tool`. Each execution has its own `runId`. SQLite upgrades saved workflow IDs when a writer opens the database. [Upgrading persisted runs](../../docs/operations.md)

An extension can provide `workflows` and `activities` along with tools and hooks. Supply it at startup, install it through the mutable registry, or let `runtime.fromAgent()` install the missing extensions in an agent definition. An extension already present under the same name stays in place. Use `registry.reload()` to replace it.

The built-in registry checks the new batch before publishing it. A blank workflow name, missing `run` function, duplicate registration or reserved activity name rejects the batch. The previous jobs stay callable. Removing a job prevents new starts through `runtime.startWorkflow()`. Keep the definitions required by unfinished runs available on workers that can resume them. A read-only registry must already contain each required extension. See [agent installation tests](test/extension-jobs.test.ts) and [live reload tests](test/extension-job-reload.test.ts).

```ts
import { createRuntime, defineExtension, defineWorkflow } from "@tome/agent";
import { createModels } from "@tome/ai";

const activities = { "example.double": async (value: number) => value * 2 };
const double = defineWorkflow<number, number, typeof activities>({
	name: "example.double",
	async run(wf, value) {
		return wf.step("double", "example.double", value);
	},
});
const jobs = defineExtension({ name: "example-jobs", workflows: [double], activities });
const runtime = createRuntime({ models: createModels(), extensions: [jobs] });
try {
	const job = await runtime.startWorkflow(double, 21, { runId: "double-21" });
	console.log(await job.result()); // { status: "completed", value: 42 }
} finally {
	await runtime.close();
}
```

Use `defineState({ namespace, initial, forkPolicy })` for typed conversation state shared across `conv.readState` / `conv.writeState` / `conv.updateState`, tools, hooks, and prompt sections. Use a [conversation view](#conversation-views) to open a chat or reconnect a client. `SqliteConversationStore.open(db)` defaults to `ownsDb: false` so it can share one `SqliteDatabase` with `SqliteDurableEngine` without closing the database out from under the engine. `openNodeSqliteStore(path)` always owns its connection and releases it on `close()` or a failed setup. Use `runtime.submission(submissionId(id))` to reacquire a `SubmissionHandle` after a restart.

## Stable creation and atomic admission

`MemoryConversationStore` gives each new conversation and fork a consecutive ID. Page with the returned `next` cursor. When you filter by owner, a cursor appears only if another conversation for that owner exists. A nested creation that takes a staged ID causes the outer write to reject. The completed inner write keeps its ID and data.

Register `agents: [blueprint]` when creating a persistent runtime. Use `runtime.createConversation({ agent: blueprint.config, idempotencyKey })` or `runtime.fromAgent(blueprint, { idempotencyKey })` to retry creation without resetting later configuration. Without a key, both methods create a new conversation. `run()` always creates a new conversation. Memory retains keys for the life of the store. Persistent SQLite and PostgreSQL databases retain keys across restarts.

Use `whenBusy: "followUp"` to queue an input behind the active turn. You can omit this option for the same behavior. The built-in stores reject [malformed drafts](../../docs/runtime-contract.md#atomic-message-admission-and-host-state) before running a state update. Store adapters can use `validateSubmissionDraft` from `@tome/agent/store/records` to check the same contract.

Use `submission.wait(context)` to wait for a saved result. Cancelling the wait leaves the submission intact. Both caller cancellation and runtime shutdown interrupt the wait even during its first storage read. To withdraw a queued input, call `submission.abort()`.

The runtime rejects requests that arrive with a cancelled context before changing conversation settings or state, creating a fork, submitting or withdrawing input, or delivering a signal. Cancellation cannot undo a write or signal the runtime has already accepted.

Cancelling a delegation withdraws its queued input. Once the input starts, cancellation targets the run that accepted it. A job ahead of the delegation can continue.

SQLite and PostgreSQL save the submission ID in the parent when they admit the input. If cancellation wins before admission, `spawnSubagent()` rejects with `AbortError` and the store rolls back the input. When a recovered parent finishes, it cancels any owned delegation that still has no admitted input. For memory stores and adapters without transactions, cancel on the worker that started the delegation. That worker waits for the submission ID before it requests cancellation. If the parent fails to save the ID after admission, `spawnSubagent()` reports the write error. The worker keeps the ID so the parent can still wait for the child, cancel its input or recover the result with `parent.subagents()`.

Each new assistant entry records its run ID in `data.runId`. The runtime keeps that metadata out of the model messages. When a parent reloads an unanswered delegation, a later run's reply stays separate even if the next request was `continue` or used a custom entry kind.

Use a stable submission `requestId` for one incoming message. Request IDs, store idempotency keys and memo scope keys must be non-empty, well-formed Unicode without NUL. Retries of the same type return the saved submission. Switching between `input`, `continue` and `write` with that ID in the same conversation raises `TypeError`. On the memory, SQLite and PostgreSQL stores, `conv.submitWithState(draft, async tx => ...)` updates conversation state and admits the submission in one transaction. Duplicates skip the callback. Rejected admission and callback errors roll back both changes. The callback exposes only `getState`, `putState`, and `updateState`, with conversation IDs.

`SqliteConversationStore.transaction(async ({ store, sql, sequence }) => ...)` combines application SQL and conversation operations in one commit. Use the supplied handles only inside the callback. If a database adapter retries a transaction, the store runs the previous attempt's rollback handlers before it calls you again. Only the committed attempt runs its commit handlers. Keep external delivery in an outbox and deduplicate messages at the receiver. See [atomic admission and host transactions](../../docs/runtime-contract.md#atomic-message-admission-and-host-state) for examples and limits.

### Update state once

Use `store.updateState(id, namespace, updater, { idempotencyKey })` to deduplicate a write in one namespace. The updater receives the current value. Returning `undefined` leaves it unchanged.

Use `store.updateStateWithMemo` when the same transaction must save a receipt. Check that your store offers the method first. Supply a unique `scopeKey` for each decision. Retrying that key returns the stored memo and current state with `created: false`, even after a different update. The memo key controls deduplication on this path. The store takes only `forkPolicy` from the options, so a prior write key cannot prevent the state change. A rejected policy leaves both the state and the receipt unchanged.

## Connecting a durable engine

Implement `DurableEngine` and pass it into `createRuntime({ models, store, engine })`.

1. Register `definitions.workflows` on your workflow worker or isolate bundle. `@tome/agent/workflows` imports zero Node built-ins and zero external runtime libraries.
2. Register `definitions.activities` on your activity worker.
3. Map `WorkflowContext` methods to your engine: `now(stepKey)`, `uuid(stepKey)`, `step(stepKey, activity, input, options)`, `sleepUntil(stepKey, timestampMs)`, `waitForSignal(stepKey, subscriptions, options)`, cleanup scopes, `startChild(stepKey, options)`, and `waitForChild(stepKey, runId)`. Use `withCleanup(wf, async cleanup => ...)` and the supplied `cleanup` context for portable cleanup after cancellation. Callback-only `nonCancellable()` relies on the host or adapter's async-context behavior.
4. Send signals with `runtime.sendSignal(runId, signal, key, payload)`. Engines with `buffersSignals: true` retain them for the lifetime of their runs. Choose file-backed SQLite for signals that must survive process restarts. Other engines use the conversation store as their buffer.
5. Run `registerEngineConformance()` and `registerStoreConformance()` from `@tome/agent/conformance` against your adapters.

## Testing replay and crash recovery

The in-process and replay engines use the same [activity child rules](../../docs/runtime-contract.md#child-waits-and-ownership) as the SQL engines. When a tool parks, it hands its unfinished nested workflows back to the parent.

Use `ReplayTestEngine` to exercise workflow restarts at step boundaries. It rejects a changed activity name when a saved result or error belongs to a different activity. Declare an intentional rename with [`previousActivity`](../../docs/engines.md#2-map-workflowcontext-inside-your-workflow-runner).

Call `injectCrashAfterActivityOnce(runId, stepKey)` to drop a worker after an activity commits to `ConversationStore` and before the engine records the step output, then confirm the replay produces zero duplicate entries and zero repeated `replay: "unsafe"` executions.

With `SqliteDurableEngine`, a safe tool execution cut off `maxReclaims` times without a committed result ends with a `restart_limit` tool error. The error includes the last saved partial output, details and diagnostics when available. The runtime skips further execution and skips `afterTool` for a direct call at the limit. A committed result or park remains authoritative, and a later execution round starts a new count. Graceful engine shutdown does not charge this count.

This policy uses optional `ActivityContext.recovery` metadata and a first-execution memo. Existing adapters without that metadata keep their recovery policy. The engine still enforces its whole-run `maxReclaims` ceiling, including interruptions before this tool started. An exhausted whole-run budget can therefore end the run first. With `maxReclaims: 0`, the first tool invocation runs and the engine fails the first interrupted run. `Infinity` disables both finite limits. Existing in-flight tools without a baseline memo begin counting when upgraded code first observes them.

Use `waitForAnyChild(wf, stepKey, runIds)` from `@tome/agent/engine` (also exported from the package root) when a workflow needs the first child result. It returns `ChildRunSelection`, `{ runId, outcome }`, and the built-in replay engines persist the winner before returning it. Native `Promise.race()` over workflow operations is not replay-safe. Existing adapters may omit the optional context method; the helper then uses their original indexed child waits and relies on their own recorded completion ordering.

Custom activities can repeat after an unacknowledged interruption, so external effects need durable idempotency or reconciliation. In a source checkout, run `examples/custom-activity-idempotency.ts` for offline fixtures showing both policies. A heartbeat timeout limits time between activity heartbeats; it does not imply that a remote effect was rolled back when the local attempt timed out.

## Document persistence

Use normal writes for durable changes. Application code can explicitly buffer [replaceable progress](../../docs/documents.md#save-progress-less-often), then flush it alone or with another transactional change. This leaves the default recovery policy unchanged. Use `history: "rewindable"` for historical reads. The built-in stores keep one saved value per incarnation of a `"latest"` document. Pending edits leave that value available until commit.

## Conversation views

Use `conv.subscribe(listener)` for live events in one conversation or `runtime.subscribe(listener)` for all conversations. The built-in `LiveStreamHub` gives each listener its own copy. Edits to a streamed message cannot change another listener's value, the submission receipt or the saved reply. A custom `LiveStreamSink` must isolate its listeners.

Create one `ConversationTranscript` per conversation. Its `window` gives the next snapshot or watch request. On first open it asks for the newest page. After a merge it includes an exclusive `after` cursor. The request limit is the transcript page size, capped at 10,000.

```ts
const transcript = new ConversationTranscript(
	(query, limit, context) => conv.entries(query, limit, undefined, context),
	{ pageSize: 50 },
);

async function catchUp() {
	let page;
	do {
		page = await conv.snapshot(transcript.window);
		transcript.merge(page);
	} while (page.hasMore);
}
```

Call `catchUp()` to load the newest page on first open. On reconnect it reads all entries after the saved cursor in order. A snapshot follows the store's continuation cursor if one scan returns fewer rows than requested.

To follow active work, merge `watch.value` and subsequent updates from `await conv.watchView(transcript.window)`. If more than a page arrived while the client was away, the watch returns the first unread page and then follows the newest entries.

Use `conv.watchView({ limit: 50, retain: 20 })` to start with the newest 20 entries. The view grows to 50 entries, then drops back to the newest 20 when another entry arrives. With an `after` cursor, the first page starts after that cursor and can contain up to `limit` entries. Each watch has its own bounds. Set `retain` to a whole number between 1 and `limit` or omit it to keep a fixed limit.

To open a saved position, use `conv.watchView({ startAt: savedId, limit: 50, retain: 20 })`. This includes the saved message when the range fits and falls back to the newest 20 entries on overflow. A position past the end opens an empty view that still receives the next message. Choose either `startAt` or `after`.

Merge ascending, complete windows of committed entries. Use `loadEarlier(context)` at the start of history and `fillGap(item, context)` between windows. The transcript keeps each visible entry object and each gap object whose bounds stay the same. A renderer can use these objects as scroll anchors. Older empty snapshots leave the view intact.

A gap covers IDs strictly between `after` and `upTo`. The upper label is the first visible row's ID. An empty tail uses the next ID after its cursor and keeps that label when rows arrive there. The loader skips ranges already known to be empty, so the size of a gap does not tell you how many messages will load.

`await conv.watchView({ limit, retain, after, namespaces, pollIntervalMs })` returns a native watch. Its initial value includes committed entries, usage, the active run and the selected state namespaces. The `live` field combines local events with saved assistant and tool progress for the active run. `observeView(observer, options)` exposes the same values through `NativeObserver`. Call `start` after reading the initial value. If the source closes before the watch starts, the watch closes without waiting for a listener. An active listener receives pending updates before a normal shutdown. Slow listeners receive the newest pending full value. Callbacks never overlap. Stop or detach to release the subscription.

Native SQLite views read committed fields in one transaction and refresh after commits on that store handle, including direct `store.transaction` writes. Views poll the database revision every 200 ms to discover commits from other processes or handles. Set `pollIntervalMs: 0` to disable polling. Stream and state events also refresh the view. Other adapters control read consistency through `readTransaction` and local commit notifications through `subscribeCommits`.

After a restart, `conv.liveProgress()` returns the last saved batch. A tool keeps its saved progress until its result or park commits. Finalization clears progress records. The default `commit_and_retry` policy commits an interrupted draft and starts a fresh provider request when retries remain.

For a [read-only runtime](docs/observation.md#persistence-and-readers), supply a read-only SQLite store and engine together. The viewer can follow a live conversation without dispatching, repairing or cancelling work. It needs no model credentials.

`runtime.watchDocument(identity)`, `runtime.watchDocuments(query)` and `runtime.watchTaskTree(runId)` acquire committed full-value views with resumable cursors by default. For replaceable progress on the same store, use [live document reads and watches](docs/observation.md#show-unsaved-progress). Native SQLite readers discover commits from other handles/processes; memory revisions remain process-local. Read-only standalone viewers can use the root `watchDocument(store, ...)` and `watchTaskTree(engine, ...)` exports without starting a runtime. See [committed document and task views](docs/observation.md) for retirement, retention/reset and backend contracts.

Read the acquired handle's `value` before calling `start()` for later updates. Use `watch.stop()` or `observation.detach()` when the consumer closes. The [view example](../../docs/building-an-agent.md#4-connect-your-chat-platform-or-http-handler) shows the acquisition and shutdown sequence.

## Open a saved conversation

Use `conversationId` when you read a number from a request. Use `entryId` for a history position and `submissionId` for an accepted request. Each constructor throws `RangeError` for negative numbers, fractions, or values outside the safe integer range.

```ts
import { conversationId, type ConversationStore } from "@tome/agent";

export async function loadConversation(store: ConversationStore, raw: unknown) {
	if (typeof raw !== "number") throw new TypeError("Expected a numeric conversation ID");
	const record = await store.getConversation(conversationId(raw));
	if (!record) throw new Error("Conversation not found");
	return record;
}
```

The constructor checks the number. The store checks whether the conversation exists. Check the caller's access before you return a record.

## Reconcile offline conversation copies

Open `openConversationHistory(db, { session, replica, authorize })` from `@tome/agent/store` on each device. Use the same private session ID and a different replica name for each device. The application authenticates its peer and authorizes exporting the selected conversation and its ancestors.

1. Save an idle conversation with `history.save(store, chatId, { expected: null, id: editId })`. Retain the returned commit ID. Use it as `expected` for your next edit. Reuse an edit ID only to retry the same snapshot.
2. Send `history.synchronize(exchange)` over a private authenticated connection. The remote handler calls its own `history.exchange(bundle, signal)`. No transaction spans the network.
3. When `read()` returns `conflict`, present both histories. Call `resolve({ expected: heads.map(h => h.id), keep: chosen.id })` after the user chooses. A further edit requires a new decision. Synchronize again to share the resolution.
4. Call `restore(store, chosen.id)` to import the chosen archive. A repeated restore of the same content returns the existing local conversation. If a saved import refers to a missing conversation, the restore stops and reports the missing record. A different branch restores separately. The original history remains available.

The archive includes saved state, transcript entries and usage. It can contain private data. Transfer project files separately. Restoring a transcript does not restart tools or processes. See the [two-device test](test/offline-conversation.test.ts) and [history limits](../kit/README.md#synchronize-disconnected-histories).

### Sync visible text

For two independent chats, call `openConversationTranscript(transaction, options)` inside a SQLite conversation store transaction. Set `selected` to the local conversation ID. Authenticate the peer, authorize the selected chat and use one private session per pair. Call `capture(cursor, project)` before accepting changes. Your projection returns the visible user and assistant turns from each entry. The store scans only entries visible to the selected fork. When your projection returns turns for an entry with `head: "self"`, that entry starts a new context on both sides. This boundary survives separate captures. Entries your projection skips leave the shared text unchanged.

Pass `versions((id, current) => current || id === earlierRevisionId)` to load only the current alternatives and one selected earlier version. Omitted versions retain their metadata. The ID identifies the revision to choose. The writer and time identify the last change to the text, even when a different computer chose it. Calling `versions()` includes every transcript. Both forms read one authorized snapshot.

Exchange [inventories and missing revisions](../kit/README.md#synchronize-disconnected-histories) between transactions. Call `continuation(cursor.applied)` after applying changes. If it returns `ready`, append the returned turns as quoted history. When `replace` is true, start a fresh context at that entry. Persist the applied revision and last local entry ID in the same transaction. For a conflict, present `versions()` and use `choose(expected, keep)` with the exact current IDs and the user’s selection. The adapter never submits a message to an agent.

## Find work across conversations

Call `await runtime.taskGraph()` for a snapshot or use `await runtime.watchTaskGraph()` to follow all unfinished work on a supported engine. Each run has a state and known wait reasons. Use `runtime.watchTaskTree(runId)` for one root and its outcomes. [Graph contents and permissions](docs/observation.md#all-active-tasks) explain how to build an owner view.

## Diagnose an incomplete run

Inspect the submission's terminal status and reason before reading its answer. A missing model needs provider registration and a configured agent model. A blocked or failed tool result contains gate or execution diagnostics. A parked tool needs its matching signal or deadline. After restart, register the same workflows, activities, agents, and extensions before recovery, then reacquire handles by their persisted IDs.

For documents, a retired or stale handle cannot write to a newer incarnation. For committed watches, a reset frame already contains the new baseline; apply that value before storing its cursor. The shipped [document guide](../../docs/documents.md), [committed view contract](docs/observation.md), and [public API by import path](../../docs/api/agent/README.md) describe those APIs and their errors.

## Set up an owned subagent

Use `parent.spawnSubagent({ input, role, idempotencyKey })` for a helper with its own conversation. A trusted host can supply `prepareConversation(child, context)` to bind application state, workspace and permissions before the first input runs. This callback can run again on a retry. Key application writes to the child conversation ID. The default maximum nesting depth is four, with root at zero. Set a positive `maxDepth` on the subagent extension or spawn request to choose another depth. Siblings share the same depth. [Subagent and task graph API](src/subagents/index.ts)

If the child conversation is busy, the returned handle can omit `runId`. Call `parent.subagents()` to see the run ID after the delegated input starts. The parent waits for that input even if earlier work finishes first. An `onYield` continuation can proceed while a child runs when the store supports transactions. Without transactions, the runtime waits for owned work before it asks the store to accept the continuation.

The runtime copies the prompt, metadata and agent settings before reading the parent. A tool call needs a live parent conversation. If its saved submission disappears or belongs to another chat, `parent.subagents()` reports a failed delegation. It never substitutes a later answer for a missing submission.

Use the returned handle to check status, wait for the saved answer or cancel that request. `handle.status()` reports `"running"` while the input is queued. Aborting a status check leaves the request active. If the parent loses a status update, `parent.subagents()` reads the child record and repairs its view. After a failed retry it reports the last response attributed to the same run. The [cancellation contract](../../docs/runtime-contract.md#cancellation) covers queued requests, duplicate display names and unfinished work.

## Give a helper context

Use `conversation.spawnSubagent({ forkAt, input, idempotencyKey })` to branch from a completed entry. Omit `forkAt` for an independent history. [Ownership and retries](../../docs/task-owned-conversations.md#start-a-helper-with-history).
