# Build an agent with tome

Build a persistent support agent with a [built checkout](install.md#set-up-a-source-checkout) or an [installed private bundle](install.md#install-a-private-release-bundle). Save the TypeScript blocks in steps 2 through 5 in `agent.ts` beside `package.json`. Skip the optional Stop button. Set `ANTHROPIC_API_KEY` for the model in step 2, then run `node agent.ts` on [a supported Node.js version](install.md#nodejs-versions).

For an offline restart demonstration without credentials, run [durable-sqlite-agent.ts](../examples/durable-sqlite-agent.ts) from a built source checkout or installed private bundle. The [runtime contract](runtime-contract.md) defines the guarantees used here.

## 1. Choose your packages

Install the packages your agent needs:

- `@tome/agent` for runtimes, agents, custom tools, extensions, stores, durable background workflows, and live streaming.
- `@tome/ai` for built-in LLM providers (`builtinModels()`) and TypeBox tool schemas (`Type`).
- `@tome/engine-sqlite` and `@tome/spine` for single-file SQLite crash recovery and durable timers or approvals. Import the Node database opener from `@tome/spine/sqlite/node`.
- `@tome/tools` and `@tome/environments` (optional) if your agent uses built-in `CodingTools`, deferred `tool_search`, QuickJS codemode, or `createFitImagesExtension`.
- `@tome/images` (optional) if your agent detects or resizes images with Photon WASM (`createNodePhotonImages`, `createCloudflarePhotonImages`).
- `@tome/codemode` (optional) if you construct custom QuickJS sandboxes directly.

## 2. Define tools, guardrails, and an agent blueprint

Declare each tool with `defineTool()`. Use `replay: "safe"` for operations that tolerate repetition. With the default `replay: "unsafe"`, recovery records an interrupted result when execution started without a committed result. It cannot determine whether a remote write succeeded. Use the service's idempotency key or reconciliation API for that outcome.

These tools use sample order data. The refund tool waits for a decision and reports the outcome. It moves no money.

```ts
import { defineAgent, defineExtension, defineState, defineTool, section } from "@tome/agent";
import { Type } from "@tome/ai";

const lookupOrder = defineTool({
	name: "lookup_order",
	description: "Look up an order status by ID.",
	parameters: Type.Object({ orderId: Type.String() }),
	replay: "safe",
	async execute({ orderId }) {
		return { output: [{ type: "text", text: `Order ${orderId}: shipped` }] };
	},
});

type Refund = { runId: string; orderId: string; amountCents: number };
export const pendingRefunds = defineState<Record<string, Refund>>({
	namespace: "support.refunds",
	initial: () => ({}),
	forkPolicy: "initial",
});

const refundOrder = defineTool({
	name: "refund_order",
	description: "Request human approval for a refund.",
	parameters: Type.Object({ orderId: Type.String({ minLength: 1 }), amountCents: Type.Integer({ minimum: 1 }) }),
	replay: "safe",
	async execute({ orderId, amountCents }, api) {
		const key = await api.putMemo("decision", crypto.randomUUID(), { ifAbsent: true });
		if (!api.wake) {
			await api.updateState(pendingRefunds, (current) => ({
				...current,
				[key]: { runId: api.runId, orderId, amountCents },
			}));
			return { kind: "sleep", signals: [{ signal: "refund.approve", key }] };
		}
		await api.updateState(pendingRefunds, (current) => {
			const next = { ...current };
			delete next[key];
			return next;
		});
		if (api.wake.kind !== "signal" || api.wake.key !== key || api.wake.value !== "approve") {
			return { isError: true, output: [{ type: "text", text: "Refund declined." }] };
		}
		return { output: [{ type: "text", text: `Approved refund request: ${amountCents} cents for ${orderId}` }] };
	},
});

const supportExtension = defineExtension({
	name: "support",
	tools: [lookupOrder, refundOrder],
	sections: [section("policy", () => "Always verify the order ID before requesting a refund.")],
	hooks: {
		beforeTool(call) {
			if (call.name === "refund_order" && Number(call.arguments.amountCents) > 100_000) {
				return { kind: "block", reason: "Refunds above 1000 USD require finance escalation." };
			}
			return undefined;
		},
	},
});

export const supportAgent = defineAgent({
	name: "support-agent",
	model: { provider: "anthropic", modelId: "claude-sonnet-4-6" },
	instructions: "Help users check orders and process approved refunds.",
	extensions: [supportExtension],
});
```

## 3. Open the persistent runtime

Share one SQLite database between `SqliteConversationStore` and `SqliteDurableEngine`. Pass `agents: [supportAgent]` (or `extensions: [supportExtension]`) to `createRuntime()` so every tool, section, and hook is registered immediately at startup before any recovered workflow replays after a restart. If you change the provider, update the model in step 2 and set the credentials that provider requires.

```ts
import { createRuntime, SqliteConversationStore } from "@tome/agent";
import { builtinModels } from "@tome/ai/providers/all";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { SqliteDurableEngine } from "@tome/engine-sqlite";

const db = await openNodeSqliteDatabase("./agent.sqlite", { synchronous: "FULL" });
const store = await SqliteConversationStore.open(db);
const engine = await SqliteDurableEngine.open(db, {
	concurrency: 16,
	ownsDb: false,
});

const runtime = createRuntime({
	models: builtinModels(),
	agents: [supportAgent],
	store,
	engine,
	ownsStore: false,
	ownsEngine: true,
});
```

A reusable extension can include `workflows` and `activities` alongside tools and hooks. Pass it to `createRuntime({ extensions: [...] })` at startup, or call `registry.install(extension)` on the registry supplied to a running runtime. Use `registry.reload(extensions)` to validate and apply a batch. Keep older workflow versions registered while their runs drain. [Runnable extension-job tests](../packages/agent/test/extension-jobs.test.ts)

Registering a tool with the host makes its implementation available for recovery. The agent still needs permission to use it. Include its extension on the agent blueprint as shown above, and check the recorded tool result when testing a new adapter. A model can return an answer even when a tool was unavailable.

Both `SqliteConversationStore.open(db)` and `SqliteDurableEngine.open(db)` default to `ownsDb: false`. Closing either leaves the shared database open until `await db.close()`. This example gives the runtime ownership of the engine and closes the store separately. If you add task-scoped documents, register `documentLifecycle(store)` in the supplied engine's terminal participants using this same database adapter. [Task document lifecycle](documents.md#native-task-ownership)

Use a unique `workerId` for each live worker. Reuse it with `reclaimOwnLeasesOnOpen: true` only when the previous worker with that ID has stopped. A file-backed Node database advertises persistent start IDs. `:memory:` and temporary databases do not. For the alternative local JSONL backend, see its [single-writer and SQL limits](../packages/spine/docs/sqlite-jsonl.md).

## 4. Connect your chat platform or HTTP handler

Map each external chat thread (Slack channel, Telegram chat, Discord thread, or web session) to a tome `ConversationId` stored in your own channel-mapping table or conversation `metadata`.

- **Create with a stable key per chat thread.** Use `runtime.createConversation({ agent: supportAgent.config, idempotencyKey, metadata })` or `runtime.fromAgent(supportAgent, { idempotencyKey, metadata })`. Retrying that key returns the original conversation without resetting later configuration.
- **Reopen on later messages.** Import `conversationId` and `submissionId` from `@tome/agent`. Call `runtime.openConversation(conversationId(savedId))` or repeat the keyed creation. Use `runtime.submission(submissionId(savedSubId))` to reacquire a `SubmissionHandle` after a restart.
- **Submit user messages.**
   - Use `conversation.prompt(text)` when you want to await the final reply.
   - Use `conversation.submit({ type: "input", content: text, requestId })` when you stream events asynchronously. Reuse `requestId` for webhook retries. Add `onAbort: "keep"` to preserve a queued input across `conversation.abort()`, or `whenIdle: "reject"` to throw `ConversationIdle` when no run is active.
   - To notify a workflow after settlement, add `notify: { runId, key }`. The runtime uses `SUBMISSION_SETTLED_SIGNAL` unless you set `notify.signal`. Keep the submission ID so you can [check the result if the signal never arrives](runtime-contract.md#settlement-notifications).
   - Use `conversation.steer(text)` to inject guidance after the current tool round before the next model turn, or `conversation.followUp(text)` to queue the next turn after the current run finishes. Configure `afterFailedRun` as `"keep"` (default, preserves queued follow-ups until the next submit or `continue`), `"drain"`, or `"withdraw"`. If a reset replaces the context during a tool call, queued messages start in that new context.
   - Set `maxTurns` with `conversation.configure({ maxTurns: 4 })` to stop after four tool rounds. Pass `null` to remove the limit. Changes during a tool round apply at its end.
   - Check the submission before displaying a final answer. If the model reaches its output limit with tool calls, the request fails and none of those calls run. Use `conversation.submit({ type: "continue" })` to try again without adding a user message.
   - Use `conversation.usage()` or `runtime.usage()` to read token and cost totals per model and tool.
- **Stream partial output and reconnect UI clients.** Acquire `conversation.watchView({ namespaces })` for an initial full value and subsequent updates, or use `observeView()` with a `NativeObserver`. Use `conversation.subscribe(event => ...)` when your transport needs individual runtime events. The [view contract](runtime-contract.md#conversation-views-and-live-progress) defines coherence, coalescing, and process boundaries.
- **Store typed conversation state.** Declare a state handle with `defineState({ namespace, initial, forkPolicy })` and read or update it with `conversation.readState()`, `conversation.writeState()`, and `conversation.updateState()`. Tools, hooks, and prompt sections share the same `readState`, `writeState`, and `updateState` helpers.
- **Run durable background workflows.** Declare custom non-chat durable jobs (scheduled sweeps, order pipelines, webhook flows) with `defineWorkflow()`, pass `workflows` and `activities` to `createRuntime()`, start jobs with `runtime.startWorkflow()`, and reacquire handles after a restart with `runtime.workflow(runId)`.
- **Deliver human approvals.** Subscribe before submitting a refund request. On `tool_parked` or after a reconnect, read `await conversation.readState(pendingRefunds)`. Each key is a decision ID saved once for that tool invocation. Only show requests for a run that is still active. Display the order and amount, check the operator’s permission, then call `await runtime.sendSignal(request.runId, "refund.approve", key, "approve")` or send `"deny"`. Reuse the same key and decision on retry. Remove abandoned requests when a run ends. The sample only records a decision. A real payment service needs its own deduplication and reconciliation.
- **Validate custom workflow signals.** Define typed payloads with `defineSignal()` and attach them to `WorkflowDefinition.signals` so malformed payloads fail with `SignalValidationError`.

For one incoming webhook, accept its message and update host state in the same SQLite transaction. Keep the channel key stable across messages and the request ID stable across retries of this message:

```ts
const conversation = await runtime.createConversation({
	agent: supportAgent.config,
	idempotencyKey: "chat:customer-42",
	metadata: { channelId: "customer-42" },
});
const submission = await conversation.submitWithState(
	{ type: "input", content: "Where is order 42?", requestId: "webhook:event-7" },
	async (tx) => {
		await tx.updateState<number>(conversation.id, "webhook.count", (count) => (count ?? 0) + 1);
	},
);
console.log((await submission.wait()).settlement);
```

`submitWithState()` skips its callback for a duplicate request ID. It rolls back state if admission rejects. Use only the supplied state methods inside the callback, and keep network effects outside the transaction. The same callback works with the memory store for local tests. See [atomic admission and application outboxes](runtime-contract.md#atomic-message-admission-and-host-state).

Acquire a view for each connected client, send its initial value, then start the listener:

```ts
const watch = await conversation.watchView({ namespaces: ["webhook.count"] });
console.log(watch.value.entries);
watch.start(async (call) => {
	if (call.kind === "value") console.log(call.value.state, call.value.live);
});
await conversation.waitForIdle();
await watch.stop();
```

In an HTTP server, keep the watch open until the client disconnects. SQLite reads entries, usage, the active run and selected state together. It checks for commits from other processes every 200 ms by default. Set `pollIntervalMs: 0` to disable polling.

The `live` field combines local events with saved model and tool progress. After a restart, `conversation.liveProgress()` and `watchView()` can recover saved batches for the active run. A crash can lose updates since the last save. Read the transcript for settled results. [Progress and recovery](runtime-contract.md#conversation-views-and-live-progress)

Use [owned child joins](runtime-contract.md#child-waits-and-ownership) when a workflow must cancel and drain a specific group. A tool's `ToolPark` wait observes existing run IDs and leaves those jobs running by default. On an `any` or `failFast` wait, `cancelRemaining: true` also cancels the remaining named jobs, even when another workflow started them. For owned workflows from `onYield`, `afterTools`, `afterRun`, or inside tools (`api.runWorkflow()`), see [durable hook and tool workflows](durable-hook-work.md).

See [examples/http-sse-server.ts](../examples/http-sse-server.ts) for HTTP, `/snapshot` reconnect, and SSE streaming, [examples/durable-sqlite-agent.ts](../examples/durable-sqlite-agent.ts) for restart-safe tool approval signals, and [examples/background-workflow.ts](../examples/background-workflow.ts) for custom durable background workflows and typed state.

### Stop only the displayed run

In a UI, render this optional Stop button after submission and before waiting for the answer. Save the displayed run ID so a late click cannot stop the next run.

```ts
const { activeRun } = await conversation.snapshot();
const stopDisplayedRun = activeRun
	? () => conversation.abort({ runId: activeRun.runId, reason: "Stopped by user" })
	: undefined;
```

Disable the control when `stopDisplayedRun` is absent. A stale ID leaves a newer run alone. Use `conversation.abort("Stopped by user")` only if you mean the active run at handling time. [Cancellation guarantees](runtime-contract.md#cancellation)

## 5. Operate and shut down cleanly

On `SIGINT` or `SIGTERM`, close the runtime before closing the shared SQLite handle so active runs release their leases back to `queued`:

```ts
await runtime.close();
await store.close();
await db.close();
```

If your agent also mounts a `NodeExecutionEnv`, call `await env.cleanup()` in your shutdown hook to stop commands whose `exec()` calls are still pending and remove spill temp directories. Background descendants of completed calls are caller-owned. Close readers, stop watchers, and remove directories from `createTempDir()` separately.

For operations and debugging, use the SQLite engine inspection methods:

- `engine.listRuns({ status: "suspended" })` lists runs waiting on approvals or timers.
- `engine.getRunHistory(runId)` returns journal entries. Use `engine.listRuns({ parentRunId: runId })` to inspect child runs.
- `engine.requeueFailedRun(runId)` requeues a failed or cancelled run. It preserves successful activity results and resets `reclaimCount`. [Resetting the journal](operations.md#recover-interrupted-or-failed-runs) can repeat earlier actions.
- `engine.purgeSettledRuns({ olderThanMs: 7 * 24 * 60 * 60 * 1000 })` cleans old settled history without deleting children still waited on by active parents.

## 6. Scale to another engine later

Try the [same agent with two engines](engines.md#verify-an-engine-change). tome ships SQLite and PostgreSQL engines and conversation stores. It also ships an adapter for Cloudflare Workflows. To use a different service, implement `DurableEngine`, `ConversationStore`, or both. Verify the capabilities you use, including atomic admission, persistent run IDs and activity-owned children. The [architecture mappings](architecture.md) explain the boundaries.

## Choose a model for one request

A trusted extension can route a request to another registered model. Use this example only if both models may see the entire conversation. Define `routing` before `supportAgent` in step 2 and replace the local provider and model IDs with ones registered in your application.

```ts
const routing = defineExtension({
	name: "routing",
	hooks: {
		selectModel({ messages }) {
			const last = messages.findLast((message) => message.role === "user");
			if (typeof last?.content === "string" && last.content.startsWith("Quick draft")) {
				return { provider: "local", modelId: "small" };
			}
			return undefined;
		},
	},
});
```

Change the blueprint to `extensions: [supportExtension, routing]`. In step 3, `agents: [supportAgent]` registers both extensions. The blueprint also sets the list of extensions allowed in new conversations. Registering a hook on the runtime alone leaves it outside that list.

Reopening a chat with the same creation key preserves its saved settings. For an existing chat from this example, call `await conversation.configure({ allowedExtensions: ["support", "routing"] })` before the next prompt. This replaces the list, so retain any other extensions you still want to allow.

Each hook sees the preceding choice in `model`. Returning nothing preserves it. Request preparation sizes the context against the final model. A retry or a deferred fetch for that request keeps the prepared choice. The conversation's saved model stays unchanged. A later turn, including one after a tool result, runs selection again. Keep routing deterministic because blocking compaction can repeat preparation. A missing target stops the request. Throwing stops preparation before sending the prompt.

Restrict targets to trusted providers in host code. Use an agent with a fixed local provider if the entire conversation must stay on one machine. [Request routing test](../packages/agent/test/model-routing.test.ts)

## Choose which tools the model sees

When an agent has many tools, you can reduce the number of direct tool definitions in a prompt. Add a synchronous `selectTools` hook to the extension that owns the menu.

```ts
const menu = defineExtension({
	name: "menu",
	hooks: {
		selectTools({ tools }) {
			return tools.filter((tool) => tool.name !== "lookup").map((tool) => tool.name);
		},
	},
});
```

The runtime passes the current `tools` and the full `callable` list as name references. Return `undefined` to leave the menu unchanged or an empty array to hide all direct tools. The runtime preserves the original order, ignores unknown names and records menu changes in the transcript. If a hook throws, preparation stops before the model request. Use the agent’s access policy to restrict execution. A tool hidden from the direct menu can still be available through another tool. [Tests](../packages/agent/test/automatic-compaction.test.ts)

## Show live tool calls

Subscribe before submitting the prompt. A provider can announce a tool while composing its arguments. Wait for `tool_start` before saying it is running. A gate can still pause or decline a proposed call.

Use `runId` and `callId` to match live updates for the current model response. Providers can reuse a call ID on the next turn of the same run. Give each approval its own durable key. On a top-level `tool_end`, use `assistantEntryId` when present to find the original request.

```ts
const unsubscribe = conversation.subscribe((event) => {
	if (event.type === "tool_start") console.log(event.runId, event.callId, event.name);
	if (event.type === "tool_progress") console.log(event.runId, event.callId, event.output);
	if (event.type === "tool_end") {
		console.log(event.runId, event.callId, event.assistantEntryId, event.isError ? "Error" : "Finished");
	}
});
try {
	await conversation.prompt("Check the report");
} finally {
	unsubscribe();
}
```

Treat each progress frame as the latest output. Some tools only return a result. Use the saved conversation for the final result and reload its view after a disconnect. Keep command arguments and output within the user's access boundary.

## Accept spoken requests

Applications can import `AudioTranscriber` and `createHttpTranscriber` from `@tome/ai/audio`. The adapter sends one recorded utterance as multipart audio to the endpoint you choose. It accepts a language hint and an abort signal. A service that heard silence may return an empty transcript. Call the agent only for nonempty text.

```ts
import { createHttpTranscriber } from "@tome/ai/audio";

const transcribe = createHttpTranscriber({
	url: "http://127.0.0.1:8080/v1/audio/transcriptions",
	model: "local",
});

async function voiceTurn(audio: Blob, signal: AbortSignal) {
	const text = await transcribe(audio, { signal });
	if (text) await conversation.prompt(text);
}
```

A host captures microphone audio, shows who receives it and owns playback. Transcribed requests use the same conversation, tool access and approval hooks as typed requests. A host can implement `AudioTranscriber` with an on-device recognizer.

For a browser call, use `openVoiceCall` from `@tome/browser/voice`. The browser captures each utterance and submits the text to your callback. Give the browser a transcriber that calls your own server so account credentials stay on the host.

```ts
import { openVoiceCall } from "@tome/browser/voice";

const call = await openVoiceCall({
	transcribe: uploadToYourServer,
	onText: async (text) => {
		await conversation.submit({ type: "input", content: text, whenBusy: "followUp" });
	},
	onError: showVoiceError,
});

// In the UI's reply, mute and hang-up handlers:
call.speak("The draft is ready.");
call.setMuted(true);
call.close();
```

Omit `transcribe` to use speech recognition supplied by a supported browser. `hasBrowserRecognition()` reports whether that API is present. Permission and network failures stop automatic recognition retries. Surface the error and let the user retry or use keyboard dictation. Closing the call releases the microphone and cancels pending transcription. Work the conversation has already accepted continues.

Call `speak(text)` when a final reply arrives. By default, playback uses the device speech synthesizer. On hosts without a usable voice, pass `playReply(text, signal)` to `openVoiceCall`. Resolve the promise after the last sample and stop any fetch or player when the signal aborts. Starting another reply, calling `interrupt()` or closing the call cancels the old player. Capture pauses while a reply plays and respects an explicit mute when playback ends.

Use `onPlaybackError` to offer a text reply when playback fails. The call stays open. A disconnected microphone or failed capture processor releases the stream and calls `onError`. Let the user start a new call after restoring the device.

## Call a tool while an app connects

A namespace groups related tools. If the app connects asynchronously, register the group before starting a turn. Once connected, replace the extension in the same registry with the actual tools.

```ts
const docs = { name: "mcp__docs", description: "Project documents" };
registry.install(defineExtension({ name: "library", namespaces: [{ ...docs, pending: true }] }));

// Once the client supplies its tools, install the ready extension.
registry.install(defineExtension({ name: "library", namespace: docs, tools: [findReport] }));
```

Here `findReport` is a callable tool registered as `mcp__docs__find_report`. Another tool can call `await api.executeTool("findReport", {}, ctx, { namespace: docs.name })`. In a code-mode script, use `await tools.mcp.docs.findReport({})`. Access checks run on the resolved member. Limit pending declarations to groups the current agent can use.

If the app never connects, the nested call reports `tool_unavailable` after at most 60 seconds. A shorter script deadline or cancellation can interrupt it earlier. Remove the pending declaration when the connection fails so callers can stop waiting. [Runnable test](../packages/tools/test/tool-namespaces.test.ts)
