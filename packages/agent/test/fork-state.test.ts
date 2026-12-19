import { assertPresent, expectPresent } from "../../../test/expect-present.ts";
import { describe, expect, it } from "vitest";
import { MemoryConversationStore } from "../src/index.ts";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";

describe("Historical conversation fork state", () => {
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
