# @tome/engine-cloudflare

Cloudflare Workflows adapter (`CloudflareWorkflowsEngine`, `createCloudflareWorkflowHandler`) and Durable Object SQLite/alarm helpers for running tome workflows and agents natively on Cloudflare Workers.

If a workflow instance disappears during lookup or a status check, `getRun()` returns `undefined` and `sendSignal()` and `cancelRun()` return `not_found`. Other service errors propagate to the caller.

For a failed workflow, the adapter preserves the message and any specific error name from the instance status. The binding does not supply the original application error code. If a caller needs a stable rejection code on every backend, return it in a structured workflow result.

The adapter validates a completed result and returns a copy of its JSON data. Invalid responses fail the read. Selecting among children checks that the reported winner belongs to the original request. The local workflow simulator exercises [the same request tests](../../test/run-snapshots.ts) as the database and in-memory engines.

Pass an `AbortSignal` to `waitForRun()` to stop waiting locally, including during a remote status check. Closing the adapter stops all local waits. The remote workflow continues until it finishes or you request cancellation with `cancelRun()`.

Call `await cloudflareWorkflowsEngineFactory.create({ binding })` to get a `CloudflareWorkflowsEngine` for an existing Workflows binding. The [engine guide](../../docs/engines.md) explains how to use it with the runtime.

## Usage

```ts
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import {
	CloudflareWorkflowsEngine,
	createCloudflareWorkflowHandler,
	type CloudflareWorkflowPayload,
} from "@tome/engine-cloudflare";

const handler = createCloudflareWorkflowHandler({
	workflows: [myWorkflow],
	activities: myActivities,
});

export class TomeWorkflow extends WorkflowEntrypoint<Env, CloudflareWorkflowPayload> {
	async run(event: WorkflowEvent<CloudflareWorkflowPayload>, step: WorkflowStep) {
		return handler(event, step, { binding: this.env.TOME_WORKFLOW });
	}
}
```

## Own a conversation

For managed Workflows, create one persistent coordinator with `openCloudflareOwnership(db)` over a tome SQLite database. A Durable Object can own it. For multiple isolates, expose the coordinator through RPC and pass a stub for the **same** object to the client and handler. Forward all arguments to `seal` and `reserve`. Use a dedicated coordinator for each workflow binding.

```ts
const engine = new CloudflareWorkflowsEngine({ binding, ownership });
const handler = createCloudflareWorkflowHandler({ workflows, activities, binding, ownership });
```

An owner accepts new reservations while live. A reservation records an instance ID and the pending start payload. Successful dispatch clears that payload. Closing the owner seals its child list. The handler retries incomplete dispatches using their original IDs and waits for owned work on normal completion. Failure and explicit cancellation through the engine cascade to descendants. This includes a missing workflow version after deployment or a result that cannot be saved as JSON. Detached work uses `parentClosePolicy: "abandon"`. The registry retains ownership IDs, so allocate unique run IDs and plan retention with your workflow history.

Keep the coordinator and workflow binding available together. Their commits are separate. A client that loses a start response should retry the same run ID. On a creation conflict the adapter checks the remote instance before it clears the pending start. Retrying the same turn ID after its owner settles returns `created: false`. A new turn starts independently.

If a child fails to stop, cancellation still reaches its siblings. The coordinator keeps the pending cancellation in the active graph. After the service recovers, retry `cancelRun(parentId)` even if the parent already failed. The call rejects while cleanup still fails. Once cleanup succeeds, it returns `"settled"` for a failed parent and preserves its error. Detached work keeps running. A provider-side termination outside the engine can bypass cleanup. This adapter does not expose a shared SQL transaction across Cloudflare Workflows. SQLite inside a Durable Object uses the separate SQLite engine and alarm path. [Local binding tests](test/cloudflare-workflows.test.ts)

Workflow steps and activities can both start children when the binding is present. They send the same parent ID, close policy, version, trace and concurrency key. `waitForAnyChild` records the selected run and outcome for replay. Cancel any remaining children explicitly when their work is no longer needed.

Use a distinct step key for each operation of the same kind within a workflow pass. Concurrent calls with a duplicate key fail before the second dispatch. Replay can reuse the original keys.

The engine starts new instances with `journalVersion: 2`. Signal deadlines, indexed subscriptions, child results and automatic waits use separate names from your steps. For example, `wf.now("signal_now:review")` and `wf.waitForSignal("review", ...)` can run in either order. Deploy the new handler before updating clients. If you create instances directly, set `journalVersion: 2` on new payloads. Instances without a journal version keep their original step names on replay.

For each new child, the handler records its run ID in an object and uses the child start key to identify its cancellation. Colons in either identifier are safe. Older records contain only the run ID string and keep their original cancellation names. If two such names collided, check both children before you resume the parent.

Only the selected event completes a signal wait. Concurrent waits can share a signal and key. Each reads its own event journal even when activities resume in a different order. An unselected event stays available to another wait. The handler checks the stored event type on replay. If an earlier handler already consumed an event under the wrong key, review that run before upgrading. The new handler cannot recover a discarded event.

A platform pause interrupts the current wait. When the binding reports `paused` or `waitingForPause`, the handler leaves the owner open and its existing children running. Resuming can start more owned work. An ordinary workflow failure still closes the owner and cancels its children. The [local Workers test](../../scripts/test-managed-workflows.mjs) covers a pause after a failed activity and before the next event.

Each retry receives a fresh copy of the original activity input. Each activity attempt has a total timeout and an optional heartbeat deadline. Calling `ctx.heartbeat()` renews only the heartbeat deadline. Expiration aborts the activity signal and rejects the attempt even if the handler keeps waiting. Pass that signal to external operations and make writes idempotent. An expired or finished activity can no longer start a child, poll its result or cancel it.

The adapter sends an explicit retry limit of zero unless you request multiple attempts. It gives the binding an initial delay of at least 100 ms and selects constant backoff for a coefficient of one or exponential otherwise. The native binding schedules later attempts. Its configuration cannot express a custom multiplier or a cap on later delays.

## Follow coordinated work

To list runs, supply shared ownership from `openCloudflareOwnership` or implement its optional `listTasks` method. The [active graph](../agent/docs/observation.md#all-active-tasks) covers runs registered with this coordinator. An engine with only a workflow binding cannot enumerate them. The observer queries at most eight instance statuses at once. Budget for one status request per known active run per poll.

A missing instance drops out of the view. A service error rejects the read. When a parent closes, the graph lists the owned children it is waiting to finish or terminate. Detached children do not block closure. The platform can report a pause or wait without revealing a wake time or signal key. An unknown platform state appears as queued with an unknown wait reason.
