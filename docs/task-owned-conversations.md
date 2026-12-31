# Task-owned conversations and application tables

A support ticket can have a conversation and a workflow that supervises review. Keeping the conversation alive after review lets a customer reopen the thread. Keeping its owner on record lets the app discover which conversations belonged to the review.

## Parent, child, subagent and conversation

Suppose you ask an agent to review two invoices. The task handling that request is the **parent task**. If it starts a separate **child task** for each invoice, the parent supervises both and normally waits for both results. A **subagent** is a separate AI agent that can carry out one of those tasks. A child task can also just run code, such as calculating a total. The **conversation** is the saved messages you can reopen after the work finishes. A simple question and reply needs just one conversation.

When a parent stops, tome tries to stop each running subagent it owns. A failure to reach one child does not prevent an attempt to stop the others. The caller receives the original error for a single failure or an `AggregateError` for several. Detached work stays independent.

## Let a subagent wait for a person

Install `createSubagentsExtension({ runtime: () => runtime })` when the model should delegate work. Its `spawn_subagent` tool normally waits for a result. With `wait: false` it returns a subagent ID immediately. The model can pass that ID to `wait_subagent` later. The `any` policy returns the first available result and leaves the other tasks alone. The `failFast` policy stops the remaining members of the requested group on failure. Ownership still determines when the parent can finish.

A waiting tool gives the worker back to the engine. A child can ask for approval even when SQLite has just one worker slot. Restart with the same database and extensions, then send the answer to the waiting child's run ID with `runtime.sendSignal()`. The parent resumes with the original child's result. The `run_task_graph` tool also restores finished nodes before scheduling their dependents. See the [single-worker restart tests](../packages/engine-sqlite/test/subagent-waits.test.ts).

## Start a conversation for a running task

Start with a running workflow handle `review` and an agent blueprint `assistant` whose model is registered on `runtime`. The blueprint selects the model for replies while the running task supervises the turn.

```ts
const chat = await runtime.fromAgent(assistant, { ownerRunId: review.runId });
const { submission } = await chat.prompt("Summarize the ticket");
if (submission.status !== "done") throw new Error(`Summary request ended with ${submission.status}`);
const page = await runtime.listOwnedConversations(review.runId);
```

Pass a live run ID to `createConversation`, `fromAgent`, or `chat.fork(entryId, { ownerRunId })`. The conversation record stores this ID in `ownerRunId`. Creating a conversation for a missing, cancelling, completing or terminal owner fails. Use `openConversation(id)` to reopen an existing conversation. A fork inherits its transcript and applies the usual state fork policies. Its caller chooses ownership separately.

A foreground turn or manual compaction in the conversation joins the live owner's run tree. Native engines use draining supervision by default. The owner waits for admitted children when it completes, and cancellation reaches those children. After the owner settles, later turns run independently. The record and its transcript remain readable. `listOwnedConversations(runId, limit, cursor)` returns a page ordered by conversation ID. Pass its `next` cursor for the next page. A subagent started with `owned: true` under a live parent run uses the same owner on supported adapters.

If the runtime cannot confirm an accepted follow-up, it reports a `run_error` for that follow-up through `onReport`. The previous answer stays complete. A worker can acknowledge the follow-up when it starts.

When an owner has started cancelling its children, an input can still reach an existing conversation. The in-process, replay, SQLite and PostgreSQL engines skip the new turn's workflow. The runtime marks its input `unanswered` with reason `aborted` and withdraws queued follow-ups unless they specify `onAbort: "keep"`. [Cancellation tests](../packages/agent/test/conversation-ownership.test.ts)

## Commit a ticket, conversation and task together

Use the memory engine with the memory conversation store, or open the SQLite engine and store on the same database handle. Inside `store.transaction()`, call `engine.startRunInTransaction(tx, ...)`, then `createOwnedConversation(engine, tx, { ownerRunId })`. Put your application row in `tx.store`. Throwing out of the callback rolls back the entire group. A retry can reuse its run ID, conversation creation key and table key. Give any repeatable transcript append its own idempotency key.

Use `defineTable("support.tickets", schema)` from `@tome/tables`. Values are JSON validated against the supplied TypeBox schema. A row's key is a string. Table names are part of the stored identity. Put, delete or read several tables through the same `tx.store`. Their row sequences and transcript entry sequences reflect the same commit. To observe several commits in a UI, use the conversation store’s committed observation API.

Use [typed field queries](../packages/tables/README.md#read-a-live-page-across-tables) to filter and page in a read transaction. Give the query a field name for a stored value and a selector for a computed one. Bind the query with `createQueryProjection` to recheck read access in the same snapshot as each page.

The [runnable example](../examples/task-owned-conversation.ts) opens SQLite, stages the supervisor, writes the ticket and conversation, checks the sequences and settles the supervisor.

## Choose the storage boundary

| Configuration                                | Supported operations                                                                                                                                                                                                                                                                     |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Memory engine and memory store               | Atomic task, conversation, row and foreground admission for the life of the process.                                                                                                                                                                                                     |
| SQLite engine and store on the same database | Shared transactions and persisted owner relationships. A single database backup preserves app rows, original IDs and resumable engine history.                                                                                                                                           |
| Replay test engine                           | Owner lookup, cancellation, draining and historical reopening. Use memory, SQLite or PostgreSQL to test shared task admission.                                                                                                                                                           |
| PostgreSQL engine and conversation store     | [Shared adapter](../packages/engine-postgres/README.md#share-application-writes) for run admission, tables, documents and owned turns. Separate adapters keep separate commits.                                                                                                          |
| Other engines                                | Implement the optional ownership methods on `DurableEngine` to run owned conversations. Managed Cloudflare Workflows uses an optional [shared coordinator](../packages/engine-cloudflare/README.md#own-a-conversation). A Durable Object hosting the SQLite engine uses the SQLite path. |

For disaster recovery on Node, use `tome-store backup source.sqlite backup.sqlite` or `backupNodeSqliteDatabase()`. This also preserves custom tables in the same SQLite file. A JSON/JSONL conversation export serves transcript exchange. Import creates conversations with fresh destination identities and leaves them independent of the source engine. Raw store methods write records for storage adapters. Application code uses the runtime or the checked transaction helper to verify an active supervisor.

[Table API](api/tables/index.md) · [Conversation and task APIs](api/agent/index.md) · [Database operations](operations.md)

## Start a helper with history

```ts
const page = await parent.entries({ order: "descending" }, 1);
const boundary = page.items[0];
if (!boundary) throw new Error("Finish a turn before branching.");
const helper = await parent.spawnSubagent({
	forkAt: boundary.id,
	input: "Check the totals in the previous answer.",
	idempotencyKey: "invoice-73-check",
});
const result = await helper.wait();
```

Choose an entry after a completed turn. Inside a tool, choose the entry before the assistant request that called the tool. This keeps unanswered calls out of the new conversation. Later parent messages stay private. The helper follows the store's state and document fork policies. Supply agent settings to narrow tools or change the model. A fork requires a parent and does not accept an agent blueprint.

Ordinary helpers start fresh. Forking preserves the same ownership and nesting rules. Retry with the same parent run, entry and key to recover the original child. Reusing a creation key for another owner or origin fails.

For keyed requests, a custom store must advertise `supportsIdempotentConversationCreation` for a fresh helper or `supportsIdempotentForks` for a fork. Without the matching capability, the runtime rejects the request before creating a child.

## Recover from a failed task graph save

When you pass `parentConversation` to `runTaskGraph`, tome saves each graph update before it calls `onUpdate`. A failed save rejects the call. If the save fails before a child starts, tome skips that dispatch. If a later save fails, tome stops dispatch and requests cancellation of active children.

A child can finish before the final save fails. Check the parent's subagents and their results before you retry. Reuse the same `idempotencyKeyPrefix` when you retry the same work. A failed `onUpdate` callback cannot undo a saved graph.
