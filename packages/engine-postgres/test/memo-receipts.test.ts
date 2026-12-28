import { expect, it, vi } from "vitest";
import { PostgresConversationStore } from "../src/index.ts";
import { suppressWrite, withDatabase } from "./database-fixture.ts";

const prefix = "memo_checks_";
const name = "draft";
const saved = { revision: 2 };

it.each(["INSERT", "UPDATE"] as const)("rejects a suppressed ordinary memo %s and allows retry", async (operation) => {
	await withDatabase(async (db) => {
		const store = await PostgresConversationStore.open(db, { prefix });
		try {
			const previous = operation === "UPDATE" ? { revision: 1 } : undefined;
			if (previous) await store.putMemo(name, previous);
			const counters = (await db.query(`SELECT * FROM ${prefix}counters ORDER BY name`)).rows;
			const changed = vi.fn();
			store.subscribeCommits(changed);
			const restore = await suppressWrite(db, `${prefix}memos`, operation);
			await expect(store.putMemo(name, saved)).rejects.toThrow("memo");
			expect(await store.getMemo(name)).toEqual(previous);
			expect((await db.query(`SELECT * FROM ${prefix}counters ORDER BY name`)).rows).toEqual(counters);
			expect(changed).not.toHaveBeenCalled();
			await restore();
			expect(await store.putMemo(name, saved)).toEqual(saved);
			expect(await store.getMemo(name)).toEqual(saved);
			expect(changed).toHaveBeenCalledOnce();
			const replacement = { revision: 3 };
			expect(await store.putMemo(name, replacement)).toEqual(replacement);
			expect(await store.getMemo(name)).toEqual(replacement);
		} finally {
			await store.close();
		}
	});
});

it("rolls back earlier application changes when a required memo write is suppressed", async () => {
	await withDatabase(async (db) => {
		const store = await PostgresConversationStore.open(db, { prefix });
		try {
			const { id } = await store.createConversation();
			await store.putState(id, "draft", "before");
			const changed = vi.fn();
			store.subscribeCommits(changed);
			await suppressWrite(db, `${prefix}memos`);
			await expect(
				store.transaction(async (tx) => {
					await tx.store.putState(id, "draft", "after");
					await tx.store.putMemo(name, saved);
				}),
			).rejects.toThrow("memo");
			expect(await store.getState(id, "draft")).toBe("before");
			expect(await store.getMemo(name)).toBeUndefined();
			expect(changed).not.toHaveBeenCalled();
		} finally {
			await store.close();
		}
	});
});

it("keeps conditional memo claims and existing memo results separate from required writes", async () => {
	await withDatabase(async (db) => {
		const store = await PostgresConversationStore.open(db, { prefix });
		try {
			expect(await store.putMemo(name, saved, { ifAbsent: true })).toEqual(saved);
			await suppressWrite(db, `${prefix}memos`);
			expect(await store.putMemo(name, { revision: 3 }, { ifAbsent: true })).toEqual(saved);
			await expect(store.putMemo("missing", saved, { ifAbsent: true })).rejects.toThrow("Missing memo");
			expect(await store.getMemo(name)).toEqual(saved);
		} finally {
			await store.close();
		}
	});
});
