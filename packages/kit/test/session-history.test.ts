import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Type } from "typebox";
import { expect, it, onTestFinished } from "vitest";
import { openNodeJsonlDatabase } from "@tome/kit/sqlite/jsonl/node";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import {
	openSessionHistory,
	SessionHistoryConflict,
	SessionHistoryCollision,
	type SessionHistoryOptions,
} from "@tome/kit/sqlite";

const schema = Type.Array(Type.Object({ role: Type.String(), text: Type.String() }));
const text = (text: string) => ({ role: "user", text });
async function setup(replica: string, options: Partial<SessionHistoryOptions<typeof schema>> = {}, file = ":memory:") {
	const db = await openNodeSqliteDatabase(file);
	onTestFinished(() => db.close());
	const history = await openSessionHistory(db, {
		replica,
		session: "owner/first",
		value: schema,
		authorize: async () => true,
		...options,
	});
	return { history, db };
}

it.each(["left", "right"])(
	"retains both offline copies and synchronizes a resolution from the %s side",
	async (side) => {
		const { history: a } = await setup("one");
		const { history: b } = await setup("two");
		const base = await a.append({ expected: null, value: [text("question")] });
		await b.synchronize(a.exchange);
		const x = await a.append({ expected: base.id, value: [...base.value, text("add a filter")] });
		const y = await b.append({ expected: base.id, value: [...base.value, text("change the font")] });
		const [sender, receiver] = side === "left" ? ([a, b] as const) : ([b, a] as const);
		const state = await sender.synchronize(receiver.exchange);
		expect(state).toEqual(await receiver.read());
		if (state.kind !== "conflict") throw Error("Expected competing heads");
		expect(state.heads.map((row) => row.id)).toEqual([x.id, y.id].sort());
		await expect(a.append({ expected: x.id, value: [text("lost?")] })).rejects.toThrow(SessionHistoryConflict);
		await expect(a.resolve({ expected: [x.id, base.id], keep: x.id })).rejects.toThrow(SessionHistoryConflict);
		const merge = { expected: [x.id, y.id], value: [...base.value, text("change both")], id: "resolution" };
		const result = await receiver.resolve(merge);
		expect(result.parents).toEqual([x.id, y.id].sort());
		expect(await receiver.resolve(merge)).toEqual(result);
		await receiver.synchronize(sender.exchange);
		expect(await sender.read()).toEqual({ kind: "ready", head: result });
		expect(await sender.bundle()).toEqual(await receiver.bundle());
		expect(await sender.get(y.id)).toEqual(y);
		expect(await sender.get(x.id)).toEqual(x);
		await receiver.synchronize(sender.exchange);
		expect((await a.bundle()).commits).toHaveLength(4);
	},
);

it("persists independent roots and supports choosing one without deleting the other", async () => {
	const root = await mkdtemp(join(tmpdir(), "session-history-"));
	onTestFinished(() => rm(root, { recursive: true, force: true }));
	const path = join(root, "a.db");
	const { history: a, db } = await setup("one", {}, path);
	const { history: b } = await setup("two");
	const x = await a.append({ expected: null, value: [], id: "one" });
	const y = await b.append({ expected: null, value: [text("no")], id: "two" });
	await a.synchronize(b.exchange);
	const kept = await a.resolve({ expected: [y.id, x.id], keep: x.id });
	expect(kept.value).toEqual(x.value);
	await db.close();
	const { history: reopened } = await setup("one", {}, path);
	expect(await reopened.read()).toEqual({ kind: "ready", head: kept });
	expect(await reopened.get(y.id)).toEqual(y);
	expect(await reopened.append({ expected: null, value: [], id: "one" })).toEqual(x);
	await expect(reopened.append({ expected: null, id: "one", value: [text("changed")] })).rejects.toThrow(
		SessionHistoryCollision,
	);
});

it("does not hold a transaction while the peer is offline and rechecks authorization before merging", async () => {
	let authorized = true;
	const { history: a } = await setup("one", { authorize: async () => authorized });
	const { history: b } = await setup("two");
	await b.append({ expected: null, value: [text("late")] });
	const signal = new AbortController();
	const reached = Promise.withResolvers<void>();
	const pending = a.synchronize(async () => {
		await a.append({ expected: null, value: [text("local")] });
		reached.resolve();
		return new Promise(() => {});
	}, signal.signal);
	await reached.promise;
	const failure = expect(pending).rejects.toThrow("cancelled");
	signal.abort(new Error("cancelled"));
	await failure;
	await expect(
		a.synchronize(async () => {
			authorized = false;
			return b.bundle();
		}),
	).rejects.toThrow("access denied");
	await expect(a.bundle()).rejects.toThrow("access denied");
	authorized = true;
	expect((await a.bundle()).commits).toHaveLength(1);
	await a.synchronize(b.exchange);
	expect((await a.read()).kind).toBe("conflict");
});

it("checks graph structure, schema, collisions, permissions and total bytes before admitting changes", async () => {
	const { history } = await setup("one", { maxCommits: 3, maxBytes: 650 });
	const source = await history.append({ id: "first", expected: null, value: [] });
	const base = await history.bundle();
	const fresh = { ...source, id: "second", parents: ["first"] };
	for (const bad of [
		{ ...base, session: "foreign" },
		{ ...base, version: 2 },
		{ ...base, commits: [source, source] },
		{ ...base, commits: [source, { ...source, id: "second", value: false }] },
		{ ...base, commits: [fresh] },
		{ ...base, commits: [{ ...source, parents: ["second"] }, fresh] },
		{ ...base, commits: [{ ...source, parents: ["first"] }] },
		{ ...base, commits: [source, { ...fresh, parents: ["first", "first"] }] },
		{ ...base, commits: [source, { ...fresh, value: [text("x".repeat(1024))] }] },
		{ ...base, commits: [source, fresh, { ...source, id: "3" }, { ...source, id: "4" }] },
		{ ...base, commits: [source, { ...fresh, undocumented: "extra" }] },
	]) {
		await expect(history.exchange(bad)).rejects.toThrow();
		expect(await history.bundle()).toEqual(base);
	}
	await expect(history.exchange({ ...base, commits: [{ ...source, writer: "impostor" }, fresh] })).rejects.toThrow(
		SessionHistoryCollision,
	);
	const { history: recipient } = await setup("reader", {
		authorize: async (_, action) => action === "read" || action === "exchange",
	});
	await expect(recipient.exchange(base)).rejects.toThrow("access denied");
	expect(await recipient.read()).toEqual({ kind: "empty" });
});

it("rolls back an edit if the previous head cannot be retired", async () => {
	const { history, db } = await setup("one");
	const first = await history.append({ expected: null, value: [] });
	const edit = { expected: first.id, id: "second", value: [text("more")] };
	await db.exec("CREATE TRIGGER refuse BEFORE UPDATE ON tome_session_history BEGIN SELECT raise(IGNORE); END");
	await expect(history.append(edit)).rejects.toThrow();
	expect((await history.bundle()).commits).toEqual([first]);
	await db.exec("DROP TRIGGER refuse");
	const second = await history.append(edit);
	expect(await history.read()).toEqual({ kind: "ready", head: second });
});

it("persists both offline heads and the resolution in a JSONL journal", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tome-history-journal-"));
	onTestFinished(() => rm(directory, { recursive: true, force: true }));
	const open = async () => {
		const db = await openNodeJsonlDatabase(join(directory, "history.jsonl"));
		onTestFinished(() => db.close());
		const history = await openSessionHistory(db, {
			session: "owner/first",
			replica: "journal",
			value: schema,
			authorize: async () => true,
		});
		return { history, db };
	};
	const { history: remote } = await setup("peer");
	const one = await remote.append({ expected: null, value: [text("one")] });
	const local = await open();
	const two = await local.history.append({ expected: null, value: [text("two")] });
	await local.history.synchronize(remote.exchange);
	await local.db.close();
	const reopened = await open();
	expect(await reopened.history.read()).toEqual(await remote.read());
	const choice = await reopened.history.resolve({ expected: [one.id, two.id], keep: one.id });
	await reopened.db.close();
	const restored = await open();
	expect(await restored.history.read()).toEqual({ kind: "ready", head: choice });
	expect(await restored.history.get(two.id)).toEqual(two);
});

it("rejects invalid settings before creating history storage", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	onTestFinished(() => db.close());
	const options = { session: "one", replica: "host", value: schema, authorize: async () => true };
	for (const fields of [{ maxCommits: 0 }, { maxBytes: 1 }, { session: "  " }, { replica: "" }])
		await expect(openSessionHistory(db, { ...options, ...fields })).rejects.toThrow(/history/);
	await expect(
		Reflect.apply(openSessionHistory, undefined, [db, { ...options, authorize: undefined }]),
	).rejects.toThrow(/authorization check/);
	expect(await db.get("SELECT name FROM sqlite_schema WHERE name='tome_session_history'")).toBeUndefined();
});

it("charges exact UTF-8 bytes, rejects overflow, and detects malformed stored sizes or identities", async () => {
	const entry = { id: "title", expected: null, value: [text("First 📝")] };
	const { history: origin } = await setup("source");
	const result = await origin.append(entry);
	const edge = Buffer.byteLength(JSON.stringify(await origin.bundle()));
	const { history: small } = await setup("source", { maxBytes: edge - 1 });
	await expect(small.append(entry)).rejects.toThrow(/byte limit/);
	expect(await small.read()).toEqual({ kind: "empty" });
	const { history: limited, db } = await setup("source", { maxCommits: 1, maxBytes: edge });
	const first = await limited.append(entry);
	await expect(limited.append({ expected: first.id, value: [] })).rejects.toThrow(/commit limit/);
	expect(await limited.append(entry)).toEqual(first);
	await db.exec("UPDATE tome_session_history SET octets=octets+1");
	await expect(limited.read()).rejects.toThrow(/identity or size/);
	await db.exec("UPDATE tome_session_history SET octets=octets-1, id='other'");
	await expect(limited.bundle()).rejects.toThrow(/identity or size/);
	expect(await origin.get(result.id)).toEqual(result);
});

it("keeps both versions after malformed resolutions and refuses a silently dropped edit", async () => {
	const { history, db } = await setup("one");
	const other = await setup("two");
	const a = await history.append({ expected: null, value: [], id: "first" });
	const b = await other.history.append({ expected: null, value: [], id: "other" });
	await history.synchronize(other.history.exchange);
	const before = await history.bundle();
	const expected = [a.id, b.id];
	for (const change of [
		{ expected: [a.id], value: [] },
		{ expected: [a.id, a.id], value: [] },
		{ expected, keep: "unknown" },
		{ expected, keep: a.id, value: [] },
		{ expected: [a.id, "foreign"], keep: "foreign" },
	])
		await expect(Reflect.apply(history.resolve, history, [change])).rejects.toThrow(TypeError);
	await db.exec("CREATE TRIGGER refuse BEFORE INSERT ON tome_session_history BEGIN SELECT raise(IGNORE); END");
	await expect(history.resolve({ expected, keep: b.id })).rejects.toThrow(/not stored/);
	expect(await history.bundle()).toEqual(before);
});

it("checks the combined history budget and keeps a read-only copy usable", async () => {
	const root = await mkdtemp(join(tmpdir(), "history-reader-"));
	onTestFinished(() => rm(root, { recursive: true, force: true }));
	const file = join(root, "history.db");
	const { history, db } = await setup("host", { maxCommits: 1 }, file);
	const { history: peer } = await setup("peer");
	const first = await history.append({ expected: null, value: [] });
	await peer.append({ expected: null, value: [] });
	await expect(history.exchange(await peer.bundle())).rejects.toThrow(/commit limit/);
	await db.close();
	const reader = await openNodeSqliteDatabase(file, { readOnly: true });
	onTestFinished(() => reader.close());
	const other = await openSessionHistory(reader, {
		replica: "reader",
		session: "owner/first",
		value: schema,
		authorize: async () => true,
	});
	expect(await other.read()).toEqual({ kind: "ready", head: first });
	await expect(other.append({ expected: first.id, value: [] })).rejects.toThrow();
});

it("exchanges only missing revisions, in either order, while rejecting gaps and conflicting retries", async () => {
	const { history: a } = await setup("writer");
	const { history: b } = await setup("reader");
	const start = await a.append({ expected: null, value: [text("root")] });
	await b.applyChanges(await a.changes(await b.inventory()));
	const next = await a.append({ expected: start.id, value: [text("second")] });
	const last = await a.append({ expected: next.id, value: [text("third")] });
	const patch = await a.changes(await b.inventory());
	expect(patch.commits).toEqual([next, last]);
	await expect(b.branch({ expected: next.id, value: [] })).rejects.toThrow(/ancestry/);
	await expect(b.applyChanges({ ...patch, commits: [next, next] })).rejects.toThrow(/Duplicate/);
	await expect(b.applyChanges({ ...patch, commits: [last] })).rejects.toThrow(/ancestry/);
	expect(await b.read()).toEqual({ kind: "ready", head: start });
	expect(await b.applyChanges({ ...patch, commits: [last, next] })).toBe(2);
	expect(await b.applyChanges(patch)).toBe(0);
	expect(await b.bundle()).toEqual(await a.bundle());
	expect((await b.changes(await a.inventory())).commits).toEqual([]);
	await expect(b.applyChanges({ ...patch, commits: [{ ...next, value: [] }] })).rejects.toThrow(
		SessionHistoryCollision,
	);
	await expect(b.applyChanges({ ...patch, session: "other" })).rejects.toThrow();
	await expect(a.changes({ ...(await b.inventory()), session: "other" })).rejects.toThrow();
	await expect(a.changes({ ...(await b.inventory()), ids: [next.id, next.id] })).rejects.toThrow();
	await expect(b.exchange(patch)).rejects.toThrow();
});

it("keeps a late offline edit as a branch and checks grants for both directions", async () => {
	let allowed = true;
	const { history } = await setup("writer", { authorize: async () => allowed });
	const root = await history.append({ expected: null, value: [] });
	const first = await history.append({ expected: root.id, value: [text("first")] });
	const late = await history.branch({ expected: root.id, value: [text("late")] });
	expect((await history.read()).kind).toBe("conflict");
	expect(await history.get(first.id)).toEqual(first);
	expect(await history.get(late.id)).toEqual(late);
	const ids = await history.inventory();
	const patch = await history.changes(ids);
	allowed = false;
	await expect(history.inventory()).rejects.toThrow(/denied/);
	await expect(history.changes(ids)).rejects.toThrow(/denied/);
	await expect(history.applyChanges(patch)).rejects.toThrow(/denied/);
	await expect(history.branch({ expected: root.id, value: [] })).rejects.toThrow(/denied/);
});

it("respects a smaller budget after reopening a history while keeping incremental reads usable", async () => {
	const { history, db } = await setup("host");
	const root = await history.append({ expected: null, value: [text("shared history")] });
	const inventory = await history.inventory();
	const last = await history.append({ expected: root.id, value: [text("recent")] });
	const bundle = await history.bundle();
	const empty = { ...inventory, ids: [] };
	const reader = (limits: { maxCommits?: number; maxBytes?: number }) =>
		openSessionHistory(db, {
			replica: "host",
			session: inventory.session,
			value: schema,
			authorize: async () => true,
			...limits,
		});
	const fewer = await reader({ maxCommits: 1 });
	await expect(fewer.inventory()).rejects.toThrow(/commit limit/);
	await expect(fewer.bundle()).rejects.toThrow(/commit limit/);
	const smaller = await reader({ maxBytes: Buffer.byteLength(JSON.stringify(bundle)) - 1 });
	for (const limit of [fewer, smaller]) {
		await expect(limit.changes(empty)).rejects.toThrow(/exchange limit/);
		expect((await limit.changes(inventory)).commits).toEqual([last]);
	}
	await expect(smaller.bundle()).rejects.toThrow(/byte limit/);
	expect(await history.bundle()).toEqual(bundle);
});
