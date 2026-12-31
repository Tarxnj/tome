import { expect, it, vi, onTestFinished } from "vitest";
import { Type } from "typebox";
import { PluginHost } from "@tome/kit/host";
import { definePlugin } from "@tome/kit/plugins";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import {
	openObservedSqliteDatabase,
	openDocuments,
	pluginScope,
	openPluginArchive,
	type PluginArchiveOptions,
} from "@tome/kit/sqlite";

const message = Type.Object({ title: Type.String() }, { additionalProperties: false });
async function workspace(options: Partial<PluginArchiveOptions<string>> = {}) {
	const db = await openObservedSqliteDatabase(await openNodeSqliteDatabase(":memory:"));
	onTestFinished(() => db.close());
	await db.exec(
		"CREATE TABLE attachments(scope TEXT NOT NULL, id TEXT NOT NULL, file BLOB, PRIMARY KEY(scope,id)) STRICT",
	);
	let grant = true;
	const archive = await openPluginArchive<string>(db, {
		plugin: "editor",
		version: 2,
		documents: message,
		tables: [{ name: "attachments", columns: { id: Type.String(), file: "bytes" } }],
		authorize: async (_tx, who, scope) => grant && who === "Ada" && scope !== "blocked",
		...options,
	});
	const feature = definePlugin<void, string>({
		name: "editor",
		reload: "live",
		version: "1",
		start: () => ({ archive }),
	});
	const host = new PluginHost([feature]);
	await host.start();
	onTestFinished(() => host.close());
	async function seed(name: string) {
		const scope = pluginScope("editor", name);
		const documents = await openDocuments(db, scope, message);
		await documents.commit([{ kind: "set", key: "one", value: { title: name }, expected: 0 }]);
		await db.run("INSERT INTO attachments VALUES(?,?,?)", scope, "book", new Uint8Array([8, 0, 255]));
		return documents;
	}
	return {
		db,
		seed,
		host,
		feature,
		open: (scope: string, who = "Ada") => host.pluginData("editor", who, scope),
		deny() {
			grant = false;
		},
	};
}

it("moves only one declared scope between independent databases and keeps document revisions monotonic", async () => {
	const source = await workspace();
	const dest = await workspace();
	await source.seed("chats");
	const other = await source.seed("unrelated");
	const docs = await dest.seed("personal");
	const sourceData = source.open("chats");
	const bytes = await sourceData.export();
	expect(bytes).not.toContain("unrelated");
	const target = dest.open("chats");
	await target.restore(bytes);
	const key = pluginScope("editor", "chats");
	const restored = await openDocuments(dest.db, key, message);
	expect(await restored.read("one")).toEqual({ revision: 1, present: true, value: { title: "chats" } });
	expect(await dest.db.get("SELECT file FROM attachments WHERE scope=?", key)).toEqual({
		file: new Uint8Array([8, 0, 255]),
	});
	expect(await docs.read("one")).toMatchObject({ value: { title: "personal" } });
	await expect(target.restore(bytes)).rejects.toThrow(/empty/);
	const prev = await target.export();
	await restored.commit([{ kind: "set", key: "one", expected: 1, value: { title: "updated" } }]);
	await expect(target.remove(prev)).rejects.toThrow(/changed/);
	await expect(target.restore(bytes, { expected: prev })).rejects.toThrow(/changed/);
	await target.remove(await target.export());
	expect(await restored.read("one")).toMatchObject({ present: false, revision: 3 });
	await target.restore(bytes);
	expect(await restored.read("one")).toMatchObject({ revision: 4, present: true });
	expect(await other.read("one")).toMatchObject({ value: { title: "unrelated" } });
	expect(await sourceData.export()).toEqual(bytes);
});

it("checks permissions, source scope, schema and owner before writing and rolls back a constraint failure", async () => {
	const app = await workspace();
	await app.seed("private");
	const current = app.open("private");
	const raw = await current.export();
	await expect(app.open("private", "Lin").export()).rejects.toThrow(/denied/);
	await expect(app.open("blocked").export()).rejects.toThrow(/denied/);
	await expect(app.open("moved").restore(raw)).rejects.toThrow(/scope/);
	await app.open("moved").restore(raw, { from: "private" });
	const changed = JSON.parse(raw);
	const restore = (value: unknown) => current.restore(JSON.stringify(value), { expected: raw });
	for (const invalid of [
		{ ...changed, plugin: "other" },
		{ ...changed, version: 8 },
		{ ...changed, hidden: true },
		{ ...changed, tables: { attachments: [], secrets: [] } },
		{ ...changed, documents: [{ id: "one", revision: 1, value: { title: 8 } }] },
		{ ...changed, tables: { attachments: [{ id: "x", scope: "elsewhere", file: "aa" }] } },
		{ ...changed, tables: { attachments: [{ id: "x", file: "not hex" }] } },
	])
		await expect(restore(invalid)).rejects.toThrow();
	await expect(
		restore({ ...changed, tables: { attachments: [...changed.tables.attachments, ...changed.tables.attachments] } }),
	).rejects.toThrow(/unique/i);
	expect(await current.export()).toEqual(raw);
	app.deny();
	await expect(current.restore(raw, { expected: raw })).rejects.toThrow(/denied/);
	await expect(current.remove(raw)).rejects.toThrow(/denied/);
});

it("stages migrations, enforces bounds, and retires scoped handles with their plugin", async () => {
	const migrate = vi.fn((from: number, payload: unknown) => (from === 1 ? payload : null));
	const app = await workspace({ migrate });
	await app.seed("first");
	const data = app.open("first");
	const archive = await data.export();
	const old = JSON.parse(archive);
	old.version = 1;
	await app.open("moved").restore(JSON.stringify(old), { from: "first" });
	expect(migrate).toHaveBeenCalledOnce();
	await app.host.reload({ ...app.feature, version: "2" });
	await expect(data.export()).rejects.toThrow(/active/);
	expect(await app.open("first").export()).toEqual(archive);
	const tiny = await workspace({ maxBytes: 32 });
	await expect(tiny.open("first").restore(archive)).rejects.toThrow(/limit/);
	const narrow = await workspace({ maxRecords: 1 });
	await narrow.seed("first");
	await expect(narrow.open("first").export()).rejects.toThrow(/limit/);
	await expect(
		openPluginArchive(app.db, {
			plugin: "bad",
			version: 1,
			tables: [{ name: "invalid;", columns: { id: Type.String() } }],
			authorize: async () => true,
		}),
	).rejects.toThrow();
});

it("rolls back a revocation at commit and never accepts metadata for another plugin", async () => {
	let checks = 0;
	const ws = await workspace({
		authorize: async (_tx, _who, _scope, action) => action !== "remove" || ++checks === 1,
	});
	await ws.seed("shared");
	const data = ws.open("shared");
	const previous = await data.export();
	await expect(data.remove(previous)).rejects.toThrow(/denied/);
	expect(await data.export()).toBe(previous);
	const archive = await openPluginArchive<string>(ws.db, {
		plugin: "other",
		version: 1,
		documents: message,
		authorize: async () => true,
	});
	await expect(ws.host.reload({ ...ws.feature, start: () => ({ archive }) })).rejects.toThrow(/owner mismatch/);
	expect(await data.export()).toBe(previous);
});
it("rejects application archives that name internal job or webhook tables", async () => {
	for (const name of ["tome_spine_jobs", "Tome_Kit_Webhook_Receipts"]) {
		await expect(workspace({ tables: [{ name, columns: { id: Type.String() } }] })).rejects.toThrow(/reserved/i);
	}
});

it("binds the exact scope even on a case-insensitive table", async () => {
	const ws = await workspace();
	await ws.db.exec("DROP TABLE attachments; CREATE TABLE attachments(scope TEXT COLLATE NOCASE, id TEXT, file BLOB)");
	await ws.seed("Case");
	const value = ws.open("case");
	const raw = await value.export();
	expect(JSON.parse(raw)).toMatchObject({ tables: { attachments: [] } });
	await value.remove(raw);
	expect(JSON.parse(await ws.open("Case").export()).tables.attachments).toHaveLength(1);
});

it.each(["REPLACE", "IGNORE"])("refuses a cross-scope collision even when a table defaults to %s", async (policy) => {
	const ws = await workspace();
	await ws.db.exec(`DROP TABLE attachments;
		CREATE TABLE attachments(scope TEXT NOT NULL, id TEXT UNIQUE ON CONFLICT ${policy}, file BLOB) STRICT`);
	await ws.seed("source");
	const source = ws.open("source");
	const target = ws.open("target");
	const payload = await source.export();
	const before = await target.export();
	await expect(target.restore(payload, { from: "source" })).rejects.toThrow(/unique/i);
	expect(await source.export()).toEqual(payload);
	expect(await target.export()).toEqual(before);
});

it("rolls back a restore that would leave an archive too large to export or remove", async () => {
	const ws = await workspace();
	await ws.seed("s");
	const payload = await ws.open("s").export();
	const dest = await workspace({ maxBytes: new TextEncoder().encode(payload).length });
	const target = dest.open("longer");
	const before = await target.export();
	await expect(target.restore(payload, { from: "s" })).rejects.toThrow(RangeError);
	expect(await target.export()).toEqual(before);
});

it("rolls back the whole scope when SQLite skips a row on restore or removal", async () => {
	const ws = await workspace();
	await ws.seed("s");
	const data = ws.open("s");
	const payload = await data.export();
	const target = ws.open("target");
	const before = await target.export();
	await ws.db.exec("CREATE TRIGGER skip BEFORE INSERT ON attachments BEGIN SELECT raise(IGNORE); END");
	await expect(target.restore(payload, { from: "s" })).rejects.toThrow();
	expect(await target.export()).toEqual(before);
	await ws.db.exec("CREATE TRIGGER retain BEFORE DELETE ON attachments BEGIN SELECT raise(IGNORE); END");
	await expect(data.remove(payload)).rejects.toThrow();
	expect(await data.export()).toEqual(payload);
	const changed = JSON.parse(payload);
	changed.tables.attachments[0].id = "replacement";
	await expect(data.restore(JSON.stringify(changed), { expected: payload })).rejects.toThrow();
	expect(await data.export()).toEqual(payload);
});

it("rolls back row changes if a document update is skipped", async () => {
	const ws = await workspace();
	await ws.seed("s");
	const data = ws.open("s");
	const payload = await data.export();
	await ws.db.exec("CREATE TRIGGER hold BEFORE UPDATE ON tome_spine_documents BEGIN SELECT raise(IGNORE); END");
	const changed = JSON.parse(payload);
	changed.documents[0].value.title = "updated";
	changed.tables.attachments = [];
	await expect(data.restore(JSON.stringify(changed), { expected: payload })).rejects.toThrow();
	expect(await data.export()).toEqual(payload);
});

it("rejects restored text that the database cannot return unchanged", async () => {
	const ws = await workspace();
	await ws.seed("source");
	const saved = JSON.parse(await ws.open("source").export());
	const target = ws.open("destination");
	const before = await target.export();
	saved.tables.attachments[0].id = "\ud800";
	await expect(target.restore(JSON.stringify(saved), { from: "source" })).rejects.toThrow(TypeError);
	expect(await target.export()).toEqual(before);
});

it("round-trips zeroes, quotes and Unicode in archived table text", async () => {
	const ws = await workspace();
	await ws.seed("source");
	const source = ws.open("source");
	const id = 'First\0"second" ✓';
	await ws.db.run("UPDATE attachments SET id = ? WHERE scope = ?", id, pluginScope("editor", "source"));
	await ws.db.run("INSERT INTO attachments VALUES (?,?,NULL)", pluginScope("editor", "source"), '"early"');
	const payload = await source.export();
	const rows = JSON.parse(payload).tables.attachments;
	expect(rows).toEqual([
		{ id: '"early"', file: null },
		{ id, file: "0800FF" },
	]);
	const target = ws.open("destination");
	await target.restore(payload, { from: "source" });
	expect(JSON.parse(await target.export()).tables.attachments).toEqual(rows);
});

it("preserves null, numeric and text types in a mixed column", async () => {
	const value = Type.Union([Type.Null(), Type.Number(), Type.String()]);
	const ws = await workspace({ tables: [{ name: "metrics", columns: { value } }] });
	await ws.db.exec("CREATE TABLE metrics(scope TEXT NOT NULL, value ANY) STRICT");
	const values = [null, 1.2345678901234567, "1.2345678901234567"];
	for (const item of values) await ws.db.run("INSERT INTO metrics VALUES(?,?)", pluginScope("editor", "one"), item);
	const payload = await ws.open("one").export();
	const target = ws.open("two");
	await target.restore(payload, { from: "one" });
	expect(JSON.parse(await target.export()).tables.metrics).toEqual(values.map((value) => ({ value })));
});

it("refuses ambiguous ownership, duplicate columns and invalid archive limits before binding", async () => {
	const { db } = await workspace();
	const archive = { plugin: "editor", version: 1, authorize: async () => true };
	const columns = { id: Type.String() };
	expect(() => pluginScope("", "x")).toThrow(/owner/);
	await expect(openPluginArchive(db, archive)).rejects.toThrow(/declaration/);
	for (const candidate of [{}, { ...columns, ID: Type.String() }, { Scope: Type.String() }])
		await expect(
			openPluginArchive(db, { ...archive, tables: [{ name: "roles", columns: candidate }] }),
		).rejects.toThrow(/columns/);
	await expect(
		openPluginArchive(db, {
			...archive,
			tables: [
				{ name: "data", columns },
				{ name: "DATA", columns },
			],
		}),
	).rejects.toThrow(/declaration/);
	await expect(openPluginArchive(db, { ...archive, documents: message, maxRecords: -1 })).rejects.toThrow(/limits/);
});

it("rejects undeclared documents, incomplete migrations and malformed rows without changing the target", async () => {
	const { db } = await workspace();
	const archive = await openPluginArchive(db, {
		plugin: "editor",
		version: 2,
		tables: [{ name: "attachments", columns: { id: Type.String(), file: "bytes" } }],
		authorize: async () => true,
	});
	const target = archive.bind("A", "x");
	const before = await target.export();
	const original = JSON.parse(before);
	for (const patch of [
		{ version: 1 },
		{ documents: [{ id: "item", value: { title: "other" }, revision: 1 }] },
		{ documents: null },
		{ tables: { attachments: null } },
		{ tables: { attachments: [{ id: 1, file: "00" }] } },
	]) {
		await expect(target.restore(JSON.stringify({ ...original, ...patch }))).rejects.toThrow(TypeError);
		expect(await target.export()).toEqual(before);
	}
	const file = { id: "file", file: "ad01" };
	await target.restore(JSON.stringify({ ...original, tables: { attachments: [file] } }));
	const ready = await target.export();
	expect(JSON.parse(ready).tables.attachments).toEqual([{ id: "file", file: "AD01" }]);
	await target.remove(ready);
	expect(await target.export()).toBe(before);
	const { open } = await workspace({ maxRecords: 1 });
	const small = open("x");
	const note = { revision: 1, value: { title: "note" } };
	await expect(
		small.restore(
			JSON.stringify({
				...original,
				documents: [
					{ ...note, id: "a" },
					{ ...note, id: "b" },
				],
			}),
		),
	).rejects.toThrow(/record limit/);
	await expect(
		small.restore(
			JSON.stringify({
				...original,
				documents: [{ ...note, id: "a" }],
				tables: { attachments: [{ id: "b", file: null }] },
			}),
		),
	).rejects.toThrow(/record limit/);
});

it.each([
	"CREATE TRIGGER rewrite AFTER INSERT ON attachments BEGIN UPDATE attachments SET file=x'FF' WHERE scope=new.scope; END",
	"CREATE TRIGGER rewrite AFTER INSERT ON tome_spine_documents BEGIN UPDATE tome_spine_documents SET body=json_object('title','other') WHERE scope=new.scope; END",
])("rolls back data rewritten by an insert trigger, even with matching counts", async (ddl) => {
	const ws = await workspace();
	await ws.seed("example");
	const source = await ws.open("example").export();
	const dest = ws.open("test");
	const before = await dest.export();
	await ws.db.exec(ddl);
	await expect(dest.restore(source, { from: "example" })).rejects.toThrow(/plugin data/i);
	expect(await dest.export()).toEqual(before);
});

it("preserves duplicate values and refuses implicit TEXT conversion of numbers", async () => {
	const type = Type.Union([Type.Number(), Type.String()]);
	const ws = await workspace({ tables: [{ name: "metrics", columns: { value: type } }] });
	await ws.db.exec("CREATE TABLE metrics(scope TEXT NOT NULL,value TEXT) STRICT");
	const dest = ws.open("test");
	const base = JSON.parse(await dest.export());
	const save = (...values: (string | number)[]) =>
		JSON.stringify({ ...base, tables: { metrics: values.map((value) => ({ value })) } });
	await expect(dest.restore(save(1, "1"))).rejects.toThrow(/plugin data/i);
	await dest.restore(save("two", "1", "1"));
	expect(await dest.export()).toBe(save("1", "1", "two"));
});

it("preserves another plugin's linked rows when an archive would cascade outside its scope", async () => {
	const app = await workspace();
	await app.db.exec("PRAGMA foreign_keys=ON");
	await app.db.exec(
		"CREATE TABLE links(owner TEXT, scope TEXT, id TEXT, FOREIGN KEY(scope,id) REFERENCES attachments(scope,id) ON DELETE CASCADE) STRICT",
	);
	await app.seed("project");
	const owned = app.open("project");
	const saved = await owned.export();
	const key = pluginScope("editor", "project");
	const link = pluginScope("board", "external");
	await app.db.run("INSERT INTO links VALUES(?,?,?)", link, key, "book");
	const rows = async () => app.db.all("SELECT owner FROM links");
	await expect(owned.restore(saved, { expected: saved })).rejects.toThrow(/indirect/);
	expect(await rows()).toEqual([{ owner: link }]);
	await expect(owned.remove(saved)).rejects.toThrow(/indirect/);
	expect(await owned.export()).toEqual(saved);
	expect(await rows()).toEqual([{ owner: link }]);
	await app.db.run("DELETE FROM links WHERE owner=?", link);
	await owned.remove(saved);
	expect(await app.db.get("SELECT id FROM attachments WHERE scope=?", key)).toBeUndefined();
});

it("rolls back a trigger that writes another scope without rewriting the archived rows", async () => {
	const app = await workspace();
	await app.seed("source");
	const saved = await app.open("source").export();
	await app.db.exec(
		"CREATE TRIGGER spill AFTER INSERT ON attachments WHEN NEW.id='book' BEGIN INSERT INTO attachments VALUES ('outside','link',null); END",
	);
	await expect(app.open("empty").restore(saved, { from: "source" })).rejects.toThrow(/indirect/);
	expect(await app.db.all("SELECT scope,id FROM attachments")).toEqual([
		{ scope: pluginScope("editor", "source"), id: "book" },
	]);
});
