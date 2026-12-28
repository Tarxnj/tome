import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "vitest";
import { registerStoreConformance } from "../src/conformance/store-conformance.ts";
import { MemoryConversationStore } from "../src/store/memory-conversation-store.ts";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";

registerStoreConformance({ describe, it }, "MemoryConversationStore", async (use) => {
	const store = new MemoryConversationStore();
	try {
		await use(store);
	} finally {
		await store.close();
	}
});

registerStoreConformance({ describe, it }, "SqliteConversationStore (:memory:)", async (use) => {
	const store = await openNodeSqliteStore(":memory:");
	try {
		await use(store);
	} finally {
		await store.close();
	}
});

registerStoreConformance({ describe, it }, "SqliteConversationStore (file)", async (use) => {
	const dir = await mkdtemp(join(tmpdir(), "tome-store-"));
	const store = await openNodeSqliteStore(join(dir, "state.sqlite"));
	try {
		await use(store);
	} finally {
		await store.close();
		await rm(dir, { recursive: true, force: true });
	}
});

registerStoreConformance({ describe, it }, "Store without optional transactions or idempotent forks", async (use) => {
	const store = new MemoryConversationStore();
	const unavailable = new Set([
		"transaction",
		"joinTransaction",
		"supportsIdempotentConversationCreation",
		"supportsIdempotentForks",
		"supportsAtomicSubmissionState",
		"admitSubmissionWithState",
		"updateStateWithMemo",
	]);
	try {
		await use(
			new Proxy(store, {
				get(target, key) {
					if (typeof key === "string" && unavailable.has(key)) return undefined;
					const value: unknown = Reflect.get(target, key);
					return typeof value === "function" ? value.bind(target) : value;
				},
			}),
		);
	} finally {
		await store.close();
	}
});
