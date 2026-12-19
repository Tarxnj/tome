import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MemoryConversationStore } from "../src/store/memory-conversation-store.ts";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";

it("keeps unkeyed memory creates independent and keyed creates stable", async () => {
	const store = new MemoryConversationStore();
	const a = await store.createConversation({ idempotencyKey: "supervisor:child", metadata: { name: "a" } });
	expect(
		await store.createConversation({ idempotencyKey: "supervisor:child", metadata: { name: "ignored" } }),
	).toEqual(a);
	expect((await store.createConversation()).id).not.toBe((await store.createConversation()).id);
});

describe("durable conversation identities", () => {
	it("converges concurrent connections then returns the same record after reopen", async () => {
		const directory = mkdtempSync(join(tmpdir(), "tome-child-key-"));
		const path = join(directory, "store.sqlite");
		let first = await openNodeSqliteStore(path);
		const second = await openNodeSqliteStore(path);
		try {
			const records = await Promise.all(
				[first, second].map((store) => store.createConversation({ idempotencyKey: "owner:reader" })),
			);
			expect(records[0]).toEqual(records[1]);
			await first.close();
			first = await openNodeSqliteStore(path);
			expect(await first.createConversation({ idempotencyKey: "owner:reader" })).toEqual(records[0]);
			expect((await first.listConversations()).items).toHaveLength(1);
		} finally {
			await first.close();
			await second.close();
			rmSync(directory, { recursive: true, force: true });
		}
	});
});

it("initializes keyed agents atomically and never resets subsequent configuration", async () => {
	const { createRuntime } = await import("../src/runtime/create-runtime.ts");
	const { createModels } = await import("@tome/ai");
	for (const store of [new MemoryConversationStore(), await openNodeSqliteStore(":memory:")]) {
		const runtime = createRuntime({ models: createModels(), store });
		try {
			const original = await runtime.createConversation({
				idempotencyKey: "child",
				agent: { instructions: "initial" },
			});
			expect((await original.agent()).instructions).toBe("initial");
			await original.configure({ instructions: "later user edit" });
			const retry = await runtime.createConversation({
				idempotencyKey: "child",
				agent: { instructions: "different retry input" },
			});
			expect(retry.id).toBe(original.id);
			expect((await retry.agent()).instructions).toBe("later user edit");
			await expect(
				runtime.createConversation({ idempotencyKey: "invalid", agent: { maxTurns: 0 } }),
			).rejects.toThrow();
			expect((await runtime.listConversations()).items).toHaveLength(1);
		} finally {
			await runtime.close();
			await store.close();
		}
	}
});

it("rolls back conversation and identity when initial state cannot be stored", async () => {
	for (const store of [new MemoryConversationStore(), await openNodeSqliteStore(":memory:")]) {
		try {
			await expect(
				store.createConversation({ idempotencyKey: "bad", initialState: [{ namespace: "bad", value: NaN }] }),
			).rejects.toThrow();
			expect((await store.listConversations()).items).toHaveLength(0);
			const saved = await store.createConversation({
				idempotencyKey: "bad",
				initialState: [{ namespace: "good", value: 1 }],
			});
			expect(await store.getState(saved.id, "good")).toBe(1);
		} finally {
			await store.close();
		}
	}
});

it("rejects keyed creation when a custom store has not advertised support", async () => {
	const { createRuntime } = await import("../src/runtime/create-runtime.ts");
	const { createModels } = await import("@tome/ai");
	const store = new MemoryConversationStore();
	Object.defineProperty(store, "supportsIdempotentConversationCreation", { value: undefined });
	const runtime = createRuntime({ models: createModels(), store });
	try {
		await expect(runtime.createConversation({ idempotencyKey: "child" })).rejects.toThrow("does not support");
		expect((await store.listConversations()).items).toHaveLength(0);
	} finally {
		await runtime.close();
	}
});
