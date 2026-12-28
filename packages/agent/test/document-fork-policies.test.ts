import { assertPresent, expectPresent } from "../../../test/expect-present.ts";
import { Type } from "typebox";
import { describe, expect, it } from "vitest";
import { createDocuments, defineDocument, MemoryConversationStore } from "../src/index.ts";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";

describe("document and state forks", () => {
	it("uses branch history only where it exists", () => {
		const data = { name: "totals", schema: Type.Number(), initial: () => 0 };
		const latest = defineDocument({ ...data, scope: "conversation", history: "latest" });
		expect(latest.forkPolicy).toBe("initial");
		expect(defineDocument({ ...data, scope: "conversation" }).forkPolicy).toBe("asOf");
		expect(defineDocument({ ...latest, forkPolicy: "current" }).forkPolicy).toBe("current");
		const session = defineDocument({ ...data, scope: "session" });
		expect(session.forkPolicy).toBe("initial");
		// @ts-expect-error Check invalid combinations passed by JavaScript callers.
		expect(() => defineDocument({ ...session, forkPolicy: "current" })).toThrow(/conversation/);
		// @ts-expect-error Latest-only data cannot be read at a historical fork point.
		expect(() => defineDocument({ ...latest, forkPolicy: "asOf" })).toThrow(/rewindable/);
	});

	it("returns identical sorted document scan order on memory and sqlite", async () => {
		const mem = new MemoryConversationStore();
		const sql = await openNodeSqliteStore(":memory:");
		try {
			const Keyed = defineDocument({
				name: "item",
				scope: "session",
				keyed: true,
				schema: Type.Object({ v: Type.Number() }),
				initial: () => ({ v: 0 }),
			});
			for (const store of [mem, sql]) {
				const docs = createDocuments(store);
				await docs.create(Keyed, { sessionId: "s1", key: "z" }, { v: 1 });
				await docs.create(Keyed, { sessionId: "s1", key: "a" }, { v: 2 });
				await docs.create(Keyed, { sessionId: "s1", key: "m" }, { v: 3 });
			}
			const memKeys = (await mem.documents.scan({ name: "item" })).map((d) => d.identity.key);
			const sqlKeys = (await sql.documents.scan({ name: "item" })).map((d) => d.identity.key);
			expect(memKeys).toEqual(["a", "m", "z"]);
			expect(sqlKeys).toEqual(memKeys);
		} finally {
			await mem.close();
			await sql.close();
		}
	});

	const backends = [
		{ name: "memory", open: async () => new MemoryConversationStore() },
		{ name: "sqlite", open: () => openNodeSqliteStore(":memory:") },
	];
	for (const backend of backends) {
		it(`does not leak grandparent initial documents on grandchild fork (${backend.name})`, async () => {
			const store = await backend.open();
			try {
				const docs = createDocuments(store);
				const DocInit = defineDocument({
					name: "secret",
					scope: "conversation",
					forkPolicy: "initial",
					schema: Type.Object({ v: Type.String() }),
					initial: () => ({ v: "" }),
				});
				const DocAsOf = defineDocument({
					name: "secret",
					scope: "conversation",
					forkPolicy: "asOf",
					schema: Type.Object({ v: Type.String() }),
					initial: () => ({ v: "" }),
				});
				const g = await store.createConversation();
				await docs.create(DocInit, { conversationId: g.id }, { v: "grandparent-secret" });
				const [e1] = await store.appendEntries(g.id, [{ kind: "m", data: "e1" }]);
				assertPresent(e1);
				const p = await store.forkConversation(g.id, e1.id);
				expect(await docs.open(DocInit, { conversationId: p.id })).toBeUndefined();
				await docs.create(DocAsOf, { conversationId: p.id }, { v: "parent-later" });
				const c = await store.forkConversation(p.id, e1.id);
				expect(await docs.open(DocAsOf, { conversationId: c.id })).toBeUndefined();
			} finally {
				await store.close();
			}
		});

		it(`keeps an older keyed version and shadows a retired sibling on a nested fork (${backend.name})`, async () => {
			const store = await backend.open();
			try {
				const docs = createDocuments(store);
				const page = defineDocument({
					name: "article",
					scope: "conversation",
					keyed: true,
					schema: Type.String(),
					initial: () => "",
				});
				const { id: root } = await store.createConversation();
				const first = await docs.create(page, { conversationId: root, key: "a" }, "A1");
				await docs.create(page, { conversationId: root, key: "b" }, "B1");
				const old = expectPresent((await store.appendEntries(root, [{ kind: "before" }]))[0]);
				await docs.write(first, "A2");
				const now = expectPresent((await store.appendEntries(root, [{ kind: "after" }]))[0]);
				const parent = await store.forkConversation(root, now.id);
				await docs.retire(expectPresent(await docs.open(page, { conversationId: parent.id, key: "b" })));
				const next = expectPresent((await store.appendEntries(parent.id, [{ kind: "retired" }]))[0]);
				const snapshot = async (entry: typeof old) => {
					const { id: conversationId } = await store.forkConversation(parent.id, entry.id);
					return (await store.documents.scan({ scope: { kind: "conversation", conversationId } })).map(
						({ value }) => value,
					);
				};
				expect(await snapshot(old)).toEqual(["A1", "B1"]);
				expect(await snapshot(next)).toEqual(["A2"]);
			} finally {
				await store.close();
			}
		});

		it(`rejects reserved tome.* target names in Documents.copy (${backend.name})`, async () => {
			const store = await backend.open();
			try {
				const docs = createDocuments(store);
				const Note = defineDocument({
					name: "note",
					scope: "session",
					schema: Type.Object({ text: Type.String() }),
					initial: () => ({ text: "" }),
				});
				const src = await docs.create(Note, { sessionId: "s1" }, { text: "hello" });
				await expect(
					docs.copy(src.identity, {
						scope: { kind: "session", sessionId: "s2" },
						name: "tome.reserved",
						key: "",
					}),
				).rejects.toThrow(/reserved/i);
			} finally {
				await store.close();
			}
		});

		it(`preserves historical asOf state across overwrites, excludes ancestor initial state, and caches undefined updateState idempotency (${backend.name})`, async () => {
			const store = await backend.open();
			try {
				const root = await store.createConversation();
				await store.putState(root.id, "cfg.asof", { v: 1 }, { forkPolicy: "asOf" });
				await store.putState(root.id, "cfg.init", { secret: "root-only" }, { forkPolicy: "initial" });
				const [e1] = await store.appendEntries(root.id, [{ kind: "m", data: "e1" }]);
				await store.putState(root.id, "cfg.asof", { v: 2 }, { forkPolicy: "asOf" });
				const [e2] = await store.appendEntries(root.id, [{ kind: "m", data: "e2" }]);

				assertPresent(e1);
				expect(await store.getState(root.id, "cfg.asof", { atEntryId: e1.id })).toEqual({ v: 1 });
				expect(await store.getState(root.id, "cfg.asof", { atEntryId: expectPresent(e2).id })).toEqual({ v: 2 });

				const fork = await store.forkConversation(root.id, e1.id);
				expect(await store.getState(fork.id, "cfg.asof")).toEqual({ v: 1 });
				expect(await store.getState(fork.id, "cfg.init")).toBeUndefined();
				expect(await store.getState(fork.id, "cfg.init", { atEntryId: e1.id })).toBeUndefined();

				await store.putState(fork.id, "cfg.temp", { active: true });
				let calls = 0;
				const noop = await store.updateState(
					fork.id,
					"cfg.temp",
					() => {
						calls++;
						return undefined;
					},
					{ idempotencyKey: "noop-1" },
				);
				expect(noop).toEqual({ active: true });
				await store.putState(fork.id, "cfg.temp", { active: false });
				const replayed = await store.updateState(
					fork.id,
					"cfg.temp",
					() => {
						calls++;
						return { active: true };
					},
					{ idempotencyKey: "noop-1" },
				);
				expect(replayed).toEqual({ active: true });
				expect(calls).toBe(1);
				expect(await store.getState(fork.id, "cfg.temp")).toEqual({ active: false });

				let emptyCalls = 0;
				expect(
					await store.updateState(
						fork.id,
						"cfg.empty",
						() => {
							emptyCalls++;
							return undefined;
						},
						{ idempotencyKey: "noop-empty" },
					),
				).toBeUndefined();
				await store.putState(fork.id, "cfg.empty", { created: true });
				expect(
					await store.updateState(
						fork.id,
						"cfg.empty",
						() => {
							emptyCalls++;
							return { created: false };
						},
						{ idempotencyKey: "noop-empty" },
					),
				).toBeUndefined();
				expect(emptyCalls).toBe(1);
			} finally {
				await store.close();
			}
		});

		it(`does not resurrect overwritten asOf state after initial overwrite across forks (${backend.name})`, async () => {
			const store = await backend.open();
			try {
				const c1 = await store.createConversation();
				await store.appendEntries(c1.id, [{ kind: "m", data: "m1" }]);
				await store.putState(c1.id, "ns", { v: 1 }, { forkPolicy: "asOf" });
				await store.putState(c1.id, "ns", { v: 2 }, { forkPolicy: "initial" });
				const [e2] = await store.appendEntries(c1.id, [{ kind: "m", data: "m2" }]);
				assertPresent(e2);
				const c2 = await store.forkConversation(c1.id, e2.id);
				expect(await store.getState(c2.id, "ns")).toBeUndefined();
				expect(await store.getState(c2.id, "ns", { atEntryId: e2.id })).toBeUndefined();
			} finally {
				await store.close();
			}
		});
	}
});
