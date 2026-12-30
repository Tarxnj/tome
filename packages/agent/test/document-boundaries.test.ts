import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import { Type } from "typebox";
import { describe, expect, it, vi } from "vitest";
import {
	createDocuments,
	watchDocument,
	defineDocument,
	MemoryConversationStore,
	openDeferredDocument,
	SqliteConversationStore,
} from "../src/index.ts";

const options = { name: "pages", scope: "conversation", schema: Type.Integer(), initial: () => 0 } as const;
const pages = defineDocument(options);
const progress = defineDocument({ ...options, history: "latest" });

it.each([
	{ name: "tome.private" },
	{ name: "pages\ud800" },
	{ name: "pages\0" },
	{ version: 0 },
	{ scope: "user" },
	{ history: "all" },
	{ forkPolicy: "atStart" },
	{ keyed: "false" },
	{ initial: null },
	{ migrate: true },
])("rejects an invalid document declaration before accessing a store (%j)", (invalid) => {
	expect(() => Reflect.apply(defineDocument, undefined, [{ ...options, ...invalid }])).toThrow(TypeError);
});

it("rejects stores without document or transaction support", async () => {
	expect(() => createDocuments({})).toThrow(/does not support documents/);
	const store = new MemoryConversationStore();
	try {
		const docs = createDocuments(store);
		const handle = await docs.create(progress, { conversationId: (await store.createConversation()).id });
		Object.defineProperty(store, "transaction", { value: undefined });
		await expect(openDeferredDocument(store, handle)).rejects.toThrow(/transactional documents/);
	} finally {
		await store.close();
	}
});

it("rejects a stale task before staging any changes for a retired owner", async () => {
	const store = new MemoryConversationStore();
	try {
		const scope = { kind: "memory", stage: (apply: () => void) => apply() } as const;
		await store.prepareTaskDocumentRetirement("old", scope);
		const staged: Array<() => void> = [];
		await expect(
			store.prepareTaskDocumentStart("old", { kind: "memory", stage: (apply) => staged.push(apply) }),
		).rejects.toThrow(/already retired/);
		expect(staged).toHaveLength(0);
		await store.prepareTaskDocumentStart("old", scope, { restart: true });
		const docs = createDocuments(store);
		expect(await docs.read(await docs.create(defineDocument({ ...options, scope: "task" }), { runId: "old" }))).toBe(
			0,
		);
	} finally {
		await store.close();
	}
});

it.each(["scope_kind", "history", "fork_policy"])("refuses invalid document %s in the database", async (field) => {
	const db = await openNodeSqliteDatabase(":memory:");
	const store = await SqliteConversationStore.open(db, { ownsDb: true });
	try {
		const docs = createDocuments(store);
		await docs.create(pages, { conversationId: (await store.createConversation()).id });
		await db.run(`UPDATE tome_documents SET ${field} = 'wrong'`);
		await expect(store.documents.scan()).rejects.toThrow(/document (scope|history|fork policy)/);
	} finally {
		await store.close();
	}
});

for (const backend of ["memory", "sqlite"]) {
	describe(`${backend} document integrity`, () => {
		async function setup() {
			const store =
				backend === "memory"
					? new MemoryConversationStore()
					: await SqliteConversationStore.open(await openNodeSqliteDatabase(":memory:"), { ownsDb: true });
			const docs = createDocuments(store),
				address = { conversationId: (await store.createConversation()).id };
			return { store, docs, address };
		}
		it("keeps historical reads independent of pending writes and other document watches", async () => {
			const { store, docs, address } = await setup();
			try {
				const before = await docs.create(pages, address);
				const handle = await docs.create(
					defineDocument({ ...options, name: "pending", history: "latest" }),
					address,
				);
				const writer = await openDeferredDocument(store, handle, { withinMs: Infinity });
				const view = await watchDocument(store, before.identity, { includePending: true });
				const show = vi.fn();
				view.start(show);
				writer.write(46);
				await Promise.resolve();
				expect(show).not.toHaveBeenCalled();
				await store.transaction(async (tx) => {
					expect(await tx.documents.readAt(before, 0)).toBeUndefined();
				});
				expect((await docs.readLive(handle)).pending).toBe(true);
				expect(view.value.value?.pending).toBeUndefined();
				await view.stop();
				await writer.close();
			} finally {
				await store.close();
			}
		});
		it("rejects a malformed name before it can select a replacement character", async () => {
			const { store, docs, address } = await setup();
			try {
				await docs.create(defineDocument({ ...options, name: "pages\ufffd" }), address);
				expect(await store.documents.scan({ name: "pages\ufffd" })).toHaveLength(1);
				await expect(store.documents.scan({ name: "pages\ud800" })).rejects.toThrow(/Unicode/);
			} finally {
				await store.close();
			}
		});
		it("keeps a write at its original address when the updater reuses the identity", async () => {
			const { store, docs, address } = await setup();
			try {
				const handle = await docs.create(pages, address);
				const target = { ...handle.identity, scope: { kind: "conversation", ...address } as const };
				const other = (await store.createConversation()).id;
				await store.documents.mutate(target, (current) => {
					if (!current) throw new Error("Missing document");
					target.scope = { kind: "conversation", conversationId: other };
					return { document: { ...current, value: 7 }, result: undefined };
				});
				expect(await store.documents.scan()).toEqual([
					expect.objectContaining({ identity: handle.identity, value: 7 }),
				]);
			} finally {
				await store.close();
			}
		});
		it("does not redirect a pending copy into a reserved document", async () => {
			const { store, docs, address } = await setup();
			try {
				const handle = await docs.create(pages, address);
				const target = { ...handle.identity, name: "copy" };
				const copy = docs.copy(handle.identity, target);
				target.name = "tome.private";
				await copy;
				expect((await store.documents.scan()).map(({ identity }) => identity.name)).toEqual(["copy", "pages"]);
			} finally {
				await store.close();
			}
		});
		it("detaches document seeds and writes before waiting for storage", async () => {
			const { store, docs, address } = await setup();
			try {
				const data = defineDocument({ ...options, schema: Type.Array(Type.Integer()), initial: () => [0] });
				const values = [1];
				const pending = docs.create(data, address, values);
				values.push(2);
				const handle = await pending;
				expect(await docs.read(handle)).toEqual([1]);
				const write = docs.write(handle, values);
				values.push(3);
				await write;
				expect(await docs.read(handle)).toEqual([1, 2]);
			} finally {
				await store.close();
			}
		});
		it("protects incarnation and schema across reads and migrations", async () => {
			const { store, docs, address } = await setup();
			try {
				const handle = await docs.create(pages, address);
				await expect(Reflect.apply(docs.acquire, docs, [pages, { ...address, key: "extra" }])).rejects.toThrow(
					/key/,
				);
				await expect(docs.open(defineDocument({ ...options, version: 2 }), address)).rejects.toThrow(/migration/);
				await expect(Reflect.apply(docs.acquire, docs, [pages, { sessionId: "s" }])).rejects.toThrow(/address/);
				await expect(docs.readAt(handle, -1)).rejects.toThrow(/sequence/);
				const newer = await docs.acquire(defineDocument({ ...options, version: 2, migrate: () => 4 }), address);
				await docs.write(newer, 6);
				await expect(docs.snapshot(handle)).rejects.toThrow(/newer schema/);
				expect(
					await store.documents.snapshot(handle.identity, { expectedIncarnation: handle.incarnation }),
				).toMatchObject({ value: 6 });
				await expect(docs.retire(newer)).resolves.toBeUndefined();
				await expect(docs.copy(handle.identity, { ...handle.identity, name: "other" })).rejects.toThrow(
					/does not exist/,
				);
				expect(await store.documents.scan({ includeRetired: true })).toMatchObject([{ retired: true, value: 6 }]);
				const latest = await docs.create(progress, address);
				await expect(Reflect.apply(docs.readAt, docs, [latest, 0])).rejects.toThrow(/historical/);
				await expect(docs.readAt(handle, 0)).rejects.toThrow(/expired/);
				await expect(openDeferredDocument(store, handle)).rejects.toThrow(/expired/);
			} finally {
				await store.close();
			}
		});
		it("prevents an older handle from reading or retiring a newer schema", async () => {
			const { store, docs, address } = await setup();
			try {
				const old = await docs.create(pages, address, 3);
				const before = await docs.snapshot(old);
				const current = await docs.acquire(defineDocument({ ...options, version: 2, migrate: () => 4 }), address);
				await docs.write(current, 6);
				const after = await docs.snapshot(current);
				expect(await docs.readAt(old, before.sequence)).toMatchObject({ version: 1, value: 3 });
				await expect.soft(docs.readAt(old, after.sequence)).rejects.toThrow(/newer schema/);
				await expect.soft(docs.retire(old)).rejects.toThrow(/newer schema/);
				expect(await docs.snapshot(current)).toEqual(after);
			} finally {
				await store.close();
			}
		});
		it("rejects invalid low-level mutations without changing the stored value", async () => {
			const { store, docs, address } = await setup();
			try {
				const handle = await docs.create(pages, address);
				const { identity } = handle;
				await expect(
					Reflect.apply(store.documents.snapshot, store.documents, [
						{ ...identity, scope: { kind: "conversation", conversationId: 0 } },
					]),
				).rejects.toThrow(/ID/);
				await expect(
					Reflect.apply(store.documents.snapshot, store.documents, [
						{ ...identity, scope: { kind: "unsupported" } },
					]),
				).rejects.toThrow(/scope/);
				for (const scope of [
					{ kind: "task", runId: " " },
					{ kind: "session", sessionId: "\t" },
				]) {
					await expect(
						Reflect.apply(store.documents.snapshot, store.documents, [{ ...identity, scope }]),
					).rejects.toThrow(/ID must not be empty/);
				}
				for (const name of ["   ", "__proto__"]) {
					await expect(store.documents.snapshot({ ...identity, name })).rejects.toThrow(/document name/);
				}
				const before = await store.documents.snapshot(identity);
				for (const change of [
					{ incarnation: 0 },
					{ retired: "no" },
					{ forkPolicy: "none" },
					{ history: "latest", forkPolicy: "asOf" },
				]) {
					await expect(
						Reflect.apply(store.documents.mutate, store.documents, [
							identity,
							() => ({ document: { ...before, ...change, value: 5 } }),
						]),
					).rejects.toThrow(/incarnation|fork policy|retirement marker/);
				}
				expect(await store.documents.snapshot(identity)).toEqual(before);
			} finally {
				await store.close();
			}
		});
		it("rolls back unrelated writes even when the caller catches a dependency conflict", async () => {
			const { store, docs, address } = await setup();
			try {
				const h = await docs.create(progress, address),
					b = await docs.create(defineDocument({ ...options, name: "other" }), address);
				const writer = await openDeferredDocument(store, h, { withinMs: Infinity });
				await docs.write(h, 9);
				const work = vi.fn(async () => 42);
				await expect(writer.commitWith(work)).rejects.toThrow(/changed/);
				expect(work).not.toHaveBeenCalled();
				writer.write(3);
				await expect(
					store.transaction(async (tx) => {
						await tx.documents.write(b, 7);
						await expect(tx.documents.read(h)).rejects.toThrow(/changed/);
					}),
				).rejects.toThrow(/changed/);
				await expect(writer.close()).rejects.toThrow(/changed/);
				expect(await docs.read(b)).toBe(0);
				expect(await docs.read(h)).toBe(9);
			} finally {
				await store.close();
			}
		});
		it("keeps the next deadline after manually flushing the earliest writer", async () => {
			const { store, docs, address } = await setup();
			try {
				const a = await docs.create(progress, address),
					b = await docs.create(defineDocument({ ...progress, name: "other" }), address);
				vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
				const first = await openDeferredDocument(store, a, { withinMs: 100 });
				const second = await openDeferredDocument(store, b, { withinMs: 300 });
				first.write(4);
				second.write(6);
				await first.flush();
				await vi.advanceTimersByTimeAsync(120);
				expect(await docs.read(b)).toBe(0);
				await vi.advanceTimersByTimeAsync(181);
				expect(await docs.read(b)).toBe(6);
				await first.close();
				await second.close();
			} finally {
				vi.useRealTimers();
				await store.close();
			}
		});
	});
}

it("retains a draft on a skipped SQLite write and rolls back the rest of the batch", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const store = await SqliteConversationStore.open(db, { ownsDb: true });
	const docs = createDocuments(store);
	try {
		const addr = { conversationId: (await store.createConversation()).id };
		const first = await docs.create(progress, addr);
		const second = await docs.create(defineDocument({ ...options, name: "notes", history: "latest" }), addr);
		const writer = await openDeferredDocument(store, first, { withinMs: Infinity });
		writer.write(10);
		await db.exec(
			"CREATE TEMP TRIGGER skip_document BEFORE INSERT ON tome_documents WHEN NEW.name='pages' BEGIN SELECT RAISE(IGNORE); END",
		);
		await expect(writer.flush()).rejects.toThrow(/document/i);
		await expect(writer.commitWith(async (tx) => tx.documents.write(second, 8))).rejects.toThrow(/document/i);
		expect(await docs.readLive(first)).toEqual({ pending: true, value: 10 });
		expect(await docs.read(second)).toBe(0);
		await db.exec("DROP TRIGGER skip_document");
		await writer.flush();
		expect(await docs.readLive(first)).toEqual({ pending: false, value: 10 });
		await writer.close();
	} finally {
		await store.close();
	}
});

it("scopes task documents to each successful SQLite activation", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const store = await SqliteConversationStore.open(db, { ownsDb: true });
	const task = defineDocument({ ...options, scope: "task" });
	const docs = createDocuments(store);
	try {
		const start = (restart = false) =>
			db.transaction((sql) =>
				store.prepareTaskDocumentStart(
					"task",
					{ kind: "sqlite", owner: db, sql },
					restart ? { restart: true } : {},
				),
			);
		const stop = () =>
			db.transaction((sql) => store.prepareTaskDocumentRetirement("task", { kind: "sqlite", owner: db, sql }));
		await start();
		const handle = await docs.acquire(task, { runId: "task" });
		await start();
		expect(await docs.read(handle)).toBe(0);
		await db.exec(
			"CREATE TEMP TRIGGER skip_retirement BEFORE INSERT ON tome_document_task_scopes BEGIN SELECT RAISE(IGNORE); END",
		);
		await expect(stop()).rejects.toThrow(/task/i);
		expect(await docs.read(handle)).toBe(0);
		await db.exec("DROP TRIGGER skip_retirement");
		await stop();
		await expect(start()).rejects.toThrow(/already retired/);
		await start(true);
		await expect(docs.read(handle)).rejects.toThrow(/expired/);
		expect((await docs.acquire(task, { runId: "task" })).incarnation).toBe(handle.incarnation + 1);
	} finally {
		await store.close();
	}
});
