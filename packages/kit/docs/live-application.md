# Build an application with live data

Give an editor permission to submit a chapter for a word count. Let a reader see the count change without polling a route. You need Node.js and the built `@tome/kit` package. This example uses no model, agent runtime, or desktop installation.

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

### Read two related views together

Two independent calls can see different commits. If both providers were created with `sqliteObject` on the same database handle, use `readSqliteObjects` from `@tome/kit/objects` on the host. It checks each key, the current caller’s access and the allowed view fields in one SQLite snapshot.

```ts
const summary = await readSqliteObjects(db, member, signal, async (read) => {
	const budget = await read(budgets, projectId);
	const expenses = await read(totals, projectId);
	return { remaining: budget.limit - expenses.spent };
});
```

Await all reads inside the callback. The reader expires when the callback returns. A denied view, an aborted request or a provider from another database fails the operation. Read each live view independently when the calls need different databases or hosts.

## Connect a second process

Authenticate the connection in your application. Select the principal on the server. A client sends the object type, version, and key. Never derive the principal from those fields.

| Where the client runs | How to connect                                                                                                                                                                                |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Same process          | Pass `host.connectObjects(principal)` to `openObject(link, contract, key)`.                                                                                                                   |
| Separate process      | Call `serveObjects(link, channel)` at the owner and `connectObjects(channel)` at the peer. Give each channel an ordered frame stream and an abort signal. Abort on exit or transport failure. |
| Browser               | Pass an open WebSocket to `socketChannel` on each side. Use `webObjects` from `@tome/kit/web` for automatic reconnection. Provide fresh credentials when you open a new socket.               |
| HTTP only             | Use `objectRoute` with Node or `fetchObject` with Web Requests. Set a request size limit. Use `openHttpObject` for a view that refreshes on demand, on a timer, or on application events.     |
| Another trusted host  | Use `forwardObject` with an authenticated upstream link and a local access check. Resolve the upstream key on the host. Both services must allow the action.                                  |

Each connection owns its own handles. Opening the same key and contract version twice on one connection shares the activation. Release both handles. The first requested operation must pass its access check before the provider opens. Forwarded subscriptions share an upstream handle only for the same selector and lifetime. If opening the subscription fails, a later read can retry. Store shared data outside the activation when clients use different connections or versions. For presence, call `host.presence(contract, key, project)` and project only the fields you intend to show. Two connections can belong to the same person.

## Bind a view

### Observe part of an object

Use the aggregate view for a small record. If different screens read different parts of it, declare members on the contract. Supply the matching handlers in `provideObject`. For a SQLite service, return the field, keyed and query handlers from `members(sql, scope)` so they run in the authorized transaction.

| Declaration                         | Client operation                                 | Result                  |
| ----------------------------------- | ------------------------------------------------ | ----------------------- |
| `fields.title = { value }`          | `client.field(book, id, "title")`                | The current title       |
| `keyed.page = { key, value }`       | `client.keyed(book, id, "page", 2)`              | One page                |
| `queries.search = { input, value }` | `client.query(book, id, "search", { text })`     | A live result set       |
| `events.saved = { value }`          | `client.on(book, id, "saved", receive, onState)` | An unsubscribe function |

Use TypeBox schemas for the keys, inputs and values. Subscribe to a field, page or query just as you would a view. Call `host.invalidate(book, id, { kind: "keyed", name: "page", key: 2 })` to refresh only page two. Omit the selector when a write affects several views. tome holds events emitted during setup until the listener opens and the host checks access again. Failed setup discards those events. Ending a subscription cancels outstanding delivery checks. If a custom listener is still opening, the host stops waiting immediately and runs its cleanup when it arrives. A stream closes if more than 256 events await delivery. The optional `onState` callback reports `loading` while connecting, `ready` when listening and `unavailable` when access ends or the link goes down. A pause during registration keeps the listener unavailable until service resumes. Events sent during the pause are discarded. A new connection subscribes again. Use a query or a persistent change feed for events that must survive a disconnection.

### Serve an ordered query

Use `createObjectIndex` from `@tome/kit/objects` when a provider serves both individual rows and a sorted list from memory. Define the row schema once. Declare a query with a positive integer input and a result of `{ items: Row[], hasMore: boolean }`.

```ts
const card = Type.Object({ id: Type.String(), score: Type.Integer() });
const scores = createObjectIndex(card, {
	capacity: 500,
	key: (row) => row.id,
	compare: (a, b) => b.score - a.score,
});
```

Call `scores.set(row)` to insert or replace a row. Use a stable, nonempty string key and a pure comparison function. The index rejects writes from key, comparison and visibility callbacks. Subscribers can write after an edit completes. Equal scores sort by key. Invalid rows and new keys beyond capacity leave the index unchanged. Call `scores.remove(id)` to remove a row. A lookup with `scores.get(id)` returns the immutable row or `undefined`.

In `open`, return `close: scores.subscribe(invalidate)` to refresh the object's readers after an edit. In the query handler, return `scores.page(limit, visible)`. The predicate checks each row for the current caller before the index counts the page or computes `hasMore`. Omit the predicate only when the caller may see all rows. Apply the same policy to keyed reads. Request a larger limit to show more rows. See the [live query and permission tests](../test/objects-index.test.ts).

### Limit access before sending data

Keep `allow` as the gate for the whole object. Use `permissions.grants` to return current grant names. Declare the rule for each restricted member or method. For example, `methods: { publish: { all: ["write", "publish"] } }` requires both grants. Use `any` to permit at least one. Undeclared operations still follow `allow`.

Protect an aggregate property separately with `permissions.view`. If you define a contract named `board`, check its rules with `satisfies ObjectRules<typeof board>` from `@tome/kit/objects`. TypeScript checks the declared names, rejects rules for missing member groups and accepts only optional properties under `view`. A hidden property must be optional with no default so validation cannot recreate it. A separate `fields` permission controls a direct field subscription. For dynamic grants, call the change callback supplied to `permissions.subscribe` as soon as rights change. The host revokes outstanding handles. A new lease uses the new grants. SQLite handlers can derive grants from the current transaction scope. [Permission tests](../test/objects-members.test.ts) exercise guest responses, event delivery and revocation.

At each asynchronous permission check, the binding checks for cancellation or revocation again before starting a read, method or event subscription. Closing the binding stops delivery and releases its listeners. A handler that has already started should observe its signal and stop at a safe point. Cancellation cannot undo a committed write.

Cancelling an open view stops an outstanding permission check. If the host already issued a handle and its reply is in transit, the host releases that handle without dropping unrelated views. When you release a field, query or event stream, the host cancels any pending permission check for that handle. A failed member check revokes that handle and reports the cause to `ObjectHost` through `onError`. Other readers keep their access. If the check for the whole object fails, all its handles on that connection close. A compatible service swap keeps the handles and cancels outstanding reads and calls. The previous service can still finish work that ignored cancellation. Its old response or error does not reach the view. Check the outcome before retrying a write.

### Send bytes and connect different versions

Declare `bytes({ maxBytes: 1048576 })` in a method input or result. Pass a `Uint8Array`. In a record, the declaration applies to keys that match the record pattern. Declare `additionalProperties` to give other keys their own schema, for example a string label beside numbered byte segments. The WebSocket transport sends just the selected bytes of a view, including nested segments. Each input or result accepts up to 1,024 segments totaling at most 4 MiB. The default socket frame limit of 4 MiB also includes metadata. Set a matching socket payload limit. For process channels, select a transport that preserves typed arrays.

Use JSON schemas for object keys, views, member values, and query inputs. `defineObject` rejects byte declarations there. HTTP routes and JSON changes reject a binary method before it runs, even when only its result contains bytes. Use `openObject` on an object link to call it.

To accept an older client, pass `acceptObjectVersion(current, previous, adapter)` to the host. Map the old key to a current key and the authorized current view to the previous shape. Map each old method to one current operation with its input and result conversion. Supply `member` for older fields, queries and events. Keep mappings deterministic. Each operation uses the current service's permissions. The host rejects versions without a mapping. See the [two-version test](../test/objects-versions.test.ts).

When a replacement adapter rejects an existing key or maps it to a different identity, the host revokes those handles. Other clients continue with the replacement. The host reports a thrown mapping error through `onError`.

HTTP clients created with `openHttpObject` send the contract version as `objectVersion` on reads and writes. The route resolves the current object key from the request and the authenticated caller. A registered adapter projects that authorized binding into the older representation. An old key in a URL must still resolve to a current key in your route. Cache entries for different representations are separate.

Both `objectRoute` and `fetchObject` capture the adapters when you register the route. They reject duplicate versions. Register a new route to change the projections. A request without a version gets the current contract. If existing clients predate version selection, set `defaultVersion` to a supported earlier version. A malformed or repeated parameter returns 400. An unknown version returns 409 before a write can run. Reopen with a supported client.

### Record contract changes

Use `books.review(nextContract, mappings)` before calling `books.next(nextContract, mappings)`. Read `revision.changes` for the proposed change list and `required` for every missing conversion. A group such as `methods` identifies the old name that needs handling. The review leaves the published revisions intact. Incorrect renames still throw. A complete mapping must also return valid data when it runs.

The host captures conversion functions when you register an adapter. A history records its conversions when you call `next`. Editing the original mapping later leaves connected clients on their registered version. Install a replacement service to switch the mappings for those clients.

Use `objectHistory` from `@tome/kit/objects` to publish a sequence of compatible releases. Start with the oldest contract you still support. For an additive release with ordinary object fields, call `objectHistory(first).next(second)`. An older client sees only its declared properties and operations.

An older view may have a rule that checks the entire object. For example, with `minProperties: 1` a newer view can satisfy the minimum using only a new field. Dropping it would leave the older client with an invalid empty object. If the older view uses object-wide validation and its fields or schema change, supply a `view` conversion that preserves the rule. An unchanged view and ordinary additional-property restrictions need no conversion.

When a name changes, put the old name on the left and the current name on the right. This example assumes the second release renamed a view property, a method and an event. The service implements the second release.

```ts
const books = objectHistory(first).next(second, {
	rename: {
		view: { title: "name" },
		methods: { rename: "save" },
		events: { edited: "saved" },
	},
});
const host = new ObjectHost([books.serve(service)]);
```

You can also rename entries in `fields`, `keyed` and `queries`. Read `books.revisions` for the version numbers and a frozen list of additions, removals, renames and schema changes. Each `next` returns a new history. Keep the declarations in source so each host can build the same history on startup.

Keep key and method schemas stable for automatic translation. For an incompatible change, supply the conversion in the same call to `next`. For example, if the next `save` takes and returns a record, use the following mapping.

```ts
const thirdRelease = books.next(third, {
	methods: {
		save: (name) => ({ method: "save", input: { name }, result: (record) => record.name }),
	},
});
```

Use `key` to convert an old key, `view` to project an authorized view, and `member` for an incompatible or removed selector or event. Return `undefined` from `member` to deny that selector to an older client while its other fields keep working. The history rejects unknown names, collisions and missing conversions before a client opens. A call passes through each conversion to the current service. The service checks permissions and both versions check their inputs and results. See the [three-version tests](../test/objects-history.test.ts).

### Route to a machine

Set the contract's `host` to a kind such as `"worker"`. Create one `ObjectRoutes` directory and register each permitted address with `routes.register("worker", address, connect)`. The connector receives the authenticated principal, address, kind and lifetime signal. Return a dedicated authenticated link. Install `routes.route(contract, { allow, address })` on the gateway. The address function chooses a registered destination. You can also map the key.

Both ends check access. Call the registration's disposer when a machine leaves. It closes active links, drops late connections and stops pending calls.

For a temporary outage, call `const resume = routes.pause("worker", address)`. This closes the destination's links and keeps its registration. Call `resume()` when the destination is ready. If several callers paused it, each must release its own pause. After resuming or registering a replacement, call `await view.refresh()` on each mounted view. Check the outcome of an interrupted write before retrying. See the [routing tests](../test/objects-routes.test.ts).

To restore mounted subscriptions automatically after a controlled pause, set `refreshOnResume: true` in `routes.route`. Keep `allow` tied to current session and access records. The connector must authenticate each new link. During a pause the gateway stops delivery and observers drop cached values. On resume the gateway checks access again, opens a fresh destination link and restarts authorized reads and event subscriptions. It never repeats a method or recovers missed events. Signing out, releasing a handle or removing the registration ends that subscription.

### Mount and release views

Call `client.view(contract, key)` on an `ObjectClient`. Reuse that view for the lifetime of the selected item. Subscribe before the first read. Show `loading`, `ready`, or `unavailable` according to `getSnapshot()`. Unsubscribe when the item leaves the screen. An eager `openObject` also needs `await view.release()`.

- For React, call `bindReact(useSyncExternalStore)` once. Use `useResource(view)` for object views and `useSnapshot(source)` for a local store or catalog.
- For a terminal, use `bindTerminal(view, render, submit)`. Return a screen for each state, then call `launchTerminal`.
- For local projections, use `memoryState(initial)` and `derived(read => ...)` from `@tome/kit/state`. Read your dependencies through `read`. When a branch changes, the derived value stops following unused inputs. If a calculation throws, `getSnapshot()` reports the error. Call `view.subscribe(onChange, onError)` to receive one error per failure and keep watching, even when the initial read fails. Recovery calls `onChange` even if the result equals the last good value. Without an error callback, a failed initial subscription throws. Already subscribed views keep watching for recovery.

If you cancel an open while access is being checked, the client returns any handle granted late. If subscribing fails and the server refuses to release that handle, the client closes the connection to free its leases.

Pass `{ signal }` as the third argument to `view.call` to cancel an HTTP or object request. A live resource accepts the signal directly in `change(input, signal)`. If the write has already finished, cancellation ends your wait while other subscribers can still receive the refreshed view. A released or revoked object drops any result still waiting for that refresh.

A method call normally requires a ready view. To let the user act while the first authorized read loads, create a mounted view with `client.view(chapter, id, { waitWhileOpening: true })`. The client copies the input and waits on the current connection. Pass `{ signal: AbortSignal.timeout(5000) }` to the call to bound the wait. A denial, cancellation, replacement connection or final unsubscribe rejects the pending call. An unmounted view or a disconnected client rejects immediately.

On reconnect the client discards the old view and reads it again. It never retries a method. A server may have committed a write before the connection failed. Look up the request ID before you retry. A transport fallback must authenticate the same user and enforce the same access policy. A refused object does not trigger the fallback.

## Replace a plugin

Use `defineCatalog(name, schema)` for contributions such as commands. Return `catalog.item(id, value)` entries in `contributions`. Read `host.catalog(catalog)` to see committed entries. A duplicate ID or an incompatible schema prevents activation. Publish a filtered object view if clients need catalog data.

Live reload is opt-in. Set `reload: "live"` in both calls to `definePlugin`, including the one that starts the service. Keep the same name. The host checks the complete `requires` graph. To update several services together, pass them as an array to `host.reload`. The example uses the default restart policy. To try a live update instead, add `reload: "live"` to `library` and run `await host.reload({ ...library, version: "2" })` after submission and before `jobs.runNext`.

The host stages the services, catalog, and objects together. It retires obsolete handles, rebinds compatible objects, and lets pending request handlers finish. Increase the object contract version when its schema changes. To disable a service, use `await host.setEnabled(plugin, false, saveSelection)`. The callback saves your application's choice before publication. Call `host.revokeObjects` when a session loses access. See [Update and recover](../README.md#update-and-recover) for plugins that also contribute to an agent registry.

In Node, `@tome/kit/plugins/node` also supports reviewed files. Install the optional `esbuild` peer to compile TypeScript. Use a separate private directory for revisions.

1. Use one `RevisionStore` per directory and a stable ID from `sha256Hex`. Take a [process lock](../README.md#run-a-worker) before running a single-owner service.
2. Call `restoreModule(store, id, source)` before loading the selected module. Verify the file against its saved hash.
3. Call `ModuleSource.inspect()` for the offered revision. Inspecting compiles the source without importing the result. The build cache checks the entry path, host import mappings, compiler and input files before reuse. Changing the entry or its mappings requires a fresh build. Check the revision before executing trusted code.
4. Call `applyModule` with the reviewed revision and last change number. Recheck permission in `check`. Validate the new service in `prepare`. In `activate`, call `publish()` once, at the synchronous switch to the new service.
5. Keep the previous service until the switch succeeds. A failed candidate leaves the saved selection in place. If the store is writable, its history records the failure. A rollback selects the retained previous file by hash. The store retains up to 50 decisions.

An imported module runs with the host's permissions. A rollback cannot undo an external effect from its code. Stop incoming requests, close the host, stop workers, and close the database before releasing the process lock.

## Recover interrupted work

For a continuous worker, call `jobs.serve({ signal, run, finish, onError })`. Use the same concurrency limit on workers that share a queue. Report progress with `report`. Pass the job signal to cancellable operations. Use `send` and `receive` to deliver input in order. Both operations check that SQLite changed a row. If a trigger suppresses the write, the operation throws and the transaction rolls back. `receive` validates the first waiting input before removing it. An unreadable input stays at the front of the queue for repair. A valid `null` input is delivered when the schema allows it.

If a worker stops while waiting for SQLite, an unclaimed job stays queued. For an active job, a pending progress update or input read rolls back if the worker stops before the transaction callback finishes. A retry can still receive that input. Shutdown also skips a `finish` callback that has yet to start.

A worker renews its lease while it runs. An expired lease prevents the old worker from publishing a result. Call `recover()` or claim another job to mark expired jobs as `interrupted`. Inspect `get(id)` or `list()` and reconcile external effects before you call `retry(id)`. Consumed input stays consumed. A retry starts a new attempt. A cancelled job cannot restart.

**Review is the default.** Set `onInterrupt` on `openJobs` to change how the next recovery or claim handles interrupted jobs of that version. Give workers in the same queue the same policy.

| Choice               | After interruption                                                                                                                                          |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `"review"`           | Preserve progress and wait for a decision.                                                                                                                  |
| `"cancel"`           | Cancel the job and discard unread input.                                                                                                                    |
| `{ maxAttempts: 3 }` | Allow up to three attempts including the original. Each retry clears progress and keeps unread input. An interruption on the last attempt waits for review. |

A recovery sweep uses one timestamp for the batch. Cancellation and removal of unread input commit together. If the job stays interrupted, its unread input stays available for review.

Before you allow a retry, consider what happens if the receiver accepted a request just before the worker died. For a receiver that supports idempotency keys, send `await job.operationKey("publish")` with the request. The key is stable across attempts and schema upgrades. It depends on scope, queue name, job ID and the action name. Use a distinct scope for every source sharing a receiver and a different action name for each separate effect. The receiver must remember keys long enough to cover the entire retry period. Otherwise keep review enabled. A database commit cannot make a request to another service atomic.

## Upgrade a job contract

Choose a new positive version when you change any of the four schemas or their validation rules. `openJobs` takes a copy of the schemas. `upgradeFrom` captures the previous schemas and conversion functions before it starts the transaction. Reusing an object for another version leaves the running queue and upgrade unchanged.

Opening a different JSON schema for a recorded version fails. Keep custom validation functions consistent across workers because SQLite records only the JSON definition. A queue created before schema tracking records its contract on the first writable open. A reader can inspect existing work without registering a schema.

Use `await jobs.versions()` to see counts by version and status, including jobs this worker cannot claim. Stop submitting to the old version, let running jobs drain, then call `recover()` to mark expired leases. Take a backup before migrating. Use `upgradeFrom` on the new queue.

```ts
const current = { ...previous, version: 2, request: Type.Object({ text: Type.String() }) };
const jobs = await openJobs(db, current, { scope: "reading-group" });
const changed = await jobs.upgradeFrom(previous, { request: (text) => ({ text }) });
```

The example changes a plain text request into an object. Supply synchronous conversions for any changed `request`, `input`, `progress` or `result` values. Omitted conversions pass the existing value to the new schema. Each old and new value must validate. IDs, timestamps, attempts, statuses and unread input order survive. A running job, an invalid value or a failed write cancels the entire transaction. Each upgrade returns the number of jobs moved. Running the same conversion again returns zero unless new work arrived for the older version. [Restart and upgrade tests](../test/job-queue.test.ts)
