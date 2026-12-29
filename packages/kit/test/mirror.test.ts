import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openNodeJsonlDatabase } from "../src/sqlite/jsonl/node.ts";
import { BACKGROUND_CONTEXT } from "@tome/kit/context";
import { replicaSource } from "@tome/kit/client";
import { parseJson, stringifyJson } from "@tome/kit/json";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import { openChangeFeed, openMirror, type SqliteExecutor } from "@tome/kit/sqlite";
import { Type } from "typebox";
import { it, expect, onTestFinished, vi } from "vitest";

async function local(path = ":memory:") {
	const db = await openNodeSqliteDatabase(path);
	onTestFinished(() => db.close());
	return db;
}
const counter = {
	name: "member:one",
	value: Type.Integer(),
	change: Type.Integer(),
	apply: (prior: number, change: number) => prior + change,
};
function frame(revision: number, value: number, source = "saved") {
	return { kind: "snapshot", cursor: { source, revision }, retainedFrom: 0, value };
}

it("resumes from disk in another host, reads only new changes and recovers from retention", async () => {
	const dir = await mkdtemp(join(tmpdir(), "mirror-"));
	onTestFinished(() => rm(dir, { recursive: true, force: true }));
	const file = join(dir, "local.sqlite");
	const remote = await local();
	await remote.exec("CREATE TABLE origin(n INTEGER)");
	const snapshot = vi.fn(
		async (sql: SqliteExecutor) =>
			(await sql.get<{ n: number }>("SELECT coalesce(sum(n),0) AS n FROM origin"))?.n ?? 0,
	);
	const feed = await openChangeFeed<number, number>(remote, { name: "one", retain: 2, snapshot });
	const add = (n: number) =>
		feed.write(async (sql) => {
			await sql.run("INSERT INTO origin VALUES (?)", n);
			return n;
		});
	await add(10);
	const db = await openNodeSqliteDatabase(file);
	try {
		const copy = await openMirror(db, counter);
		expect(await copy.read()).toBeUndefined();
		expect((await copy.pull(feed.read)).value).toBe(10);
	} finally {
		await db.close();
	}
	const second = await local(file);
	const commit = vi.fn();
	const copy = await openMirror(second, { ...counter, materialize: commit });
	const other = await openMirror(second, { ...counter, name: "member:two" });
	expect(await other.read()).toBeUndefined();
	expect((await copy.read())?.value).toBe(10);
	await add(3);
	const cursor = await add(5);
	expect(await copy.pull(feed.read)).toMatchObject({ cursor, value: 18 });
	expect(await copy.pull(feed.read)).toMatchObject({ cursor, value: 18 });
	expect(snapshot).toHaveBeenCalledTimes(1);
	expect(commit).toHaveBeenCalledTimes(1);
	await add(1);
	await add(1);
	await add(1);
	expect((await copy.pull(feed.read)).value).toBe(21);
	expect(snapshot).toHaveBeenCalledTimes(2);
});

it("rejects obsolete responses across connections including an erase before an initial load", async () => {
	const dir = await mkdtemp(join(tmpdir(), "mirror-"));
	onTestFinished(() => rm(dir, { recursive: true, force: true }));
	const file = join(dir, "shared.db");
	const a = await openMirror(await local(file), counter);
	const b = await openMirror(await local(file), counter);
	await expect(
		a.pull(async () => {
			await b.clear();
			return frame(1, 2);
		}),
	).rejects.toThrow(/changed/);
	expect(await b.read()).toBeUndefined();
	await b.pull(async () => frame(1, 2));
	await expect(
		a.pull(async (after) => {
			expect(after?.revision).toBe(1);
			await b.pull(async () => frame(3, 6));
			return frame(2, 4);
		}),
	).rejects.toThrow(/changed/);
	for (const invalid of [frame(2, 4), frame(3, 8), frame(4, 8, "different"), {}, null])
		await expect(a.pull(async () => invalid)).rejects.toThrow();
	expect((await a.read())?.value).toBe(6);
	await a.clear();
	expect((await b.pull(async () => frame(1, 8, "different"))).value).toBe(8);
});

it("rechecks access after the read and commits application rows with the cursor or rolls both back", async () => {
	const db = await local();
	await db.exec("CREATE TABLE local(n INTEGER);CREATE TABLE grants(ok INTEGER); INSERT INTO grants VALUES(1)");
	const copy = await openMirror(db, {
		...counter,
		authorize: async (sql, operation) =>
			operation === "clear" || (await sql.get<{ ok: number }>("SELECT ok FROM grants"))?.ok === 1,
		async materialize(sql, next) {
			await sql.exec("DELETE FROM local");
			if (next) {
				await sql.run("INSERT INTO local VALUES (?)", next.value);
				if (next.value === 13) throw new Error("cannot publish");
			}
		},
	});
	await copy.pull(async () => frame(1, 10));
	await expect(copy.pull(async () => frame(2, 13))).rejects.toThrow("cannot publish");
	expect(await db.get("SELECT n FROM local")).toEqual({ n: 10 });
	expect((await copy.read())?.cursor.revision).toBe(1);
	await expect(
		copy.pull(async () => {
			await db.exec("UPDATE grants SET ok=0");
			return frame(2, 11);
		}),
	).rejects.toThrow(/denied/);
	await expect(copy.read()).rejects.toThrow(/denied/);
	const read = vi.fn();
	await expect(copy.pull(read)).rejects.toThrow(/denied/);
	expect(read).not.toHaveBeenCalled();
	await copy.clear();
	expect(await db.all("SELECT n FROM local")).toEqual([]);
});

it("never advances after cancellation, a broken response or a changed value schema", async () => {
	const db = await local();
	await expect(openMirror(db, { ...counter, name: "  " })).rejects.toThrow();
	const abort = new AbortController();
	const copy = await openMirror(db, {
		...counter,
		async materialize(_sql, next) {
			if (next?.value === 12) abort.abort(new Error("cancelled"));
		},
	});
	const initial = await copy.pull(async () => frame(1, 9));
	await expect(
		copy.pull(async () => ({ ...frame(2, 10), kind: "delta", base: 1, changes: ["bad"] })),
	).rejects.toThrow();
	await expect(copy.pull(async () => frame(2, 12), abort.signal)).rejects.toThrow("cancelled");
	await expect(copy.pull(async () => frame(2, 12), abort.signal)).rejects.toThrow("cancelled");
	expect(await copy.read()).toEqual(initial);
	const changed = await openMirror(db, { ...counter, value: Type.String(), apply: () => "" });
	await expect(changed.read()).rejects.toThrow(/stored/i);
	await changed.clear();
	expect(await copy.read()).toBeUndefined();
});

it("refuses reads including empty batches, and appends changes inside an application's transaction", async () => {
	const db = await local();
	await db.exec("CREATE TABLE item(n INTEGER); CREATE TABLE rights(active INTEGER); INSERT INTO rights VALUES(1)");
	const feed = await openChangeFeed<number, number>(db, {
		name: "granted",
		authorize: async (sql) => (await sql.get<{ active: number }>("SELECT active FROM rights"))?.active === 1,
		snapshot: async (sql) => (await sql.get<{ n: number }>("SELECT sum(n) AS n FROM item"))?.n ?? 0,
	});
	const insert = async (sql: SqliteExecutor) => {
		await sql.run("INSERT INTO item VALUES(2)");
		return 2;
	};
	const start = await feed.read();
	await expect(
		db.transaction(async (tx) => {
			await feed.writeIn(tx, insert);
			throw new Error("domain rollback");
		}),
	).rejects.toThrow("domain rollback");
	expect(await feed.read()).toEqual(start);
	const end = await db.transaction((tx) => feed.writeIn(tx, insert));
	expect(await feed.read(start.cursor)).toMatchObject({ kind: "delta", changes: [2], cursor: end });
	await db.exec("UPDATE rights SET active=0");
	await expect(feed.read()).rejects.toThrow(/denied/);
	await expect(feed.read(start.cursor)).rejects.toThrow(/denied/);
	await expect(feed.read(end)).rejects.toThrow(/denied/);
	const mutate = vi.fn(insert);
	await expect(feed.write(mutate)).rejects.toThrow(/denied/);
	expect(mutate).not.toHaveBeenCalled();
});

it("cancels a stalled transfer before it can materialize and detects a removed local mirror", async () => {
	const db = await local();
	const copy = await openMirror(db, counter);
	const blocked = Promise.withResolvers<unknown>();
	const cancel = new AbortController();
	const reading = copy.pull(async (_, signal) => {
		expect(signal).toBe(cancel.signal);
		cancel.abort(new Error("transfer cancelled"));
		return blocked.promise;
	}, cancel.signal);
	await expect(reading).rejects.toThrow("transfer cancelled");
	blocked.resolve(frame(1, 2));
	expect(await copy.read()).toBeUndefined();
	await db.exec("DELETE FROM tome_mirrors");
	await expect(copy.read()).rejects.toThrow("Missing mirror");
});

it("rolls back projection changes when SQLite declines to store or clear a frame", async () => {
	const db = await local();
	const materialize = vi.fn(async () => {});
	const mirror = await openMirror(db, { ...counter, materialize });
	const refuse = "CREATE TRIGGER refuse BEFORE UPDATE ON tome_mirrors BEGIN SELECT RAISE(IGNORE);END";
	await db.exec(refuse);
	await expect(mirror.pull(async () => frame(1, 4))).rejects.toThrow(/mirror/i);
	expect(await mirror.read()).toBeUndefined();
	expect(materialize).not.toHaveBeenCalled();
	await db.exec("DROP TRIGGER refuse");
	await mirror.pull(async () => frame(1, 4));
	await db.exec(refuse);
	await expect(mirror.clear()).rejects.toThrow(/mirror/i);
	expect((await mirror.read())?.value).toBe(4);
	expect(materialize).toHaveBeenCalledOnce();
});
it("requires a durable delta before accepting the domain write", async () => {
	const db = await local();
	await db.exec("CREATE TABLE totals(id INTEGER PRIMARY KEY)");
	const feed = await openChangeFeed(db, { name: "totals", snapshot: async () => 0 });
	const prior = await feed.read();
	await db.exec("CREATE TRIGGER refuse BEFORE INSERT ON tome_feed_changes BEGIN SELECT RAISE(IGNORE);END");
	await expect(
		feed.write(async (tx) => {
			await tx.run("INSERT INTO totals VALUES (1)");
			return 1;
		}),
	).rejects.toThrow(/change feed/i);
	expect(await db.all("SELECT * FROM totals")).toEqual([]);
	expect((await feed.read()).cursor).toEqual(prior.cursor);
});

it("reopens a replicated journal on an adapter without a separate read transaction", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-journal-replica-"));
	onTestFinished(() => rm(dir, { recursive: true, force: true }));
	const path = join(dir, "data.jsonl");
	const db = await openNodeJsonlDatabase(path);
	try {
		const feed = await openChangeFeed(db, { name: counter.name, snapshot: async () => 2 });
		const mirror = await openMirror(db, counter);
		await mirror.pull((after) => feed.read(after));
		await feed.write(async () => 3);
		expect((await mirror.pull((after) => feed.read(after))).value).toBe(5);
	} finally {
		await db.close();
	}
	const restored = await openNodeJsonlDatabase(path);
	try {
		expect((await (await openMirror(restored, counter)).read())?.value).toBe(5);
	} finally {
		await restored.close();
	}
});

it("reopens a saved feed and its mirror on a read-only connection without accepting writes", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tome-read-only-feed-"));
	onTestFinished(() => rm(directory, { recursive: true, force: true }));
	const file = join(directory, "cache.sqlite");
	const writer = await local(file);
	const config = { name: counter.name, snapshot: async () => 3 };
	const feed = await openChangeFeed(writer, config);
	const mirror = await openMirror(writer, counter);
	const initial = await mirror.pull(feed.read);
	await feed.write(async () => 2);
	await writer.close();

	const reader = await openNodeSqliteDatabase(file, { readOnly: true });
	onTestFinished(() => reader.close());
	const copy = await openMirror(reader, counter);
	const origin = await openChangeFeed(reader, config);
	expect(await copy.read()).toEqual(initial);
	expect(await origin.read(initial.cursor)).toMatchObject({ kind: "delta", changes: [2] });
	const mutate = vi.fn(async () => 4);
	const request = vi.fn(origin.read);
	await expect(origin.write(mutate)).rejects.toThrow(/read.only/i);
	await expect(copy.pull(request)).rejects.toThrow(/read.only/i);
	await expect(copy.clear()).rejects.toThrow(/read.only/i);
	expect(mutate).not.toHaveBeenCalled();
	expect(request).not.toHaveBeenCalled();
	expect(await copy.read()).toEqual(initial);
});

const nested = `${"[".repeat(12_000)}1${"]".repeat(12_000)}`;

it("saves and resumes deeply nested JSON changes through a feed and a local mirror", async () => {
	const db = await local();
	const materialized: string[] = [];
	const feed = await openChangeFeed(db, { name: "nested", snapshot: async () => null });
	const copy = await openMirror(db, {
		name: "nested",
		value: Type.Unknown(),
		change: Type.Unknown(),
		apply: (_, change) => change,
		materialize: async (_, frame) => {
			if (frame) materialized.push(stringifyJson(frame.value));
		},
	});
	await copy.pull(feed.read);
	const saved = await feed.write(async () => parseJson(nested));
	expect((await copy.pull(feed.read)).cursor).toEqual(saved);
	expect(stringifyJson((await copy.read())?.value)).toBe(nested);
	await feed.write(async () => "next");
	expect((await copy.pull(feed.read)).value).toBe("next");
	expect(materialized).toEqual(["null", nested, '"next"']);
});

it("reuses a deeply nested cached frame on a new replica without fetching the snapshot again", async () => {
	const db = await local();
	const snapshot = vi.fn(async () => parseJson(nested));
	const feed = await openChangeFeed(db, { name: "nested", snapshot });
	let saved: unknown;
	const source = () =>
		replicaSource({
			value: Type.Unknown(),
			change: Type.Unknown(),
			apply: (_, change) => change,
			cache: {
				load: () => saved,
				save: (frame) => {
					saved = frame;
				},
			},
			read: feed.read,
			subscribe: () => () => {},
		});
	expect(stringifyJson((await source().read(BACKGROUND_CONTEXT)).value)).toBe(nested);
	await feed.write(async () => "changed");
	expect((await source().read(BACKGROUND_CONTEXT)).value).toBe("changed");
	expect(snapshot).toHaveBeenCalledOnce();
});
