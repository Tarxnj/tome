# Scoped documents

`@tome/agent/documents` provides typed application documents for the memory, SQLite and PostgreSQL conversation stores. Existing `defineState` namespaces keep their current storage and APIs.

## Definitions and addresses

`defineDocument` takes a TypeBox schema, a stable name, a scope, and an `initial` function. The schema determines the values accepted by `write` and returned by `read`. Run the following blocks in order through the transaction example. They share one in-memory store.

```ts
import { Type } from "typebox";
import { createDocuments, defineDocument } from "@tome/agent/documents";
import { MemoryConversationStore } from "@tome/agent/store";

const store = new MemoryConversationStore();
const { id: conversationId } = await store.createConversation();

const Note = defineDocument({
	name: "note",
	scope: "conversation",
	keyed: true,
	version: 1,
	schema: Type.Object({ text: Type.String() }),
	initial: () => ({ text: "" }),
});
const documents = createDocuments(store);
const note = await documents.acquire(Note, { conversationId, key: "summary" });
await documents.update(note, (value) => ({ text: `${value.text}Updated.` }));
```

Each scope has its own address:

| Definition scope | Address                 | Lifetime                                        |
| ---------------- | ----------------------- | ----------------------------------------------- |
| `"session"`      | `{ sessionId: string }` | Application namespace in the selected store     |
| `"conversation"` | `{ conversationId }`    | Conversation, with the definition's fork policy |
| `"task"`         | `{ runId: string }`     | Live native run, until its terminal commit      |

`keyed: true` requires a non-empty string `key` in the address. Names, keys and text scope IDs must contain well-formed Unicode without NUL. A singleton definition rejects a key. Document identity consists of scope, owner ID, definition name, and key.

For a session to survive a restart, reopen the same persistent store and use the same `sessionId`. An in-memory store loses its documents when the process exits.

## Creation and mutation

`create(definition, address, seed?)` creates an absent document and rejects an existing live document. `open(definition, address)` returns a handle or `undefined`. `acquire(definition, address, seed?)` opens an existing document or creates it. Concurrent first acquisitions initialize one stored value. The seed or `initial` function runs only for the winning creation.

`read(handle)` returns a detached, schema-validated value. `write(handle, value)` replaces the value. `update(handle, updater)` passes a detached value to a synchronous updater and commits its result. Mutation of an input, a returned value, or an updater's retained object cannot change storage afterward. Values must be strict JSON.

`retire(handle)` ends that incarnation. The handle then rejects reads and writes. A later acquisition creates a new incarnation with a new initial value. `copy(sourceIdentity, targetIdentity)` copies the stored value, schema version, history mode, and fork policy without loading a definition. The target must be absent or retired.

## Save progress less often

Ordinary writes still commit immediately. Keep decisions, approvals, external effects and final answers on that path.

For replaceable progress, a single writer can open a local buffer for an existing conversation document. Its stored history must be `latest`, its fork policy must be `initial` and it must already have the current schema. The store must support transactions.

```ts
import { openDeferredDocument } from "@tome/agent/documents";

const progress = defineDocument({
	name: "page-progress",
	scope: "conversation",
	history: "latest",
	forkPolicy: "initial",
	schema: Type.Integer(),
	initial: () => 0,
});
const handle = await documents.acquire(progress, { conversationId });
const pages = await openDeferredDocument(store, handle, { withinMs: 1000 });
try {
	pages.write(1);
	pages.update((page) => page + 1);
	const view = await documents.readLive(handle);
	console.log(view.value, view.pending ? "Pending" : "Saved");
	await pages.flush();
} finally {
	await pages.close();
}
```

The writer’s `read()` and `subscribe(listener)` see the local value immediately. Listeners receive detached values in write order. If a listener makes another edit, the remaining subscribers see the first edit before the next. The subscription returns a function that stops it. To show the draft elsewhere, use `documents.readLive(handle)`. The result contains a detached `value` and a `pending` boolean. For a live interface, set `includePending: true` on [document watches](../packages/agent/docs/observation.md#show-unsaved-progress). Ordinary reads, default watches and other connections see only saved values. A transaction that uses the document can save the draft together with its own changes.

Use `onError` to observe a failed subscription callback or automatic flush. A throwing listener cannot prevent other listeners from seeing the edit. If a grouped save fails, each writer receives the error even if another reporter fails. The remaining drafts stay pending. Resolve the conflict and call `flush()` to retry. Explicit `flush()` and `close()` failures still reject their callers. [Failure and retry tests](../packages/agent/test/documents.test.ts)

Only one writer can publish pending progress for the same saved version on a store. A second writer must wait or reopen after a conflict. A new saved version, retirement or recreation hides an obsolete draft. A flush of an earlier edit leaves any newer edit pending.

### When progress becomes durable

Writers on the same document store share one timer. The first edit starts a deadline of one second by default. A shorter deadline can bring it forward. When it fires, all dirty writers in that store save in one transaction with one sequence. `withinMs: Infinity` sets no timer of its own. Another pending writer’s deadline can still include it. If a saved change supersedes a writer, its timer does not transfer to the replacement writer. Scheduling and storage latency can extend the window.

Inside `store.transaction`, reading or changing a specific current document through `tx.documents` includes its pending value as of the start of that transaction. An unrelated draft stays pending. Historical reads and scans do not pull drafts into a transaction. A rollback leaves the drafts available for retry. If a custom store reruns a transaction, writers acknowledge only the attempt that committed. In SQLite a skipped document write fails the transaction, so the writer still shows the draft as pending. If an edit arrives while the transaction runs, that edit stays pending. This behavior also applies when a built-in store joins a runtime transaction.

Use `await pages.flush()` for one writer. Call `await flushDeferredDocuments(store)` from `@tome/agent/documents` to drain the group, including edits created by already queued writes. Close writers before shutting down. The built-in memory, SQLite and PostgreSQL stores stop accepting deferred edits as soon as shutdown begins and drain accepted writes before closing. A custom store can call `await flushDeferredDocuments(store, { closing: true })` before releasing its resources. Open fresh writers on a new store after shutdown. If a timed batch fails, the store rolls it back and reports the error to each writer. Resolve any conflict before retrying the group. A crash before commit loses the pending edits.

To explicitly save progress together with another document, use `await pages.commitWith(tx => tx.documents.write(summary, result))`. The writer captures its value when you call `commitWith`, even if the document is already saved. Later edits stay pending. Use the supplied transaction for related writes and leave the buffered document to its writer. A failed transaction rolls back both changes and preserves pending edits. The next flush can retry transient failures. A changed sequence, a different saved value at that sequence or an expired handle rejects the write. Reopen and reconcile competing edits explicitly.

`close()` stops local writes and flushes pending work. Closing removes the live draft even if saving fails. Handle a rejection and retain the writer’s last value if you need to reconcile it. Timer failures go to `onError`, which defaults to the error console. A crash loses pending changes. The [forced termination test](../packages/agent/test/document-recovery.test.ts) reopens SQLite and checks an immediate write and a flushed checkpoint.

## Atomic application changes

All three stores provide `transaction`. Its callback receives a bound `store`, a `documents` API, a shared `sequence`, and an opaque native engine `scope`. SQLite also supplies the existing `sql` executor.

```ts
await store.transaction(async ({ store: tx, documents }) => {
	const conversation = await tx.createConversation();
	const note = await documents.acquire(Note, {
		conversationId: conversation.id,
		key: "summary",
	});
	await documents.write(note, { text: "Accepted." });
	await tx.appendEntries(conversation.id, [{ kind: "notice", data: "accepted" }]);
});
await store.close();
```

The operations share one commit sequence. A thrown error rolls back document values, conversations, entries, state, submissions, and counters. Memory transactions stage detached state and serialize concurrent writes. A native task lifecycle change during a memory transaction rejects that transaction so the caller can retry against the new task state.

Bound handles expire when the callback settles. A callback uses only its supplied handles. Nested transactions are rejected. Copies that need the same source snapshot and target commit use the callback's `documents.copy`.

## History and schema versions

The default `history: "rewindable"` permits `readAt(handle, sequence)`. `history: "latest"` omits that operation from the typed contract. `snapshot(handle)` and `readAt` expose physical stored data, with its schema version, incarnation, and sequence. Historical values remain JSON rather than pretending to have the latest schema.

Run this after the [first example](#definitions-and-addresses), while its store is still open. Check the saved value against the original schema before adding the new field.

```ts
import { Check } from "typebox/value";

const NoteV2 = defineDocument({
	name: "note",
	scope: "conversation",
	keyed: true,
	version: 2,
	schema: Type.Object({ text: Type.String(), reviewed: Type.Boolean() }),
	initial: () => ({ text: "", reviewed: false }),
	migrate(value, fromVersion) {
		if (fromVersion !== 1 || !Check(Note.schema, value)) throw new Error("Expected a version 1 note.");
		return { text: value.text, reviewed: false };
	},
});
const migrated = await documents.acquire(NoteV2, { conversationId, key: "summary" });
console.log(await documents.read(migrated)); // { text: "Updated.", reviewed: false }
```

Opening or acquiring an older document validates the migration and returns a handle for the current definition. `read` exposes the migrated value. These operations do not store the migration. The first user write appends the current schema version and value. `snapshot` and historical reads preserve the older stored version until that write. A failed migration leaves storage unchanged.

Opening a document with a definition older than its stored version fails. For a rewindable document, a version 1 handle can still use `readAt` to read a version 1 snapshot after a version 2 write. It cannot read a version 2 snapshot or retire the upgraded document. [Schema version tests](../packages/agent/test/document-boundaries.test.ts)

Migration functions are pure. Reads can call them again until the first write stores the migrated version.

Rewindable documents keep full JSON snapshots. For a `latest` document, the memory, SQLite and PostgreSQL stores replace earlier progress in the same incarnation when the new value commits. Pending edits and failed writes leave the last saved value available. Reusing a retired document’s name for progress preserves the retired document’s rewindable history.

## Conversation forks

`forkConversation` copies conversation documents inside its existing transaction. `forkPolicy: "asOf"` uses the value at the selected entry's sequence. `"current"` copies the current value. `"initial"` leaves the document absent in the new conversation until acquisition. These policies apply to every key in a document family. Forks preserve stored schema versions and keep branches independent. A retired value in a child still hides the same key on its parent. A fork at an earlier entry can recover that key’s value before retirement.

A rewindable conversation document defaults to `"asOf"`. A latest-only conversation document defaults to `"initial"` and also accepts `"current"`. Session and task documents only accept `"initial"` because a conversation fork does not copy those scopes. The type checker and `defineDocument` both reject unsupported combinations. Changing a definition does not rewrite stored snapshots.

## Native task ownership

`createRuntime` registers the document lifecycle when it constructs the default memory engine with a native memory store. An externally supplied engine requires explicit registration before work starts:

```ts
import { documentLifecycle, SqliteConversationStore } from "@tome/agent";
import { SqliteDurableEngine } from "@tome/engine-sqlite";

const store = await SqliteConversationStore.open(db);
const engine = await SqliteDurableEngine.open(db, {
	terminalParticipants: [documentLifecycle(store)],
});
```

`InProcessEngine` accepts the same `terminalParticipants` option with a native memory store. For PostgreSQL, pass the same `PostgresDatabase` object to the store and engine on each worker. Register `documentLifecycle(store)` on every worker and client that can admit, finish or requeue a task. See [PostgreSQL setup](../packages/engine-postgres/README.md#share-application-writes). SQLite registration requires the same database connection object, including tome observation wrappers of that connection. Equal filenames or identical table prefixes do not establish atomicity.

Run admission creates a live task scope in the same transaction as the run. Task document acquisition and mutation verify that scope inside their data transaction. Missing or terminal owners reject access. Completion, failure, cancellation, and reclaim failure retire task documents with the run's terminal transition. A parent under supervised draining keeps its documents until its owned work has settled.

Delayed activity code cannot recreate task documents after terminal retirement. Explicit operator requeue reopens ownership, leaves the old documents retired, and gives the next acquisition a new incarnation. Old handles remain expired.

Custom engines need an equivalent native transaction participant to promise atomic task retirement. Remote completion followed by a separate local document update has a different visibility boundary.

## Committed readers

`ConversationReadStore.documents` exposes `snapshot(identity, options?)` and `scan(query?)` without mutation methods. Stored snapshots include `identity`, `incarnation`, `version`, `sequence`, `retired`, `history`, `forkPolicy`, and `value`. The native `readTransaction` supplies a coherent conversation and document snapshot. Observers use these records to distinguish updates, retirement, and replacement incarnations.

For a bounded read, the built-in stores provide `scanPage({ scope, name, limit, after? })`. Use a positive safe integer for `limit` and omit `after` on the first page to include the empty key. Continue with the last key returned. Pages use Unicode code point order and exclude retired records. Read all pages in one `readTransaction` when they must describe the same revision. Custom stores can omit `scanPage` and continue to serve complete collections with `scan`.

A reader can also implement `selectPage` to return live rows matching an optional set of keys and the intersection of named field filters. Values within one filter are alternatives. For a sorted page, the cursor includes the last field value and row key. The key always breaks ties in ascending order. A return value of `undefined` asks the caller to evaluate the selection with the portable reader. An empty array means the reader evaluated the selection and found no rows. The [typed table API](../packages/tables/README.md#read-a-live-page-across-tables) handles this distinction.

The runnable [scoped documents example](../examples/scoped-documents.ts) uses the public runtime and document APIs without a model request.
