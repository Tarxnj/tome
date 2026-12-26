import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { Type } from "typebox";
import { describe, expect, it, vi } from "vitest";
import {
	createDocuments,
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
				await expect(docs.retire(handle)).resolves.toBeUndefined();
				const latest = await docs.create(progress, address);
				await expect(Reflect.apply(docs.readAt, docs, [latest, 0])).rejects.toThrow(/historical/);
				await expect(docs.readAt(handle, 0)).rejects.toThrow(/expired/);
				await expect(openDeferredDocument(store, handle)).rejects.toThrow(/expired/);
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
