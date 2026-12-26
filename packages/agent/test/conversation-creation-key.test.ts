import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { expectPresent } from "../../../test/expect-present.ts";
import { defineAgent, defineExtension } from "../src/index.ts";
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
			const profile = defineAgent({ name: "assistant", instructions: "starter" });
			const same = await runtime.fromAgent(profile, { idempotencyKey: "child" });
			expect(same.id).toBe(original.id);
			expect((await same.agent()).instructions).toBe("later user edit");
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

it("rejects invalid fork settings before reserving a child or its key", async () => {
	const { createRuntime } = await import("../src/runtime/create-runtime.ts");
	const { createModels } = await import("@tome/ai");
	for (const store of [new MemoryConversationStore(), await openNodeSqliteStore(":memory:")]) {
		const runtime = createRuntime({ models: createModels(), store, ownsStore: true });
		try {
			const parent = await runtime.createConversation();
			const entry = expectPresent((await store.appendEntries(parent.id, [{ kind: "marker" }]))[0]);
			const key = "retry";
			await expect(parent.fork(entry.id, { idempotencyKey: key, agent: { maxTurns: 0 } })).rejects.toThrow(
				RangeError,
			);
			expect.soft((await runtime.listConversations()).items).toHaveLength(1);
			const child = await parent.fork(entry.id, {
				idempotencyKey: key,
				metadata: { phase: "corrected" },
				agent: { maxTurns: 2 },
			});
			expect.soft((await store.getConversation(child.id))?.metadata).toEqual({ phase: "corrected" });
			expect((await child.agent()).maxTurns).toBe(2);
		} finally {
			await runtime.close();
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

it("preserves ordinary conversations and rejects unsupported atomic operations on a custom store", async () => {
	const { createRuntime } = await import("../src/runtime/create-runtime.ts");
	const { createModels, fauxProvider, fauxAssistantMessage } = await import("@tome/ai");
	const provider = fauxProvider();
	const models = createModels();
	models.setProvider(provider.provider);
	const model = provider.getModel();
	provider.setResponses([fauxAssistantMessage("Ready")]);
	const store = new MemoryConversationStore();
	Object.defineProperty(store, "supportsIdempotentConversationCreation", { value: undefined });
	Object.defineProperty(store, "supportsIdempotentForks", { value: undefined });
	Object.defineProperty(store, "admitSubmissionWithState", { value: undefined });
	const runtime = createRuntime({ models, store, ownsStore: true });
	try {
		const profile = defineAgent({ name: "assistant", extensions: [defineExtension({ name: "greet" })] });
		await expect(runtime.createConversation({ idempotencyKey: "child" })).rejects.toThrow("does not support");
		await expect(runtime.fromAgent(profile, { idempotencyKey: "child" })).rejects.toThrow("does not support");
		expect(runtime.registry.snapshot().extension("greet")).toBeUndefined();
		expect((await store.listConversations()).items).toHaveLength(0);
		const chat = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id }, instructions: "Keep answers short." },
		});
		expect((await chat.agent()).instructions).toBe("Keep answers short.");
		let updated = false;
		await expect(
			chat.submitWithState({ type: "input", content: "Must be atomic" }, async () => {
				updated = true;
			}),
		).rejects.toThrow("atomic submission state");
		expect(updated).toBe(false);
		expect(await store.getActiveRun(chat.id)).toBeUndefined();
		const reply = await chat.prompt("Hello");
		if (!reply.answerEntryId) throw new Error("Expected an answer");
		await expect(chat.fork(reply.answerEntryId, { idempotencyKey: "fork" })).rejects.toThrow("idempotent forks");
		await expect(
			chat.spawnSubagent({ forkAt: reply.answerEntryId, idempotencyKey: "fork", input: "Review" }),
		).rejects.toThrow("idempotent forks");
		expect((await store.listConversations()).items).toHaveLength(1);
		expect(provider.state.callCount).toBe(1);
	} finally {
		await runtime.close();
	}
});

it.each(["settings", "blueprint"])("requires creation support only for keyed subagents with %s", async (kind) => {
	const { createRuntime } = await import("../src/runtime/create-runtime.ts");
	const { createModels, fauxProvider, fauxAssistantMessage } = await import("@tome/ai");
	const provider = fauxProvider();
	const models = createModels();
	models.setProvider(provider.provider);
	const model = provider.getModel();
	provider.setResponses([fauxAssistantMessage("Reviewed")]);
	const store = new MemoryConversationStore();
	Object.defineProperty(store, "supportsIdempotentConversationCreation", { value: undefined });
	const runtime = createRuntime({ models, store, ownsStore: true });
	try {
		const profile = defineAgent({
			name: "reviewer",
			model: { provider: model.provider, modelId: model.id },
			extensions: [defineExtension({ name: "review" })],
		});
		const parent = await runtime.createConversation();
		const caller = kind === "blueprint" ? runtime : parent;
		const task = { input: "Review", agent: kind === "blueprint" ? profile : profile.config };
		await expect(caller.spawnSubagent({ ...task, idempotencyKey: "review" })).rejects.toThrow(
			"does not support idempotent conversation creation",
		);
		expect((await runtime.listConversations()).items).toHaveLength(1);
		expect(runtime.registry.snapshot().extension("review")).toBeUndefined();
		expect(await parent.subagents()).toEqual([]);
		const child = await caller.spawnSubagent(task);
		expect(await child.wait()).toMatchObject({ status: "completed", answerText: "Reviewed" });
		expect(provider.state.callCount).toBe(1);
	} finally {
		await runtime.close();
	}
});
