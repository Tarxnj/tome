import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Type } from "typebox";
import { it, expect, onTestFinished } from "vitest";
import { createClient } from "@tome/kit/client";
import { objectRoute, HttpError, sendJson } from "@tome/kit/http";
import { openNodeJsonlDatabase } from "../src/sqlite/jsonl/node.ts";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import type { SqliteDatabase, SqliteExecutor } from "@tome/kit/sqlite";
import {
	defineObject,
	sqliteObject,
	readSqliteObjects,
	openHttpObject,
	ObjectHost,
	openObject,
} from "@tome/kit/objects";

const list = defineObject({
	name: "list",
	version: 1,
	key: Type.String(),
	view: Type.Integer(),
	methods: { add: { input: Type.Integer({ minimum: 1 }), result: Type.Integer({ maximum: 8 }) } },
});
function collection(db: SqliteDatabase) {
	const read = async (sql: SqliteExecutor, id: string) =>
		(await sql.get<{ n: number }>("SELECT n FROM lists WHERE id=?", id))?.n ?? 0;
	return sqliteObject<typeof list, string, string>(list, db, {
		async authorize(sql, { principal, key, action }) {
			const user = await sql.get<{ edit: number }>("SELECT edit FROM grants WHERE actor=?", principal);
			if (!user || (action !== "read" && !user.edit)) throw new HttpError(403, "Denied");
			return key;
		},
		read,
		methods: {
			async add(sql, id, n) {
				await sql.run("INSERT INTO lists VALUES (?,?) ON CONFLICT(id) DO UPDATE SET n=n+excluded.n", id, n);
				return read(sql, id);
			},
		},
	});
}
async function setup(path = ":memory:") {
	const db = await openNodeSqliteDatabase(path);
	await db.exec(`CREATE TABLE lists(id TEXT PRIMARY KEY,n INTEGER) STRICT;
 CREATE TABLE grants(actor TEXT PRIMARY KEY,edit INTEGER) STRICT;
 INSERT INTO grants VALUES ('reader',0),('editor',1);`);
	return db;
}
it("shares a durable object with a browser over HTTP without trusting its requests", async () => {
	const db = await setup();
	const route = objectRoute(collection(db), { limit: 128 });
	let user = "editor";
	const server = createServer(async (req, res) => {
		try {
			await route(
				{ req, res, url: new URL(req.url ?? "/", "http://localhost"), method: req.method ?? "GET" },
				user,
				"work",
				user,
			);
		} catch (error) {
			sendJson(res, error instanceof HttpError ? error.status : 500, { error: "Failed" });
		}
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	onTestFinished(async () => {
		server.close();
		await db.close();
	});
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("Missing server");
	const origin = `http://127.0.0.1:${address.port}`;
	const client = createClient({ origin });
	const browser = openHttpObject(list, client.requestJson, "/work");
	const stop = browser.subscribe(() => {});
	onTestFinished(stop);
	await browser.refresh();
	expect(browser.getSnapshot()).toEqual({ status: "ready", value: 0 });
	await expect(browser.call("add", 2)).resolves.toBe(2);
	for (const data of [{ method: "add", input: -1 }, { method: "constructor", input: 1 }, { method: "add" }]) {
		const result = await fetch(`${origin}/work`, { method: "POST", body: JSON.stringify(data) });
		expect(result.status).toBe(400);
	}
	await expect(browser.call("add", 7)).rejects.toThrow();
	expect(browser.getSnapshot()).toEqual({ status: "ready", value: 2 });
	user = "reader";
	await expect(browser.call("add", 1)).rejects.toThrow();
	expect(browser.getSnapshot()).toEqual({ status: "ready", value: 2 });
	user = "stranger";
	await browser.refresh();
	expect(browser.getSnapshot()).toEqual({ status: "unavailable" });
});

it("checks grants in the write transaction, rolls back invalid results and survives a restart", async () => {
	const folder = await mkdtemp(join(tmpdir(), "objects-"));
	onTestFinished(() => rm(folder, { recursive: true, force: true }));
	const path = join(folder, "test.db");
	const db = await setup(path);
	const host = new ObjectHost([collection(db)]);
	try {
		const view = await openObject(host.connect("editor"), list, "inventory");
		await expect(view.call("add", 4)).resolves.toBe(4);
		await expect(view.call("add", 5)).rejects.toThrow();
		await db.run("DELETE FROM grants WHERE actor=?", "editor");
		await expect(view.call("add", 1)).rejects.toThrow();
		expect(view.getSnapshot().status).toBe("unavailable");
	} finally {
		await host.close();
		await db.close();
	}
	const reopened = await openNodeSqliteDatabase(path);
	const next = new ObjectHost([collection(reopened)]);
	try {
		const view = await openObject(next.connect("reader"), list, "inventory");
		expect(view.getSnapshot()).toEqual({ status: "ready", value: 4 });
		await expect(view.call("add", 2)).rejects.toThrow("Denied");
		await expect(openObject(next.connect("editor"), list, "inventory")).rejects.toThrow();
	} finally {
		await next.close();
		await reopened.close();
	}
});

it("observes committed changes and losing access from another connection without refreshing by hand", async () => {
	const { openObservedSqliteDatabase } = await import("@tome/kit/sqlite");
	const root = await mkdtemp(join(tmpdir(), "observed-live-"));
	const file = join(root, "app.db");
	const reader = await openObservedSqliteDatabase(await setup(file));
	const writer = await openObservedSqliteDatabase(await openNodeSqliteDatabase(file));
	const host = new ObjectHost([collection(reader)]);
	try {
		const first = await openObject(host.connect("reader"), list, "shared");
		const second = await openObject(host.connect("editor"), list, "shared");
		expect(first.getSnapshot()).toMatchObject({ value: 0 });
		await writer.run("INSERT INTO lists VALUES (?,?)", "shared", 7);
		await expect.poll(() => first.getSnapshot(), { timeout: 3000 }).toEqual({ status: "ready", value: 7 });
		await expect.poll(() => second.getSnapshot()).toEqual({ status: "ready", value: 7 });
		await writer.run("DELETE FROM grants WHERE actor='reader'");
		await expect.poll(() => first.getSnapshot().status, { timeout: 3000 }).toBe("unavailable");
		expect(second.getSnapshot()).toEqual({ status: "ready", value: 7 });
		await reader.close();
		await expect.poll(() => second.getSnapshot().status).toBe("unavailable");
	} finally {
		await host.close();
		await reader.close();
		await writer.close();
		await rm(root, { recursive: true, force: true });
	}
});

it("uses the writer transaction to read when there is no separate reader and rejects missing methods", async () => {
	const dir = await mkdtemp(join(tmpdir(), "object-journal-"));
	const db = await openNodeJsonlDatabase(join(dir, "journal.jsonl"));
	const methods = { add: async () => 1 };
	const source = sqliteObject(list, db, { authorize: async () => true, read: async () => 0, methods });
	const host = new ObjectHost([source]);
	try {
		const signal = new AbortController().signal;
		expect(await readSqliteObjects(db, null, signal, (read) => read(source, "one"))).toBe(0);
		const view = await openObject(host.connect(null), list, "one");
		expect(view.getSnapshot()).toMatchObject({ value: 0 });
		Reflect.deleteProperty(methods, "add");
		await expect(view.call("add", 2)).rejects.toThrow("unavailable");
		await view.release();
	} finally {
		await host.close();
		await db.close();
		await rm(dir, { recursive: true, force: true });
	}
});

it("uses transaction grants for projections, keyed reads and method checks", async () => {
	const { ObjectClient } = await import("@tome/kit/objects");
	const schema = defineObject({
		name: "inventory",
		version: 1,
		key: Type.String(),
		view: Type.Object({ draft: Type.Optional(Type.String()) }),
		methods: { save: { input: Type.String(), result: Type.String() } },
		keyed: { item: { key: Type.String(), value: Type.Number() } },
	});
	const db = await setup();
	const data = sqliteObject<typeof schema, string, boolean>(schema, db, {
		async authorize(sql, { principal }) {
			return (await sql.get<{ edit: number }>("SELECT edit FROM grants WHERE actor=?", principal))?.edit === 1;
		},
		permissions: {
			view: { draft: "edit" },
			keyed: { item: "edit" },
			methods: { save: "edit" },
			grants: (editor) => (editor ? ["edit"] : []),
		},
		async read() {
			return { draft: "next" };
		},
		methods: {
			async save(_sql, _scope, title) {
				return title;
			},
		},
		members(sql) {
			return {
				keyed: { item: async (id) => (await sql.get<{ n: number }>("SELECT n FROM lists WHERE id=?", id))?.n ?? 0 },
			};
		},
	});
	const host = new ObjectHost([data]);
	const client = new ObjectClient();
	const ref = host.connect("editor");
	client.connect(ref);
	const member = client.keyed(schema, "a", "item", "first");
	const stop = member.subscribe(() => {});
	try {
		const view = await openObject(ref, schema, "a");
		expect(view.getSnapshot()).toMatchObject({ value: { draft: "next" } });
		await expect.poll(() => member.getSnapshot()).toEqual({ status: "ready", value: 0 });
		await db.run("DELETE FROM grants WHERE actor=?", "editor");
		const stale = data.bind("editor", "a", () => {});
		try {
			await expect(
				stale.readMember?.({ kind: "keyed", name: "item", key: "first" }, new AbortController().signal),
			).rejects.toThrow(/unavailable/);
		} finally {
			await stale.close();
		}
		await expect(view.call("save", "invalid")).rejects.toThrow();
		await view.refresh();
		expect(view.getSnapshot()).toEqual({ status: "ready", value: {} });
		host.invalidate(schema, "a");
		await expect.poll(() => member.getSnapshot()).toEqual({ status: "unavailable" });
	} finally {
		stop();
		client.close();
		await host.close();
		await db.close();
	}
});

it("subscribes once on first field read and declines declared event streams", async () => {
	const schema = defineObject({
		name: "progress",
		version: 1,
		key: Type.String(),
		view: Type.String(),
		fields: { label: { value: Type.String() } },
		events: { progress: { value: Type.Number() } },
		methods: {},
	});
	const db = await setup();
	const subscriptions: string[] = [];
	let cleanups = 0;
	const service = sqliteObject<typeof schema, string, string>(schema, db, {
		authorize: async (_sql, { principal }) => principal,
		read: async (_sql, scope) => scope,
		members: (_sql, scope) => ({ fields: { label: () => scope } }),
		subscribe(key, _refresh, scope) {
			subscriptions.push(key, scope);
			return () => {
				cleanups++;
			};
		},
		methods: {},
	});
	const host = new ObjectHost([service]);
	const link = host.connect("viewer");
	const observe = { op: "observe", type: schema.name, version: 1, key: "sync" } as const;
	try {
		await expect(link.call({ ...observe, member: { kind: "event", name: "progress" } })).rejects.toThrow(
			"Object unavailable",
		);
		expect(subscriptions).toEqual([]);
		const key = await link.call({ ...observe, member: { kind: "field", name: "label" } });
		if (typeof key !== "string") throw Error("No field handle");
		await expect(link.call({ op: "read", key })).resolves.toMatchObject({ value: "viewer" });
		const second = await link.call({ ...observe, member: { kind: "field", name: "label" } });
		if (typeof second !== "string") throw Error("No second handle");
		await expect(link.call({ op: "read", key: second })).resolves.toMatchObject({ value: "viewer" });
		await link.call({ op: "release", key: second });
		const view = await openObject(link, schema, "sync");
		expect(view.getSnapshot()).toMatchObject({ value: "viewer" });
		expect(subscriptions).toEqual(["sync", "viewer"]);
		await link.call({ op: "release", key });
		expect(cleanups).toBe(0);
	} finally {
		await host.close();
		await db.close();
	}
	expect(cleanups).toBe(1);
});

it("reads two authorized objects at one SQLite revision while a second writer moves the balance", async () => {
	const dir = await mkdtemp(join(tmpdir(), "snapshot-"));
	const path = join(dir, "snapshot.sqlite");
	const db = await setup(path);
	const other = await openNodeSqliteDatabase(path);
	try {
		await db.exec("INSERT INTO lists VALUES ('left',7),('right',3)");
		const left = collection(db);
		const right = collection(db);
		const signal = new AbortController().signal;
		let again: (() => Promise<number>) | undefined;
		const total = await readSqliteObjects(db, "reader", signal, async (read) => {
			again = () => read(left, "left");
			const n = await read(left, "left");
			await other.run("UPDATE lists SET n=10-n");
			return n + (await read(right, "right"));
		});
		expect(total).toBe(10);
		await expect(again?.()).rejects.toThrow();
		const second = await readSqliteObjects(db, "reader", signal, (read) => read(left, "left"));
		expect(second).toBe(3);
		await expect(
			readSqliteObjects(db, "reader", signal, (read) => read(collection(other), "right")),
		).rejects.toThrow();
		await other.run("DELETE FROM grants WHERE actor='reader'");
		await expect(readSqliteObjects(db, "reader", signal, (read) => read(right, "right"))).rejects.toThrow("Denied");
		await expect(
			readSqliteObjects(db, "editor", AbortSignal.abort(), (read) => read(right, "right")),
		).rejects.toThrow();
	} finally {
		await db.close();
		await other.close();
		await rm(dir, { recursive: true, force: true });
	}
});
