# Durable work at agent boundaries

`onYield`, `afterTools`, and `afterRun` receive an optional `HookApi.runWorkflow(key, options)` capability, and tools receive an optional `ToolExecutionApi.runWorkflow(key, options)` capability. Each starts an owned child workflow (with optional `version` selection) and returns its `RunOutcome` when the child settles. Register the workflow with `createRuntime({ workflows, activities })`.

This example registers a review that waits for an application decision:

```ts
import { defineExtension, defineWorkflow } from "@tome/agent";

export const releaseReview = defineWorkflow<{ conversationId: number }, { revise: boolean }>({
	name: "release.review",
	async run(wf, input) {
		const decision = await wf.waitForSignal<{ revise: boolean }>("decision", [
			{ signal: "review.complete", key: String(input.conversationId) },
		]);
		return decision.kind === "signal" ? decision.value : { revise: false };
	},
});

export const reviewExtension = defineExtension({
	name: "release-review",
	hooks: {
		onYield: async (_answer, api) => {
			if (!api.runWorkflow) throw new Error("This engine cannot run durable hook work");
			const review = await api.runWorkflow<{ conversationId: number }, { revise: boolean }>("review", {
				workflow: releaseReview.name,
				input: { conversationId: api.conversationId },
			});
			if (review.status === "completed" && review.value.revise) {
				return { continue: "Include the verification receipt." };
			}
			return undefined;
		},
	},
});
```

Add `reviewExtension` to the agent's `extensions`, then register `agents: [supportAgent]` and `workflows: [releaseReview]` on the persistent runtime in the [agent guide](building-an-agent.md). The hook runs again at each final-answer boundary, so the application provides a decision for each review.

A workflow activity can publish `ActivityContext.runId` into application state before the wait. The SQLite engine also exposes `listRuns({ workflow: "release.review", status: "suspended" })` for a pending-review UI. Answer the selected child with `runtime.workflow(runId).signal("review.complete", String(conversation.id), { revise: false })`. Signal the hook child, not the agent loop's run ID. Use `revise: true` when the agent must continue.

While an `onYield` review waits, the answer is stored and the input remains open. Returning a continuation uses normal settlement, so queued user work takes priority. An `afterTools` hook can return `{ terminate: true }` after its child completes; the agent settles without another model request. Returning no termination lets the existing post-tool boundary drain steering before the next request. An `afterRun` hook receives `summary.firstEntryId` and `summary.answerEntryId`, can inspect the run's entries via `api.entry()` and `api.entries()`, and keeps the conversation busy (`waitForIdle()` waits) while its `api.runWorkflow()` child runs and recovers across restarts.

Inside a tool, `api.runWorkflow(key, options)` starts a child workflow owned by that tool call. A `replay: "safe"` tool reattaches to the same child across restarts; an interrupted `replay: "unsafe"` tool cancels its owned child on recovery. Aborting the parent conversation or returning early from the tool cancels unfinished tool-owned child workflows. Tools and hooks can also read persisted history directly via `api.entry(id)` and `api.entries(query, limit, cursor)`.

A key belongs to one hook boundary in an extension or to one tool invocation. The first call captures the input, version, concurrency key and trimmed workflow name. During the same callback, identical calls share a promise. Reusing a key with a different request rejects before the engine starts a second child. On recovery the engine reattaches to the committed child. Use a new key for a different operation.

Register a custom workflow for this work. The runtime, hooks and tools all reserve the built-in conversation workflows and the `conversation:` concurrency prefix for conversation operations.

The child belongs to the active agent run. Aborting that run cancels its waiting child. Graceful engine shutdown retains both for recovery. The SQLite engine journals child creation and the awaited outcome; a restarted hook reconnects to that child. Reopen the same persistent data and register the extension, workflow, and activities before recovery. A published run ID can be retained by the application and signaled after restart.

The hook callback itself can replay. Put external work in workflow activities and make those activities idempotent where their side effects require it. Awaiting an ordinary promise in a hook does not make that promise durable. Hook errors retain the existing extension-error policy; check failed and cancelled child outcomes explicitly when deciding whether to continue.

The capability is absent in other hook phases and on adapters without activity-owned children. Existing callbacks, activity results, workflow step keys, and earlier journals keep their prior shapes. No new workflow steps are added when the capability is unused.

See the [runtime contract](runtime-contract.md#child-waits-and-ownership) for explicit child joins and the difference between owned work and a tool that only waits on independent runs.
