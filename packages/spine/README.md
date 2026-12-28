# `@tome/spine`

Use spine for shared state, storage adapters, plugin services and client connections. A service can use these pieces without a model, an agent or an execution engine. The application owns authentication, routes, access policy, database schema and rendering.

In the checkout, run `npm run build`. For another application [install the spine and telemetry tarballs](../../docs/install.md#use-packages-in-another-application) together. npm also installs TypeBox and `get-east-asian-width`. Import only the entry points your process needs.

For an application with an editor, a read-only client, and a background worker, follow [Build an application with live data](docs/live-application.md). Run [`node examples/live-application.ts`](../../examples/live-application.ts) to see one submitted job and a live result.

## Start a service

After building the repository, run `node examples/plugin-application.ts`. It sends real HTTP requests to a temporary local application. The same example runs with the packed spine library and its dependencies.

```ts
import { definePlugin, PluginHost } from "@tome/spine";

const catalog = definePlugin<void, string>({
	name: "catalog",
	version: "1",
	start: () => ({ handle: (request) => request === "list" }),
});
const host = new PluginHost([catalog]);
await host.start();
try {
	console.log(await host.handle("list")); // true
} finally {
	await host.close();
}
```

The host infers shared startup settings, requests and resource transactions. A service that needs a team as well as an organization makes both fields required, regardless of registration order. For unrelated settings, supply a combined type explicitly, such as `new PluginHost<Settings & Billing, Request>(plugins)`.

Use a request type that carries the authenticated caller and a way to reply. Authenticate before calling `handle`. The first handler to return `true` claims the request. A host with no matching handler returns `false`.

## Choose an entry point

| Import under `@tome/spine`                           | Responsibility                                                                              |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `/objects`                                           | Define, authorize, observe, forward, and revoke live objects.                               |
| `/jobs`                                              | Persist application work, progress, queued input, and results in SQLite.                    |
| `/plugins/node`                                      | Watch local modules, build offered files and publish or restore reviewed revisions.         |
| `/http/fetch`                                        | Dispatch authenticated Web Requests to the same services in workers and Node.               |
| `/web`                                               | Read page data, choose language and color settings, and reconnect browser views.            |
| `/context`                                           | Pass cancellation, tracing and request values.                                              |
| `/json`                                              | Parse finite JSON, validate values and make defensive copies.                               |
| `/observer`, `/watch`                                | Notify listeners and manage asynchronous watches.                                           |
| `/state`                                             | Share immutable values, track revisions, and derive views from other stores.                |
| `/platform`                                          | Schedule timers and run cancellation cleanup or host-specific async scopes.                 |
| `/files`                                             | Read a stable local file and follow edits or directory replacements in Node.                |
| `/output`                                            | Bound output, stream text and measure progress.                                             |
| `/sqlite`                                            | Use migrations, versioned documents, observed transactions, change feeds and mirrors.       |
| `/sqlite/node`, `/sqlite/cloudflare`, `/sqlite/expo` | Select an adapter for Node, Durable Objects or [Expo](../../docs/mobile.md).                |
| `/sqlite/jsonl/node`                                 | Open a [single-writer JSONL journal](docs/sqlite-jsonl.md) on Node.                         |
| `/schema`                                            | Check values at runtime, apply field defaults and normalize input.                          |
| `/resources`                                         | Share read and change contracts between a host and a client.                                |
| `/compression`                                       | Precompress public assets in Node and honor browser encoding preferences.                   |
| `/http`                                              | Serve pages, objects, and bounded JSON requests on Node.                                    |
| `/auth/node`                                         | Validate host requests, pair devices and redeem one-use invitations.                        |
| `/backup/node`                                       | Publish encrypted, incremental file revisions and restore a new directory.                  |
| `/references`                                        | Read or change one authorized live object over an existing connection.                      |
| `/messages`                                          | Select a locale and format typed messages and plurals.                                      |
| `/diagnostics/node`                                  | Record optional local events with time and count limits in a dedicated SQLite file.         |
| `/plugins`                                           | Define a plugin, select overrides by name and check dependencies.                           |
| `/host`                                              | Start services, replace live handlers, drain pending work and persist revisions.            |
| `/protocol`                                          | Check event payloads and share schemas for module actions and revision history.             |
| `/client`                                            | Send JSON requests, check responses and reconnect a browser socket.                         |
| `/delta`                                             | Compute and apply structural changes to JSON values.                                        |
| `/live`                                              | Share an authorized resource over a transport and refresh its mounted view.                 |
| `/offline`                                           | Save conditional edits locally and detect conflicts on reconnect.                           |
| `/react`                                             | Bind resources and registries to the React instance in your application.                    |
| `/terminal`                                          | Compose layouts, keyboard controls and interactive Node terminal views.                     |
| `/sync`                                              | Broadcast current events to authenticated peers and local observers.                        |
| `/permissions`                                       | Validate resource grants and limit edits to actions the service still allows.               |
| `/calls`                                             | Correlate replies and cancellation across a trusted, ordered channel.                       |
| `/workers`                                           | Launch sessions on demand, retire idle workers and stage module changes.                    |
| `/testing`                                           | Use `createHostFixture` for an ephemeral loopback listener and a disposable data directory. |

## Authenticate an application

Use `RequestCredentials` from `@tome/spine/auth/node` for a host token. Configure request header, cookie or protocol names and expected origins. Check the request host, origin and fetch metadata before accepting a credential. The application chooses who may perform each action.

For browser sign-in, `SignInAttempts` creates a random `state` for each pending account. Pass it to the authorization request in `start(id, prepare)`. Use `redeem(state, exchange)` once, then persist the resulting grant. Starting another sign-in for that account or calling `cancel(id)` invalidates an older attempt, even during exchange. Both callbacks receive an `AbortSignal` as the second argument. Pass it to discovery and token requests so cancellation also stops the network call. Unused attempts expire after ten minutes or on host restart. Call `close()` to cancel outstanding attempts and stop accepting new ones. [Browser sign-in example](../../examples/mcp-sign-in.ts)

Create a `PairingCodes` instance with a SQLite database and a table name. Run `initialize()` once. Deliver the code from `issue()` to the owner. `redeem()` consumes a valid code and runs your device-registration callback in the same transaction. Keep the returned expiry for cancellation. A late cancellation must refer to the same code. For guests, `issueInvitation` creates a token and hash. Store the hash with the member and scope. `redeemInvitation` exchanges it for a session on first use. See the [access tests](test/access.test.ts).

Use `resourceGrants` from `@tome/spine/permissions` for stored grants. Check the current member, resource and action before every operation. The app still owns roles, expiry and revocation.

## Serve a browser application

For Node, use `listenHttp` and `closeHttp` from `@tome/spine/http`. Bind to loopback for a local app. Pass upgrade connections and a shutdown deadline to `closeHttp` if the server accepts WebSockets.

- Serve the entry page with `serveWebPage(res, { directory, startup, policy }, url)` after authentication. Use a trusted build directory. Put content hashes in filenames under `assets/` because clients can cache those files for a year.
- Put public JSON in `startup`. Keep tokens and secrets out of the payload. The entry page needs a closing head tag. Only trusted markup belongs in `head`.
- On the client, import `readPageData`, `preferredLanguage`, `watchColorScheme`, and `webObjects` from `@tome/spine/web`. Validate startup data with a schema. Stop the color listener and close the client on sign-out.

For Web Requests, call `createFetchHandler({ authenticate, handle })` from `@tome/spine/http/fetch`. Return the verified principal or `undefined` from `authenticate`. Call `respond(response)` once for a handled route. The dispatcher cancels unused response streams when the handler fails, sends a second reply or loses the caller before delivery. Return `false` for an unknown path. To reuse that handler on Node, pass `fetchListener(origin, handler)` to the server. Set the expected origin in configuration. The adapter checks the Host header against it. After replying, it releases unused request bodies and drains the remaining input so an early rejection can reuse the connection. A reply can stream the request body until it finishes.

## Serve compressed assets

Use `compressAsset(bytes)` from `@tome/spine/compression` during a build. Store its `br` and `gzip` buffers next to the original file. On requests for a public asset, call `assetEncoding(acceptEncoding, available)` with the header and a callback that checks which copies exist. It returns `"br"`, `"gzip"`, `"identity"` for the original, or `undefined` when the client rejected every available copy.

Send `Vary: Accept-Encoding` for every variant. Set `Content-Encoding` only for a compressed file and use its byte length. Return HTTP 406 when no representation is acceptable. Keep session credentials, private replies and dynamic pages outside that cache.

## Save an incremental backup

Import `writeReplica`, `readReplica`, `listReplicaRevisions`, `verifyReplica`, `restoreReplica` and `pruneReplicas` from `@tome/spine/backup/node`. Give each writer an existing private directory on a filesystem with atomic directory rename. Keep a random key of at least 32 bytes separately.

1. Read the latest revision with `readReplica({ directory, key })`. An empty folder returns `undefined`. To offer older revisions, call `listReplicaRevisions(directory)`. Treat the returned numbers as candidates until their data passes verification.
2. Call `writeReplica` with the same location, a stable `writer` identifier, an `origin`, `after` set to the previous revision or zero, and an iterable of `{ source, path }` entries. Supply a stable database snapshot. Directories identify empty folders or parents. Enumerate each child separately.
3. New blocks are encrypted. A revision can link verified blocks from its predecessor. For identical input, the writer verifies the saved revision and checks that it is still the newest before reusing it. Keep the returned revision for your next write and use `pruneReplicas({ directory, key, writer, keep })` to retain completed revisions. Before removing any revision, pruning verifies the newest manifest, writer and data blocks. It also checks the writer, manifest and filenames of every revision marked for removal. If any check fails, older revisions stay on disk.
4. Call `verifyReplica({ directory, key, revision, signal })` to authenticate the index and read every distinct encrypted block without writing restored files. Both `revision` and `signal` are optional. This checks stored bytes. The application still needs to verify its database and external files.
5. Stop the source writer. Call `restoreReplica({ directory, key, target, revision })` with a new target. Omit `revision` for the newest snapshot. An optional `signal` cancels the transfer. Cancellation or a failed verification removes the partial target. A `filter(path, directory)` can select specific entries to inspect. Each path is relative to the target and the second argument is true for directories. Skipped file blocks remain unchecked. The result includes a `manifestId` for the authenticated index. When a user reviews a subset first, pass that value back as `expectedManifest` on the full restore. A different index stops the operation before it creates the target. Your app must validate its restored state, rebind paths and review permissions before resuming jobs.

A stopped write or interrupted cleanup can leave a hidden `.writing-` or `.retired-` directory. Recovery ignores both. The [interruption check](../../test/reliability/replica-interruption.mjs) kills a writer in a temporary workspace and verifies recovery before and after a retry.

Run [`node examples/incremental-backup.ts`](../../examples/incremental-backup.ts) from the checkout. See the [failure and recovery tests](test/replica.test.ts). The [workspace guide](../../apps/workspace/docs/recovery.md) covers automatic scheduling and recovery of the desktop app.

## Watch files for a local view

Use `@tome/spine/files` for local files the caller has already authorized. Pass `readStableFile(path, limitMiB, expectedRevision?)` a canonical absolute path and a nonnegative whole number of MiB. The read checks the size and the identity of the file at that path. It rejects additional links and detects a change of revision during the read. An existing revision can be obtained with `fileRevision(await lstat(path, { bigint: true }))` using `node:fs/promises`. Treat the revision as a change detector. Check access on every read.

```ts
import { watchFiles } from "@tome/spine/files";

const files = watchFiles(projectRoot, { onChange: refresh, onError: showError });
files.track("index.html");
files.track("assets/main.css");
```

Edits to the same page share directory watches. Once a subdirectory has its own watch, changing an unrelated sibling file there does not refresh the page. Renaming a watched directory still triggers a refresh. A missing subdirectory can appear later. The first relevant event starts a short batching window, so a continuous stream of writes still produces updates. Call `files.clear()` before tracking the next page and `files.close()` on disconnect. The default limits are 100 watched folders, 1,000 distinct path components across them and 120 ms per batch. Adjust `maxDirectories`, `maxPaths` and `delayMs` when creating the watcher. An error callback lets the view offer a manual refresh if a watch fails or reaches its limit. Capture `const { signal } = files` before an asynchronous read. Call `signal.throwIfAborted()` before presenting its result. `files.clear()` starts a new view and cancels the previous signal. `files.close()` also cancels the signal and stops tracking permanently. File system notifications can arrive more than once or be lost. Read the current file before using it.

## Save a document

Use `applySqliteMigrations` to apply pending versions in one transaction. Versions start at 1 and must be contiguous. The migration checks the stored version before applying changes and reads it back after each update. If a trigger suppresses or changes the version, the entire batch rolls back. Keep transaction control statements out of migration SQL.

To keep a bounded revision history per record, use `defineHistory(table, valueSchema, { retain })` from `@tome/spine/sqlite`. Install `history.schema` in a migration. Use a separate table name for each history. The migration sets the retention trigger. Pass a transaction to `append` or `restore` and supply the last revision you read. Use `0` for the first write. A stale value raises `DocumentConflict`. Restoring a retained value adds a new revision. A missing or expired source revision raises `RevisionUnavailable`. Call `list` with `before` and `limit` for older entries.

Run [the document example](../../examples/documents.ts) with `node examples/documents.ts`. Open one observed SQLite database and call `openDocuments(db, scope, schema)` from `@tome/spine/sqlite`. A file path gives persistence across restarts. The example uses an in-memory database.

1. Read a key with `docs.read(key)`. A new key has `present: false` and revision zero. A stored JSON null has `present: true` when the schema permits null.
2. Call `docs.commit([{ kind: "set", key, expected: revision, value }])` with the revision you read. Each key can appear once. A mismatch throws `DocumentConflict` and rolls back the whole batch. Reread the conflicting key before asking the user to merge or retry.
3. Use `{ kind: "delete", key, expected: revision }` to remove a value. Deletion keeps a revision so an earlier writer cannot silently recreate the key. To observe updates from another writer, pass `docs.source(key)` to `openState`.

The scope separates keys. Use nonblank Unicode text without NUL for keys and scopes. The app must authorize callers before they receive a handle. Keep the same schema within a scope. The collection uses its own `tome_spine_documents` table and checks saved values on read. For custom SQL or a permission check that must share a transaction with a change, use a resource.

## Serve a resource

Define one contract with TypeBox schemas for `view`, `change` and `result`. Use `additionalProperties: false` on input objects to reject unknown fields. Otherwise the default object normalization drops undeclared fields. The [resource test](test/resources.test.ts) runs both local and HTTP clients against a real database.

- In an authenticated handler, bind `sqliteResource(contract, db, handlers)` to the current caller. The host invokes `authorize(sql, action)` inside every read or change transaction. Check the current grants there. Throw to deny. Use the supplied executor in `read` and `change`. An invalid result rolls back the write.
- Serve one route with `serveResource(request, resource, byteLimit)` from `@tome/spine/http`. Your server maps `HttpError` to the status code and hides internal failures. Use `remoteResource(contract, client, path)` from `@tome/spine/resources` with your authenticated client. Both forms expose `read()` and `change(input)`. A lost response leaves the outcome uncertain. Read back before retrying.
- Create a view once per caller and resource with `createResourceView(() => resource.read(), options)` from `@tome/spine/client`. Supply `subscribe` for invalidation events or `pollIntervalMs` for polling. Call `await view.refresh()` after a local change. The first listener starts reading. Additional listeners share the read. Unsubscribing the last listener stops polling, releases the subscription and clears the current data.

A terminal can subscribe directly. For React, [bind the view](#connect-a-live-view). A snapshot has status `loading`, `ready` with an immutable value, or `unavailable` after a failed read. A failed read clears the previous value even if another refresh is pending. The next refresh can recover. Drop the view on sign-out. See [Notes](../../apps/workspace/plugins/notes/web/notes.tsx) for the owner and guest clients.

## Connect a live view

Use `@tome/spine/live` when your host can read the current value on each request. Use a [change feed](#resume-a-remote-view) when you need a persistent cursor across restarts.

1. Create one `createLivePublisher()` per host or database. Pass `{ publisher, scope }` as the fourth argument to `serveResource`. Choose a scope that identifies the caller, resource and projection. The server authorizes each read before it looks up a base.
2. Create `httpLiveTransport(requestJson, path)` with an authenticated request function. Pass it to `openLiveResource(contract, transport, { pollIntervalMs: 5000 })`. A custom transport implements `read(after, signal)` and `change(input)`. A mounted view refreshes after a change, including a failed call.
3. Subscribe to the view. In a React application, bind the hooks once at module scope.

```ts
import { useSyncExternalStore } from "react";
import { bindReact } from "@tome/spine/react";

export const { useResource, useRegistry } = bindReact(useSyncExternalStore);
```

Call `useResource(view)` inside a component. Use `useRegistry(registry)` for a registry with `subscribe` and a stable `snapshot()`. Keep each instance stable between renders. The [Notes component](../../apps/workspace/plugins/notes/web/notes.tsx) shares one view between listeners.

A plain GET returns the resource. `?live=` asks for a snapshot. `?live=TOKEN` asks for changes from a previously returned token. The host sends a snapshot when the base is missing, belongs to another scope or would require a large patch. The default cache holds at most 32 bases and 4 MiB of serialized values. Call `publisher.clear(scope)` to evict one scope. The host checks access even when nothing changed. An empty patch keeps the existing snapshot and skips a render. A token grants no access.

For other protocols, import `diffJson` and `applyDelta` from `@tome/spine/delta`. Apply edits only to the matching base. A batch uses object keys, numeric array indexes and array splices. The original value stays intact if validation fails.

To transfer only the changed part of a long string, call `diffJson(before, after, { text: true })` when the reader supports text edits. The edit `["splice", ["note"], 4, 2, "new"]` replaces two UTF-16 code units at offset four in `note`. A string inserts text and an array inserts array elements. The types must match the target. HTTP clients using `httpLiveTransport` advertise support with `textEdits=1` when they send a base token. Live references also request this format. Readers that omit the option continue to get whole strings.

Use `mergeJson(base, proposed, stored)` from `@tome/spine/delta` to combine independent edits to object fields. The result is a detached JSON value. Treat `undefined` as a conflict. Arrays count as a single field. For idempotent assignments, `{ overlap: "coalesce" }` accepts two edits that produce the same value. Keep the default for actions such as incrementing a counter, where two identical results could represent two separate actions.

## Save a draft offline

Use `openOutbox(schema, scope, storage)` from `@tome/spine/offline` with a private storage scope per user and resource. The store uses the synchronous `Storage` interface. It saves the original and edited values in plain JSON. Use it only for data the user agrees to keep on the device.

1. Call `stage(key, { value, revision, audience }, editedValue)`. Use the original value and the host's audience identifier. Keep the returned ID to discard the draft later.
2. Call `flush({ read, write })` on reconnect. Read the current authorized value, revision and audience for each key. In `write(key, revision, value, audience)`, check both the revision and audience in the transaction that commits the change.
3. Inspect `pending()` after a failed request. A later flush can recognize an applied edit. If a write might have succeeded and the revision advanced, review the uncertain edit. Resolve it against the current version or call `discard(id)`.

A successful write clears only the draft version it sent. If you stage a draft during a flush, call `flush` again. The second call waits for the first to succeed, then reads the queue again. If the first call fails, both reject and the pending drafts remain available for review.

Edits to different object fields can merge. Conflicting changes to the same field, including an array, need review. An audience change or a server revision older than the draft’s base also requires review. Use this queue for data edits only. Never queue commands, tool approvals or external actions. See the [two-writer test](test/outbox.test.ts).

## Share a live object across processes

Use [`@tome/spine/objects`](docs/live-application.md#connect-a-second-process) to give authenticated clients a validated view and a set of named operations. Use `connectObjects` and `serveObjects` for the connection. A host can change the service while the reader stays mounted.

### Manage individual references

Use `createReferenceHost(contract)` from `@tome/spine/references` once per authenticated channel. Call `publish(resolve)` to send a temporary key to that peer. The resolver checks current access and returns a typed resource or `undefined`. Revocation blocks new requests and discards pending replies. Revocation, expiry and disconnection end the wait even when the target stalls. The caller loses access to both late results and error details. A change already accepted by the target can still complete.

Call `connectReference(contract, key, client, { signal })` on the peer to observe the resource and submit changes. Supply a disconnect signal and call `await reference.release()` when done. Repeated releases share one acknowledgement. A disconnect ends the wait for that reply or for a refresh after a change. Close the host on disconnect. Each host defaults to 128 references with five-minute lifetimes. The [terminal example](../../examples/terminal-notes.ts) sends a key over process IPC.

To pass a reference through a second host, give that host a **dedicated** key. Call `peer.forward(client, key, { signal, allow })` on the host for the downstream connection. Send the returned key only to that peer. The host checks `allow("read")` or `allow("change")` before acting and before replying. Each hop owns its own base tokens. A forwarded read can send text edits over both links. The host keeps the two links’ revisions within the same cache budget. If it cannot apply an update, that read fails with `Reference unavailable.` and the host drops its cached base. The next read requests a fresh snapshot. Aborting the signal, revoking the key, closing the host or reaching the deadline cancels pending calls and requests release upstream. Use `onReleaseError` to observe a failed release. The owner also expires its own handle. A write that already started may still complete.

## Translate messages

For a short label, use `createLabels` from `@tome/spine/messages`. The label itself is the fallback. The returned function requires the named values in the label, formats numbers for the chosen locale and returns plain text. Use stable identifiers for stored settings and API calls.

```ts
import { createLabels } from "@tome/spine/messages";

const label = createLabels("fr-CA", { "Open {file}": "Ouvrir {file}" });
label("Open {file}", { file: "notes.md" }); // Ouvrir notes.md
```

Keep the same placeholder names in each translation. If the names differ, construction fails before the first render.

`createTranslator` from `@tome/spine/messages` takes a base language, a message catalog, optional translations and the user's preferred locales. Call `text(key, values)` for substitutions or plurals. Missing translations use a matching language or the base message. See [catalog examples](test/messages.test.ts).

## Run a terminal interface

Use `bindTerminal(source, render, submit)` for a store with `getSnapshot` and `subscribe`. The renderer receives the snapshot and terminal dimensions. The launcher coalesces updates while a previous read runs. Use the `theme` option for terminal colors.

Set `multiline: true` on a terminal application to keep pasted line breaks. Press Ctrl+O for a new line, Ctrl+W to erase a word, Ctrl+Z to undo, and Ctrl+Y to redo. Enter submits. Extensions can read `load("size")` and `load("view")` in the renderer. The trusted launcher decides which actions can run.

On Node, import `launchTerminal` from `@tome/spine/terminal`. Pass an application with `read(signal, size)` and `submit(line, signal)`. Return `{ title, lines, status }` from `read`, with an optional `picker`. Honor the abort signal when reading data. A resize can supersede a pending read. The launcher polls once a second by default. It accepts `intervalMs` and an abort `signal` in the second argument. To embed a terminal, supply interactive `input` and `output` streams in the same options. Closing either stream ends the view. The launcher restores terminal input on exit and restores the previous screen while the output is writable. See the [workspace implementation](../../apps/workspace/plugins/chat/server/terminal.ts).

Run [`node examples/terminal-dashboard.ts`](../../examples/terminal-dashboard.ts) in an interactive terminal. Filter by task, use the arrow keys, press Enter and review the confirmation. The example also runs without a terminal and checks rendered frames.

A `TerminalBlock` is a function from a cell width to lines. Build it once and supply the available width when rendering. Reserve the last cell so terminals that wrap at the right edge keep the prompt on its own line.

```ts
import { terminalBox, terminalProgress, terminalStack, terminalText } from "@tome/spine/terminal";

const status = terminalBox(
	"Build",
	terminalStack(terminalText("Two of three checks finished"), terminalProgress(2 / 3)),
);
console.log(status(36).join("\n"));
```

- Use `terminalColumns` to arrange blocks side by side and stack them when the view narrows. `terminalTable` aligns columns and `terminalTabs` renders the selected label. `terminalProgress` accepts a fraction between 0 and 1.
- Measure, clip and wrap text with `terminalWidth`, `clipTerminal` and `wrapTerminal`. These helpers use display cells, preserve grapheme clusters and strip terminal controls. Ambiguous-width characters count as one cell.
- Give a `TerminalPicker` a list of `{id, label, hint?}` choices, an `empty` message and `choose(id, signal)`. Use unique, stable IDs. Typing filters by label, hint or ID. ↑ and ↓ move, Enter selects and Esc passes `null`. `terminalConfirm` starts on cancel and disables filtering.
- `renderTerminal` formats a screen for a known size without opening a terminal. The [terminal API](../../docs/api/spine/terminal.md) lists the public types and options.

To render an extension, run [`node examples/terminal-notes.ts`](../../examples/terminal-notes.ts) in a terminal. Type a note, then `/quit`. The host owns input and resource access. `launchTerminalExtension` passes a bounded JSON view to the supplied sandbox. The example supplies `CodemodeSandbox` from `@tome/codemode` with no tools. Each changed view gets a 1.5 second deadline and a 16 MiB memory limit. The renderer returns a title, lines and status. The launcher captures the approved actions when it starts. Restart the extension to change those actions. A custom sandbox must enforce its own limits.

## Run a worker

For exclusive ownership of a private data directory, call `tryProcessLock(absolutePath)` from `@tome/spine/sqlite/node`. Choose a dedicated lock file. An active writer returns `undefined`. A filesystem error throws. Keep the handle until shutdown, then call `release()`. Never unlink a live lock. Use `processLockHeld(path)` only to report status. Another process can acquire the lock immediately after that check.

- For a job that needs one saved request and result, use [`openJobs`](docs/live-application.md#commit-the-request-and-its-result). A worker can accept input and publish progress. A lost lease requires an explicit retry.
- For a workflow with durable waits or per-step recovery, choose a [workflow engine](../../docs/engines.md).
- For live session processes, use `SessionPool` from `@tome/spine/workers`. Call `inspect(signal)` for capacity, queue state, and active worker details. The optional worker inspector returns the process ID, resident and heap bytes, CPU time, and uptime. A timeout omits the sample and preserves the worker row.

## Connect a worker

Use [`createCallClient` and `createCallHandler`](src/transport/calls.ts) on opposite ends of one trusted, ordered connection. The [message channel test](test/calls.test.ts) shows two simultaneous requests returning in a different order.

1. Create a new pair for each connection. Attach their `receive` methods to the appropriate message listeners. Each `send` function must enqueue a frame, throw or return a promise that rejects on failure. Close both ends on disconnect. A failed request send rejects that caller. A failed cancellation closes the client.
2. Pass the request and an optional abort signal to `client.call`. Treat the reply as unknown until checked. Authenticate the peer and check permissions for each operation in the application. Use separate handlers per peer. Keep raw call frames on the trusted side of the service.
3. The host starts each sequence number at most once on that connection. Cancellation rejects the caller immediately, signals the handler and discards late replies. An operation may have already changed an external system. Use a persistent idempotency key when retrying across connections.

For interim updates use the same progress type on both ends, for example `createCallClient<Job, string>` and `createCallHandler<Job, string>`. A handler receives `(request, signal, report)`. Pass a listener as the third argument to `client.call` to display those updates. Only the final reply settles the call. Progress is optional and stops at cancellation or completion.

The client sends up to 64 calls concurrently and queues up to 256 more in order. Cancelling a queued call sends no frame. Extra calls fail immediately. Set `maxInFlight` on both ends and `maxQueued` on the client (`0` disables queuing). The host counts cancelled work until it settles and rejects excess requests without invoking the handler. A caller must handle a busy response even after cancellation.

## Record local diagnostics

Import `SqliteRecorder` from `@tome/spine/diagnostics/node`. Choose a private, dedicated file and one writer. Provide a parser for the small event shape you permit, including an integer `at` in Unix milliseconds. Remove sensitive fields before recording. New recorders are disabled and create no file until enabled. The setting survives reopen.

Capture `recorder.epoch` when work starts and pass it to `record(epoch, event)` on completion. Clearing or disabling the recorder discards queued and saved events and invalidates older epochs. The defaults retain up to 1,000 events for 24 hours, with the latest 50 in `snapshot()`. Use `maxEntries`, `maxAgeMs` and `reportSize` to change those limits. Call `close()` on shutdown. A full queue, an invalid event or an interrupted process can lose samples. Keep recovery data in the execution store.

Use `history()` for the complete retained window in reverse insertion order. `snapshot()` returns the current settings and the configured shorter display window. Delete sensitive fields before calling `record`.

## Add an agent or a client

A plugin can contribute an `agent` object. The host gives that contribution the plugin name. Supply your contribution type to `definePlugin` when you want the compiler to check its fields. With a tome agent, pass `host.extensions()` to `createRegistry` from `@tome/agent`. A tool-only service can use the agent registry directly. The application chooses its execution engine separately when it creates the runtime.

Browser code imports `/client` and `/protocol` directly. Give `createClient` an origin when calling from Node. Use an absolute path such as `/status` for each request. The client rejects other origins and redirects. For an unsuccessful HTTP response, both request methods throw a `ResponseError` from `@tome/spine/client` with the numeric `status`. A network or decoding error has no HTTP status. A 401 invokes the application's `unauthorized` callback. The caller decides whether to retry. Return the disposer from `connectSocket` to the owner of the connection and call it when the view closes. An asynchronous factory can return a socket that has already opened. If it has already closed or fails to open within 25 seconds, the client schedules another attempt. The deadline starts when the factory returns a socket. Bound any credential lookup in the factory separately. Fetch current state on reconnect.

For sequenced connections pair `EventHub.add(socket, { sequenced: true })` with `createEventSubscription`. Each socket starts at sequence 1. On open or a gap, refresh the authorized view. The hub closes overloaded sockets so the client can reconnect. It pings every 25 seconds. Sockets that support `once("pong", listener)` must reply by the next ping or the hub disconnects them. A sequence number belongs to one connection. Keep database cursors separate.

For live objects, use `hub.monitor(socket, { heartbeat: true })` instead of subscribing that socket to the event stream. Pair it with `webObjects(open, { heartbeat: true })`. For events, pass `heartbeat: true` to `hub.add` and as the third argument `{ heartbeat: true }` to `connectSocket`. These opt-in connections use a reserved `{"heartbeat":1}` message. The hub sends it after each pong, or after each successful ping when the adapter has no pong subscription. After the first heartbeat, the browser replaces a silent connection after 50 seconds, without waiting for a close response. Reconnect always reopens views with fresh credentials. It never retries writes.

## Watch trusted local modules

Use `loadModule(path, read)` for one import. Use `watchModules` during development to load entry files and follow changes to relative ESM imports. These functions **execute the files with the permissions of your Node process**. For a file from someone else, [inspect and approve the revision](docs/live-application.md#replace-a-plugin) first.

For example, create a trusted `title.mjs` beside your script containing `export default "Inbox"`. Run this code in a Node application that already stays open, such as a server.

```ts
import { watchModules } from "@tome/spine/plugins/node";
import { fileURLToPath } from "node:url";

const title = await watchModules({
	paths: [fileURLToPath(new URL("./title.mjs", import.meta.url))],
	read(path, exports) {
		if (typeof exports.default !== "string") throw new TypeError(path);
		return exports.default;
	},
	apply([value]) {
		console.log(value);
	},
	onError: console.error,
});
```

A failed initial load rejects. After startup, an import or validation error skips `apply` and the watcher continues to follow repairs. Keep the last working service until `apply` can publish the new set together. Check its second argument, an `AbortSignal`, before committing an asynchronous update. Closing a watcher cannot undo side effects in module code.

The watcher compares file identity, size and timestamps after a burst of events. Duplicate notifications for the same revision leave the service running. Call `await title.reload()` to refresh by hand even if those values are unchanged. Overlapping requests share a single follow-up pass through `coalesceReload` from `@tome/spine/watch`. Call `title.close()` during shutdown. For immutable staged files, `loadModule(path, read, { cacheBust: false })` uses the regular Node module cache.

## Update and recover

Declare dependencies in `requires`. The host starts dependencies first. If startup fails, it closes the services that started in reverse order. A live replacement must keep the dependency list and use a version 1 service with `reload: "live"`. Return an object from `start`. When supplied, `handle` and `close` must be functions. A failed start or invalid handler leaves the existing service active. After a swap the old service finishes in-flight requests before it closes. Calling `host.close()` stops new requests and resource access while the host drains work already in progress.

Read `host.plugins` for the configured definitions, even before startup. Read `host.snapshot()` for active plugins, each with its definition, revision and shared resource status. Treat definitions as immutable. The snapshot is empty before startup and after shutdown. It keeps its identity until a successful change. Use `host.subscribe(listener)` or `useRegistry(host)` to refresh a UI when the selection changes. The listener runs after the switch, even while the old service is finishing earlier work. Call the returned function to unsubscribe. A failed replacement leaves the current snapshot in place.

To replace an agent contribution and its service together, a `PluginHost` subclass must implement `replaceAgent`. Validate the contribution and call `publish()` once inside the registry switch before it becomes visible. Return without publishing or throw before publication to reject the change. An expired callback cannot publish later. Use `track(name, revision, run)` for tool calls tied to a service. It refuses new calls against an old revision and waits for active calls before cleanup. A host without this coordination can reload services that have no agent contribution.

`RevisionStore` stores files by content hash and publishes the selected revision through an atomic rename. Supply the SHA-256 digest of a stable source identity as the module ID. Serialize changes for each ID. Keep the mutable selection returned by `read` and pass it to `publish` for the next decision. The store updates the selection’s `history` with the last 50 numbered decisions. If the write fails, the previous history remains intact. Verify a staged file with `isStaged` before loading it. When using `applyModule`, preparation can attach a service or version to the candidate. The host checks the staged revision and enabled state before activation and checks both again with the file contents at publication. A digest detects changed content. You must decide which code to trust.

`SessionPool.changeModules` captures the input file list once and stages the same selection across participating workers. For an empty pool and a versioned bundle, the host can supply `checkIdleModules(files, contract)` to verify the candidate before saving. A rejection keeps the previous selection. If the save fails, the pool rolls back staged code. If activation fails after the save, the pool retires the affected worker. Workers that exit during the update receive no further commands. A replacement loads the saved selection. Await `pool.close()` before releasing the session store so any exit callbacks already running can finish.

## Share state between views

Run [`node examples/shared-state.ts`](../../examples/shared-state.ts) to see a committed SQLite change update a terminal. For local data, call `openState(db.source(read))` on an observed database. For remote data, use `openState(replicaSource(options))`. Share the returned store between renderers. Each call to `subscribe` returns its own unsubscribe function. Subscribe first, then read `getSnapshot()` for the initial render.

Wrap shutdown in `closeOnce(cleanup)` from `@tome/spine/observer` when a listener can close its own host. The first call starts cleanup immediately and supplies its arguments. A call from an abort handler or a later caller receives the same promise, including any failure.

Use `ListenerSet` from `@tome/spine/observer` when implementing your own source. Subscribing the same function twice returns one cleanup handle. Iterate `snapshot()` for each update. Removing a listener takes effect immediately, including during delivery. A replacement waits for the next snapshot. Call `clear()` to detach the current listeners. A new subscription made during cleanup survives. For a single resource, `detachOnce(cleanup)` releases it on the first call and returns `false` on later calls.

React can use its built-in hook directly. A parent service opens the store once and closes it when the view is retired.

```tsx
import { useSyncExternalStore } from "react";
import type { ReactiveState } from "@tome/spine/state";

function NoteCount({ notes }: { notes: ReactiveState<string[]> }) {
	const frame = useSyncExternalStore(notes.subscribe, notes.getSnapshot);
	return <span>{frame.value.length} notes</span>;
}
```

The snapshot identity stays stable until a new frame arrives. A single read can cover multiple invalidations. Pass `onListenerError` to report a broken renderer. Inspect `await state.closed` for a failed read or cancellation. On failure, the last successful frame remains available. Reopen the store after fixing the source. Call `await state.close()` before closing the database.

Pass a cancellable context to an observed SQLite source's `read` or `position` method to stop waiting. A queued read skips its callback after cancellation. If the callback already started, cancellation releases the snapshot and expires its SQL handle. Pass the same signal to any external work the callback needs to stop.

## Resume a remote view

Use one `openChangeFeed` name per projection and access scope. Choose a nonblank Unicode name without NUL. Authorize every request before reading, including requests with a cursor. Never put private records into a shared feed. Replace the store and its cached data when the user or scope changes.

1. Make every write affecting the view through `feed.write`. To join an existing transaction on the same database, use `feed.writeIn(tx, mutate)` and propagate failures. Inside the transaction update the application tables and return one JSON change. Notify clients only after the promise resolves.
2. Implement `snapshot(sql)` as a read of the complete authorized state using the supplied transaction. On first load call `feed.read()`. On reconnect pass the last cursor to `feed.read(cursor)`.
3. `replicaSource` validates the batch and the schema for each change. Supply a pure `apply` function and invalidate the source on notifications and reconnect. By default a new client requests a full snapshot. To resume across launches, supply a private `cache` with `load()` and `save(frame)`. Save the value and cursor together. The first read checks the host before displaying cached data. A malformed saved frame triggers a full read. A failed save leaves the previous position intact.

Closing the store cancels refreshes. A late response cannot start a cache write. If a save is already running, let it finish before reusing the source or clearing that cache.

The feed retains 256 changes by default. Configure `retain` to limit entries for the whole feed. A missing change, an expired position, a different source or a future position causes a fresh snapshot. Store the feed in a file to recover it after a host restart. Clear any client cache on sign-out or access changes. The cache supports resuming reads. The host commits writes. An [offline draft](#save-a-draft-offline) stays local until the host accepts it. Keep external side effects out of the write callback.

### Keep a local copy in SQLite

Run [the two-store example](../../examples/shared-state.ts) to update a live view and a separate SQLite copy from the same feed. A mirror holds **one projection** for a single user. It has one authoritative writer. For changes from several people, submit edits to the owner through a document or object. Use [offline drafts](#save-a-draft-offline) for edits awaiting submission.

```ts
import { openMirror } from "@tome/spine/sqlite";
import { Type } from "typebox";

const mirror = await openMirror(localDb, {
	name: "member-notes",
	value: Type.Array(Type.String()),
	change: Type.String(),
	apply: (titles, title) => [...titles, title],
});
await mirror.pull(notes.read);
const saved = await mirror.read();
```

For a remote origin, pass a function that sends the cursor over an authenticated connection. The optional `authorize(sql, action)` on `openChangeFeed` guards snapshots, changes and writes in the origin transaction. The mirror has its own local `authorize` callback. The caller supplies the identity in both callbacks. An omitted check trusts the calling application. Never reuse the local name across accounts.

- `pull` releases the local transaction before contacting the origin. It rechecks the local grant on return. A failed check, a newer pull or a concurrent `clear` prevents the late write.
- The first snapshot fixes the source. A different source, an older revision or a different value at the same revision is an error. If you replace the origin, clear the copy before syncing again.
- `materialize(sql, next)` can update your own tables alongside the saved frame. A thrown error rolls back both. A repeated revision leaves those rows alone.
- `read` can return cached data offline and cannot detect remote revocation alone. Use the local grant to limit cached reads. On sign-out call `clear()` while authorized to erase the frame. It also calls `materialize(sql, undefined)` to remove any related rows.

## Read JSON at a boundary

Use `parseJson(text)` for JSON text. It rejects nonfinite numbers, including nested values such as `[1e900]`. Pass `"number"` or `"string"` as the second argument to require that kind of value. Use `isRecord` before you look up a field on an unknown object. Check each field against its contract before use.

For an existing JavaScript value, `isJsonValue` checks whether it contains only JSON data. Use `copyJson` to validate and copy the data in one pass. `stringifyJson(value)` validates and encodes data without invoking getters or `toJSON`. Its iterative walk handles deeply nested arrays and objects. As with JSON text from `JSON.stringify`, signed zero becomes `0`.

## Pass cancellation and close resources

When you supply your own `Context`, set its `abortSignal` and `telemetry` fields and implement `value(key)` for your request data. `withContextValue` keeps both fields. `withTelemetry` changes only the span. For cleanup that must finish after cancellation, `withoutAbortSignal` drops the signal and keeps the trace and request values. `awaitWithContext` cancels your wait. Pass the signal to the underlying operation if it should stop too.

```ts
import { awaitWithContext, BACKGROUND_CONTEXT, withCancel } from "@tome/spine/context";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";

const { context, cancel } = withCancel(BACKGROUND_CONTEXT);
try {
	console.log(await awaitWithContext(Promise.resolve("ready"), context));
} finally {
	cancel();
}

const db = await openNodeSqliteDatabase(":memory:");
try {
	await db.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, text TEXT)");
	await db.run("INSERT INTO notes VALUES (?, ?)", 1, "saved");
	console.log(await db.get<{ text: string }>("SELECT text FROM notes WHERE id = ?", 1));
} finally {
	await db.close();
}
```

`awaitWithContext()` cancels the wait. Pass the context's abort signal to the underlying operation when that operation must stop too. Close native watches with `stop()` and observations with `detach()`.

Inside `db.transaction(async tx => ...)`, await each database call on `tx`. Let the adapter issue `BEGIN`, `COMMIT` and `ROLLBACK`. Node SQLite and JSONL expire the handle when the callback ends or SQLite rolls back the transaction. For example, catching a unique constraint error from `INSERT OR ROLLBACK` cannot let the next insert commit on its own. A normal statement error can still be handled while the transaction remains open. If rollback fails with an open transaction, close the connection and reopen it before reading or writing again. Node and Expo share the snapshot reader with observed databases. In `readTransaction` use `get` and `all` with one `SELECT`, `VALUES` or read-only `WITH` statement. Write methods, connection settings and multiple statements are rejected. This keeps the connection's query-only setting unchanged and lets SQLite reuse prepared queries. This check assumes application-owned SQL and functions. Use bound parameters for user values.

Node SQLite supports `mode: "read-only"`, `readOnly: true`, `synchronous: "NORMAL" | "FULL"`, `busyTimeoutMs`, and `walAutoCheckpointPages`. Either read-only option opens a physically read-only connection. Conflicting explicit options reject before opening the file. The opener defaults to read-write mode, `NORMAL`, a 5,000-millisecond busy timeout, and 1,000 checkpoint pages. A read-only opener needs an existing database. Use parameter bindings for values. The generic row type on `get<T>()` and `all<T>()` describes the expected row and does not validate it.

For concurrent writers sharing this handle, see [optional group commit](../../docs/operations.md#group-concurrent-sqlite-writes). A successful transaction resolves after commit. A failed lock acquisition rejects all waiting transactions in that batch.

`OutputBuffer` treats string chunks as one text stream. A trailing high surrogate stays pending until the next character or `end()`, like an incomplete UTF-8 byte sequence. Snapshots omit pending characters. Call `end()` before the final snapshot to include an unmatched trailing surrogate in the output and byte count.

The byte and line limits apply to the returned text. Use whole byte and line counts. A fractional byte offset rounds down from the start of the text, so a head rounds its byte budget down and a tail rounds it up. Both retain complete UTF-8 characters. Fractional line counts round down. Negative limits or `NaN` retain nothing. A head buffer drops the rest of a write once the output is complete. A tail buffer keeps a previous block and a new block so frequent small writes can drop a whole block at a time. It clips a single oversized write immediately. `storedBytes` measures retained UTF-8 bytes, including any extra text needed at the truncation boundary. It can exceed the output limit between reads.

`SqliteDatabase.persistent` declares whether committed data survives closing and reopening in another process. The Node SQLite adapter detects file backing. Memory and temporary databases report false. `SqliteDurableEngine` advertises durable start IDs only when this capability is true. Custom adapters must declare it explicitly when supported.

The [Node JSONL database guide](docs/sqlite-jsonl.md) defines its single-writer lock, commit recovery, supported SQL, and resource limits. It shares the database contract with native SQLite, while retaining its own file format and operating limits. See the [runtime contract](../../docs/runtime-contract.md) for how database, store, engine, and live view guarantees compose.

The Cloudflare SQLite adapter copies the selected bytes of a `Uint8Array` view. For a Node `Buffer` view, its existing binding contract passes the entire backing `ArrayBuffer`, including bytes outside the view. To bind only a Buffer view's selected bytes, pass `new Uint8Array(bufferView)`.

The tarball includes the [JSONL guide](docs/sqlite-jsonl.md), [context types](dist/context/index.d.ts), [SQLite interfaces](dist/sqlite/index.d.ts) and [output types](dist/output.d.ts). A host without `node:sqlite` needs another database adapter.

See the [public API by import path](../../docs/api/spine/README.md) for all entry points and signatures.
