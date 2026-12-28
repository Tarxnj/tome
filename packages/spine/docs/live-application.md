# Build an application with live data

Give an editor permission to submit a chapter for a word count. Let a reader see the count change without polling a route. You need Node.js and the built `@tome/spine` package. This example uses no model, agent runtime, or desktop installation.

## Run the example

From the repository root, run the following commands.

```sh
npm run build
node examples/live-application.ts
```

Expect `The reader received a live word count of 3.` The process closes both connections and the database. Open the [example](../../../examples/live-application.ts) to change the text. Update the expected count to match your text.

The example keeps the database in memory. For a restartable service, open a private database file, run your schema migrations, and keep a stable queue scope. Use the [SQLite guide](../README.md#save-a-document) for the store.

## Decide who owns each value

| Value                          | Owner                                        | Lifetime                                           |
| ------------------------------ | -------------------------------------------- | -------------------------------------------------- |
| Chapter, count, and request ID | Application database                         | Until the application removes the record           |
| Pending work and input         | `openJobs` on the same database              | Across process restarts with a persistent database |
| Access decision                | Service that checks the authenticated member | Each read or operation                             |
| Connection and handles         | `PluginHost` or `ObjectHost`                 | Until release, disconnect, revocation, or shutdown |
| Displayed result               | Client view                                  | While a caller holds the view                      |

## Set up the service

1. Define the shared key, view, and method schemas with `defineObject`. Pick a unique name. Increase the contract version when the wire shape changes. Keep credentials and server code out of the shared module.
2. Wrap the database in `openObservedSqliteDatabase` before you give it to the queue or service. Use the same journal for every writer. A write through an unobserved connection can bypass the journal. If a trigger suppresses a required journal insert, trim or retention update, the transaction rolls back without notifying readers.
3. Create the queue with `openJobs`. Give the job a stable name and version. Each scope has its own job IDs.
4. Provide the object with `sqliteObject`. In `authorize`, check the key and the requested action against the authenticated member. Throw to refuse a request. Return only the scope your handlers need.
5. Return the service in `objects` from a plugin's `start` callback. Call `await host.start()` before you accept requests.

To expose a service without a plugin host, create `new ObjectHost([service])` and call `connect(principal)`. Use `provideObject` for an in-memory service. Check rights in `allow`, call `invalidate()` when an external value changes, and release resources in `close`.

## Commit the request and its result

The editor calls `submit` with a chapter ID and text. In the method, use `jobs.submitIn(tx, id, text)` and the supplied transaction for the chapter row. A rollback cancels both writes. If a retry carries the same text, `submitIn` returns `false`. Reusing the ID for different text or a different job version fails. Both `submit` and `submitIn` capture the request when called. Changes to the caller’s object while SQLite is busy cannot change the saved request.

Run one job with `runNext(run, finish)`. Keep the slow work in `run`. Use `finish(tx, job)` for the last application write. The job result and the word count commit together. Invalid method results roll back the method transaction. Invalid job results fail the job.

The reader gets a new count through the journal. For a custom source, supply `subscribe(key, refresh, scope)` and return its cleanup function. A custom subscription replaces the journal watch. Include permission changes in your invalidations. If a grant disappears, revoke the connection or invalidate its object immediately.

## Connect a second process

Authenticate the connection in your application. Select the principal on the server. A client sends the object type, version, and key. Never derive the principal from those fields.

| Where the client runs | How to connect                                                                                                                                                                                |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Same process          | Pass `host.connectObjects(principal)` to `openObject(link, contract, key)`.                                                                                                                   |
| Separate process      | Call `serveObjects(link, channel)` at the owner and `connectObjects(channel)` at the peer. Give each channel an ordered frame stream and an abort signal. Abort on exit or transport failure. |
| Browser               | Pass an open WebSocket to `socketChannel` on each side. Use `webObjects` from `@tome/spine/web` for automatic reconnection. Provide fresh credentials when you open a new socket.             |
| HTTP only             | Use `objectRoute` with Node or `fetchObject` with Web Requests. Set a request size limit. Use `openHttpObject` for a view that refreshes on demand, on a timer, or on application events.     |
| Another trusted host  | Use `forwardObject` with an authenticated upstream link and a local access check. Resolve the upstream key on the host. Both services must allow the action.                                  |

Each connection owns its own handles. Opening the same key twice on one connection shares the activation. Release both handles. A handle from another connection cannot open that activation. For presence, call `host.presence(contract, key, project)` and project only the fields you intend to show. Two connections can belong to the same person.

## Bind a view

Call `client.view(contract, key)` on an `ObjectClient`. Reuse that view for the lifetime of the selected item. Subscribe before the first read. Show `loading`, `ready`, or `unavailable` according to `getSnapshot()`. Unsubscribe when the item leaves the screen. An eager `openObject` also needs `await view.release()`.

- For React, call `bindReact(useSyncExternalStore)` once. Use `useResource(view)` for object views and `useSnapshot(source)` for a local store or catalog.
- For a terminal, use `bindTerminal(view, render, submit)`. Return a screen for each state, then call `launchTerminal`.
- For local projections, use `memoryState(initial)` and `derived(read => ...)` from `@tome/spine/state`. Read your dependencies through `read`. When a branch changes, the derived value stops following unused inputs. If a calculation throws, `getSnapshot()` reports the error. Call `view.subscribe(onChange, onError)` to receive one error per failure and keep watching, even when the initial read fails. Recovery calls `onChange` even if the result equals the last good value. Without an error callback, a failed initial subscription throws. Already subscribed views keep watching for recovery.

If you cancel an open while access is being checked, the client returns any handle granted late. If subscribing fails and the server refuses to release that handle, the client closes the connection to free its leases.

On reconnect the client discards the old view and reads it again. It never retries a method. A server may have committed a write before the connection failed. Look up the request ID before you retry. A transport fallback must authenticate the same user and enforce the same access policy. A refused object does not trigger the fallback.

## Replace a plugin

Use `defineCatalog(name, schema)` for contributions such as commands. Return `catalog.item(id, value)` entries in `contributions`. Read `host.catalog(catalog)` to see committed entries. A duplicate ID or an incompatible schema prevents activation. Publish a filtered object view if clients need catalog data.

Live reload is opt-in. Set `reload: "live"` in both calls to `definePlugin`, including the one that starts the service. Keep the same name and ordered `requires` list. Both plugins must define `start`. The example uses the default restart policy. To try a live update instead, add `reload: "live"` to `library` and run `await host.reload({ ...library, version: "2" })` after submission and before `jobs.runNext`.

The host stages the services, catalog, and objects together. It retires obsolete handles, rebinds compatible objects, and lets pending request handlers finish. Increase the object contract version when its schema changes. To disable a service, use `await host.setEnabled(plugin, false, saveSelection)`. The callback saves your application's choice before publication. Call `host.revokeObjects` when a session loses access. See [Update and recover](../README.md#update-and-recover) for plugins that also contribute to an agent registry.

In Node, `@tome/spine/plugins/node` also supports reviewed files. Install the optional `esbuild` peer to compile TypeScript. Use a separate private directory for revisions.

1. Use one `RevisionStore` per directory and a stable ID from `sha256Hex`. Take a [process lock](../README.md#run-a-worker) before running a single-owner service.
2. Call `restoreModule(store, id, source)` before loading the selected module. Verify the file against its saved hash.
3. Call `ModuleSource.inspect()` for the offered revision. Inspecting compiles the source without importing the result. The build cache checks the entry path, host import mappings, compiler and input files before reuse. Changing the entry or its mappings requires a fresh build. Check the revision before executing trusted code.
4. Call `applyModule` with the reviewed revision and last change number. Recheck permission in `check`. Validate the new service in `prepare`. In `activate`, call `publish()` once, at the synchronous switch to the new service.
5. Keep the previous service until the switch succeeds. A failed candidate leaves the saved selection in place. If the store is writable, its history records the failure. A rollback selects the retained previous file by hash. The store retains up to 50 decisions.

An imported module runs with the host's permissions. A rollback cannot undo an external effect from its code. Stop incoming requests, close the host, stop workers, and close the database before releasing the process lock.

## Recover interrupted work

For a continuous worker, call `jobs.serve({ signal, run, finish, onError })`. Use the same concurrency limit on workers that share a queue. Report progress with `report`. Pass the job signal to cancellable operations. Use `send` and `receive` to deliver input in order. Both operations check that SQLite changed a row. If a trigger suppresses the write, the operation throws and the transaction rolls back. `receive` validates the first waiting input before removing it. An unreadable input stays at the front of the queue for repair. A valid `null` input is delivered when the schema allows it.

A worker renews its lease while it runs. An expired lease prevents the old worker from publishing a result. Call `recover()` or claim another job to mark expired jobs as `interrupted`. Inspect `get(id)` or `list()` and reconcile external effects before you call `retry(id)`. Consumed input stays consumed. A retry starts a new attempt. A cancelled job cannot restart.

The application owns the retry decision. If an external service supports idempotency keys, use a stable key for each external action. A database commit cannot make a request to a separate service atomic.
