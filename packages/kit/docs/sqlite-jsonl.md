# Node JSONL database

`@tome/kit/sqlite/jsonl/node` exports `openNodeJsonlDatabase(path)` and `NodeJsonlDatabase`, which implement `SqliteDatabase`. The adapter sets `persistent = true`.

The adapter uses Node.js `node:sqlite`, filesystem APIs, and SQLite Session support. Use Node.js `>=22.19.0 <26 || >=26.15.1` with the package's declared dependencies installed. It is a local-file backend; browser OPFS applications use `@tome/browser` instead.

The JSON Lines file contains the authoritative database state. SQLite executes queries in `:memory:`. No conversation or engine state resides in an on-disk SQLite database. The separate `<path>.lock.sqlite` file exists only for SQLite's operating-system lock.

```ts
import { openNodeJsonlDatabase } from "@tome/kit/sqlite/jsonl/node";
import { SqliteConversationStore } from "@tome/agent/store";
import { SqliteDurableEngine } from "@tome/engine-sqlite";

const db = await openNodeJsonlDatabase("./local-app.jsonl");
const store = await SqliteConversationStore.open(db);
const engine = await SqliteDurableEngine.open(db);
// Supply this store and engine to the conversation runtime.
// Stop the runtime before closing its components.
await engine.close();
await store.close();
await db.close();
```

The store and engine retain separate APIs and tables. Both share one adapter and its serialized operation queue. Their default `ownsDb: false` leaves connection ownership with the application. Existing memory and SQLite openers keep their behavior.

## Commit format and recovery

Each newline-terminated record has `format: "tome-sqlite-jsonl-v1"`, a consecutive `sequence`, the `previous` SHA-256 digest, ordered `operations`, and its own `hash`. Schema operations contain SQL. Row operations contain base64 SQLite Session changesets. These contain actual inserted, updated, and deleted values, including 64-bit integers and byte arrays. Replay does not rerun nondeterministic row expressions such as `randomblob()`.

The journal records committed database changes. SQLite's changeset implementation decodes its row payloads.

Every operation runs inside a serialized transaction. The adapter captures row changes and commits the in-memory SQLite transaction first. A failed SQLite commit rolls back without writing a journal record. The operation queue blocks other callers while the adapter then writes the record and calls `fsync` on the journal. Only then does the caller's promise resolve. A journal failure makes the connection unusable, so unpersisted in-memory changes cannot become visible through later operations. Schema changes flush the preceding changeset before the schema operation. Empty transactions and queries append nothing. Opening the journal flushes its file. On POSIX systems it also flushes the parent directories, including newly created ancestors. On Windows the filesystem controls when a newly created directory entry survives a power loss.

After a process exits or receives SIGKILL, opening the file reconstructs all complete commits in a fresh in-memory database. Foreign-key actions are disabled during replay because changesets already contain the actual cascade effects. After all records replay, one `foreign_key_check` validates the restored database before enforcement is enabled for live operations. Deferred foreign-key violations in live operations fail their native commit before any journal bytes are written. Only a final tail without a newline is discarded and truncated. A malformed complete record, broken sequence, checksum mismatch, or conflicting changeset rejects the open. Recovery never skips an invalid interior record. A change that refers to a missing table also fails recovery.

Some SQLite versions enforce uniqueness while replaying each row of a valid swap. If rows exchange unique values, recovery can retry the changeset in memory and validate the final rows against the original schema. This can temporarily copy all rows in affected tables with secondary unique indexes. A conflict that remains after validation rejects the open and leaves the original journal intact.

A write that reports zero bytes fails immediately. After any write or sync failure, close the connection and reopen the journal before continuing. A failed call can have an uncertain commit outcome when a complete record reached the file before the failure. Application request IDs and step keys remain necessary for retries. Acknowledged commits survive process termination, subject to the local filesystem honoring `fsync`.

## Single writer and ownership

Exactly one open adapter owns a journal at a time. A second opener fails instead of waiting. The stable `.lock.sqlite` sidecar holds `BEGIN EXCLUSIVE`; SQLite releases the lock on close or process death. There is no PID file, stale-owner deletion, or lock-file unlink race. Close is serialized and idempotent. Transaction executors expire when the callback ends. Nested calls through the database are rejected; callbacks use their transaction executor.

The journal path resolves file and directory symlinks before acquiring its lock, including file symlinks whose targets do not exist yet. Existing journals with multiple hard links are rejected. External writers, renaming or replacing a journal or lock file while open, and multiple host writers are unsupported. The local filesystem must support SQLite locking and directory `fsync`. Linux local filesystems are the verified environment. The adapter does not claim network-filesystem or host-cluster coordination.

The lock sidecar contains no domain state and remains at its stable path. A backup taken after `close()` needs the JSONL file; the empty lock database is recreated when absent.

## Supported SQL and resource limits

The adapter supports one SQL statement per call: queries, row mutations, `CREATE TABLE`, `CREATE INDEX`, and `ALTER TABLE ... ADD COLUMN`. All shipped conversation-store and engine migrations use this subset. Schema statements use `exec`; parameterized row operations use `run`, `runCounted`, `get`, or `all`. Row writes with `RETURNING` also persist their actual changes.

Use [session history](../README.md#synchronize-disconnected-histories) to keep offline snapshots and [job queues](live-application.md#recover-interrupted-work) for saved requests. Reopening the journal restores pending inputs and completed results. Review interrupted jobs before retrying.

Every table requires a primary key that cannot contain NULL. SQLite Session ignores tables without primary keys and rows with NULL keys, so those schemas are rejected. `AUTOINCREMENT` is rejected because SQLite's internal sequence table is not tracked by Session. tome's explicit counter rows are tracked, so generated conversation, entry, and submission IDs survive deletions and reopen.

Unsupported operations include DROP, column rename or removal, triggers, virtual or temporary tables, ATTACH, PRAGMA, CREATE AS SELECT, transaction-control SQL, comments outside quoted values, and multiple statements. Future framework migrations outside the supported subset require an adapter update before use. Generic row result types retain the SQLite adapter's existing caller-supplied typing. Queries returning integers outside JavaScript's safe integer range require a SQL cast, while storage and replay preserve the original int64 value.

The journal grows by actual row changes and schema operations. Reads and worker polls do not read, snapshot, or rewrite the journal. Startup replays the entire journal once and holds its bytes plus the live database in memory. There is no automatic compaction, bounded journal size, read-only opener, or concurrent reader connection. This backend suits local applications whose journal fits in memory.

## Verification

`npm run build` builds the public entry point used by the direct Node fixtures. The following checks cover store and engine conformance, reopen, ordered schema migrations, binary and int64 values, rollback, concurrent callers, corrupt records, deferred foreign keys, cascades, filename aliases, partial writes, and SIGKILL:

```sh
npx vitest run packages/kit/test/jsonl-node.test.ts packages/agent/test/store-jsonl.test.ts packages/engine-sqlite/test/jsonl-conformance.test.ts packages/engine-sqlite/test/jsonl-crash.test.ts
```

The application crash fixture shares one database between the store and engine. It accepts engine and store signals, commits a continuation dispatch intent, and receives SIGKILL. A second Node process reopens the JSONL file, observes the pending intent, receives both accepted signals, and confirms the original engine start ID remains idempotent.

The tarball includes this guide, the [Node JSONL declarations](../dist/sqlite/jsonl/node.d.ts), and the [public kit API reference](../../../docs/api/kit/README.md). Repository test paths above refer to the source checkout and are not installed test commands.
