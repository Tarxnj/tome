# Build an agent with tome

Build a persistent agent with `@tome/agent`, `@tome/ai`, and `@tome/engine-sqlite`. The snippets below form one Node ESM application. Start with a [built source checkout](install.md#set-up-a-source-checkout) or an [installed private bundle](install.md#install-a-private-release-bundle), then save the TypeScript snippets in `agent.ts` beside that manifest and run `node agent.ts` on [a supported Node.js version](install.md#nodejs-versions). The model call requires configured provider credentials.

For an offline restart demonstration without credentials, run [durable-sqlite-agent.ts](../examples/durable-sqlite-agent.ts) from a built source checkout or installed private bundle. The [runtime contract](runtime-contract.md) defines the guarantees used here.

## 1. Choose your packages

Install the packages your agent needs:

- `@tome/agent` for runtimes, agents, custom tools, extensions, stores, durable background workflows, and live streaming.
- `@tome/ai` for built-in LLM providers (`builtinModels()`) and TypeBox tool schemas (`Type`).
- `@tome/engine-sqlite` and `@tome/core` for single-file SQLite crash recovery and durable timers or approvals.
- `@tome/tools` and `@tome/environments` (optional) if your agent uses built-in `CodingTools`, deferred `tool_search`, QuickJS codemode, or `createFitImagesExtension`.
- `@tome/images` (optional) if your agent detects or resizes images with Photon WASM (`createNodePhotonImages`, `createCloudflarePhotonImages`).
- `@tome/codemode` (optional) if you construct custom QuickJS sandboxes directly.

## 2. Define tools, guardrails, and an agent blueprint

Declare each tool with `defineTool()`. Use `replay: "safe"` for operations that tolerate repetition. With the default `replay: "unsafe"`, recovery records an interrupted result when execution started without a committed result. It cannot determine whether a remote write succeeded. Use the service's idempotency key or reconciliation API for that outcome.

These tools return sample order data and an approved refund request. Replace their bodies with your order service calls.

```ts
import { defineAgent, defineExtension, defineTool, section } from "@tome/agent";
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

const refundOrder = defineTool({
	name: "refund_order",
	description: "Refund an order after a human operator approves.",
	parameters: Type.Object({ orderId: Type.String(), amountCents: Type.Number() }),
	replay: "unsafe",
	async execute({ orderId, amountCents }, api) {
		if (!api.wake) {
			return {
				kind: "sleep",
				signals: [{ signal: "refund.approve", key: orderId }],
				checkpoint: { orderId, amountCents },
			};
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

Share one SQLite database between `SqliteConversationStore` and `SqliteDurableEngine`. Pass `agents: [supportAgent]` (or `extensions: [supportExtension]`) to `createRuntime()` so every tool, section, and hook is registered immediately at startup before any recovered workflow replays after a restart. Set your provider API key in the environment (for example `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, or `GEMINI_API_KEY`) so `builtinModels()` authenticates automatically.

```ts
import { createRuntime, SqliteConversationStore } from "@tome/agent";
import { builtinModels } from "@tome/ai/providers/all";
import { openNodeSqliteDatabase } from "@tome/core/sqlite/node";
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

Use a unique `workerId` for each live worker. Reuse it with `reclaimOwnLeasesOnOpen: true` only when the previous worker with that ID has stopped. A file-backed Node database advertises persistent start IDs. `:memory:` and temporary databases do not. For the alternative local JSONL backend, see its [single-writer and SQL limits](../packages/core/docs/sqlite-jsonl.md).

## 4. Connect your chat platform or HTTP handler

Map each external chat thread (Slack channel, Telegram chat, Discord thread, or web session) to a tome `ConversationId` stored in your own channel-mapping table or conversation `metadata`.

- **Create with a stable key per chat thread.** Use `runtime.createConversation({ agent: supportAgent.config, idempotencyKey, metadata })`. Retrying that key returns the original conversation without resetting later configuration. `runtime.fromAgent()` creates a fresh conversation on every call.
- **Reopen on later messages.** Import `conversationId` and `submissionId` from `@tome/agent`. Call `runtime.openConversation(conversationId(savedId))` or repeat the keyed creation. Use `runtime.submission(submissionId(savedSubId))` to reacquire a `SubmissionHandle` after a restart.
- **Submit user messages.**
   - Use `conv.prompt(text)` when you want to await the final reply.
   - Use `conv.submit({ type: "input", content: text, requestId, onAbort, whenBusy, whenIdle, notify })` when you stream events asynchronously (`requestId` deduplicates webhook retries, `onAbort: "keep"` preserves a queued input across `conv.abort()`, `whenIdle: "reject"` throws `ConversationIdle` when no run is active, and `notify: { runId, key, signal? }` sends `SUBMISSION_SETTLED_SIGNAL` to an orchestrating workflow when the submission settles).
   - Use `conv.steer(text)` to inject guidance after the current tool round before the next model turn, or `conv.followUp(text)` to queue the next turn after the current run finishes. Configure `afterFailedRun` as `"keep"` (default, preserves queued follow-ups until the next submit or `continue`), `"drain"`, or `"withdraw"`.
   - Use `conv.usage()` or `runtime.usage()` to read token and cost totals per model and tool.
- **Stream partial output and reconnect UI clients.** Acquire `conv.watchView({ namespaces })` for an initial full value and subsequent updates, or use `observeView()` with a `NativeObserver`. Use `conv.subscribe(event => ...)` when your transport needs individual runtime events. The [view contract](runtime-contract.md#conversation-views-and-live-progress) defines coherence, coalescing, and process boundaries.
- **Store typed conversation state.** Declare a state handle with `defineState({ namespace, initial, forkPolicy })` and read or update it with `conv.readState()`, `conv.writeState()`, and `conv.updateState()`. Tools, hooks, and prompt sections share the same `readState`, `writeState`, and `updateState` helpers.
- **Run durable background workflows.** Declare custom non-chat durable jobs (scheduled sweeps, order pipelines, webhook flows) with `defineWorkflow()`, pass `workflows` and `activities` to `createRuntime()`, start jobs with `runtime.startWorkflow()`, and reacquire handles after a restart with `runtime.workflow(runId)`.
- **Deliver human approvals.** Define typed approval payloads with `defineSignal()` and attach them to `WorkflowDefinition.signals` so malformed payloads fail with `SignalValidationError`. When an operator clicks approve in your UI or chat button, call `runtime.sendSignal(runId, approvalSignal, orderId, { approver })` or `workflowHandle.signal(approvalSignal, orderId, { approver })`.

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

In an HTTP server, keep the watch open until the client disconnects. Its committed entries, usage, active run, and selected state are coherent on native SQLite and refresh from other processes' commits via `pollIntervalMs` (default 200 ms; pass `pollIntervalMs: 0` to disable polling). Its separate `live` field retains local generation and tool progress during a run. That progress clears at completion and is lost after a process restart.

Use [owned child joins](runtime-contract.md#child-waits-and-ownership) when a workflow must cancel and drain a specific group. A tool's `ToolPark` wait observes existing run IDs and leaves independent jobs running. For owned workflows from `onYield`, `afterTools`, `afterRun`, or inside tools (`api.runWorkflow()`), see [durable hook and tool workflows](durable-hook-work.md).

See [examples/http-sse-server.ts](../examples/http-sse-server.ts) for HTTP, `/snapshot` reconnect, and SSE streaming, [examples/durable-sqlite-agent.ts](../examples/durable-sqlite-agent.ts) for restart-safe tool approval signals, and [examples/background-workflow.ts](../examples/background-workflow.ts) for custom durable background workflows and typed state.

### Stop only the turn on screen

A user can click Stop while a reply finishes and a queued message starts. Save the run ID when you render the button. Send that same ID back when the user clicks.

```ts
const { activeRun } = await conv.snapshot();
const stopDisplayedTurn = activeRun
	? () => conv.abort({ runId: activeRun.runId, reason: "Stopped by user" })
	: undefined;
```

Disable the control when `stopDisplayedTurn` is absent. A stale ID leaves a newer turn alone. Use `conv.abort("Stopped by user")` only if you mean the active run at handling time. [Cancellation guarantees](runtime-contract.md#cancellation)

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
- `engine.getRunHistory(runId)` shows every journaled step, signal, and child run.
- `engine.requeueFailedRun(runId)` retries a failed run from its last failed step and resets its crash `reclaimCount` (pass `{ resetJournal: true }` to replay from step zero).
- `engine.purgeSettledRuns({ olderThanMs: 7 * 24 * 60 * 60 * 1000 })` cleans old settled history without deleting children still waited on by active parents.

## 6. Scale to another engine later

Try the [same agent with two engines](engines.md#verify-an-engine-change). tome ships SQLite and PostgreSQL engines and conversation stores. It also ships an adapter for Cloudflare Workflows. To use a different service, implement `DurableEngine`, `ConversationStore`, or both. Verify the capabilities you use, including atomic admission, persistent run IDs and activity-owned children. The [architecture mappings](architecture.md) explain the boundaries.

## Choose a model for one request

A trusted extension can route a request to another registered model. For example, if both models are approved to see the conversation, use a local model for an explicit request. Replace the identifiers with a provider and model registered in your application.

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

Register `routing` in the runtime’s `extensions`. Each hook sees the preceding choice in `model`. Returning nothing preserves it. Request preparation sizes the context against the final model. A retry or a deferred fetch for that request keeps the prepared choice. The conversation's saved model stays unchanged. A later turn, including one after a tool result, runs selection again. Keep routing deterministic because blocking compaction can repeat preparation. A missing target stops the request. Throwing stops preparation before sending the prompt.

Routing affects the entire request, including conversation history. Restrict targets to trusted providers in host code. Use an agent with a fixed provider if the entire conversation must stay on one machine. [Request routing test](../packages/agent/test/model-routing.test.ts)

## Show live tool calls

Subscribe before submitting the prompt. Match events with the run ID and call ID. A provider can announce a tool while composing its arguments. Wait for `tool_start` before saying it is running. A gate can still pause or decline a proposed call.

```ts
const unsubscribe = conversation.subscribe((event) => {
	if (event.type === "tool_start") console.log(event.runId, event.callId, event.name);
	if (event.type === "tool_progress") console.log(event.callId, event.output);
	if (event.type === "tool_end") console.log(event.callId, event.isError ? "Error" : "Finished");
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
