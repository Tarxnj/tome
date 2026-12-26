import { PGlite } from "@electric-sql/pglite";
import { fromPglite, PostgresConversationStore } from "@tome/engine-postgres";
import { MemoryConversationStore } from "../../src/store/memory-conversation-store.ts";
import { openNodeSqliteStore } from "../../src/store/sqlite/node.ts";

export const stores = [
	{ name: "memory", open: async () => new MemoryConversationStore() },
	{ name: "sqlite", open: () => openNodeSqliteStore(":memory:") },
	{
		name: "postgres",
		async open() {
			const db = fromPglite(new PGlite(), { persistent: true, ownsClient: true });
			return PostgresConversationStore.open(db, { ownsDb: true });
		},
	},
];

export type TestStore = Awaited<ReturnType<(typeof stores)[number]["open"]>>;
