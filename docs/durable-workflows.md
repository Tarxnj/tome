# Build a job that resumes after restart

Start with `defineCheckpointTask()` for a custom job that can stop and resume. A phase is a named piece of work. A checkpoint is the data the next phase needs. The engine records each completed phase and the wait that follows it.

For example, prepare a draft today and return tomorrow to approve it. The second process opens the same SQLite file. It can read the saved draft without generating it again. This job needs no model, API key or workspace server.

## 1. Run the example

From a [built checkout](install.md#set-up-a-source-checkout), run the [checkpoint example](../examples/checkpoint-task.ts).

```sh
node examples/checkpoint-task.ts
```

The example launches two Node processes, checks the result and deletes its temporary database. It prints these lines.

```text
Prepared draft once.
Waiting for review.
Approved the saved draft.
```

## 2. Define the phases

Import `defineCheckpointTask` from `@tome/core/engine`. The three type arguments describe the input, saved state and result. Use a union so each phase can access only the fields saved for it.

```ts
import { defineCheckpointTask } from "@tome/core/engine";

type Progress = { phase: "prepare" } | { phase: "review"; draft: string };
const task = defineCheckpointTask<{ title: string }, Progress, string>({
	name: "review-draft",
	onNoProgress: "fail",
	initial: () => ({ phase: "prepare" }),
	phases: {
		async prepare({ input }) {
			return {
				status: "sleeping",
				checkpoint: { phase: "review", draft: input.title.toUpperCase() },
				signals: [{ signal: "decision", key: "editor" }],
			};
		},
		async review({ checkpoint, wake }) {
			if (wake?.kind !== "signal" || wake.value !== "approve") return { status: "failed", error: "Draft rejected" };
			return { status: "completed", result: checkpoint.draft };
		},
	},
});
```

The `sleeping` transition records what to wait for. The process can exit. Other transitions can run the next phase immediately, wait for child runs, complete or fail. Use `abort` for cleanup when the engine delivers a cancellation to the task. [Managed workflow termination](../packages/engine-cloudflare/README.md#cancellation-and-recovery) can skip this handler.

## 3. Start and approve in separate processes

Use an empty directory for your own database. Set `example` to the absolute path of the built checkout's example.

```sh
example="$PWD/examples/checkpoint-task.ts"
folder=$(mktemp -d)
node "$example" start "$folder/review.sqlite"
node "$example" approve "$folder/review.sqlite"
```

The first process starts run `draft-1` and stops when its status is `suspended`. The next process registers the same task, then sends the matching decision. In the approval code below, `path` points to the same `review.sqlite` file.

```ts
import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";

const engine = await openNodeSqliteEngine(path, { hostTimers: false });
try {
	engine.register({ workflows: [task.workflow], activities: task.activities });
	await engine.sendSignal({ runId: "draft-1", signal: "decision", key: "editor", payload: "approve" });
	await engine.drive();
	console.log(await engine.getRun("draft-1"));
} finally {
	await engine.close();
}
```

The approved value is `FIRST DRAFT`. The sample uses `drive()` explicitly. An application accepting real decisions must authenticate the caller and check that they may approve this run.

## What survives and what can repeat

The engine journals the initial state and the result of each completed phase. It uses those records when it replays the workflow. Keep the task name, phase names and saved data compatible while runs remain open. A persistent engine and its database make recovery possible.

When you change the behavior of a task, give it a new `version`. Register both versions while older runs are open. Each run keeps its own initial state builder, phase handlers and cancellation handler. An unversioned start selects the highest registered version. For stored runs that need new code, see [upgrading workflows](operations.md).

An external action can happen twice if the process dies after the service accepts the action and before the engine records the result. Build the service's idempotency key from `activity.runId` and `activity.stepKey` in the phase handler, or check the previous outcome before retrying. See [activities, tools and replay](runtime-contract.md#activities-tools-and-replay).

## Check for a possible loop

For tasks that must advance on each step, set `onNoProgress: "fail"` on the task definition. If the handler returns `running` with unchanged state and no progress declaration, the run fails with `CHECKPOINT_STALLED` and the zero-based step number. Reordering object keys makes no difference. Waiting for a timer, signal or child is allowed. A saved failure survives a restart. The default, `"continue"`, lets the handler repeat.

If a running task seems stuck, inspect one run’s saved steps on a trusted host. The SQLite and PostgreSQL engines expose `getRunHistory()`. The history can contain private inputs and results. Only send the warning’s step numbers to an inspector.

```ts
import { checkpointWarning } from "@tome/core/engine";

const warning = checkpointWarning(await engine.getRunHistory("draft-1"));
if (warning) console.log("Repeated checkpoint", warning.firstStep, warning.lastStep);
```

The warning identifies four consecutive `running` results for the same phase with the same saved state. Step numbers start at zero. A changed checkpoint, a timer, a signal wait or a child wait breaks the sequence. Reading the warning leaves the run and its journal unchanged. The worker continues normally.

When a handler advances an external job without changing its checkpoint, return `{ status: "running", checkpoint, progress: "external" }`. Use `progress: "intentional-repeat"` for an expected repeat. Each declaration applies to that one result. A task that should wait for something can return `sleeping` or `waiting` instead.

## When to write a workflow directly

Use [`wf.step()`](../examples/background-workflow.ts) if you need to coordinate specific activities, version replay decisions or control child workflows yourself. Keep that orchestration deterministic. Put external I/O in activities. A checkpoint task compiles to this same workflow interface. Both approaches support [custom engines](engines.md#choose-a-host-and-storage-model).

For a job that must commit application data together with admission, see [atomic admission](atomic-workflow-admission.md). For a job with its own documents, see [scoped documents](documents.md).
