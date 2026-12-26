import { BACKGROUND_CONTEXT, withCancel } from "@tome/spine/context";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { openChangeFeed } from "@tome/spine/sqlite";
import { openState } from "@tome/spine/state";
import { replicaSource } from "@tome/spine/client";
import { Type } from "typebox";
import { it, expect, vi } from "vitest";

async function counter(path: string) {
	const db = await openNodeSqliteDatabase(path);
	await db.exec("CREATE TABLE IF NOT EXISTS counts (count INTEGER NOT NULL)");
	const feed = await openChangeFeed<number, number>(db, {
		name: "counts",
		retain: 2,
		snapshot: async (sql) =>
			(await sql.get<{ total: number }>("SELECT COALESCE(sum(count),0) AS total FROM counts"))?.total ?? 0,
	});
	const add = (count: number) =>
		feed.write(async (sql) => {
			await sql.run("INSERT INTO counts VALUES (?)", count);
			return count;
		});
	return { db, feed, add };
}

it("persists the application write and its delta together and resets old or foreign cursors", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-feed-"));
	const path = join(dir, "counts.db");
	let app = await counter(path);
	try {
		const first = await app.feed.read();
		expect(first).toMatchObject({ kind: "snapshot", value: 0 });
		await expect(
			app.feed.write(async (sql) => {
				await sql.run("INSERT INTO counts VALUES (20)");
				return NaN;
			}),
		).rejects.toThrow();
		expect(await app.feed.read()).toEqual(first);
		await Promise.all([app.add(3), app.add(5)]);
		await app.db.close();
		app = await counter(path);
		expect(await app.feed.read(first.cursor)).toMatchObject({ kind: "delta", changes: [3, 5], base: 0 });
		const next = await app.feed.read();
		expect(next).toMatchObject({ kind: "snapshot", value: 8 });
		expect(await app.feed.read(next.cursor)).toMatchObject({ kind: "delta", changes: [] });
		await app.add(10);
		for (const cursor of [first.cursor, { source: "another", revision: 1 }, { ...next.cursor, revision: 100 }]) {
			expect(await app.feed.read(cursor)).toMatchObject({ kind: "snapshot", value: 18 });
		}
		expect(await app.feed.read(next.cursor)).toMatchObject({ kind: "delta", changes: [10] });
		await expect(app.feed.read({ ...next.cursor, revision: -1 })).rejects.toThrow(/cursor/);
		await expect(openChangeFeed(app.db, { name: "", snapshot: async () => 1 })).rejects.toThrow();
		await expect(openChangeFeed(app.db, { name: "a", retain: 0, snapshot: async () => 1 })).rejects.toThrow();
	} finally {
		await app.db.close();
		await rm(dir, { recursive: true, force: true });
	}
});

it("updates an external store through deltas, then reloads a snapshot after the retention window", async () => {
	const { feed, add, db } = await counter(":memory:");
	let refresh = () => {};
	const apply = vi.fn((value: number, change: number) => value + change);
	const source = replicaSource({
		value: Type.Number(),
		change: Type.Integer(),
		read: (after) => feed.read(after),
		apply,
		subscribe(listener) {
			refresh = listener;
			return () => {
				refresh = () => {};
			};
		},
	});
	const state = await openState(source);
	try {
		await add(3);
		refresh();
		await expect.poll(() => state.getSnapshot().value).toBe(3);
		expect(apply).toHaveBeenCalledTimes(1);
		await add(1);
		await add(2);
		await add(4);
		refresh();
		await expect.poll(() => state.getSnapshot().value).toBe(10);
		expect(state.getSnapshot().continuity).toBe("reset");
		expect(apply).toHaveBeenCalledTimes(1);
	} finally {
		await state.close();
		await db.close();
	}
});

it("refuses malformed batches without advancing the client position or publishing partial work", async () => {
	const cursor = { source: "a", revision: 1 };
	const snapshot = { kind: "snapshot", cursor, retainedFrom: 0, value: 2 };
	const delta = { kind: "delta", cursor: { source: "a", revision: 3 }, retainedFrom: 0, base: 1, changes: [3, 4] };
	let batch: unknown = delta;
	const source = replicaSource({
		value: Type.Integer(),
		change: Type.Integer(),
		apply: (value, change) => value + change,
		async read() {
			return batch;
		},
		subscribe: () => () => {},
	});
	const read = () => source.read(BACKGROUND_CONTEXT);
	await expect(read()).rejects.toThrow(/follow/);
	batch = snapshot;
	await expect(read()).resolves.toMatchObject({ value: 2 });
	for (const invalid of [
		null,
		{ ...snapshot, value: "bad" },
		{ ...delta, retainedFrom: 4 },
		{ ...delta, cursor: { source: "b", revision: 3 } },
		{ ...delta, retainedFrom: 2 },
		{ ...delta, base: 2 },
		{ ...delta, changes: [3] },
		{ ...delta, changes: [3, "bad"] },
	]) {
		batch = invalid;
		await expect(read()).rejects.toThrow();
	}
	batch = delta;
	const [one, two] = await Promise.allSettled([read(), read()]);
	expect(one).toMatchObject({ status: "fulfilled", value: { value: 9 } });
	expect(two).toMatchObject({
		status: "rejected",
		reason: expect.objectContaining({ message: "Concurrent replica read" }),
	});
});

it("keeps feeds separate and falls back to a snapshot if a retained entry is missing", async () => {
	const { feed, add, db } = await counter(":memory:");
	try {
		const other = await openChangeFeed(db, { name: "other", snapshot: async () => true });
		const original = await feed.read();
		await add(3);
		expect(await other.read(original.cursor)).toMatchObject({
			kind: "snapshot",
			value: true,
			cursor: { revision: 0 },
		});
		await db.exec("DELETE FROM tome_feed_changes");
		expect(await feed.read(original.cursor)).toMatchObject({ kind: "snapshot", value: 3 });
		await db.exec("DELETE FROM tome_feeds");
		await expect(feed.read()).rejects.toThrow("Missing change feed");
		await expect(add(4)).rejects.toThrow();
		expect(await db.all("SELECT count FROM counts")).toEqual([{ count: 3 }]);
	} finally {
		await db.close();
	}
});

it("retains a defensively copied view between launches and authorizes before serving cached data", async () => {
	let saved: unknown;
	let authorized = true;
	let offline = false;
	let revision = 1;
	let reads = 0;
	const load = () =>
		replicaSource({
			value: Type.Array(Type.String()),
			change: Type.String(),
			cache: {
				load: () => saved,
				save: async (frame) => {
					if (offline) throw new Error("storage full");
					saved = frame;
				},
			},
			async read(after) {
				if (!authorized) throw new Error("denied");
				const position = { cursor: { source: "notes", revision }, retainedFrom: 0 };
				if (!after) {
					reads++;
					return { ...position, kind: "snapshot", value: ["one"] };
				}
				return {
					...position,
					kind: "delta",
					base: after.revision,
					changes: after.revision === revision ? [] : ["two"],
				};
			},
			apply: (list, item) => [...list, item],
			subscribe: () => () => {},
		});
	const first = load();
	const frame = await first.read(BACKGROUND_CONTEXT);
	frame.value.push("unexpected");
	expect((await first.read(BACKGROUND_CONTEXT)).value).toEqual(["one"]);
	const second = load();
	authorized = false;
	await expect(second.read(BACKGROUND_CONTEXT)).rejects.toThrow("denied");
	authorized = true;
	revision = 2;
	offline = true;
	await expect(second.read(BACKGROUND_CONTEXT)).rejects.toThrow("storage full");
	offline = false;
	expect((await second.read(BACKGROUND_CONTEXT)).value).toEqual(["one", "two"]);
	expect(reads).toBe(1);
	for (saved of [
		{},
		"corrupt",
		{ cursor: { source: "notes", revision: 2 }, value: [], retainedFrom: 5 },
		{ cursor: { revision: -1 }, value: [], retainedFrom: 0 },
	]) {
		expect((await load().read(BACKGROUND_CONTEXT)).value).toEqual(["one"]);
	}
	expect(reads).toBe(5);
});

it("rejects feed names that alias another projection after database encoding", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		const snapshot = async () => 0;
		await openChangeFeed(db, { name: "\ufffd", snapshot });
		await expect(openChangeFeed(db, { name: "\ud800", snapshot })).rejects.toThrow(TypeError);
	} finally {
		await db.close();
	}
});

it("rejects non-JSON changes before calling the reducer, including when the schema allows unknown values", async () => {
	const cursor = { source: "db", revision: 0 };
	const apply = vi.fn((value: number) => value + 1);
	const source = replicaSource({
		value: Type.Integer(),
		change: Type.Unknown(),
		apply,
		subscribe: () => () => {},
		read: async (after) =>
			after
				? { kind: "delta", cursor: { ...cursor, revision: 1 }, base: 0, changes: [Infinity], retainedFrom: 0 }
				: { kind: "snapshot", cursor, value: 0, retainedFrom: 0 },
	});
	await source.read(BACKGROUND_CONTEXT);
	await expect(source.read(BACKGROUND_CONTEXT)).rejects.toThrow(TypeError);
	expect(apply).not.toHaveBeenCalled();
});

it.each(["before", "after"])("can reopen a replica %s a cancelled request settles", async (when) => {
	const late = Promise.withResolvers<unknown>();
	let refresh = () => {};
	const snapshot = (revision: number) => ({
		kind: "snapshot",
		cursor: { source: "notes", revision },
		retainedFrom: 0,
		value: revision,
	});
	const saved: number[] = [];
	let reads = 0;
	const source = replicaSource({
		value: Type.Number(),
		change: Type.Number(),
		apply: (_, next) => next,
		cache: {
			load: () => undefined,
			save(frame) {
				saved.push(frame.value);
			},
		},
		async read() {
			return ++reads === 2 ? late.promise : snapshot(reads);
		},
		subscribe(listener) {
			refresh = listener;
			return () => {};
		},
	});
	const first = await openState(source);
	refresh();
	await first.close();
	if (when === "after") {
		late.resolve(snapshot(2));
		await new Promise<void>((resolve) => setImmediate(resolve));
	}
	const reopened = openState(source);
	late.resolve(snapshot(2));
	const second = await reopened;
	try {
		expect(second.getSnapshot().value).toBe(3);
		expect(saved).toEqual([1, 3]);
	} finally {
		await second.close();
	}
});

it("can retry a cancelled launch while the first cache lookup is stalled", async () => {
	const pending = Promise.withResolvers<unknown>();
	const { context, cancel } = withCancel(BACKGROUND_CONTEXT);
	const source = replicaSource({
		value: Type.Integer(),
		change: Type.Integer(),
		apply: (_, next) => next,
		cache: { load: vi.fn().mockReturnValueOnce(pending.promise), save: () => {} },
		read: async () => ({ kind: "snapshot", cursor: { source: "test", revision: 1 }, retainedFrom: 0, value: 3 }),
		subscribe: () => () => {},
	});
	const opening = openState(source, {}, context);
	const failure = new Error("Closed");
	cancel(failure);
	await expect(opening).rejects.toBe(failure);
	try {
		const retry = await openState(source);
		expect(retry.getSnapshot().value).toBe(3);
		await retry.close();
	} finally {
		pending.reject(new Error("late failure"));
	}
});
