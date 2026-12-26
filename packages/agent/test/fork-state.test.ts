import { assertPresent, expectPresent } from "../../../test/expect-present.ts";
import { describe, expect, it } from "vitest";
import { MemoryConversationStore } from "../src/index.ts";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";

describe("Historical conversation fork state", () => {
	it("preserves long memory histories when switching to the current value for forks", async () => {
		const store = new MemoryConversationStore();
		try {
			const { id } = await store.createConversation();
			await store.putState(id, "count", 0);
			const [first] = await store.appendEntries(id, [{ kind: "marker" }]);
			assertPresent(first);
			for (let n = 1; n <= 150_000; n++) await store.putState(id, "count", n);
			await store.putState(id, "count", -1, { forkPolicy: "current" });
			expect(await store.getState(id, "count", { atEntryId: first.id })).toBe(0);
			const fork = await store.forkConversation(id, first.id);
			expect(await store.getState(fork.id, "count")).toBe(-1);
		} finally {
			await store.close();
		}
	});

	it("keeps a memory snapshot isolated from later state writes and rollbacks", async () => {
		const store = new MemoryConversationStore();
		try {
			const { id } = await store.createConversation();
			await store.putState(id, "status", { step: 1 });
			await store.readTransaction(async (view) => {
				await expect(
					store.transaction(async ({ store: draft }) => {
						await draft.putState(id, "status", { step: 2 });
						throw new Error("rollback");
					}),
				).rejects.toThrow("rollback");
				expect(await store.getState(id, "status")).toEqual({ step: 1 });
				await store.putState(id, "status", { step: 3 });
				const saved = expectPresent(await view.getState<{ step: number }>(id, "status"));
				expect(saved.step).toBe(1);
				saved.step = 4;
				expect(await view.getState(id, "status")).toEqual({ step: 1 });
			});
			expect(await store.getState(id, "status")).toEqual({ step: 3 });
		} finally {
			await store.close();
		}
	});

	it("nested fork of a fork at an earlier entry preserves historical asOf state", async () => {
		for (const store of [new MemoryConversationStore(), await openNodeSqliteStore(":memory:")]) {
			try {
				const g = await store.createConversation();
				await store.putState(g.id, "config", { version: 1 }, { forkPolicy: "asOf" });
				const [e0] = await store.appendEntries(g.id, [{ kind: "user", data: { step: 0 } }]);
				await store.putState(g.id, "config", { version: 2 }, { forkPolicy: "asOf" });
				const [e1] = await store.appendEntries(g.id, [{ kind: "user", data: { step: 1 } }]);

				const p = await store.forkConversation(g.id, expectPresent(e1).id);
				expect(await store.getState(p.id, "config")).toEqual({ version: 2 });
				assertPresent(e0);
				expect(await store.getState(p.id, "config", { atEntryId: e0.id })).toEqual({ version: 1 });

				const q = await store.forkConversation(p.id, e0.id);
				expect(await store.getState(q.id, "config")).toEqual({ version: 1 });
			} finally {
				await store.close();
			}
		}
	});
});
