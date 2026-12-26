import { DatabaseSync } from "node:sqlite";
import { SqliteConversationStore } from "@tome/agent";
import { NodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { SqliteDurableEngine } from "@tome/engine-sqlite";
import { it, expect } from "vitest";

it("reuses indexed queries when page size changes and keeps ascending and descending results", async () => {
	const raw = new DatabaseSync(":memory:");
	const db = new NodeSqliteDatabase(raw);
	const engine = await SqliteDurableEngine.open(db, { worker: false });
	const store = await SqliteConversationStore.open(db);
	try {
		const owner = "worker:1";
		const { id } = await store.createConversation({ ownerRunId: owner });
		const entries = await store.appendEntries(id, [{ kind: "one" }, { kind: "two" }]);
		let compiled = 0;
		const observer = Reflect.get(raw, "setAuthorizer");
		if (typeof observer === "function")
			observer.call(raw, (action: number) => {
				// SQLite reports SELECT (21) during compilation, including automatic recompilation.
				if (action === 21) compiled++;
				return 0;
			});
		const page = async (limit: number) => {
			const forward = await store.scanEntries({ conversationId: id }, limit);
			const reverse = await store.scanEntries({ conversationId: id, order: "descending" }, limit);
			const owned = await store.listOwnedConversations(owner, limit);
			const all = await store.listConversations(limit);
			await engine.listRuns({ limit });
			await engine.listSchedules();
			return [
				forward.items.map((e) => e.id),
				reverse.items.map((e) => e.id),
				owned.items.map((c) => c.id),
				all.items.map((c) => c.id),
			];
		};
		const ids = entries.map((e) => e.id);
		expect(await page(1)).toEqual([[ids[0]], [ids[1]], [id], [id]]);
		const prepared = compiled;
		if (typeof observer === "function") expect(prepared).toBeGreaterThan(0);
		expect(await page(5)).toEqual([ids, [...ids].reverse(), [id], [id]]);
		expect(compiled - prepared).toBe(0);
	} finally {
		await engine.close();
		await db.close();
	}
});
