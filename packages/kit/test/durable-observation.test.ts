import { checkQueuedBindings } from "../../../test/sqlite-bindings.ts";
import { expectPresent } from "../../../test/expect-present.ts";
import { DatabaseSync } from "node:sqlite";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { BACKGROUND_CONTEXT, withCancel } from "../src/context/index.ts";
import { watchSnapshots, type ObservationFrame } from "../src/state/index.ts";
import { openNodeSqliteDatabase, NodeSqliteDatabase } from "../src/sqlite/node.ts";
import { openNodeJsonlDatabase } from "../src/sqlite/jsonl/node.ts";
import { openObservedSqliteDatabase, sqliteDatabaseIdentity } from "../src/sqlite/observation.ts";

async function until(check: () => boolean): Promise<void> {
	for (let n = 0; n < 1000; n++) {
		if (check()) return;
		await new Promise((resolve) => setTimeout(resolve, 2));
	}
	throw new Error("Observation did not converge");
}

describe("durable full-value observations", () => {
	it("preserves a local invalidation while an older position read is in flight", async () => {
		let revision = 0;
		let changed = () => {};
		const entered = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const watch = await watchSnapshots(
			{
				async read() {
					return { cursor: { source: "invalidation", revision }, retainedFrom: 0, value: revision };
				},
				async position() {
					const cursor = { source: "invalidation", revision };
					entered.resolve();
					await release.promise;
					return { cursor, retainedFrom: 0 };
				},
				subscribe(listener) {
					changed = listener;
					return () => {
						changed = () => {};
					};
				},
			},
			{ pollIntervalMs: 60_000 },
		);
		watch.start(async () => {});
		try {
			await entered.promise;
			revision = 1;
			changed();
			release.resolve();
			await expect.poll(() => watch.value.value).toBe(1);
		} finally {
			release.resolve();
			await watch.stop();
		}
	});

	it("rejects non-record snapshot values and cycles before publishing an immutable frame", async () => {
		const cycle: { self?: unknown } = {};
		cycle.self = cycle;
		for (const value of [cycle, new Date(), new Map(), new Uint8Array([1])]) {
			let detached = false;
			await expect(
				watchSnapshots({
					async read() {
						return { cursor: { source: "plain", revision: 0 }, retainedFrom: 0, value };
					},
					subscribe() {
						return () => {
							detached = true;
						};
					},
				}),
			).rejects.toThrow();
			expect(detached).toBe(true);
		}
	});

	it("rolls back the application write if its observation journal lost the metadata row", async () => {
		const raw = await openNodeSqliteDatabase(":memory:");
		const writer = await openObservedSqliteDatabase(raw);
		try {
			await raw.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY); DELETE FROM tome_observation_metadata");
			await expect(writer.run("INSERT INTO notes VALUES (1)")).rejects.toThrow(
				"Observation journal metadata is missing",
			);
			expect(await raw.all("SELECT * FROM notes")).toEqual([]);
			await expect(writer.position()).rejects.toThrow("Observation journal metadata is missing");
		} finally {
			await writer.close();
		}
	});

	it("keeps explicit reader, retention and namespace options when opening mixed wrappers", async () => {
		const raw = await openNodeSqliteDatabase(":memory:");
		const writer = await openObservedSqliteDatabase(raw, { retainRevisions: 2 });
		try {
			await writer.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT) STRICT");
			const reader = await openObservedSqliteDatabase(raw, { readOnly: true });
			expect(reader).not.toBe(writer);
			expect(sqliteDatabaseIdentity(reader)).toBe(sqliteDatabaseIdentity(writer));
			const identity = sqliteDatabaseIdentity(reader);
			expect(identity).not.toBe(raw);
			expect(Object.keys(identity)).toEqual([]);
			expect(sqliteDatabaseIdentity(identity)).toBe(identity);
			await expect(
				Reflect.apply(openObservedSqliteDatabase, undefined, [raw, { readOnly: "false" }]),
			).rejects.toBeInstanceOf(TypeError);
			await expect(reader.run("INSERT INTO notes VALUES (1, 'forbidden')")).rejects.toThrow("Cannot mutate");
			await expect(reader.transaction((tx) => tx.exec("CREATE TABLE forbidden (id INTEGER)"))).rejects.toThrow(
				"Cannot mutate",
			);
			await expect(reader.get("WITH pending AS (SELECT 1")).rejects.toThrow("Cannot mutate");
			await expect(reader.get("CREATE TABLE forbidden (id INTEGER)")).rejects.toThrow("SELECT or WITH");
			await expect(openObservedSqliteDatabase(reader, { readOnly: false })).rejects.toThrow("read-only");
			const nextWriter = await openObservedSqliteDatabase(raw, { retainRevisions: 1 });
			await nextWriter.run("INSERT INTO notes VALUES (1, 'allowed')");
			await nextWriter.run("UPDATE notes SET body='second'");
			expect((await reader.position()).retainedFrom).toBe(1);
			expect((await writer.position()).cursor.source).toBe((await nextWriter.position()).cursor.source);
			const other = await openObservedSqliteDatabase(writer, { prefix: "other_observation_" });
			expect((await other.position()).cursor.source).not.toBe((await writer.position()).cursor.source);
			await expect(openObservedSqliteDatabase(writer, { retainRevisions: 0 })).rejects.toThrow("retention");
			await expect(openObservedSqliteDatabase(writer, { prefix: "invalid-prefix" })).rejects.toThrow();
			await writer.close();
			await expect(openObservedSqliteDatabase(writer)).rejects.toThrow("closed");
			await expect(openObservedSqliteDatabase(raw)).rejects.toThrow();
		} finally {
			await writer.close();
		}
	});

	it("persists committed cursors on the supported single-owner JSONL adapter", async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-observation-jsonl-"));
		const path = join(dir, "state.jsonl");
		let db = await openObservedSqliteDatabase(await openNodeJsonlDatabase(path));
		try {
			await db.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT) STRICT");
			await db.run("INSERT INTO notes VALUES (1, 'saved')");
			const saved = (await db.position()).cursor;
			await db.close();
			db = await openObservedSqliteDatabase(await openNodeJsonlDatabase(path));
			const watch = await watchSnapshots(
				db.source((tx) => tx.get("SELECT body FROM notes")),
				{ after: saved },
			);
			expect(watch.value.cursor).toEqual(saved);
			expect(watch.value.continuity).toBe("continuous");
			expect(watch.value.value).toEqual({ body: "saved" });
			await watch.stop();
		} finally {
			await db.close();
			await rm(dir, { recursive: true, force: true });
		}
	});

	it("rolls back the application write if publishing its revision fails, then resumes without a gap", async () => {
		const raw = await openNodeSqliteDatabase(":memory:");
		const db = await openObservedSqliteDatabase(raw);
		try {
			await db.exec("CREATE TABLE notes (body TEXT) STRICT");
			const before = await db.position();
			let changes = 0;
			db.subscribeChanges(() => {
				changes++;
			});
			await raw.exec(
				"CREATE TRIGGER unavailable BEFORE INSERT ON tome_observation_commits BEGIN SELECT RAISE(ABORT, 'cannot publish'); END",
			);
			await expect(db.run("INSERT INTO notes VALUES ('lost')")).rejects.toThrow("cannot publish");
			expect(await db.position()).toEqual(before);
			expect(await db.all("SELECT * FROM notes")).toEqual([]);
			expect(changes).toBe(0);
			await raw.exec("DROP TRIGGER unavailable");
			await db.run("INSERT INTO notes VALUES ('kept')");
			expect(await db.readObservation((sql) => sql.all("SELECT * FROM notes"))).toMatchObject({
				cursor: { revision: before.cursor.revision + 1 },
				value: [{ body: "kept" }],
			});
			expect(changes).toBe(1);
		} finally {
			await db.close();
		}
	});

	it("commits one ordered revision with row writes, ignores reads and rolls back writes without publication", async () => {
		const db = await openObservedSqliteDatabase(await openNodeSqliteDatabase(":memory:"));
		try {
			await db.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT) STRICT");
			const first = await db.position();
			expect(first.cursor.revision).toBe(0);
			let calls = 0;
			db.subscribeChanges(() => {
				calls++;
			});
			db.subscribeChanges(() => {
				throw new Error("broken renderer");
			});
			await db.transaction(async (tx) => {
				await tx.run("INSERT INTO notes VALUES (1, 'draft')");
				await tx.run("UPDATE notes SET body='approved'");
			});
			expect(calls).toBe(1);
			const committed = await db.readObservation((tx) => tx.get("SELECT body FROM notes"));
			expect(committed.value).toEqual({ body: "approved" });
			expect(committed.cursor.revision).toBe(1);
			await expect(
				db.transaction(async (tx) => {
					await tx.run("UPDATE notes SET body='rolled back'");
					throw new Error("refused");
				}),
			).rejects.toThrow("refused");
			await db.get("SELECT body FROM notes");
			expect(await db.position()).toEqual({ cursor: committed.cursor, retainedFrom: 0 });
			expect(calls).toBe(1);
			expect(await db.readCommits(first.cursor)).toEqual([{ revision: 1, committedAt: expect.any(Number) }]);
			await expect(
				db.readObservation(async (tx) => {
					await tx.run("DELETE FROM notes");
				}),
			).rejects.toThrow("Cannot mutate");
			expect(await db.get("SELECT body FROM notes")).toEqual({ body: "approved" });
		} finally {
			await db.close();
		}
	});

	it("catches up across independently opened handles and deletion, and stops querying after stop", async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-observation-"));
		const path = join(dir, "state.sqlite");
		const writer = await openObservedSqliteDatabase(await openNodeSqliteDatabase(path));
		await writer.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT) STRICT");
		await writer.run("INSERT INTO notes VALUES (1, 'first')");
		const reader = await openObservedSqliteDatabase(await openNodeSqliteDatabase(path));
		try {
			const source = reader.source((sql) => sql.get<{ body: string }>("SELECT body FROM notes WHERE id=1"));
			let reads = 0;
			const position = source.position;
			const watch = await watchSnapshots(
				{
					...source,
					position: async (context) => {
						reads++;
						return expectPresent(position)(context);
					},
				},
				{ pollIntervalMs: 5 },
			);
			const values: ObservationFrame<{ body: string } | undefined>[] = [];
			watch.start(async (call) => {
				if (call.kind === "value") values.push(call.value);
			});
			await writer.run("UPDATE notes SET body='other handle'");
			await until(() => values.at(-1)?.value?.body === "other handle");
			const cursor = expectPresent(values.at(-1)).cursor;
			await watch.stop();
			const stoppedReads = reads;
			await writer.run("UPDATE notes SET body='while detached'");
			await new Promise((resolve) => setTimeout(resolve, 25));
			expect(reads).toBe(stoppedReads);
			const resumed = await watchSnapshots(source, { after: cursor, pollIntervalMs: 5 });
			expect(resumed.value.continuity).toBe("continuous");
			expect(resumed.value.value).toEqual({ body: "while detached" });
			resumed.start(async (call) => {
				if (call.kind === "value") values.push(call.value);
			});
			await writer.run("DELETE FROM notes WHERE id=1");
			await until(() => values.at(-1)?.value === undefined);
			await resumed.stop();
		} finally {
			await reader.close();
			await writer.close();
			await rm(dir, { recursive: true, force: true });
		}
	});

	it("resets expired and foreign cursors and preserves its source across reopen", async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-observation-retention-"));
		const path = join(dir, "state.sqlite");
		let db = await openObservedSqliteDatabase(await openNodeSqliteDatabase(path), { retainRevisions: 2 });
		try {
			await db.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT) STRICT");
			await db.run("INSERT INTO notes VALUES (1, '1')");
			const old = (await db.position()).cursor;
			for (const body of ["2", "3", "4"]) await db.run("UPDATE notes SET body=?", body);
			expect((await db.position()).retainedFrom).toBe(2);
			await expect(db.readCommits(old)).rejects.toThrow("expired");
			await db.close();
			db = await openObservedSqliteDatabase(await openNodeSqliteDatabase(path));
			expect((await db.position()).cursor.source).toBe(old.source);
			await db.run("UPDATE notes SET body='5'");
			expect((await db.position()).retainedFrom).toBe(2);
			const source = db.source((tx) => tx.get("SELECT body FROM notes"));
			for (const after of [
				old,
				{ source: "different database", revision: 4 },
				{ source: old.source, revision: 99 },
			]) {
				const watch = await watchSnapshots(source, { after });
				expect(watch.value.continuity).toBe("reset");
				expect(watch.value.value).toEqual({ body: "5" });
				await watch.stop();
			}
		} finally {
			await db.close();
			await rm(dir, { recursive: true, force: true });
		}
	});

	it("discovers a separate process commit without a local notification and permits a read-only viewer", async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-observation-process-"));
		const path = join(dir, "state.sqlite");
		const writer = await openObservedSqliteDatabase(await openNodeSqliteDatabase(path));
		await writer.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT) STRICT");
		await writer.run("INSERT INTO notes VALUES (1, 'before')");
		await writer.close();
		const reader = await openObservedSqliteDatabase(await openNodeSqliteDatabase(path, { mode: "read-only" }), {
			readOnly: true,
		});
		const watch = await watchSnapshots(
			reader.source((tx) => tx.get<{ body: string }>("SELECT body FROM notes")),
			{ pollIntervalMs: 5 },
		);
		try {
			let body = watch.value.value?.body;
			watch.start(async (call) => {
				if (call.kind === "value") body = call.value.value?.body;
			});
			const observedModule = pathToFileURL(join(import.meta.dirname, "../src/sqlite/observation.ts")).href;
			const nodeModule = pathToFileURL(join(import.meta.dirname, "../src/sqlite/node.ts")).href;
			const code = `import { openObservedSqliteDatabase } from ${JSON.stringify(observedModule)};
import { openNodeSqliteDatabase } from ${JSON.stringify(nodeModule)};
const db = await openObservedSqliteDatabase(await openNodeSqliteDatabase(${JSON.stringify(path)}));
await db.run("UPDATE notes SET body='another process'"); await db.close();`;
			const child = spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", code], {
				stdio: ["ignore", "pipe", "pipe"],
			});
			let output = "";
			child.stderr.on("data", (part) => {
				output += part;
			});
			await new Promise<void>((resolve, reject) => {
				child.on("error", reject);
				child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(output))));
			});
			await until(() => body === "another process");
			await expect(reader.run("DELETE FROM notes")).rejects.toThrow();
		} finally {
			await watch.stop();
			await reader.close();
			await rm(dir, { recursive: true, force: true });
		}
	});

	it("does not lose an acquisition invalidation, freezes snapshots and detaches on abort or source failure", async () => {
		let revision = 0;
		let listener: (() => void) | undefined;
		let detached = 0;
		let first = true;
		const source = {
			subscribe(changed: () => void) {
				listener = changed;
				return () => {
					detached++;
					listener = undefined;
				};
			},
			async read() {
				const value = { nested: { revision } };
				const cursor = { source: "memory", revision };
				if (first) {
					first = false;
					revision++;
					listener?.();
				}
				return { cursor, retainedFrom: 0, value };
			},
		};
		const controller = new AbortController();
		const watch = await watchSnapshots(source, {}, { ...BACKGROUND_CONTEXT, abortSignal: controller.signal });
		const initial = watch.value;
		watch.start(async () => {});
		await until(() => watch.value.value.nested.revision === 1);
		expect(initial.value.nested.revision).toBe(0);
		expect(Object.isFrozen(initial.value.nested)).toBe(true);
		controller.abort();
		expect(await watch.closed).toEqual({ kind: "aborted" });
		expect(detached).toBe(1);
		const failed = await watchSnapshots(
			{
				...source,
				async position() {
					throw new Error("reader failed");
				},
			},
			{ pollIntervalMs: 1 },
		);
		expect((await failed.closed).kind).toBe("failed");
		expect(detached).toBe(2);
	});
});

it("rolls back writes if a revision cannot advance exactly", async () => {
	const raw = await openNodeSqliteDatabase(":memory:");
	const db = await openObservedSqliteDatabase(raw);
	try {
		await raw.exec(
			"CREATE TABLE notes(id INTEGER PRIMARY KEY); UPDATE tome_observation_metadata SET revision = 9007199254740991",
		);
		await expect(db.run("INSERT INTO notes VALUES (1)")).rejects.toThrow(
			/safe integer|too large|cannot be represented/i,
		);
		expect(await raw.all("SELECT * FROM notes")).toEqual([]);
	} finally {
		await db.close();
	}
});

it("reads commits from the cursor supplied at admission even when the caller advances its copy", async () => {
	const db = await openObservedSqliteDatabase(await openNodeSqliteDatabase(":memory:"));
	try {
		await db.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY)");
		const cursor = { ...(await db.position()).cursor };
		await db.run("INSERT INTO notes VALUES (1)");
		const page = db.readCommits(cursor);
		cursor.revision++;
		expect(await page).toMatchObject([{ revision: cursor.revision }]);
	} finally {
		await db.close();
	}
});

it("keeps all close callers waiting for pending observed transactions", async () => {
	const db = await openObservedSqliteDatabase(await openNodeSqliteDatabase(":memory:"));
	const gate = Promise.withResolvers<void>();
	const entered = Promise.withResolvers<void>();
	const transaction = db.transaction(async () => {
		entered.resolve();
		await gate.promise;
	});
	await entered.promise;
	const first = db.close();
	let finished = false;
	const second = db.close().then(() => {
		finished = true;
	});
	try {
		await Promise.resolve();
		expect(finished).toBe(false);
	} finally {
		gate.resolve();
		await Promise.all([transaction, first, second]);
	}
	expect(finished).toBe(true);
});

it("skips a detached SQLite subscription even when another commit listener replaces it mid-delivery", async () => {
	const db = await openObservedSqliteDatabase(await openNodeSqliteDatabase(":memory:"));
	try {
		await db.exec("CREATE TABLE notes(body TEXT)");
		let calls = 0;
		const listener = () => {
			calls++;
		};
		const stopFirst = db.subscribeChanges(() => {
			stopSecond();
			db.subscribeChanges(listener);
		});
		const stopSecond = db.subscribeChanges(listener);
		await db.run("INSERT INTO notes VALUES ('one')");
		expect(calls).toBe(0);
		stopFirst();
		stopSecond();
		await db.run("INSERT INTO notes VALUES ('two')");
		expect(calls).toBe(1);
	} finally {
		await db.close();
	}
});

it("skips queued observation callbacks after cancellation", async () => {
	const db = await openObservedSqliteDatabase(await openNodeSqliteDatabase(":memory:"));
	const gate = Promise.withResolvers<void>();
	const writer = db.transaction(() => gate.promise);
	const { context, cancel } = withCancel(BACKGROUND_CONTEXT);
	const reason = new Error("view retired");
	let calls = 0;
	try {
		const result = Promise.allSettled([db.readObservation(async () => ++calls, context), db.position(context)]);
		cancel(reason);
		gate.resolve();
		await writer;
		await db.position();
		const rejected = { status: "rejected", reason };
		expect(await result).toEqual([rejected, rejected]);
		expect(calls).toBe(0);
	} finally {
		gate.resolve();
		await db.close();
	}
});

it("releases a cancelled observation while its reader is still waiting", async () => {
	const db = await openObservedSqliteDatabase(await openNodeSqliteDatabase(":memory:"));
	const gate = Promise.withResolvers<void>();
	const entered = Promise.withResolvers<void>();
	const { context, cancel } = withCancel(BACKGROUND_CONTEXT);
	const reason = new Error("view retired");
	try {
		const read = db.readObservation(async () => {
			entered.resolve();
			await gate.promise;
			return "stale";
		}, context);
		await entered.promise;
		const stopped = Promise.allSettled([read]);
		cancel(reason);
		const next = await Promise.race([db.position(), new Promise<void>((resolve) => setImmediate(resolve))]);
		expect(next).toBeDefined();
		expect(await stopped).toEqual([{ status: "rejected", reason }]);
	} finally {
		gate.resolve();
		await db.close();
	}
});

it("stops an unused journal subscription and reports the loss of its source to the remaining observers", async () => {
	const raw = await openNodeSqliteDatabase(":memory:");
	const db = await openObservedSqliteDatabase(raw);
	try {
		const updates: number[] = [];
		const failed = Promise.withResolvers<unknown>();
		const removed = db.observeCommits(
			() => updates.push(0),
			() => updates.push(-1),
		);
		removed();
		removed();
		const detach = db.observeCommits(() => updates.push(1), failed.resolve);
		await until(() => updates.length > 0);
		expect(updates).toEqual([1]);
		await raw.close();
		await expect(failed.promise).resolves.toBeInstanceOf(Error);
		detach();
	} finally {
		await db.close();
	}
});

it.each(["insert", "advance", "trim"] as const)(
	"rolls back user writes if a journal %s is suppressed",
	async (kind) => {
		const raw = await openNodeSqliteDatabase(":memory:");
		const db = await openObservedSqliteDatabase(raw, { retainRevisions: 1 });
		try {
			await db.exec("CREATE TABLE items(id INTEGER PRIMARY KEY)");
			await db.run("INSERT INTO items VALUES(1)");
			const start = await db.position();
			const target = {
				insert: "INSERT ON tome_observation_commits",
				advance: "UPDATE OF retained_from ON tome_observation_metadata",
				trim: "DELETE ON tome_observation_commits",
			}[kind];
			await raw.exec(`CREATE TRIGGER veto BEFORE ${target} BEGIN SELECT RAISE(IGNORE);END`);
			let notifications = 0;
			db.subscribeChanges(() => {
				notifications++;
			});
			await expect(db.run("INSERT INTO items VALUES(2)")).rejects.toThrow(/journal/i);
			expect(await db.position()).toEqual(start);
			expect(await db.all("SELECT id FROM items")).toEqual([{ id: 1 }]);
			expect(notifications).toBe(0);
			await raw.exec("DROP TRIGGER veto");
			await db.run("INSERT INTO items VALUES(2)");
			expect(notifications).toBe(1);
			expect((await db.position()).retainedFrom).toBe(1);
		} finally {
			await db.close();
		}
	},
);

it("rejects a missing change count and rolls back a query that writes through a scalar function", async () => {
	const native = new DatabaseSync(":memory:");
	native.exec("CREATE TABLE log(value TEXT)");
	native.function("record", () => {
		native.exec("INSERT INTO log VALUES('side effect')");
		return 1;
	});
	const db = await openObservedSqliteDatabase(new NodeSqliteDatabase(native));
	const prepare = native.prepare.bind(native);
	const spy = vi.spyOn(native, "prepare").mockImplementationOnce((sql) => {
		const statement = prepare(sql);
		vi.spyOn(statement, "get").mockReturnValueOnce(undefined);
		return statement;
	});
	try {
		await expect(db.readTransaction(async () => null)).rejects.toThrow("change count is unavailable");
		spy.mockRestore();
		const write = "SELECT record()";
		await expect(db.readTransaction((tx) => tx.get(write))).rejects.toThrow("Cannot mutate a read-only transaction");
		const reader = await openObservedSqliteDatabase(db, { readOnly: true });
		try {
			await expect(reader.transaction((tx) => tx.get(write))).rejects.toThrow("Cannot mutate an observation reader");
		} finally {
			await reader.close();
		}
		expect(await db.all("SELECT * FROM log")).toEqual([]);
	} finally {
		spy.mockRestore();
		await db.close();
	}
});
it("unsubscribes during the first read and during notification without calling retired observers", async () => {
	const db = await openObservedSqliteDatabase(await openNodeSqliteDatabase(":memory:"));
	try {
		const deliveries: number[] = [];
		let detach = () => {};
		const first = db.observeCommits(
			() => {
				deliveries.push(1);
				detach();
			},
			() => {},
		);
		detach = db.observeCommits(
			() => deliveries.push(2),
			() => {},
		);
		await until(() => deliveries.length === 1);
		expect(deliveries).toEqual([1]);
		first();
		for (let step = 0; step < 40; step++) {
			let live = true;
			const stop = db.observeCommits(
				() => {
					if (!live) deliveries.push(3);
				},
				() => {},
			);
			for (let i = 0; i < step; i++) await Promise.resolve();
			live = false;
			stop();
			await new Promise<void>((resolve) => setImmediate(resolve));
		}
		await db.position();
		expect(deliveries).toEqual([1]);
	} finally {
		await db.close();
	}
});

it("captures queued byte bindings before the caller reuses a view", async () => {
	await checkQueuedBindings(await openObservedSqliteDatabase(await openNodeSqliteDatabase(":memory:")));
});
