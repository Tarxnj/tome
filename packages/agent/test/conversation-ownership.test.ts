import { expectPresent } from "../../../test/expect-present.ts";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import type { DurableEngine, WorkflowDefinition } from "@tome/core/engine";
import { openNodeSqliteDatabase } from "@tome/core/sqlite/node";
import { SqliteDurableEngine } from "@tome/engine-sqlite";
import { describe, expect, it, vi } from "vitest";
import {
	createRuntime,
	defineExtension,
	defineTool,
	exportConversationStore,
	importConversationStore,
	InProcessEngine,
	MemoryConversationStore,
	ReplayTestEngine,
	SqliteConversationStore,
} from "../src/index.ts";

const wait: WorkflowDefinition = {
	name: "wait",
	async run(wf) {
		await wf.waitForSignal("release", [{ signal: "release", key: "release" }]);
		return "done";
	},
};
async function fixture(kind: "memory" | "replay" | "sqlite") {
	if (kind === "sqlite") {
		const db = await openNodeSqliteDatabase(":memory:");
		return {
			store: await SqliteConversationStore.open(db),
			engine: await SqliteDurableEngine.open(db, { pollIntervalMs: 10 }),
			db,
		};
	}
	return {
		store: new MemoryConversationStore(),
		engine: kind === "memory" ? new InProcessEngine() : new ReplayTestEngine(),
		db: undefined,
	};
}
const release = (engine: DurableEngine, runId: string) =>
	engine.sendSignal({ runId, signal: "release", key: "release", payload: null });
describe.each(["memory", "replay", "sqlite"] as const)("%s task-owned conversations", (kind) => {
	it("attaches turns to the live owner, preserves history after cancellation and admits a later independent turn", async () => {
		const { engine, store, db } = await fixture(kind);
		const provider = fauxProvider();
		const models = createModels();
		models.setProvider(provider.provider);
		const model = provider.getModel();
		const parked = Promise.withResolvers<void>();
		const review = defineExtension({
			name: "review",
			tools: [
				defineTool({
					name: "review",
					description: "Review draft",
					parameters: Type.Object({}),
					async execute() {
						return { output: [] };
					},
				}),
			],
			hooks: {
				beforeTool() {
					parked.resolve();
					return { kind: "sleep", sleep: { signals: [{ signal: "review", key: "draft" }] } };
				},
			},
		});
		provider.setResponses([
			fauxAssistantMessage("First"),
			fauxAssistantMessage([fauxToolCall("review", {})]),
			fauxAssistantMessage("Later"),
		]);
		const runtime = createRuntime({
			models,
			engine,
			store,
			extensions: [review],
			workflows: [wait],
			ownsStore: true,
			ownsEngine: true,
		});
		try {
			await expect(runtime.createConversation({ ownerRunId: " " })).rejects.toThrow("must not be empty");
			await expect(runtime.createConversation({ ownerRunId: "absent" })).rejects.toThrow(
				"Unknown or inactive conversation owner",
			);
			await engine.startRun({ runId: "parent", workflow: "wait", input: null });
			const conv = await runtime.createConversation({
				ownerRunId: "parent",
				agent: { model: { provider: model.provider, modelId: model.id }, activeTools: ["review"] },
			});
			const initial = await conv.prompt("First");
			expect(initial.submission.status).toBe("done");
			expect(await engine.getRunRecord(expectPresent(initial.submission.runId))).toMatchObject({
				parentRunId: "parent",
			});
			const fork = await conv.fork(expectPresent(initial.answerEntryId));
			expect((await store.getConversation(fork.id))?.ownerRunId).toBeUndefined();
			const ownedFork = await conv.fork(expectPresent(initial.answerEntryId), { ownerRunId: "parent" });
			const first = await runtime.listOwnedConversations("parent", 1);
			expect(first.items.map((c) => c.id)).toEqual([conv.id]);
			expect((await runtime.listOwnedConversations("parent", 1, first.next)).items.map((c) => c.id)).toEqual([
				ownedFork.id,
			]);
			const pending = await conv.submit({ type: "input", content: "Wait for review" });
			await parked.promise;
			await engine.cancelRun("parent", "stopped");
			expect((await engine.waitForRun(expectPresent(pending.runId), AbortSignal.timeout(5000))).status).toBe(
				"cancelled",
			);
			expect((await engine.waitForRun("parent", AbortSignal.timeout(5000))).status).toBe("cancelled");
			await expect(runtime.createConversation({ ownerRunId: "parent" })).rejects.toThrow("inactive");
			await expect(conv.fork(expectPresent(initial.answerEntryId), { ownerRunId: "parent" })).rejects.toThrow(
				"inactive",
			);
			const later = await conv.prompt("Later");
			expect(later.submission.status).toBe("done");
			expect((await engine.getRunRecord(expectPresent(later.submission.runId)))?.parentRunId).toBeUndefined();
			expect((await store.getConversation(conv.id))?.ownerRunId).toBe("parent");
		} finally {
			await runtime.close();
			await db?.close();
		}
	});

	it("keeps a queued follow-up under the original supervisor", async () => {
		const { engine, store, db } = await fixture(kind);
		const provider = fauxProvider();
		const models = createModels();
		models.setProvider(provider.provider);
		const model = provider.getModel();
		provider.setResponses([fauxAssistantMessage("First"), fauxAssistantMessage("Follow-up")]);
		const entered = Promise.withResolvers<void>(),
			proceed = Promise.withResolvers<void>();
		let hooks = 0;
		const gate = defineExtension({
			name: "gate",
			hooks: {
				async afterRun() {
					if (++hooks === 1) {
						entered.resolve();
						await proceed.promise;
					}
				},
			},
		});
		const runtime = createRuntime({
			models,
			engine,
			store,
			extensions: [gate],
			workflows: [wait],
			ownsEngine: true,
			ownsStore: true,
		});
		try {
			await engine.startRun({ runId: "owner", workflow: "wait", input: null });
			const chat = await runtime.createConversation({
				ownerRunId: "owner",
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			await chat.submit({ type: "input", content: "First" });
			await entered.promise;
			const follow = await chat.followUp("Second");
			expect((await follow.status()).status).toBe("queued");
			await release(engine, "owner");
			await expect.poll(async () => (await engine.getRunRecord("owner"))?.status).toBe("completing");
			await expect(runtime.createConversation({ ownerRunId: "owner" })).rejects.toThrow("inactive");
			proceed.resolve();
			const second = await follow.wait();
			expect(second.status).toBe("done");
			expect(await engine.getRunRecord(expectPresent(second.runId))).toMatchObject({ parentRunId: "owner" });
			expect((await engine.waitForRun("owner", AbortSignal.timeout(5000))).status).toBe("completed");
		} finally {
			proceed.resolve();
			await runtime.close();
			await db?.close();
		}
	});

	it("drains work added while the owner is already completing", async () => {
		const { engine, store, db } = await fixture(kind);
		engine.register({ workflows: [wait], activities: {} });
		try {
			await engine.startRun({ runId: "owner", workflow: "wait", input: null });
			await engine.startRunForOwner("owner", { runId: "first", workflow: "wait", input: null });
			await release(engine, "owner");
			await expect.poll(async () => (await engine.getRunRecord("owner"))?.status).toBe("completing");
			await engine.startRunForOwner("owner", { runId: "second", workflow: "wait", input: null });
			await release(engine, "first");
			await engine.waitForRun("first", AbortSignal.timeout(5000));
			expect((await engine.getRunRecord("owner"))?.status).toBe("completing");
			await release(engine, "second");
			expect(await engine.waitForRun("owner", AbortSignal.timeout(5000))).toEqual({
				status: "completed",
				value: "done",
			});
		} finally {
			await engine.close();
			await store.close();
			await db?.close();
		}
	});
});

it("rolls back a SQLite foreground submission if the worker cannot admit it", async () => {
	const { db, engine, store } = await fixture("sqlite");
	if (!(engine instanceof SqliteDurableEngine)) throw new Error("expected SQLite");
	const provider = fauxProvider();
	const models = createModels();
	models.setProvider(provider.provider);
	const model = provider.getModel();
	provider.setResponses([fauxAssistantMessage("Retried")]);
	const runtime = createRuntime({ models, engine, store, workflows: [wait], ownsEngine: true, ownsStore: true });
	try {
		await engine.startRun({ runId: "owner", workflow: "wait", input: null });
		const chat = await runtime.createConversation({
			ownerRunId: "owner",
			agent: { model: { provider: model.provider, modelId: model.id } },
		});
		const start = engine.startRunForOwnerInTransaction.bind(engine);
		vi.spyOn(engine, "startRunForOwnerInTransaction").mockImplementationOnce(async (...args) => {
			await start(...args);
			throw new Error("interrupted admission");
		});
		const input = { type: "input", content: "Review", requestId: "stable" } as const;
		await expect(chat.submit(input)).rejects.toThrow("interrupted admission");
		expect(await store.getActiveRun(chat.id)).toBeUndefined();
		expect((await engine.listRunRecords()).map((run) => run.runId)).toEqual(["owner"]);
		const saved = await chat.submit(input);
		expect((await saved.wait()).status).toBe("done");
		expect(await engine.getRunRecord(expectPresent(saved.runId))).toMatchObject({ parentRunId: "owner" });
	} finally {
		await runtime.close();
		await db?.close();
	}
});

it("detaches the historical owner on a transcript-only import into a different engine", async () => {
	const source = new MemoryConversationStore();
	const dest = new MemoryConversationStore();
	try {
		await source.createConversation({ ownerRunId: "source-run" });
		const archive = await exportConversationStore(source);
		expect(archive.conversations[0]?.conversation.ownerRunId).toBe("source-run");
		await importConversationStore(dest, archive);
		expect((await dest.listConversations()).items[0]?.ownerRunId).toBeUndefined();
	} finally {
		await source.close();
		await dest.close();
	}
});
