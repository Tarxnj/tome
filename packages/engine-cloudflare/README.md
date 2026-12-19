# @tome/engine-cloudflare

Cloudflare Workflows adapter (`CloudflareWorkflowsEngine`, `createCloudflareWorkflowHandler`) and Durable Object SQLite/alarm helpers for running tome workflows and agents natively on Cloudflare Workers.

If a workflow instance disappears during lookup or a status check, `getRun()` returns `undefined` and `sendSignal()` and `cancelRun()` return `not_found`. Other service errors propagate to the caller.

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

For managed Workflows, create one persistent coordinator with `openCloudflareOwnership(db)` over a tome SQLite database. A Durable Object can own it. For multiple isolates, expose its four methods through RPC and pass a stub for the **same** object to the client and handler. Use a dedicated coordinator for each workflow binding.

```ts
const engine = new CloudflareWorkflowsEngine({ binding, ownership });
const handler = createCloudflareWorkflowHandler({ workflows, activities, binding, ownership });
```

An owner accepts new reservations while live. A reservation records an instance ID and the pending start payload. Successful dispatch clears that payload. Closing the owner seals its child list. The handler retries incomplete dispatches using their original IDs and waits for owned work on normal completion. Failure and explicit cancellation through the engine cascade to descendants. Detached work uses `parentClosePolicy: "abandon"`. The registry retains ownership IDs, so allocate unique run IDs and plan retention with your workflow history.

Keep the coordinator and workflow binding available together. Their commits are separate. A client that loses a start response should retry the same run ID. A provider-side termination outside the engine can bypass cleanup. This adapter does not expose a shared SQL transaction across Cloudflare Workflows. SQLite inside a Durable Object uses the separate SQLite engine and alarm path. [Local binding tests](test/cloudflare-workflows.test.ts)

Workflow steps and activities can both start children when the binding is present. They send the same parent ID, close policy, version, trace and concurrency key. `waitForAnyChild` records the selected run and outcome for replay. Cancel any remaining children explicitly when their work is no longer needed.

Each activity attempt has a total timeout and an optional heartbeat deadline. Calling `ctx.heartbeat()` renews only the heartbeat deadline. Expiration aborts the activity signal and rejects the attempt even if the handler keeps waiting. Pass that signal to external operations and make writes idempotent.

The adapter sends an explicit retry limit of zero unless you request multiple attempts. It gives the binding an initial delay of at least 100 ms and selects constant backoff for a coefficient of one or exponential otherwise. The native binding schedules later attempts. Its configuration cannot express a custom multiplier or a cap on later delays.
