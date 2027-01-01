# Committed document and task views

`createRuntime()` exposes `watchDocument(identity)`, `watchDocuments(query)` and `watchTaskTree(runId)`. By default each method acquires a complete committed value before returning a native watch. `watch.value` is the acquisition baseline; call `start()` for subsequent values and `stop()` to detach. Closing the runtime stops its watches, including a watch whose initial read was still pending when closure began.

The excerpts below assume an existing runtime, conversation, rendering functions, and cursor storage. For a complete program, run `node examples/committed-views.ts` from a built source checkout. It opens separate writer and read-only reader handles, resumes a document cursor, and observes an owned task tree and document retirement. The [example catalog](../../../examples/README.md) lists its prerequisites and other programs.

```ts
import { createDocuments, defineDocument } from "@tome/agent";
import { Type } from "typebox";

const notes = defineDocument({
	name: "app.notes",
	scope: "conversation",
	schema: Type.Object({ text: Type.String() }),
	initial: () => ({ text: "" }),
});
const documents = createDocuments(runtime.store);
const note = await documents.acquire(notes, { conversationId: conversation.id });
const watch = await runtime.watchDocument(note.identity, { after: savedCursor });
render(watch.value.value);
watch.start(async (call) => {
	if (call.kind !== "value") return;
	render(call.value.value);
	await saveCursor(call.value.cursor);
});
await documents.write(note, { text: "approved" });
await watch.stop();
```

Every frame contains `{ cursor, continuity, value }`. A cursor is a serializable `{ source, revision }` record. Use the exported `parseObservationCursor(unknown)` when loading one from external storage. `continuity` is `initial` when no cursor was supplied, `continuous` when the supplied cursor belongs to retained history, and `reset` when it expired, belongs to another source, or is ahead of this source. A reset already includes a complete new baseline. Cursor validity is checked again as observations advance.

Frames contain detached, recursively frozen plain records, arrays and JSON primitives. Missing document values and optional record fields may be undefined. Cycles, class instances, Dates, Maps and typed arrays are rejected. Earlier frames never change when the source or another listener updates data. Asynchronous listener calls do not overlap; slow listeners receive the newest pending complete value. A watch promises convergence, not delivery of every intermediate commit or a replication operation protocol.

`watchDocument()` observes an identity, including its incarnation changes. Its value is `ObservedDocument | undefined`. Retirement is explicit in `retired` and a later acquisition of the same key carries a new `incarnation`. Stored schema version, sequence and value are visible without registering a document definition. `watchDocuments({ scope, name, includeRetired })` observes a collection; retired documents are excluded unless requested.

## Show unsaved progress

For [buffered progress](../../../docs/documents.md#save-progress-less-often), both document watches accept `{ includePending: true }`. The writer and the view must share the same document storage instance. Render the acquisition baseline as well as subsequent frames.

```ts
const live = await runtime.watchDocument(handle.identity, { includePending: true });
function display(frame: typeof live.value) {
	const record = frame.value;
	if (record && !record.retired) render(record.value, record.pending ? "Pending" : "Saved");
}
display(live.value);
live.start(async (call) => {
	if (call.kind === "value") display(call.value);
});
// When the view unmounts, await live.stop().
```

An unsaved value carries `pending: true`. On successful persistence the flag disappears unless another edit is waiting. An aborted transaction leaves the pending edit available for retry. Watches can combine fast updates. A local change can deliver a new frame with the same committed cursor, so render each delivered frame. Reloading from a cursor on another connection restores only committed state. Task watches always describe committed work. [Commit groups](../../../docs/documents.md#when-progress-becomes-durable) can save several draft values together. A transaction can also save a draft it reads.

## All active tasks

Use the graph when you need the current roots, children and waits across multiple conversations. A snapshot taken after restart includes unfinished durable runs. A completed, failed or cancelled task leaves the graph. Use the run history for past results.

```ts
const watch = await runtime.watchTaskGraph({ pollIntervalMs: 2500 });
renderWork(watch.value.value);
watch.start(async (event) => {
	if (event.kind === "value") renderWork(event.value.value);
});
// When the view closes
await watch.stop();
```

For one read, call `await runtime.taskGraph()`. If you own an engine directly, use `readTaskGraph(engine)` or `watchTaskGraph(engine)` from `@tome/agent`. Engines without a `taskGraphSource` reject these requests. A custom engine can implement [the source interface](../../core/src/engine/durable-engine.ts).

- `rootRunIds` contains active roots, detached jobs and children whose owner has settled.
- `nodes` contains run and workflow identifiers, status, available ownership information and blocked reasons. Inputs, outputs, errors and signal payloads stay with the engine. Signal names, keys and scheduled times can identify private work.
- `conversations` links known agent workflows to their conversation IDs. A custom field with the same name does not establish a link.

Graph and tree reads return snapshots. Changing a subscription in a snapshot cannot redirect the running task. In the in-process and replay engines, a timed signal wait reports both the signal and its deadline. A deadline with no signal reports a timer alone.

Keep the graph on the trusted side of a connection. Check access to each chat and filter identifiers and wait details before sending anything to a client. An application may combine several workflows for one chat.

SQLite can resume observation with its database cursor. The in-process, PostgreSQL and coordinated cloud views use source-local cursors. Acquire a fresh view when you reopen a source. Changes between samples can collapse into one event.

## Task trees

```ts
const tree = await runtime.watchTaskTree(workflow.runId, { after: savedTreeCursor });
renderTree(tree.value.value);
tree.start(async (call) => {
	if (call.kind === "value") renderTree(call.value.value);
});
await tree.stop();
```

The value contains `rootRunId`, `missing`, `nodes`, `detachedRunIds` and `conversations`. Nodes include the complete owned descendant tree, run status, candidate/terminal outcomes and blocked reasons. Abandoned child branches are boundary links in `detachedRunIds`; they do not become owned descendants. A deleted or purged root produces `missing: true` and an empty node list.

SQLite and PostgreSQL read ownership, scheduling rows, child waits and the cursor in one transaction. A PostgreSQL observer has a local cursor. Reopen a fresh view when changing readers. Sleep, signal, child and drain waits come from stored records. A `definition` wait names missing activities. A `concurrency` wait names an occupied key using the scheduler's own rules. [Examples for both databases](../../../test/task-observation.test.ts) The in-process engines report waits from their active continuations, so a running node can have a blocked reason while its continuation is alive. An unclassified suspended state is `suspended`; other unavailable reasons are `unknown`. In particular, an observer's empty workflow registry does not establish that another worker lacks a definition. Conversation associations are decoded only from tome's known built-in workflow protocol; arbitrary custom input fields are not interpreted as ownership.

Task documents can be watched with `watchDocuments({ scope: { kind: "task", runId } })`. Document and task views are separate acquisitions. Their cursors are comparable only when their adapters use the same observation source; separate engines and stores do not acquire an atomic shared view by combining these watches.

## Persistence and readers

Native SQLite conversation stores and engines automatically record a bounded revision journal in the same transaction as row mutations. Observers subscribe locally and poll committed revisions, so a second handle or process catches up without a local notification. Use tome's public store/engine methods or `store.transaction()` for host SQL. A raw database connection writing outside the observed adapter does not participate in the revision contract.

The journal retains 1,000 revisions by default. `openObservedSqliteDatabase(database, { retainRevisions })` configures a wrapper before passing it to a store or engine. The retention floor never moves backward when another writer uses a longer policy. Expired readers acquire a reset baseline; observers do not hold durable leases that prevent reclamation. `readCommits()` exposes retained ordered transaction receipts, not historical values or patch payloads.

SQLite source identity survives reopen and is read from the database itself. Independently opened handles share that identity; filenames or directory names do not establish transaction ownership. Atomic document/task lifecycle participants require the same supplied database adapter identity. Treat that adapter identity as an opaque equality token. Node read-only openers validate current schema and journal metadata without migrations, reconciliation or lease recovery:

```ts
import { watchDocument, watchTaskTree } from "@tome/agent";
import { openNodeSqliteStore } from "@tome/agent/store/sqlite/node";
import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";

const store = await openNodeSqliteStore(path, { mode: "read-only" });
const engine = await openNodeSqliteEngine(path, { mode: "read-only" });
const documentWatch = await watchDocument(store, identity);
const taskWatch = await watchTaskTree(engine, rootRunId);
// Start listeners as above, then stop watches before closing the adapters.
```

A single runtime can own both readers and their watches. For a complete example, see [committed views](../../../examples/committed-views.ts).

```ts
import { createRuntime } from "@tome/agent";
import { createModels } from "@tome/ai";

const viewer = createRuntime({ models: createModels(), store, engine, ownsStore: true, ownsEngine: true });
try {
	const chat = await viewer.openConversation(conversationId);
	if (chat) console.log(await chat.snapshot());
} finally {
	await viewer.close();
}
```

Both adapters must be read-only. A mixed pair is rejected before startup. A viewer can inspect committed conversations, submission status, usage, documents and task trees. It never registers workflows, rechecks approval gates or retries pending work. Use a watch to observe a pending turn. An idle wait can reconcile unfinished work and therefore needs a writer. Use the writer for submissions, cancellation, signals, schedule changes and agent updates.

An older database needs one writer upgrade before this reader can open it. Mutation APIs on these read-only adapters reject. `worker: false` remains a writable API-server mode and does not mean read-only. The standalone watch functions create no runtime and schedule no workflow work.

For Node openers, `mode: "read-only"` or `readOnly: true` selects a physically read-only database connection. Conflicting explicit settings reject with `TypeError` before opening the file. A wrapper around an already read-only adapter cannot enable writes with `readOnly: false`. Stop all acquired watches in a `finally` block, then close the reader engine and store. The application still owns those resources when using standalone watch functions.

The JSONL adapter preserves revisions and supports local observations and resume after reopen. Its existing single-owner restriction remains: it does not become a concurrent-process reader backend. Memory stores and in-process engines use process-local revisions and a fresh source identity for each instance; they do not advertise restart persistence. Browser SQLite adapters use the same SQL transaction contract where supported. External engine/store plugins may omit observation capabilities; the public watch functions then reject explicitly instead of polling coarse status and claiming a durable cursor.

`pollIntervalMs` defaults to 200 for persistent sources and must be a positive integer. Memory sources use local invalidations without polling. Stop, abort, failed acquisition, listener failure and source failure detach listeners and cancel future polling. An already executing database read may finish after stop; its value is discarded. Backing adapters remain caller-owned unless the runtime's ownership options say otherwise.

See the [public observation APIs](../../../docs/api/agent/README.md) and [kit cursor and watch contracts](../../../docs/api/kit/README.md) for exact types. This guide and the compiled declarations ship with `@tome/agent`.
