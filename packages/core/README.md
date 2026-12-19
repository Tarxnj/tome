# `@tome/core`

`@tome/core` provides shared utilities used across tome packages. It contains no agent runtime, no document store, and no durable scheduler.

## Install and choose an entry

Use this package from a tome workspace or install its local release tarball together with `@tome/telemetry`. The package declares Node.js `>=22.19.0 <26 || >=26.15.1`. Contexts, JSON, engine contracts, watches, and output helpers also support hosts with the required standard JavaScript APIs. Select a SQLite subpath for the host that owns the database. Importing the root does not load SQLite adapters.

For a custom durable task, start with `defineCheckpointTask` from `@tome/core/engine`. Register its workflow and activities on your chosen engine. The phase result records what should happen next. Use `wf.step()` for direct control of replay.

## Subpath exports

| Subpath                        | Contents                                                                                                                                                                                                                                                                                                                      |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@tome/core`                   | Context, JSON, native observation and `snapshotScheduleOptions` for capturing a definition or update before a database write.                                                                                                                                                                                                 |
| `@tome/core/context`           | `Context`, `ContextKey`, `BACKGROUND_CONTEXT`, `TODO_CONTEXT`, `createContextKey`, `withContextValue`, `withTelemetry`, `traceIn`, `withAbortSignal`, `withoutAbortSignal`, `withCancel`, `awaitWithContext`, `cancellationSource`, `forwardAbort`                                                                            |
| `@tome/core/json`              | `JsonValue`, `JsonRepresentation`, `CopyJsonOptions`, `copyJson`, `parseJson`, `isRecord`, `isJsonValue`, `jsonEqual`                                                                                                                                                                                                         |
| `@tome/core/engine`            | Portable `DurableEngine`, `WorkflowContext`, `ActivityContext`, `StepCommitTransaction`, `SignalValidator`, `SignalValidationError`, `WorkflowMigrationContext`, `WorkflowMigrationResult`, run/step/JSON contracts, `EngineFactory` and `defineEngineFactory`                                                                |
| `@tome/core/observation`       | `NativeObserver`, `NativeObservation`                                                                                                                                                                                                                                                                                         |
| `@tome/core/output`            | `OutputLimits`, `BoundedOutput`, `OutputSlice`, `OutputSkip`, `OutputBuffer`, `Progress`, `ProgressClock`, `DEFAULT_MAX_BYTES`, `DEFAULT_MAX_LINES`, `TruncationOptions`, `TruncationResult`, `boundOutput`, `characterEnd`, `formatSize`, `ownedSlice`, `sanitizeOutput`, `truncateHead`, `truncateHeadOf`, `utf8ByteLength` |
| `@tome/core/watch`             | `NativeWatch`, `NativeWatchHandle`, `NativeWatchable`, `NativeWatchCall`, `WatchEnd`                                                                                                                                                                                                                                          |
| `@tome/core/sqlite`            | `BOUND_LIMIT`, `SqliteDatabase`, `SqliteExecutor`, `SqliteValue`, `SqliteMigration`, `applySqliteMigrations`, `validateSqliteSchemaPrefix`                                                                                                                                                                                    |
| `@tome/core/sqlite/node`       | `NodeSqliteMode`, `NodeSqliteDatabaseOptions`, `NodeSqliteDatabase`, `openNodeSqliteDatabase` built on `node:sqlite`                                                                                                                                                                                                          |
| `@tome/core/sqlite/expo`       | `openExpoSqliteDatabase` takes ownership of a dedicated Expo SQLite connection. See [mobile hosts](../../docs/mobile.md).                                                                                                                                                                                                     |
| `@tome/core/sqlite/cloudflare` | `DurableObjectSqliteStorage`, `DurableObjectSqliteDatabase`, `createDurableObjectAlarmScheduler` for Cloudflare Durable Objects                                                                                                                                                                                               |
| `@tome/core/sqlite/jsonl/node` | `NodeJsonlDatabase`, `openNodeJsonlDatabase` for a local JSONL journal backed by an in-memory SQLite query engine                                                                                                                                                                                                             |
| `@tome/core/host`              | Host helpers for async scopes, UUIDs, delay, and cancellation cleanup. Callback-only async scopes require Node async context.                                                                                                                                                                                                 |

## Read JSON at a boundary

Use `parseJson(text)` for JSON text. It rejects nonfinite numbers, including nested values such as `[1e900]`. Pass `"number"` or `"string"` as the second argument to require that kind of value. Use `isRecord` before you look up a field on an unknown object. Check each field against its contract before use.

For an existing JavaScript value, `isJsonValue` checks whether it contains only JSON data. Use `copyJson` to validate and copy the data in one pass.

## Pass cancellation and close resources

```ts
import { awaitWithContext, BACKGROUND_CONTEXT, withCancel } from "@tome/core/context";
import { openNodeSqliteDatabase } from "@tome/core/sqlite/node";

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

`awaitWithContext()` cancels the wait. Pass the context's abort signal to the underlying operation when that operation must stop too. Inside `db.transaction(async tx => ...)`, use only `tx` for database calls. Transaction handles expire when the callback ends. Close native watches with `stop()` and observations with `detach()`.

Node SQLite supports `mode: "read-only"`, `readOnly: true`, `synchronous: "NORMAL" | "FULL"`, `busyTimeoutMs`, and `walAutoCheckpointPages`. Either read-only option opens a physically read-only connection; conflicting explicit options reject before opening the file. The opener defaults to read-write mode, `NORMAL`, a 5,000-millisecond busy timeout, and 1,000 checkpoint pages. A read-only opener needs an existing database. Use parameter bindings for values. The generic row type on `get<T>()` and `all<T>()` describes the expected row and does not validate it.

For concurrent writers sharing this handle, see [optional group commit](../../docs/operations.md#group-concurrent-sqlite-writes). A successful transaction resolves after commit. A failed lock acquisition rejects all waiting transactions in that batch.

`OutputBuffer` treats string chunks as one text stream. A trailing high surrogate stays pending until the next character or `end()`, like an incomplete UTF-8 byte sequence. Snapshots omit pending characters. Call `end()` before the final snapshot to include an unmatched trailing surrogate in the output and byte count.

`selectWorkflowVersion()` uses an exact version when requested and otherwise selects the highest registered version. `decodeRunOutcome()` reads terminal fields from trusted SQL records and returns `undefined` for unfinished work. `compareRecordKeys()` gives task and document keys the same code point ordering. These helpers live in `@tome/core/engine`.

Engine adapters can use `@tome/core/engine` without installing the agent runtime or model SDKs. The existing `@tome/agent` and `@tome/agent/engine` exports remain available; the in-process and replay-test implementations stay in agent.

`EngineFactory` is a named factory for a `DurableEngine`. `defineEngineFactory()` validates the name and freezes the definition. The engine owns scheduling and recovery. The [engine guide](../../docs/engines.md) describes engine selection, capability forwarding, activity-owned children, and conformance.

`SqliteDatabase.persistent` declares whether committed data survives closing and reopening in another process. The Node SQLite adapter detects file backing. Memory and temporary databases report false. `SqliteDurableEngine` advertises durable start IDs only when this capability is true. Custom adapters must declare it explicitly when supported.

The [Node JSONL database guide](docs/sqlite-jsonl.md) defines its single-writer lock, commit recovery, supported SQL, and resource limits. It shares the database contract with native SQLite, while retaining its own file format and operating limits. See the [runtime contract](../../docs/runtime-contract.md) for how database, store, engine, and live view guarantees compose.

The Cloudflare SQLite adapter copies the selected bytes of a `Uint8Array` view. For a Node `Buffer` view, its existing binding contract passes the entire backing `ArrayBuffer`, including bytes outside the view. To bind only a Buffer view's selected bytes, pass `new Uint8Array(bufferView)`.

The tarball includes the [JSONL backend guide](docs/sqlite-jsonl.md) and exact declarations for [contexts](dist/context/index.d.ts), [engine contracts](dist/engine/index.d.ts), [SQLite](dist/sqlite/index.d.ts), and [output limits](dist/output.d.ts). A host without `node:sqlite` needs another SQLite adapter; changing the package import cannot add native SQLite support to that host.

See the [public API by import path](../../docs/api/core/README.md) for all supported entries and signatures.
