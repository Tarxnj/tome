# `@tome/kit`

Use `@tome/kit` for shared state, storage adapters, plugin services and client connections. A service can use these pieces without a model, an agent or an execution engine. The application owns authentication, routes, access policy, database schema and rendering.

In the checkout, run `npm run build`. For another application [install the kit and telemetry tarballs](../../docs/install.md#use-packages-in-another-application) together. npm also installs TypeBox and `get-east-asian-width`. Import only the entry points your process needs.

For an application with an editor, a read-only client, and a background worker, follow [Build an application with live data](docs/live-application.md). Run [`node examples/live-application.ts`](../../examples/live-application.ts) to see one submitted job and a live result.

## Start a service

After building the repository, run `node examples/plugin-application.ts`. It sends real HTTP requests to a temporary local application. The same example runs with the packed kit library and its dependencies.

```ts
import { definePlugin, PluginHost } from "@tome/kit";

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

| Import under `@tome/kit`                             | Responsibility                                                                              |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `/objects`                                           | Define, authorize, observe, forward, and revoke live objects.                               |
| `/jobs`                                              | Persist application work, progress, queued input, and results in SQLite.                    |
| `/plugins/node`                                      | Watch local modules, build offered files and publish or restore reviewed revisions.         |
| `/registries`                                        | Publish typed, live contributions, adapt versions and drain callbacks during replacement.   |
| `/http/plugins`, `/http/webhooks`                    | Route plugin requests, authenticate callers and record signed deliveries.                   |
| `/http/fetch`                                        | Dispatch authenticated Web Requests to the same services in workers and Node.               |
| `/web`                                               | Read page data, choose language and color settings, and reconnect browser views.            |
| `/context`                                           | Pass cancellation, tracing and request values.                                              |
| `/json`                                              | Parse finite JSON, validate values and make defensive copies.                               |
| `/observer`, `/watch`                                | Notify listeners and manage asynchronous watches.                                           |
| `/state`                                             | Share immutable values, track revisions, and derive views from other stores.                |
| `/platform`                                          | Schedule timers and run cancellation cleanup or host-specific async scopes.                 |
| `/files`                                             | Read a stable local file and follow edits or directory replacements in Node.                |
| `/output`                                            | Count lines in text or UTF-8 bytes, bound output and track progress.                        |
| `/sqlite`                                            | Use migrations, versioned documents, observed transactions, change feeds and mirrors.       |
| `/sqlite/node`, `/sqlite/cloudflare`, `/sqlite/expo` | Select an adapter for Node, Durable Objects or [Expo](../../docs/mobile.md).                |
| `/sqlite/jsonl/node`                                 | Open a [single-writer JSONL journal](docs/sqlite-jsonl.md) on Node.                         |
| `/schema`                                            | Check values at runtime, apply field defaults and normalize input.                          |
| `/resources`                                         | Share read and change contracts between a host and a client.                                |
| `/compression`                                       | Precompress public assets in Node and honor browser encoding preferences.                   |
| `/http`                                              | Serve pages, objects, and bounded JSON requests on Node.                                    |
| `/auth/node`                                         | Validate requests, pair devices and redeem one-use or limited-use links.                    |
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

Use `stringifyOrderedJson(value)` from `@tome/kit/json` to give equivalent records the same text for object identities and request receipts. Nested objects use sorted field names with numeric indices first. Arrays keep their order. Set `omitUndefinedProperties: true` for records with absent optional fields. Use `stringifyJson` to preserve field order. Both encoders handle deeply nested records without recursive calls.

## Share settings between hosts

Use `policyReader({editor: schema})` from `@tome/kit/policy` to validate a version 1 document with optional `defaults` and `locks` per scope. A missing property in a lock remains unlocked even if the schema has a default. Call `resolveSettings(schema, document.scopes.editor, {defaults, installation, personal})` for effective values and per-field sources. Call `assertPolicyChange` before mutating personal preferences. Handle `PolicyLocked` as a denied operation.

A host may support the optional `managedSettings` field on a plugin. Pass that declaration to `pluginSettingsSchema` from `@tome/kit/policy` to get a detached copy of the field definitions, a strict TypeBox schema and validated defaults. Use the schema with `policyReader` and `resolveSettings`. The host owns the scope names, persistence and checks at the point of use. See the [host plugin example](../../apps/workspace/docs/app-extensions.md#declare-managed-settings).

On Node, `new PolicyFile(path, reader)` from `@tome/kit/policy/node` requires a valid UTF-8 document of at most 128 KiB. `read()` returns a copy and checks for changes after the polling interval. Call `reload()` for immediate refresh and `subscribe(listener)` to observe changes. The caller owns scheduling and cleanup. A failed reload keeps the last valid document. A failed listener produces a warning and other listeners still run. See the [workspace example](../../apps/workspace/docs/desktop-and-cli.md#manage-several-installations).

## Authenticate an application

Use `RequestCredentials` from `@tome/kit/auth/node` for a host token. Configure request header, cookie or protocol names and expected origins. Check the request host, origin and fetch metadata before accepting a credential. The application chooses who may perform each action.

For browser sign-in, `SignInAttempts` creates a random `state` for each pending account. Pass it to the authorization request in `start(id, prepare)`. Use `redeem(state, exchange)` once, then persist the resulting grant. Starting another sign-in for that account or calling `cancel(id)` invalidates an older attempt, even during exchange. Both callbacks receive an `AbortSignal` as the second argument. Pass it to discovery and token requests so cancellation also stops the network call. Unused attempts expire after ten minutes or on host restart. Call `close()` to cancel outstanding attempts and stop accepting new ones. [Browser sign-in example](../../examples/mcp-sign-in.ts)

Create a `PairingCodes` instance with a SQLite database and a table name. Run `initialize()` once. Use `issue()` for an eight-digit code or `issue("token")` for a random 32-byte value encoded as base64url. Deliver it privately to the owner. Either choice replaces the previous pending value. `redeem()` consumes a valid code and runs your device-registration callback in the same transaction. Keep the returned expiry for cancellation. A late cancellation must refer to the same code. For guests, `issueInvitation` creates a token and hash. Store the hash with the member and scope. `redeemInvitation` exchanges it for a session on first use. See the [access tests](test/access.test.ts).

Use `resourceGrants` from `@tome/kit/permissions` for stored grants. Check the current member, resource and action before every operation. `canGrantResource` checks a proposed edit against the current item. Omit the action list to allow every action or select 1 to 64 distinct action IDs.

Use `rolePolicy` to validate role inheritance, `pluginRoles` for namespaced declarations and `resolveRoles` to evaluate current member and group assignments on a resource tree. Use `explainRoles` when the caller may see the matching grants and blocks as well as the resulting permissions.

The default combines grants up to and including a private resource. For a host where the nearest member role replaces inherited grants, use `rolePolicy(definitions, { inheritance: "nearest" })`. A closer group may add access. Only groups granting access at the closest such level contribute. A role with no permissions clears its own group or, for a member, suppresses group contributions too.

In this mode a host can name `priorityRoles`. These roles take precedence over ordinary assignments **even across private boundaries**. Leave the list empty unless a role should have that authority. Missing parents, cycles and explicit blocks on the evaluated path deny access in either mode. A permission limit always applies.

To limit one member on one resource, pass `permissionLimit` on that request. For example, `permissionLimit: policy.permissions("viewer")` keeps only viewer permissions the member already has. An empty list removes all permissions. Omit the limit for the usual decision. Authorize actions with the resulting `permissions` list. The original roles and sources explain the grants, even when a limit applies.

Private resources stop inheritance. Blocks override grants. Missing parents, ambiguous IDs and cycles deny access. `roleAssignments` stores a source with each grant so withdrawing a link can leave a manual assignment intact.

Use `linkedSessions` from `@tome/kit/auth/node` to coordinate sign-out between separately authenticated hosts. Give each authority its own SQLite table and non-reusable local session IDs. Supply `active` and `remove` against the given transaction, `disconnect` to close clients (for example `host.revoke` on an object host) and `send` over a transport pinned to the peer enrollment. Only pass a transport-authenticated caller ID to `receive`.

One owner calls `offer`. The other lists `available` offers and calls `accept` for a local session. Call `verify` before allowing access or reconnecting. A false result means access ended. A thrown network error requires denying access until the peer can confirm. Call `revoke` for local sign-out and `reconcile` on startup, reconnect and periodically to retry unacknowledged deliveries. Restore the session and link tables together. If an older session record reappears while its sign-out is still pending, the host closes that session and retries delivery. The link carries no authentication credential or positive permission grants.

`reconcile()` waits for each peer check to finish, even if another peer is offline. Its `pending` count includes each sign-out still awaiting acknowledgement and each active session that the host could not confirm.

Use `invitationLinks` from `@tome/kit/auth/node` for expiring links with a join count. Supply a nonblank ID of at most 128 characters, a positive whole number of milliseconds and a limit of 1 to 1,000 uses. Run `issue` in the transaction that records your own invitation metadata. Give the raw token only to the recipient. In `redeem`, save the session hash and the new grants with the supplied transaction. If registration throws, the join count rolls back. `revoke` closes a link to future joins. The host decides which existing grants to revoke.

## Serve a browser application

For Node, use `listenHttp` and `closeHttp` from `@tome/kit/http`. Bind to loopback for a local app. Pass upgrade connections and a shutdown deadline to `closeHttp` if the server accepts WebSockets.

- Serve the entry page with `serveWebPage(res, { directory, startup, policy }, url)` after authentication. Use a trusted build directory. Put content hashes in filenames under `assets/` because clients can cache those files for a year.
- Put public JSON in `startup`. Keep tokens and secrets out of the payload. The entry page needs a closing head tag. Only trusted markup belongs in `head`.
- On the client, import `readPageData`, `preferredLanguage`, `watchColorScheme`, and `webObjects` from `@tome/kit/web`. Validate startup data with a schema. Stop the color listener and close the client on sign-out.

Use `startWebApplication` from `@tome/kit/web` to mount a shell while the connection starts. Supply the page schema, language list, local build ID, account selector, `mount` and authenticated `open`. The handshake returns the socket, confirmed account and serving build ID. The session exposes live language, scheme, connection, objects and update values. Restoring a cached page refreshes device preferences even while offline. Return a cleanup function from `mount`. Dispose per-account caches there and call `close()` at sign-out. A different account closes the shell before `onAccountChange` runs. A different build announces an update. Call `applyUpdate()` when it is safe to reload. See the [browser startup tests](test/browser-startup.test.ts).

For Web Requests, call `createFetchHandler({ authenticate, handle })` from `@tome/kit/http/fetch`. Return the verified principal or `undefined` from `authenticate`. Call `respond(response)` once for a handled route. The dispatcher cancels unused response streams when the handler fails, sends a second reply or loses the caller before delivery. Return `false` for an unknown path. To reuse that handler on Node, pass `fetchListener(origin, handler)` to the server. Set the expected origin in configuration. The adapter checks the Host header against it. After replying, it releases unused request bodies and drains the remaining input so an early rejection can reuse the connection. A reply can stream the request body until it finishes.

## Serve compressed assets

Use `compressAsset(bytes)` from `@tome/kit/compression` during a build. Store its `br` and `gzip` buffers next to the original file. On requests for a public asset, call `assetEncoding(acceptEncoding, available)` with the header and a callback that checks which copies exist. It returns `"br"`, `"gzip"`, `"identity"` for the original, or `undefined` when the client rejected every available copy.

Send `Vary: Accept-Encoding` for every variant. Set `Content-Encoding` only for a compressed file and use its byte length. Return HTTP 406 when no representation is acceptable. Keep session credentials, private replies and dynamic pages outside that cache.

## Save an incremental backup

Import `writeReplica`, `readReplica`, `listReplicaRevisions`, `verifyReplica`, `restoreReplica` and `pruneReplicas` from `@tome/kit/backup/node`. Give each writer an existing private directory on a filesystem with atomic directory rename. Keep a random key of at least 32 bytes separately.

1. Read the latest revision with `readReplica({ directory, key })`. An empty folder returns `undefined`. To offer older revisions, call `listReplicaRevisions(directory)`. Treat the returned numbers as candidates until their data passes verification.
2. Call `writeReplica` with the same location, a stable `writer` identifier, an `origin`, `after` set to the previous revision or zero, and an iterable of `{ source, path }` entries. Supply a stable database snapshot. Directories identify empty folders or parents. Enumerate each child separately.
3. New blocks are encrypted. A revision can link verified blocks from its predecessor. For identical input, the writer verifies the saved revision and checks that it is still the newest before reusing it. Keep the returned revision for your next write and use `pruneReplicas({ directory, key, writer, keep })` to retain completed revisions. Before removing any revision, pruning verifies the newest manifest, writer and data blocks. It also checks the writer, manifest and filenames of every revision marked for removal. If any check fails, older revisions stay on disk.
4. Call `verifyReplica({ directory, key, revision, signal })` to authenticate the index and read every distinct encrypted block without writing restored files. Both `revision` and `signal` are optional. This checks stored bytes. The application still needs to verify its database and external files.
5. Stop the source writer. Call `restoreReplica({ directory, key, target, revision })` with a new target. Omit `revision` for the newest snapshot. An optional `signal` cancels the transfer. Cancellation or a failed verification removes the partial target. A `filter(path, directory)` can select specific entries to inspect. Each path is relative to the target and the second argument is true for directories. Skipped file blocks remain unchecked. The result includes a `manifestId` for the authenticated index. When a user reviews a subset first, pass that value back as `expectedManifest` on the full restore. A different index stops the operation before it creates the target. Your app must validate its restored state, rebind paths and review permissions before resuming jobs.

A stopped write or interrupted cleanup can leave a hidden `.writing-` or `.retired-` directory. Recovery ignores both. The [interruption check](../../test/reliability/replica-interruption.mjs) kills a writer in a temporary workspace and verifies recovery before and after a retry.

Run [`node examples/incremental-backup.ts`](../../examples/incremental-backup.ts) from the checkout. See the [failure and recovery tests](test/replica.test.ts). The [workspace guide](../../apps/workspace/docs/recovery.md) covers automatic scheduling and recovery of the desktop app.

### Store encrypted revisions remotely

The same module accepts a `ReplicaObjectStore`. Use `new WebDavReplicaStore({url, username, password})` with a dedicated HTTPS collection or implement the create-only store contract. Call `await store.check()` to verify create-only PUT and COPY, reads and deletion using temporary objects. One writer owns the destination.

1. Keep the recovery passphrase offline. Call `remoteReplicaKey(store, passphrase, {create: true})` during setup. Pass the resulting key to `writeRemoteReplica` with the store, stable writer, origin, files and an existing private `stagingDirectory`. Use `after` to detect stale writes.
2. Only the manifest publishes the revision. A store with `copy` can duplicate old encrypted chunks remotely. `bytesSent` counts new content, excluding indexes and encryption overhead. A successful save can reuse blocks. For a full integrity check, download the revision.
3. On a separate host, use `listRemoteReplicaRevisions(store)` and `remoteReplicaKey(store, passphrase)`. Call `downloadRemoteReplica({store, key, directory, revision})` with an empty private directory. The download stages and authenticates every block before the revision appears in `listReplicaRevisions`. An interruption can leave a hidden staging directory. Then call `restoreReplica` with the same key and directory and a new target.
4. Serialize retention with writes. `pruneRemoteReplicas({store, key, writer, keep, stagingDirectory})` reads and authenticates the latest revision before retiring older ones. A lost connection can leave unlisted objects. Only published indexes count as recovery points.

The [remote storage tests](test/remote-backup.test.ts) cover interrupted uploads, a lost acknowledgment and restoration without the original files.

## Finish a finite stream

When you own a `NativeWatch` from `@tome/kit/watch`, call `endAfterDelivery()` to finish updates accepted by an active listener. The default releases an unstarted watch immediately so a host can shut down. If a finite source can finish before the caller attaches, use `endAfterDelivery({ waitForStart: true })`. Queued updates then wait for `start`. The consumer must start or stop the watch. Aborting or stopping discards pending updates, and an empty watch ends immediately.

## Watch files for a local view

Use `@tome/kit/files` for local files the caller has already authorized. Pass `readStableFile(path, limitMiB, expectedRevision?)` a canonical absolute path and a nonnegative whole number of MiB. The read checks the size and the identity of the file at that path. It rejects additional links and detects a change of revision during the read. An existing revision can be obtained with `fileRevision(await lstat(path, { bigint: true }))` using `node:fs/promises`. Treat the revision as a change detector. Check access on every read.

```ts
import { watchFiles } from "@tome/kit/files";

const files = watchFiles(projectRoot, { onChange: refresh, onError: showError });
files.track("index.html");
files.track("assets/main.css");
```

For an entire authorized folder, call `scanDirectory(root)` or subscribe to `watchDirectory(root, { onError })`. Paths use forward slashes. The inventory includes links without descending through them. A name containing invalid UTF-8 stops the scan so the result cannot accidentally identify a different file. Pass `recursive: false` for one level. Call `view.refresh()` after an external change or `verifyDirectory(root, snapshot)` to compare fresh metadata. A missing root or incomplete scan makes the view unavailable. The scan rechecks each directory after walking the tree. If a directory changed, retry for a consistent listing. Check `onError` for scan failures or watch exhaustion. The view retries every 15 seconds by default, even if the root was missing when you subscribed. Adjust `maxEntries` (100,000 by default), `maxDirectories` and `pollIntervalMs` to bound the work. A scan is a metadata inventory, so verify each file revision again when reading content.

Edits to the same page share directory watches. Once a subdirectory has its own watch, changing an unrelated sibling file there does not refresh the page. Renaming a watched directory still triggers a refresh. When a tracked folder is missing, the view shares one retry timer across the missing folders. It checks after 200 ms, then doubles the interval to a maximum of five seconds. A parent notification can bring the folder back sooner. A successful retry attaches the watch and schedules a refresh even if the parent notification was lost. Clearing or closing the view stops retries. The first relevant event starts a short batching window, so a continuous stream of writes still produces updates. Call `files.clear()` before tracking the next page and `files.close()` on disconnect. The default limits are 100 watched folders, 1,000 distinct path components across them and 120 ms per batch. Adjust `maxDirectories`, `maxPaths` and `delayMs` when creating the watcher. An error callback lets the view offer a manual refresh if a watch fails or reaches its limit. Capture `const { signal } = files` before an asynchronous read. Call `signal.throwIfAborted()` before presenting its result. `files.clear()` starts a new view and cancels the previous signal. `files.close()` also cancels the signal and stops tracking permanently. File system notifications can arrive more than once or be lost. Read the current file before using it.

## Save a document

Use `applySqliteMigrations` to apply pending versions in one transaction. Versions start at 1 and must be contiguous. The migration checks the stored version before applying changes and reads it back after each update. If a trigger suppresses or changes the version, the entire batch rolls back. Keep transaction control statements out of migration SQL.

To keep a bounded revision history per record, use `defineHistory(table, valueSchema, { retain })` from `@tome/kit/sqlite`. Install `history.schema` in a migration. Use a separate table name for each history. The migration sets the retention trigger. Pass a transaction to `append` or `restore` and supply the last revision you read. Use `0` for the first write. A stale value raises `DocumentConflict`. Restoring a retained value adds a new revision. A missing or expired source revision raises `RevisionUnavailable`. Call `list` with `before` and `limit` for older entries.

For large values with small edits, opt in with `{ retain: 32, compact: true }`. The newest revision and every eighth revision remain full snapshots. When both serialized values are at least 4,096 UTF-16 code units long, an older value can become a reverse edit. The full encoded edit must use fewer than half as many code units as the value it replaces. Restoring a revision reads at most seven edits and one snapshot. Use `history.list` for revision metadata and `history.read` for the value you want. Leave compaction off for frequent full replacements or if you usually read every retained value. Turn on compaction only after updating every reader. Older builds only understand full snapshots. Turning it off leaves existing edits readable by current builds.

Run [the document example](../../examples/documents.ts) with `node examples/documents.ts`. Open one observed SQLite database and call `openDocuments(db, scope, schema)` from `@tome/kit/sqlite`. A file path gives persistence across restarts. The example uses an in-memory database.

1. Read a key with `docs.read(key)`. A new key has `present: false` and revision zero. A stored JSON null has `present: true` when the schema permits null.
2. Call `docs.commit([{ kind: "set", key, expected: revision, value }])` with the revision you read. Each key can appear once. A mismatch throws `DocumentConflict` and rolls back the whole batch. Reread the conflicting key before asking the user to merge or retry.
3. Use `{ kind: "delete", key, expected: revision }` to remove a value. Deletion keeps a revision so an earlier writer cannot silently recreate the key. To observe updates from another writer, pass `docs.source(key)` to `openState`.

The scope separates keys. Use nonblank Unicode text without NUL for keys and scopes. The app must authorize callers before they receive a handle. Keep the same schema within a scope. The collection validates saved values on read. The storage names for documents, jobs and queued inputs stay stable across package renames, so an existing database needs no conversion. For custom SQL or a permission check that must share a transaction with a change, use a resource.

## Serve a resource

Define one contract with TypeBox schemas for `view`, `change` and `result`. Use `additionalProperties: false` on input objects to reject unknown fields. By default, object normalization drops undeclared fields. A default value goes through the same normalization and validation as a supplied value. For example, a text field with `trim: true` removes leading and trailing spaces from its default too. The [resource test](test/resources.test.ts) runs both local and HTTP clients against a real database.

- In an authenticated handler, bind `sqliteResource(contract, db, handlers)` to the current caller. The host invokes `authorize(sql, action)` inside every read or change transaction. Check the current grants there. Throw to deny. Use the supplied executor in `read` and `change`. An invalid result rolls back the write.
- Serve one route with `serveResource(request, resource, byteLimit)` from `@tome/kit/http`. Your server maps `HttpError` to the status code and hides internal failures. Use `remoteResource(contract, client, path)` from `@tome/kit/resources` with your authenticated client. Both forms expose `read()` and `change(input)`. A lost response leaves the outcome uncertain. Read back before retrying.
- Create a view once per caller and resource with `createResourceView(() => resource.read(), options)` from `@tome/kit/client`. Supply `subscribe` for invalidation events or `pollIntervalMs` for polling. Call `await view.refresh()` after a local change. The first listener starts reading. Additional listeners share the read. Unsubscribing the last listener stops polling, releases the subscription and clears the current data.

A terminal can subscribe directly. For React, [bind the view](#connect-a-live-view). A snapshot has status `loading`, `ready` with an immutable value, or `unavailable` after a failed read. A failed read clears the previous value even if another refresh is pending. The next refresh can recover. Drop the view on sign-out. See [Notes](../../apps/workspace/plugins/notes/web/notes.tsx) for the owner and guest clients.

## Connect a live view

Use `@tome/kit/live` when your host can read the current value on each request. Use a [change feed](#resume-a-remote-view) when you need a persistent cursor across restarts.

1. Create one `createLivePublisher()` per host or database. Pass `{ publisher, scope }` as the fourth argument to `serveResource`. Choose a scope that identifies the caller, resource and projection. The server authorizes each read before it looks up a base.
2. Create `httpLiveTransport(requestJson, path)` with an authenticated request function. Pass it to `openLiveResource(contract, transport, { pollIntervalMs: 5000 })`. A custom transport implements `read(after, signal)` and `change(input, signal?)`. A mounted view refreshes after a change, including a failed call. Cancelling the wait does not undo a committed change.
3. Subscribe to the view. In a React application, bind the hooks once at module scope.

```ts
import { useSyncExternalStore } from "react";
import { bindReact } from "@tome/kit/react";

export const { useResource, useRegistry } = bindReact(useSyncExternalStore);
```

For the lifecycle hooks, install React 18 or later and its types, then call `const ui = bindReact(React)` once at module scope. `ui.createHostContext()` gives you a provider and a `useHost` hook. Use `useGranted` for protected values and enforce grants on the server. `useHeld` releases a handle even if it arrives after unmount or its first read fails. `useWatch` returns `unavailable` if the watch has already ended. `useSubscription` uses the callback from the last committed render. Include the account and resource identity in dependency lists. Store page drafts in the current account's `usePageState` source. `useMessages` follows a catalog and language source. Call `ui.refresh()` after replacing client code. The [browser fixture](test/fixtures/react-bindings.ts) exercises these hooks under Strict Mode.

Use `memoryState(initial)` from `@tome/kit/state` when a store should suppress equivalent JSON values. For an immutable writer that signals a change by allocating a new value, use `memoryState(initial, { compare: "identity" })`. Reusing the same input object does not publish its mutations. Both modes give readers a frozen snapshot.

Call `useResource(view)` inside a component. Use `useRegistry(registry)` for a registry with `subscribe` and a stable `snapshot()`. Keep each instance stable between renders. The [Notes component](../../apps/workspace/plugins/notes/web/notes.tsx) shares one view between listeners.

A plain GET returns the resource. `?live=` asks for a snapshot. `?live=TOKEN` asks for changes from a previously returned token. The host sends a snapshot when the base is missing, belongs to another scope or would require a large patch. The default cache holds at most 32 bases and 4 MiB of serialized values. Call `publisher.clear(scope)` to evict one scope. The host checks access even when nothing changed. An empty patch keeps the existing snapshot and skips a render. A token grants no access.

Use `createPresence(schema)` from `@tome/kit/objects` for transient status or cursor positions. Choose a scope from the current authorized audience and a publisher key from the authenticated session. Call `publish(scope, key, value)` on refresh and `remove(scope, key)` on departure. `snapshot(scope)` omits expired entries. The defaults are six seconds, 32 entries per scope and 512 overall. Keep saved records in the backing store.

For other protocols, import `diffJson` and `applyDelta` from `@tome/kit/delta`. Apply edits only to the matching base. A batch uses object keys, numeric array indexes and array splices. The original value stays intact if validation fails.

Use `diffJson(before, after, { compact: true })` when both ends understand compact edits. A negative first path entry borrows that many components from the previous full path in the same batch. An `order` edit carries an offset and the positions of the old rows in their new order, relative to that offset. The writer checks complete rows before reusing them. A changed row still sends its edits. Built-in live clients request this format with `compactEdits=1` over HTTP or `compactEdits: true` on a reference read. Other clients keep the basic format.

For a large read-only view, initialize with `const initial = applyDelta(source, [], { immutable: true })`. Apply subsequent batches with `applyDelta(initial, edits, { immutable: true })`, passing the last successful result as the base each time. The first call validates and detaches the data. Subsequent calls copy changed paths and preserve the identity of unchanged rows. An empty update returns the same snapshot. Live reads use these frozen snapshots internally. Omit the option for a fully detached, writable result.

To transfer only the changed part of a long string, call `diffJson(before, after, { text: true })` when the reader supports text edits. The edit `["splice", ["note"], 4, 2, "new"]` replaces two UTF-16 code units at offset four in `note`. A string inserts text and an array inserts array elements. The types must match the target. HTTP clients using `httpLiveTransport` advertise support with `textEdits=1` when they send a base token. Live references also request this format. Readers that omit the option continue to get whole strings.

Use `mergeJson(base, proposed, stored)` from `@tome/kit/delta` to combine independent edits to object fields. The result is a detached JSON value. Treat `undefined` as a conflict. Arrays count as a single field. For idempotent assignments, `{ overlap: "coalesce" }` accepts two edits that produce the same value. Keep the default for actions such as incrementing a counter, where two identical results could represent two separate actions.

## Save a draft offline

Use `openOutbox(schema, scope, storage)` from `@tome/kit/offline` with a private storage scope per user and resource. The store uses the synchronous `Storage` interface. It saves the original and edited values in plain JSON. Use it only for data the user agrees to keep on the device.

1. Call `stage(key, { value, revision, audience }, editedValue)`. Use the original value and the host's audience identifier. Keep the returned ID to discard the draft later.
2. Call `flush({ read, write })` on reconnect. Read the current authorized value, revision and audience for each key. In `write(key, revision, value, audience)`, check both the revision and audience in the transaction that commits the change.
3. Inspect `pending()` after a failed request. A later flush can recognize an applied edit. If a write might have succeeded and the revision advanced, review the uncertain edit. Resolve it against the current version or call `discard(id)`.

A successful write clears only the draft version it sent. If you stage a draft during a flush, call `flush` again. The second call waits for the first to succeed, then reads the queue again. If the first call fails, both reject and the pending drafts remain available for review.

Edits to different object fields can merge. Conflicting changes to the same field, including an array, need review. An audience change or a server revision older than the draft’s base also requires review. Use this queue for data edits only. Never queue commands, tool approvals or external actions. See the [two-writer test](test/outbox.test.ts).

## Synchronize disconnected histories

To attach a cleanup trigger in your own migration, first call `await initializeSessionHistory(sql)` with the transaction executor. It creates the shared `tome_session_history` table and indexes if needed. Restrict cleanup to the exact `session` you own. Opening writable history already handles initialization for ordinary callers.

Open `openSessionHistory(db, options)` from `@tome/kit/sqlite` for application-defined snapshots or use the [conversation adapter](../agent/README.md#reconcile-offline-conversation-copies). Supply a TypeBox value schema, a session ID, a replica label and an authorization callback. A replica label describes a writer. Authenticate peers separately and bind them to a session before accepting a request.

`append` accepts the expected head or `null` for an empty history. `exchange` compares immutable edits, validates their ancestry and inserts new edits in dependency order. It requires exchange and read rights, plus append or resolution rights for any corresponding edits. Call `local.synchronize(peer.exchange)` to send the local bundle and receive the combined history. Concurrent writers produce separate heads. Resolve them by choosing a retained copy or supplying a merged snapshot and all expected heads. A resolution adds a new edit. Use `get(id)` to recover an earlier version. An ID collision, malformed graph, validation failure or stale expected head rolls back the local edit.

For incremental exchange, send `inventory()` to the authenticated peer. Return the peer’s own inventory and `changes(inventory)`. Call `applyChanges(changes)` on the recipient, then repeat in the reverse direction. An inventory identifies immutable edits by ID. Use globally unique edit IDs and keep application data in the edit value. A batch may arrive in any order. Missing parents, including ancestors outside the batch that the receiver lacks, reject the whole change. Send a fresh inventory after interruption.

Use `branch` for work created offline against a known revision that may have advanced. It preserves competing heads. Keep `append` for edits that require a single unchanged head. A value can hold a snapshot or a batch of changes. The application defines how to follow parents when reconstructing a batch.

The combined history defaults to 10,000 commits and 32 MiB total. Keep frequent small changes in a change feed. Use this history for selected checkpoints where both versions must remain recoverable. Set request byte limits at the transport too. The [offline tests](test/session-history.test.ts) cover both synchronization orders, loss of access, interruption and reopening SQLite.

## Share a live object across processes

Use [`@tome/kit/objects`](docs/live-application.md#connect-a-second-process) to give authenticated clients a validated view and a set of named operations. Use `connectObjects` and `serveObjects` for the connection. A host can change the service while the reader stays mounted.

Use [fields, keyed items, queries and events](docs/live-application.md#observe-part-of-an-object) for independent subscriptions. A provider can [serve ordered queries](docs/live-application.md#serve-an-ordered-query) and individual rows from one in-memory index. [Member permissions](docs/live-application.md#limit-access-before-sending-data) filter values at the host.

Use an object channel for [binary methods](docs/live-application.md#send-bytes-and-connect-different-versions). HTTP readers and writers send their contract version. Both HTTP adapters accept a `defaultVersion` for older clients. A [contract history](docs/live-application.md#record-contract-changes) can map earlier clients through additions and renames. You can [route calls to registered hosts](docs/live-application.md#route-to-a-machine) and restore mounted subscriptions after a temporary pause.

For related views backed by the same SQLite database, [read them together](docs/live-application.md#read-two-related-views-together) with `readSqliteObjects`. Each provider applies its own access rules.

### Manage individual references

Use `createReferenceHost(contract)` from `@tome/kit/references` once per authenticated channel. Call `publish(resolve)` to send a temporary key to that peer. The resolver checks current access and returns a typed resource or `undefined`. Revocation blocks new requests and discards pending replies. Revocation, expiry and disconnection end the wait even when the target stalls. The caller loses access to both late results and error details. A change already accepted by the target can still complete.

Call `connectReference(contract, key, client, { signal })` on the peer to observe the resource and submit changes. Supply a disconnect signal and call `await reference.release()` when done. Repeated releases share one acknowledgement. A disconnect ends the wait for that reply or for a refresh after a change. Close the host on disconnect. Each host defaults to 128 references with five-minute lifetimes. The [terminal example](../../examples/terminal-notes.ts) sends a key over process IPC.

To pass a reference through a second host, give that host a **dedicated** key. Call `peer.forward(client, key, { signal, allow })` on the host for the downstream connection. Send the returned key only to that peer. The host checks `allow("read")` or `allow("change")` before acting and before replying. Each hop owns its own base tokens. A forwarded read can send text edits over both links. The host keeps the two links’ revisions within the same cache budget. If it cannot apply an update, that read fails with `Reference unavailable.` and the host drops its cached base. The next read requests a fresh snapshot. Aborting the signal, revoking the key, closing the host or reaching the deadline cancels pending calls and requests release upstream. Use `onReleaseError` to observe a failed release. The owner also expires its own handle. A write that already started may still complete.

## Translate messages

For a short label, use `createLabels` from `@tome/kit/messages`. The label itself is the fallback. The returned function requires the named values in the label, formats numbers for the chosen locale and returns plain text. Use stable identifiers for stored settings and API calls.

```ts
import { createLabels } from "@tome/kit/messages";

const label = createLabels("fr-CA", { "Open {file}": "Ouvrir {file}" });
label("Open {file}", { file: "notes.md" }); // Ouvrir notes.md
```

Keep the same placeholder names in each translation. If the names differ, construction fails before the first render.

`createTranslator` from `@tome/kit/messages` takes a base language, a message catalog, optional translations and the user's preferred locales. Call `text(key, values)` for substitutions or plurals. Missing translations use a matching language or the base message. See [catalog examples](test/messages.test.ts).

For wording that depends on the value, call `formatMessage` in a trusted module. Its first argument declares the placeholders, including a numeric `count` in plural messages. Use the supplied number formatter and plural rules. The function runs only on the device displaying the text.

```ts
import { createTranslator, formatMessage } from "@tome/kit/messages";

const files = createTranslator({
	language: "en",
	messages: {
		saved: formatMessage({ other: "{count} files saved" }, ({ count }, { number, plural }) => {
			if (count === 0) return "Nothing to save";
			return plural.select(count) === "one" ? "One file saved" : `${number.format(count)} files saved`;
		}),
	},
});
files.text("saved", { count: 3 });
```

A receiving catalog can supply plain text, plural forms or its own local function with matching placeholders. Keep catalog files for translation checks literal. Send only message references between devices.

### Contribute messages from another module

`defineMessages` creates a typed source catalog. Send its references as plain data. Each receiving device supplies its own preferred locales. A reference never becomes HTML.

```ts
import { defineMessages, MessageRegistry } from "@tome/kit/messages";

const status = defineMessages("files.status", {
	language: "en",
	messages: { ready: "Ready to review {file}" },
});
const messages = new MessageRegistry();
const unregister = messages.register(status);
const remove = messages.addTranslations({
	namespace: status.namespace,
	language: "fr",
	messages: { ready: "Révision de {file} possible" },
});
const notice = status.reference("ready", { file: "report.txt" });
console.log(messages.render(notice, ["fr-CA", "en"]));
remove();
unregister();
```

Register the source first. Unknown keys, changed placeholders, duplicate sources and collisions fail before registration. Set `override: true` to replace a translation deliberately. Removing that registration restores the previous text. `subscribe` reports changes and `snapshot()` gives the current revision. Detach listeners when the view closes. Use `readMessageReference` to validate saved or incoming data. `inspectTranslations(source, translated, reviewed)` reports missing, unused and mismatched entries. Pass a previous `{ source, translated }` pair to flag translations unchanged since the source changed.

Import `matchLocale` from `@tome/kit/web` to select a catalog by language and script. Use `language` for the catalog, `locale` for regional formatting and `direction` for layout. A device requesting `zh-TW` matches `zh-Hant`. For `de-CH-1996`, the client tries the Swiss catalog `de-CH` before `de`. Code blocks can keep a separate reading direction.

Pass `{ allowBaseLanguage: true }` as the third argument to `matchLocale` or `preferredLanguage` to try an unqualified language if the requested script is unavailable. For example, `ar-Latn` can select `ar`. Dates, numbers and reading direction then follow Arabic. An explicitly different script such as `az-Latn` never substitutes for `az-Arab`. The same option is available in a translation catalog and in `startWebApplication`.

## Run a terminal interface

Use `bindTerminal(source, render, submit)` for a store with `getSnapshot` and `subscribe`. The renderer receives the snapshot and terminal dimensions. The launcher coalesces updates while a previous read runs. Use the `theme` option for terminal colors.

Set `multiline: true` on a terminal application to keep pasted line breaks. Press Ctrl+O for a new line. Hold Shift with an arrow key, Home or End to select text. Type or paste to replace the selection. Use Ctrl+W to erase a word, Ctrl+Z to undo and Ctrl+Y to redo. Enter submits. Extensions can read `load("size")` and `load("view")` in the renderer. The trusted launcher decides which actions can run.

On Node, import `launchTerminal` from `@tome/kit/terminal`. Pass an application with `read(signal, size)` and `submit(line, signal)`. Return `{ title, lines, status }` from `read`, with an optional `picker`. Honor the abort signal when reading data. A resize can supersede a pending read. Without `subscribe`, the launcher polls once a second. Set `intervalMs` to choose another interval or to poll a subscribed view too. An abort signal on the application or in the launch options ends the view. To embed a terminal, supply interactive `input` and `output` streams in the same options. Closing either stream ends the view. Ctrl+C or Ctrl+D exits even after an incomplete Escape, mouse or keyboard sequence. Pasting those bytes inside a bracketed paste does not exit. The launcher restores terminal input on exit and restores the previous screen while the output is writable. See the [workspace implementation](../../apps/workspace/plugins/chat/server/terminal.ts).

Run [`node examples/terminal-dashboard.ts`](../../examples/terminal-dashboard.ts) in an interactive terminal. Filter by task, use the arrow keys, press Enter and review the confirmation. The example also runs without a terminal and checks rendered frames.

A `TerminalBlock` is a function from a cell width to lines. Build it once and supply the available width when rendering. Reserve the last cell so terminals that wrap at the right edge keep the prompt on its own line.

```ts
import { terminalBox, terminalProgress, terminalStack, terminalText } from "@tome/kit/terminal";

const status = terminalBox(
	"Build",
	terminalStack(terminalText("Two of three checks finished"), terminalProgress(2 / 3)),
);
console.log(status(36).join("\n"));
```

- Use `terminalColumns` to arrange blocks side by side and stack them when the view narrows. `terminalTable` aligns columns. Pass `{ wrap: true }` as the third argument to keep long values on multiple lines. `terminalTabs` renders the selected label. `terminalProgress` accepts a fraction between 0 and 1.
- Measure, clip and wrap text with `terminalWidth`, `clipTerminal` and `wrapTerminal`. These helpers use display cells, preserve grapheme clusters and strip terminal controls. Ambiguous-width characters count as one cell.
- Give a `TerminalPicker` a list of `{id, label, hint?}` choices, an `empty` message and `choose(id, signal)`. Use unique, stable IDs. Typing filters by label, hint or ID. ↑ and ↓ move, Enter selects and Esc passes `null`. `terminalConfirm` starts on cancel and disables filtering. A different prompt resets the selection. If the title, message and choices do not fit, resize the terminal or press Esc to cancel.
- Set `TerminalApplication.completions` to a list such as `["/open ", "/other", "/back"]`. At the end of a nonempty draft, Tab inserts the part common to all matches and shows ambiguous choices in the status line. Enter submits. Pickers, dialogs and text selections keep their own input.
- For live suggestions, supply `completions(prefix, signal)` instead of a list. Return matching full lines or a promise. Cancel any pending lookup when the signal aborts. An edit, a new lookup, a dialog, a picker or closing the terminal discards an earlier result. See the [chat ID picker](../../apps/workspace/plugins/chat/server/terminal.ts).
- Set `keyboard: "kitty"` in `launchTerminal` on terminals that support the [Kitty keyboard protocol](https://sw.kovidgoyal.net/kitty/keyboard-protocol/). The launcher requests extended reporting and restores the previous mode on exit. An optional `onKey(event)` receives press, repeat and release reports outside dialogs, pickers and bracketed paste. Return `true` to consume a report. Ctrl+C and Ctrl+D still exit. The editor ignores releases and key repeats for Enter, Tab and Escape. When multiline input is enabled, Shift+Enter starts a new line. To decode a single report separately, use `parseTerminalKey(sequence)`.
- `renderTerminal` formats a screen for a known size without opening a terminal. The [terminal API](../../docs/api/kit/terminal.md) lists the public types and options.

### Launch a terminal extension

Install the matching `@tome/codemode` tarball alongside kit and telemetry to run JavaScript renderers. Discovery, ordinary terminal screens and custom sandboxes work without this optional package. Run [`node examples/terminal-notes.ts`](../../examples/terminal-notes.ts) in a terminal. Type a note, then `/quit`.

`launchTerminalExtension` and the catalog's `launch` load Code Mode on demand. The default renderer prepares the shared QuickJS module before reading the first view. Cancelling a view during preparation skips its data read. If preparation fails, the next refresh can try again. Each changed view then gets a fresh worker with a 1.5-second deadline, a 16 MiB VM heap and no host tools. The deadline covers worker startup and rendering. It excludes the initial module compilation. The renderer reads `load("view")` and `load("size")` and returns a title, lines and status. It can request action IDs. The host supplies the labels, handles input and owns the callbacks. Closing the default launcher waits for its workers to exit. To use another runtime, pass `Sandbox`. A custom sandbox must enforce its own limits and cleanup.

For remote views, run [`node examples/terminal-catalog.ts`](../../examples/terminal-catalog.ts). Use `terminalCatalog` to register authenticated routes in a host plugin. The host checks the current principal for the list and for each named renderer. `discoverTerminals` receives the full catalog URL and optional authentication headers. Use HTTPS, or loopback HTTP for a local host. The client refuses redirects. Pick an entry by name and call its `launch` with a reader and just the actions that view may use. The launcher captures these grants before downloading the renderer. Cancel the request with `signal` during discovery or launch.

The digest binds the name, renderer, declared actions and free-text permission to one revision. It detects a changed download. Trust the catalog operator or compare the digest with a separate trusted value before launching. The catalog and individual sources each have a 64 KiB limit. The renderer never receives the authorization headers.

Before running a named action or sending text, the launcher starts on **Cancel** and checks access to that revision again on **Allow once**. If the host denies access or the digest changes, the launcher hides the renderer and stops reading data for it. Close the view and discover the catalog again. The host must authorize each read and write. Abort the launch signal to end an idle view as soon as access changes.

### Bind a live screen

Use `TerminalScope.bind` to follow stores and registries. Pass a store with `getSnapshot` or a registry with `snapshot` to the renderer’s `read` function. Both must supply `subscribe`. Screens in the same scope share a subscription. A screen releases its interest when it stops reading a source. If a subscription immediately triggers another render, only the newest render keeps its watches. A direct `scope.read(source)` keeps the subscription until you close the scope.

Create a held object with `createHeldView` or follow a native watch with `createWatchView` from `@tome/kit/client`. Create the view once and use `read(view)` inside the renderer. The last screen to leave the view releases the resource. For messages, read the language store and pass its value to `createTranslator`. Use `scope.listen` for events that should trigger a redraw.

Use `scope.draft` for optimistic changes. The writer should resolve after the canonical state updates. On rejection, the draft shows the latest committed value and the error. Closing the terminal releases its subscriptions. Closing the scope also stops the bound terminal, aborts pending command signals and restores input. When calling a bound screen directly, pass a signal to each read and command. If the caller cancels and the scope closes, a running command or draft write receives the first cancellation reason. The callback must check its signal before committing an edit. A closed screen refuses new requests. Use one scope per account.

An `overlay` takes focus and leaves the main draft intact. Enable `mouse` for wheel scrolling and picker clicks. Set `mode` to `"plain"` for one snapshot without terminal controls. You can send that snapshot to any writable stream. The layout defaults to 80 columns and 24 rows when the stream has no dimensions.

### Show Markdown and images

Add `terminalMarkdown` and `terminalImage` to `screen.content` after the plain lines. To preview content without starting an input loop, pass it to `renderTerminalContent`.

```ts
import { renderTerminalContent, terminalMarkdown } from "@tome/kit/terminal";

const report = terminalMarkdown("# Release\n\n- [x] Build\n- [ ] Publish\n\n[Guide](https://example.org/guide)");
console.log(renderTerminalContent([report], 48).join("\n"));
```

- Markdown supports headings, emphasis, nested lists, tasks, quotes, wrapped tables and code blocks. Set `capabilities.color` to `true` in `launchTerminal` to highlight keywords, numbers, strings and line comments in common languages such as TypeScript, Python and SQL. Unknown code blocks keep their text. The renderer never executes HTML or fetches linked content.
- Web and email links retain visible destinations. Set `capabilities.links` to `"osc8"` to make labels clickable when they fit on one line. `renderTerminalContent` accepts the same `color` and `links` options directly.
- Pass static PNG, JPEG, GIF or WebP bytes and an `alt` description to `terminalImage`. With `capabilities.images` set to `"iterm2"`, the terminal receives the original file. Check which formats your terminal can decode. For `"kitty"`, supply PNG data or pass a prepared PNG as `pngFallback` alongside another format. Plain output, a clipped image and a missing Kitty rendition use the description.
- The image and optional rendition together may use up to 1 MiB. Each image may span up to 8,192 pixels per side and 16,777,216 pixels total. The host checks the file structure and dimensions without decoding the pixels.

## Run a worker

For exclusive ownership of a private data directory, call `tryProcessLock(absolutePath)` from `@tome/kit/sqlite/node`. Choose a dedicated lock file. An active writer returns `undefined`. A filesystem error throws. Keep the handle until shutdown, then call `release()`. Never unlink a live lock. Use `processLockHeld(path)` only to report status. Another process can acquire the lock immediately after that check.

- For a job that needs one saved request and result, use [`openJobs`](docs/live-application.md#commit-the-request-and-its-result). A worker can accept input and publish progress. [Review interruptions](docs/live-application.md#recover-interrupted-work) by default or opt into cancellation or bounded retries. Use `get`, `list` and `versions` on a read-only connection. [Upgrade a queue](docs/live-application.md#upgrade-a-job-contract) before processing work from an older version.
- For a workflow with durable waits or per-step recovery, choose a [workflow engine](../../docs/engines.md).
- For live session processes, use `SessionPool` from `@tome/kit/workers`. Call `inspect(signal)` for capacity, queue state, and active worker details. The optional worker inspector returns the process ID, resident and heap bytes, CPU time, and uptime. A timeout omits the sample and preserves the worker row.

## Connect a worker

Use [`createCallClient` and `createCallHandler`](src/transport/calls.ts) on opposite ends of one trusted, ordered connection. The [message channel test](test/calls.test.ts) shows two simultaneous requests returning in a different order.

1. Create a new pair for each connection. Attach their `receive` methods to the appropriate message listeners. Each `send` function must enqueue a frame, throw or return a promise that rejects on failure. Close both ends on disconnect. A failed request send rejects that caller. A failed cancellation closes the client.
2. Pass the request and an optional abort signal to `client.call`. Treat the reply as unknown until checked. Authenticate the peer and check permissions for each operation in the application. Use separate handlers per peer. Keep raw call frames on the trusted side of the service.
3. The host starts each sequence number at most once on that connection. Cancellation rejects the caller immediately, signals the handler and discards late replies. An operation may have already changed an external system. Use a persistent idempotency key when retrying across connections.

For interim updates use the same progress type on both ends, for example `createCallClient<Job, string>` and `createCallHandler<Job, string>`. A handler receives `(request, signal, report)`. Pass a listener as the third argument to `client.call` to display those updates. Only the final reply settles the call. Progress is optional and stops at cancellation or completion.

The client sends up to 64 calls concurrently and queues up to 256 more in order. Cancelling a queued call sends no frame. Extra calls fail immediately. Set `maxInFlight` on both ends and `maxQueued` on the client (`0` disables queuing). The host counts cancelled work until it settles and rejects excess requests without invoking the handler. A caller must handle a busy response even after cancellation.

## Record local diagnostics

Import `SqliteRecorder` from `@tome/kit/diagnostics/node`. Choose a private, dedicated file and one writer. Provide a parser for the small event shape you permit, including an integer `at` in Unix milliseconds. Remove sensitive fields before recording. New recorders are disabled and create no file until enabled. The setting survives reopen.

Capture `recorder.epoch` when work starts and pass it to `record(epoch, event)` on completion. Clearing or disabling the recorder discards queued and saved events and invalidates older epochs. The defaults retain up to 1,000 events for 24 hours, with the latest 50 in `snapshot()`. Use `maxEntries`, `maxAgeMs` and `reportSize` to change those limits. Call `close()` on shutdown. A full queue, an invalid event or an interrupted process can lose samples. Keep recovery data in the execution store.

Use `history()` for the complete retained window in reverse insertion order. `snapshot()` returns the current settings and the configured shorter display window. Delete sensitive fields before calling `record`.

## Add an agent or a client

A plugin can contribute an `agent` object. The host gives that contribution the plugin name. Supply your contribution type to `definePlugin` when you want the compiler to check its fields. With a tome agent, pass `host.extensions()` to `createRegistry` from `@tome/agent`. A tool-only service can use the agent registry directly. The application chooses its execution engine separately when it creates the runtime.

Browser code imports `/client` and `/protocol` directly. Give `createClient` an origin when calling from Node. Use an absolute path such as `/status` for each request. The client rejects other origins and redirects. For an unsuccessful HTTP response, both request methods throw a `ResponseError` from `@tome/kit/client` with the numeric `status`. A network or decoding error has no HTTP status. A 401 invokes the application's `unauthorized` callback. The caller decides whether to retry. Return the disposer from `connectSocket` to the owner of the connection and call it when the view closes. An asynchronous factory can return a socket that has already opened. If it has already closed or fails to open within 25 seconds, the client schedules another attempt. The deadline starts when the factory returns a socket. Bound any credential lookup in the factory separately. Fetch current state on reconnect.

For sequenced connections pair `EventHub.add(socket, { sequenced: true })` with `createEventSubscription`. Each socket starts at sequence 1. On open or a gap, refresh the authorized view. The hub closes overloaded sockets so the client can reconnect. It pings every 25 seconds. Sockets that support `once("pong", listener)` must reply by the next ping or the hub disconnects them. A sequence number belongs to one connection. Keep database cursors separate.

For live objects, use `hub.monitor(socket, { heartbeat: true })` instead of subscribing that socket to the event stream. Pair it with `webObjects(open, { heartbeat: true })`. Set the same `maxBytes` on `socketChannel` on the host and `webObjects` or `startWebApplication` in the browser. The default of 4 MiB covers a whole encoded message, including its envelope, and limits bytes queued for sending. For events, pass `heartbeat: true` to `hub.add` and as the third argument `{ heartbeat: true }` to `connectSocket`. These opt-in connections use a reserved `{"heartbeat":1}` message. The hub sends it after each pong, or after each successful ping when the adapter has no pong subscription. After the first heartbeat, the browser replaces a silent connection after 50 seconds, without waiting for a close response. Reconnect always reopens views with fresh credentials. It never retries writes.

## Publish live plugin contributions

Use a registry for capabilities owned by several services. For example, each plugin can publish a label while the application owns the menu.

```ts
import { PluginHost, definePlugin } from "@tome/kit";
import { defineRegistry } from "@tome/kit/registries";
import { memoryState } from "@tome/kit/state";

const labels = defineRegistry("labels", {
	version: 1,
	parse(value) {
		if (typeof value !== "string") throw new TypeError("Expected a label.");
		return value;
	},
});
const title = memoryState("Open");
const host = new PluginHost([
	definePlugin({
		name: "editor",
		version: "1",
		start: () => ({ registries: [labels.computed("open", (read) => read(title))] }),
	}),
]);
await host.start();
const menu = host.registry(labels);
const stop = menu.subscribe(() => console.log(menu.getSnapshot()));
try {
	title.set("Open file");
} finally {
	stop();
	await host.close();
}
```

For static data use `labels.item(id, value)`. Items appear in ascending order, with zero as the default. Equal entries follow plugin name and then their original order in the plugin, regardless of when the services start. Pass an integer as the third argument's `order` field to `item`, `source` or `computed`. For example, `labels.item("open", "Open", { order: -1 })` places Open before every default entry.

A reader can supply `adapters` keyed by producer version. Each adapter converts the old value before parsing. Unrecognized versions fail the read. Call functions through the [item's invoke method](test/contribution-registries.test.ts) so replacement waits for the call. A retired handle refuses new invocations. Use the JSON catalog for data sent across processes.

Use `host.registryReport(labels, { consumer: "menu" })` when independent contributions can fail separately. Read `items` and `diagnostics` from the same snapshot. A diagnostic identifies the plugin, service revision, entry ID, consumer, registry and both contract versions. Its kind distinguishes a failed source, an unsupported version and a failed conversion. Diagnostics omit the value and exception text. The next successful read clears the diagnostic. Keep the reader to reuse successful conversions on unchanged inputs.

For an entry the consumer needs, add `required: [{ plugin: "editor", id: "open" }]` to the reader options. A missing entry, a different owner or a failed read throws `ContributionError` from `@tome/kit/registries`. Check its `diagnostic` field. A missing entry has no producer revision or version. Subscribe with an error callback to follow recovery.

The host reads each new source before publication. A failing source, a duplicate ID or a catalog schema conflict rejects that candidate with a registration diagnostic. If a live source later fails, its readers receive the error and can observe recovery through `subscribe`. You can still update other plugins while that source is unavailable.

### Serve plugin requests

Return `http.routes` from `start`. Each route specifies an ID, HTTP method, path, access and handler. Start paths with `/` and name parameters with `:name`. The router indexes literal and parameter segments at mount time. It rejects overlapping routes for the same method and lists allowed methods in registration order. Use `host.http({ origin, authenticate })` to get a Web Request handler. Configure the expected destination origin independently of incoming headers. Return a principal from `authenticate` after checking the session, or `undefined` to deny access. Only authenticated routes receive a principal. The host and service can each supply `before` and `authenticated` middleware. Route middleware runs last. Set cross-origin permissions per route, including whether to accept credentials. See [request and middleware examples](test/plugin-http.test.ts).

Use a final `/*` to receive the decoded remaining path as `params["*"]`. For example, `/docs/*` matches both `/docs` and `/docs/guide/setup`. The first value is an empty string and the second is `guide/setup`. To combine `/docs/recent`, `/docs/:name` and `/docs/*` in the same service, set `http.preferLiteral` to true. At each segment, an exact match wins over a parameter, which wins over the remaining path. Identical patterns and overlapping routes from different services still fail before publication.

An HTTP service can offer `http.shared` with `before`, `authenticated` and `responseHeaders` callbacks. Only list services trusted with every matched request and principal in the host’s `middlewarePlugins` option. Each phase runs the host wrappers first, then the named shared wrappers in order, then the route owner’s wrappers. A missing required service returns 503 without running the route. A live update keeps the original services alive through their last header callback. See the [shared middleware tests](test/plugin-middleware.test.ts).

Each wrapper can call `next()` once. Both plugin routes and [Fetch applications](test/fetch-application.test.ts) wait for a handler that the wrapper started. If the wrapper replaces the reply, the dispatcher cancels the unused body. A `HEAD` response keeps the status and headers and omits the body.

An authentication plugin can return `http: { routes: [], authenticate }` from `start`. The host chooses which plugins can see each request. For a nonempty user ID, define `const userId = Type.String({ minLength: 1 })` with TypeBox and pass `authenticate: (request, use) => use(userId, "session", "keys")`. The host tries the active `session` provider, then `keys` if the first provider is absent or returns `undefined`. The host checks each returned identity against the supplied schema. A malformed identity denies access without trying another provider. A thrown error stops the chain by default. For independent identity providers, the host may supply `retryAuthentication(plugin, cause)`. Return true only for an outage that allows the next provider to try. An explicit HTTP denial, an aborted request or a malformed principal still stops the chain. The host can also verify credentials itself without calling `use`.

Return a set of headers from `http.responseHeaders(call, status)` to annotate this service's HTTP replies. The host's `responseHeaders(request, status)` runs last, including on failures and preflight. Header hooks cannot set the content length, change the connection or widen a route's cross-origin policy. If the client cancels while the host prepares the headers, the handler discards the response body and rejects with the request’s abort reason.

Declare WebSockets under `http.sockets` with an `id`, a `path` and an `open({ socket, signal, principal, params })` callback. Use `host.webSocket({ origin, authenticate })` to create the upgrade handler. Pass it a Web Request and a callback that validates the handshake, enforces a payload limit and returns the open socket. The dispatcher checks the destination, browser origin and principal, then calls the route's optional `authorize`. Only `true` from that callback allows the upgrade. HTTP middleware applies to HTTP requests only.

Send a returned rejection response to the client. Once upgraded, the handler settles with `undefined` after disconnect. `open` can return a cleanup function. A disconnect, request abort or service replacement aborts the signal and ends the socket. The host waits for cleanup before closing the old service. See [socket lifecycle tests](test/plugin-http.test.ts) and the [Node listener adapter](../../apps/workspace/src/http/plugin-socket.ts).

For incoming events, `defineWebhook` from `@tome/kit/http/webhooks` defines a public POST route. Set a byte limit and event schema. Verify the original bytes with a sender-specific verifier or `hmacWebhookVerifier`. The latter signs the millisecond timestamp, a period, delivery ID, a period and the exact body in that order. Use a key of at least 32 bytes. The default headers are `x-tome-timestamp`, `x-tome-delivery` and `x-tome-signature` (lowercase hexadecimal).

Supply `openWebhookReceipts(db, namespace)` to retain delivery IDs through restarts. The inbox reserves a verified ID for its route and plugin until the signature expires. Repeats return 409 even if the handler failed. Use a durable job or a downstream idempotency key for effects that need separate recovery. `memoryWebhookReceipts()` forgets reservations on exit. See [delivery tests](test/plugin-webhooks.test.ts).

### Move one plugin's data

Open `openPluginArchive` from `@tome/kit/sqlite` with the observed database, plugin name, version, authorization callback and document schema or table declarations. Return the result as `archive` from the matching service. Use `pluginScope(plugin, address)` for the document collection and each table's `scope` column. Declare payload columns on the host, using `"bytes"` for blobs. Table text must be well-formed Unicode. The archive preserves embedded zeroes using SQLite’s `json_quote` function. List parent tables before their dependents. Include `scope` in unique keys and foreign keys that belong to a single address. Restore and removal roll back if a trigger or foreign key cascade writes additional rows. Declare dependent tables together in parent-first order so removal can delete children first. An independent plugin that still references those rows must release its own links before the operation can proceed.

Read `host.pluginData(name, principal, address).export()` to obtain a JSON string. Treat it as private data. `restore(text)` writes into an empty destination. For a different address, specify `from`. To replace existing data, pass its last export as `expected`. `remove(expected)` uses the same check. Before committing, the transaction reads back the document bodies and table rows and checks authorization again. The restore rolls back if a trigger rewrites data, a column coerces a value to another type, a row is skipped, an export is oversized or a uniqueness check fails. This includes conflicts on tables that normally replace or ignore duplicates. Set `migrate` to transform older payloads before validation. The default limits are 50,000 records and 32 MiB. See the [two-database example](test/plugin-data.test.ts).

## Stage a plugin package

Create `new ModulePackages(dataDir)` from `@tome/kit/plugins/node`. Use `stage({kind: "npm", name, version})` for an exact version. For Git, supply the repository and one of `commit`, `branch` or `tag`. Pass `{ signal }` as the optional second argument to cancel staging. For a [collection](../../apps/workspace/docs/app-extensions.md#install-from-git-or-npm), select one member by its name in `tome.plugins`.

```ts
import { ModulePackages } from "@tome/kit/plugins/node";

export function reviewNotes(dataDir: string, repository: string) {
	const packages = new ModulePackages(dataDir);
	return packages.stage({ kind: "git", repository, branch: "main", plugin: "notes" });
}
```

`review.ref` identifies the requested branch or tag. `review.source.commit` for Git always records the full commit that was staged. Moving a ref does not change the review. Git sources must include a root lockfile. npm staging creates one before installing. Each collection member has its own offer ID and uses the root dependencies. Only archives from the selected registry are allowed. Staging disables lifecycle scripts and Git hooks.

Pass `review.stage` and `review.revision` to `read` to show the executable. Keep the two values together. Moving the review to a different stage invalidates both reading and accepting it. After explicit review, call `accept(stage, revision)` to verify the files again and save an offer. Pass the returned path to `ModuleSource` and require `review.moduleRevision` during [activation](#update-and-recover). Staging and accepting an offer do not import the code. Your application decides when it can run. Plugins have the privileges of the importing process.

For [plugin dependencies](../../apps/workspace/docs/app-extensions.md#install-from-git-or-npm), use `stageGroup(target, { signal, installed })`. The optional `installed(id, name)` returns the enabled package version when the source and exported plugin match. The returned reviews put missing dependencies first and the requested plugin last. Read and show every executable. Use `discardGroup(reviews)` when the review ends without acceptance. It tries every removal and warns on a cleanup failure so the caller can still report the original problem. Check that the active versions and the owner's permission still match the review before the change.

With the host's exclusive lock, call `acceptGroup(reviews, publish)` with the complete ordered set. During the synchronous `publish(offers)` callback, save the new selections through `RevisionStore` in the same data directory. A throw restores the old offer and selection files. On startup call `clearPending()` before `list()` to recover an interrupted publication. Use `discard` for every stage in a cancelled review. The host owns authorization, service lifetime and dependency checks for future changes. File recovery cannot undo external effects of imported code.

If you prepare a package yourself, `new ModuleSource(entry, { root })` bundles the complete import graph, including an `.mjs` entry. Every bundled input must be inside `root`. A standalone `.mjs` without `root` is treated as a prebuilt file. Check `source.bundled` to see whether installation requires a reviewed build.

If a package uses your host API, give `ModulePackages` the exact static ES imports your application provides. Map each name to an absolute file path. The review shows the import name and includes the rest of the package code. Set up the same mapping in each worker. For a trusted revision whose bytes you verified, load its entry with the regular Node module cache.

```ts
import { loadModule, ModulePackages } from "@tome/kit/plugins/node";

export function loadApproved(dataDir: string, apiFile: string, verifiedFile: string) {
	const packages = new ModulePackages(dataDir, { imports: { "@example/app/v1": apiFile } });
	return packages.load(verifiedFile, (path) =>
		loadModule(path, (_, exports) => exports.default, { cacheBust: false }),
	);
}
```

After verifying the staged code with `read`, use `matchesOffer(review)` to check that the saved offer has the same source, dependency lock and verified files. Also check that the selected module is enabled and running that revision before skipping an update. Use `list()` to recover accepted offers, `discard(stage)` to cancel a review and `forget(id)` after removing an installed package. By default, `list()` rejects a damaged offer. A host that verifies the installed copy independently can pass `list((id, name, cause) => …)` to report and skip damaged package files. An invalid catalog record still stops loading. Use `clearPending()` only with an exclusive lock during startup. Staging requires Git for repositories, npm and esbuild. Each package tree is limited to 128 MiB, 20,000 files and 4,000 dependencies. The resulting module may contain up to 8 MiB. [Offline tests](test/module-packages.test.ts) use a local registry and repository.

## Watch trusted local modules

Use `loadModule(path, read)` for one import. Use `watchModules` during development to load entry files and follow changes to relative ESM imports. These functions **execute the files with the permissions of your Node process**. For a file from someone else, [inspect and approve the revision](docs/live-application.md#replace-a-plugin) first.

For example, create a trusted `title.mjs` beside your script containing `export default "Inbox"`. Run this code in a Node application that already stays open, such as a server.

```ts
import { watchModules } from "@tome/kit/plugins/node";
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

The watcher compares file identity, size and timestamps after a burst of events. Duplicate notifications for the same revision leave the service running. Call `await title.reload()` to refresh by hand even if those values are unchanged. Overlapping requests share a single follow-up pass through `coalesceReload` from `@tome/kit/watch`. Call `title.close()` during shutdown. For immutable staged files, `loadModule(path, read, { cacheBust: false })` uses the regular Node module cache.

## Update and recover

Declare dependencies in `requires`. The host starts dependencies first. If startup fails, it closes the services that started in reverse order. For live replacement, use a version 1 service with `reload: "live"`. To change several definitions or switch their dependency order, pass an array to `host.reload([source, editor])`. The host groups replacements linked by current or proposed dependencies and role inheritance, including paths through unchanged plugins. Each group switches in one publication. If a group fails to prepare, it stays on its old versions and the host still tries unrelated groups. When several groups are involved, catch `PluginReloadError` and inspect `updated` and `failed` before retrying. Each failure includes the affected `plugins` and original `cause`. If a coordinator throws after publishing a group, the host warns and counts that group as updated. Retry only the unpublished groups. A duplicate replacement name rejects the whole request.

Use `host.reload([source, editor], { atomic: true })` when services depend on each other in ways the host cannot infer. A subclass can return shared ownership keys from `reloadKeys(plugin)` to coordinate transfers even when a contribution changes hands.

Return an object from `start`. When supplied, `handle` and `close` must be functions. A failed start or invalid handler leaves the existing service active. After a swap the old service finishes in-flight requests before it closes. Calling `host.close()` stops new requests and resource access while the host drains work already in progress.

For services you prepare outside the host, pass their `PluginService` instances to `host.start(context, services)`. Use [`host.mount(services, apply)`](test/plugin-mount.test.ts) to replace this list. Include the same instance for each service you want to keep. Call `publish()` once inside `apply` to switch. If startup or staging fails, the host closes the new instances. Create fresh instances for a retry.

`host.handle(request)` tries the mounted services first and then the configured services in dependency order. Returning `false` passes the request to the next service. If a reload finishes during that wait, the next service receives the request on its new revision. A service already handling the request can finish before it closes.

Read `host.plugins` for the configured definitions, even before startup. Read `host.snapshot()` for active plugins, each with its definition, revision and shared resource status. Treat definitions as immutable. The snapshot is empty before startup and after shutdown. It keeps its identity until a successful change. Use `host.subscribe(listener)` or `useRegistry(host)` to refresh a UI when the selection changes. The listener runs after the switch, even while the old service is finishing earlier work. Call the returned function to unsubscribe. A failed replacement leaves the current snapshot in place.

To replace an agent contribution and its service together, a `PluginHost` subclass must implement `coordinateReload(context, changes, publish)`. Each change includes the previous definition, next plugin and its new revision. Validate the contributions and call `publish()` once inside the registry switch before it becomes visible. Return without publishing or throw before publication to reject the change. An expired callback cannot publish later. Use `track(name, revision, run)` for tool calls tied to a service. It refuses new calls against an old revision and waits for active calls before cleanup. A host without this coordination can reload services that have no agent contribution.

`RevisionStore` stores files by content hash and publishes the selected revision through an atomic rename. Supply the SHA-256 digest of a stable source identity as the module ID. Serialize changes for each ID. Keep the mutable selection returned by `read` and pass it to `publish` for the next decision. The store updates the selection’s `history` with the last 50 numbered decisions. If the write fails, the previous history remains intact. Verify a staged file with `isStaged` before loading it. Use `stagedRevision(path)` for the same check when the loader also needs the verified module ID and revision. A failed decision includes a `failure` stage of `source`, `stale`, `validation`, `activation` or `save`. Older records can omit that field. When using `applyModule`, preparation can attach a service, version or reviewed package requirements (`release`) to the candidate. Updating the code clears the previous release metadata. Rolling back restores the requirements saved with the earlier revision. The host checks the staged revision and enabled state before activation and checks both again with the file contents at publication. A digest detects changed content. You must decide which code to trust.

`SessionPool.changeModules` captures the input file list once and stages the same selection across participating workers. For an empty pool and a versioned bundle, the host can supply `checkIdleModules(files, contract)` to verify the candidate before saving. A rejection keeps the previous selection. If the save fails, the pool rolls back staged code. If activation fails after the save, the pool retires the affected worker. Workers that exit during the update receive no further commands. A replacement loads the saved selection. Await `pool.close()` before releasing the session store so any exit callbacks already running can finish.

Read `pool.moduleStatus()` to compare worker acknowledgements with the saved selection. A launcher can expose `moduleRevisions` as an array of verified `{ id, revision }` pairs. Update the array only after the worker has installed its registry. An empty array confirms that the worker has no managed modules. An absent or invalid report yields `unreported`. A worker that rejects staging keeps its last active revisions. A worker that exits during a change remains `retired` until a replacement starts or the next change begins.

## Share state between views

Run [`node examples/shared-state.ts`](../../examples/shared-state.ts) to see a committed SQLite change update a terminal. For local data, call `openState(db.source(read))` on an observed database. For remote data, use `openState(replicaSource(options))`. Share the returned store between renderers. Each call to `subscribe` returns its own unsubscribe function. Subscribe first, then read `getSnapshot()` for the initial render.

Wrap shutdown in `closeOnce(cleanup)` from `@tome/kit/observer` when a listener can close its own host. The first call starts cleanup immediately and supplies its arguments. A call from an abort handler or a later caller receives the same promise, including any failure.

Use `ListenerSet` from `@tome/kit/observer` when implementing your own source. Subscribing the same function twice returns one cleanup handle. Iterate `snapshot()` for each update. Removing a listener takes effect immediately, including during delivery. A replacement waits for the next snapshot. Call `clear()` to detach the current listeners. A new subscription made during cleanup survives. For a single resource, `detachOnce(cleanup)` releases it on the first call and returns `false` on later calls.

React can use its built-in hook directly. A parent service opens the store once and closes it when the view is retired.

```tsx
import { useSyncExternalStore } from "react";
import type { ReactiveState } from "@tome/kit/state";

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

The feed retains 256 changes by default. Configure `retain` to limit entries for the whole feed. A missing change, an expired position, a different source or a future position causes a fresh snapshot. Store the feed in a file to recover it after a host restart. You can reopen existing feeds and mirrors on a read-only connection for `read()`. Use a writer for `write`, `writeIn`, `pull` and `clear`. Clear any client cache on sign-out or access changes. The cache supports resuming reads. The host commits writes. An [offline draft](#save-a-draft-offline) stays local until the host accepts it. Keep external side effects out of the write callback.

### Keep a local copy in SQLite

Run [the two-store example](../../examples/shared-state.ts) to update a live view and a separate SQLite copy from the same feed. A mirror holds **one projection** for a single user. It has one authoritative writer. For changes from several people, submit edits to the owner through a document or object. Use [offline drafts](#save-a-draft-offline) for edits awaiting submission.

```ts
import { openMirror } from "@tome/kit/sqlite";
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
import { awaitWithContext, BACKGROUND_CONTEXT, withCancel } from "@tome/kit/context";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";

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

Queued SQLite statements capture byte parameters when you call `run`, `runCounted`, `get` or `all`. You can reuse a scratch buffer immediately. This guarantee starts at the statement call. A transaction callback that reads an outer variable later still sees that variable's current value. Adapter authors can use `withSqliteBindings` from `@tome/kit/sqlite` on their own rest parameter list before queuing work.

The Cloudflare SQLite adapter copies the selected bytes of a `Uint8Array` view. For a Node `Buffer` view, its existing binding contract passes the entire backing `ArrayBuffer`, including bytes outside the view. To bind only a Buffer view's selected bytes, pass `new Uint8Array(bufferView)`.

The tarball includes the [JSONL guide](docs/sqlite-jsonl.md), [context types](dist/context/index.d.ts), [SQLite interfaces](dist/sqlite/index.d.ts) and [output types](dist/output.d.ts). A host without `node:sqlite` needs another database adapter.

See the [public API by import path](../../docs/api/kit/README.md) for all entry points and signatures.
