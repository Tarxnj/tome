import type { ReportInfo } from "../src/runtime/runtime-options.ts";
import type { ConversationTransaction } from "../src/store/conversation-store.ts";
import { expectPresent } from "../../../test/expect-present.ts";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import type { DurableEngine, WorkflowDefinition } from "@tome/core/engine";
import {
	BACKGROUND_CONTEXT,
	type Context,
	createContextKey,
	withAbortSignal,
	withContextValue,
} from "@tome/spine/context";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { SqliteDurableEngine } from "@tome/engine-sqlite";
import { describe, expect, it, vi } from "vitest";
import {
	createRuntime,
	defineExtension,
	defineTool,
	exportConversationStore,
	importConversationStore,
	InProcessEngine,
	type InProcessEngineOptions,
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
async function fixture(
	kind: "memory" | "replay" | "sqlite",
	options: Pick<InProcessEngineOptions, "terminalParticipants" | "onError"> = {},
) {
	if (kind === "sqlite") {
		const db = await openNodeSqliteDatabase(":memory:");
		return {
			store: await SqliteConversationStore.open(db),
			engine: await SqliteDurableEngine.open(db, { pollIntervalMs: 10, ...options }),
			db,
		};
	}
	return {
		store: new MemoryConversationStore(),
		engine: kind === "memory" ? new InProcessEngine(options) : new ReplayTestEngine(options),
		db: undefined,
	};
}
async function manualOwner(kind: "memory" | "replay" | "sqlite", afterRun?: () => Promise<void>) {
	const rejected = Promise.withResolvers<unknown>();
	const failure = new Error("Retirement failed");
	let blocked = true;
	const { engine, store, db } = await fixture(kind, {
		terminalParticipants: [
			{
				beforeTerminal({ runId }) {
					if (runId === "owner" && blocked) throw failure;
				},
			},
		],
		onError: rejected.resolve,
	});
	const provider = fauxProvider();
	const models = createModels();
	models.setProvider(provider.provider);
	const model = provider.getModel();
	provider.setResponses([fauxAssistantMessage("Answer")]);
	const reports = new Map<unknown, { info: ReportInfo; context: Context | undefined }>();
	const runtime = createRuntime({
		engine,
		store,
		models,
		ownsEngine: true,
		ownsStore: true,
		settings: { followUpMode: "one-at-a-time" },
		workflows: [{ ...wait, supervision: "manual" }],
		extensions: afterRun ? [defineExtension({ name: "pause", hooks: { afterRun } })] : [],
		onReport: (error, info, context) => reports.set(error, { info, context }),
	});
	await engine.startRun({ runId: "owner", workflow: "wait", input: null });
	const chat = await runtime.createConversation({
		ownerRunId: "owner",
		agent: { model: { provider: model.provider, modelId: model.id } },
	});
	return {
		engine,
		store,
		provider,
		reports,
		chat,
		async beginSettlement() {
			await release(engine, "owner");
			expect(await rejected.promise).toBe(failure);
		},
		async finishSettlement() {
			blocked = false;
			await engine.waitForRun("owner", AbortSignal.timeout(3000));
		},
		async close() {
			blocked = false;
			await runtime.close();
			await db?.close();
		},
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

	it("captures the fork owner, key and agent overrides before checking ownership", async () => {
		const { engine, store, db } = await fixture(kind);
		const runtime = createRuntime({
			models: createModels(),
			engine,
			store,
			workflows: [wait],
			ownsStore: true,
			ownsEngine: true,
		});
		try {
			await engine.startRun({ runId: "owner", workflow: "wait", input: null });
			const parent = await runtime.createConversation({ agent: { cwd: "/parent", maxTurns: 3 } });
			const entry = expectPresent((await store.appendEntries(parent.id, [{ kind: "marker" }]))[0]);
			const options = {
				ownerRunId: "owner",
				idempotencyKey: "fork",
				metadata: { role: "review" },
				agent: { cwd: null, activeTools: ["read"] },
			};
			const pending = parent.fork(entry.id, options);
			options.ownerRunId = "missing";
			options.idempotencyKey = "changed";
			options.metadata.role = "other";
			options.agent.activeTools.push("write");
			const child = await pending;
			expect
				.soft(await store.getConversation(child.id))
				.toMatchObject({ ownerRunId: "owner", metadata: { role: "review" } });
			const agent = await child.agent();
			expect(agent.cwd).toBeUndefined();
			expect(agent.maxTurns).toBe(3);
			expect.soft(agent.activeTools).toEqual(["read"]);
			await child.configure({ cwd: "/edited" });
			const retry = await parent.fork(entry.id, {
				ownerRunId: "owner",
				idempotencyKey: "fork",
				agent: { cwd: null },
			});
			expect(retry.id).toBe(child.id);
			expect((await retry.agent()).cwd).toBe("/edited");
			await release(engine, "owner");
		} finally {
			await runtime.close();
			await db?.close();
		}
	});

	it("settles a late owned input before anyone waits and admits the next input independently", async () => {
		const owner = await manualOwner(kind);
		const { engine, store, provider, chat, reports } = owner;
		try {
			await owner.beginSettlement();
			await engine.startRun({ runId: "listener", workflow: "wait", input: null });
			const draft = {
				type: "input",
				content: "Too late",
				requestId: "late",
				notify: { runId: "listener", signal: "release", key: "release" },
			} as const;
			const interrupted = new Error("Notification interrupted");
			vi.spyOn(engine, "sendSignal").mockRejectedValueOnce(interrupted);
			const request = createContextKey<string>("request");
			const context = withContextValue(request, "late", BACKGROUND_CONTEXT);
			const late = await chat.submit(draft, withAbortSignal(new AbortController().signal, context));
			expect(await late.status()).toMatchObject({ settlement: { status: "unanswered", reason: "aborted" } });
			expect(await store.getActiveRun(chat.id)).toBeUndefined();
			const cleanup = expectPresent(reports.get(interrupted)?.context);
			expect(cleanup.value(request)).toBe("late");
			expect(cleanup.abortSignal).toBeUndefined();
			expect((await chat.submit(draft)).id).toBe(late.id);
			expect((await engine.waitForRun("listener", AbortSignal.timeout(3000))).status).toBe("completed");
			expect(provider.state.callCount).toBe(0);
			await owner.finishSettlement();
			const answer = await chat.prompt("Reopen");
			expect(answer.submission.status).toBe("done");
			expect((await engine.getRunRecord(expectPresent(answer.submission.runId)))?.parentRunId).toBeUndefined();
		} finally {
			await owner.close();
		}
	});

	it.each(["lookup", "acknowledgement"] as const)(
		"keeps an answered turn complete when its owned follow-up fails dispatch %s",
		async (stage) => {
			const entered = Promise.withResolvers<void>();
			const proceed = Promise.withResolvers<void>();
			const resume = Promise.withResolvers<void>();
			const owner = await manualOwner(kind, async () => {
				entered.resolve();
				await proceed.promise;
			});
			const { engine, chat, store, provider, reports } = owner;
			provider.setResponses([fauxAssistantMessage("First"), fauxAssistantMessage("Second")]);
			const settled: string[] = [];
			const ended: string[] = [];
			const unsubscribe = chat.subscribe((event) => {
				if (event.type === "run_end") ended.push(event.runId);
				if (event.type === "submission_settled" && event.submission.runId) settled.push(event.submission.runId);
			});
			try {
				await engine.startRun({ runId: "listener", workflow: "wait", input: null });
				const first = await chat.submit({ type: "input", content: "First" });
				await entered.promise;
				const follow = await chat.submit({
					type: "input",
					content: "Next",
					whenBusy: "followUp",
					notify: { runId: "listener", signal: "release", key: "release" },
				});
				const failure = new Error("Dispatch confirmation failed");
				const acknowledge = store.acknowledgeRunDispatch.bind(store);
				const ack = vi.spyOn(store, "acknowledgeRunDispatch").mockImplementation(async (...args) => {
					await resume.promise;
					return acknowledge(...args);
				});
				const lookup = vi.spyOn(engine, "getRunRecord");
				if (stage === "lookup") lookup.mockRejectedValueOnce(failure);
				else ack.mockRejectedValueOnce(failure);
				proceed.resolve();
				const firstId = expectPresent(first.runId);
				const outcome = await engine.waitForRun(firstId, AbortSignal.timeout(3000));
				expect((await first.status()).status).toBe("done");
				expect(outcome).toMatchObject({ status: "completed", value: { status: "done" } });
				expect(ended).toEqual([firstId]);
				expect(settled).toEqual([firstId]);
				const runId = expectPresent((await follow.status()).runId);
				expect(lookup).toHaveBeenNthCalledWith(1, runId);
				expect(await store.listPendingRunDispatches()).toEqual([{ conversationId: chat.id, runId }]);
				const report = expectPresent(reports.get(failure));
				expect(report.info).toEqual({ kind: "run_error", conversationId: chat.id, runId });
				expect(expectPresent(report.context).abortSignal).toBeUndefined();
				if (stage === "acknowledgement") {
					expect(ack).toHaveBeenNthCalledWith(
						1,
						chat.id,
						runId,
						expect.objectContaining({ abortSignal: undefined }),
					);
				}
				resume.resolve();
				expect((await follow.wait()).status).toBe("done");
				expect((await engine.waitForRun(runId, AbortSignal.timeout(3000))).status).toBe("completed");
				expect((await engine.waitForRun("listener", AbortSignal.timeout(3000))).status).toBe("completed");
				expect(ended).toEqual([firstId, runId]);
				expect(settled).toEqual([firstId, runId]);
				expect(await store.listPendingRunDispatches()).toEqual([]);
				expect(provider.state.callCount).toBe(2);
			} finally {
				unsubscribe();
				resume.resolve();
				proceed.resolve();
				await owner.close();
			}
		},
	);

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

it.each(["withdraw", "keep"] as const)(
	"respects onAbort %s when the next owned turn starts cancelled",
	async (onAbort) => {
		const entered = Promise.withResolvers<void>();
		const proceed = Promise.withResolvers<void>();
		const owner = await manualOwner("memory", async () => {
			entered.resolve();
			await proceed.promise;
		});
		const { engine, chat, store, provider } = owner;
		try {
			const first = await chat.submit({ type: "input", content: "First" });
			await entered.promise;
			const next = await chat.followUp("Next");
			const last = await chat.submit({ type: "input", content: "Last", whenBusy: "followUp", onAbort });
			await owner.beginSettlement();
			proceed.resolve();
			await engine.waitForRun(expectPresent(first.runId), AbortSignal.timeout(3000));
			expect((await first.status()).status).toBe("done");
			const aborted = { status: "unanswered", reason: "aborted" };
			expect(await next.status()).toMatchObject({ runId: expect.any(String), settlement: aborted });
			expect(await last.status()).toMatchObject(onAbort === "keep" ? { status: "queued" } : { settlement: aborted });
			expect((await last.status()).runId).toBeUndefined();
			expect(await store.getActiveRun(chat.id)).toBeUndefined();
			expect(provider.state.callCount).toBe(1);
		} finally {
			proceed.resolve();
			await owner.close();
		}
	},
);

it.each(["outer capability", "transaction capability", "transaction method"])(
	"refuses an atomic submission without the %s and leaves the request ID reusable",
	async (missing) => {
		class CustomStore extends MemoryConversationStore {
			limited = true;
			override transaction<T>(callback: (tx: ConversationTransaction) => Promise<T>): Promise<T> {
				return super.transaction((tx) => {
					if (this.limited && missing !== "outer capability") {
						const name =
							missing === "transaction method" ? "admitSubmissionWithState" : "supportsAtomicSubmissionState";
						Object.defineProperty(tx.store, name, { value: undefined });
					}
					return callback(tx);
				});
			}
		}
		const engine = new InProcessEngine();
		const store = new CustomStore();
		const runtime = createRuntime({
			models: createModels(),
			engine,
			store,
			workflows: [wait],
			ownsEngine: true,
			ownsStore: true,
		});
		try {
			await engine.startRun({ runId: "owner", workflow: "wait", input: null });
			const chat = await runtime.createConversation({ ownerRunId: "owner" });
			if (missing === "outer capability")
				Object.defineProperty(store, "supportsAtomicSubmissionState", { configurable: true, value: undefined });
			const write = { type: "write", requestId: "one", entry: { kind: "receipt" } } as const;
			const update = vi.fn(async () => {});
			const original = await chat.entries();
			await expect(chat.submitWithState(write, update)).rejects.toThrow("does not support atomic");
			expect(update).not.toHaveBeenCalled();
			expect(await chat.entries()).toEqual(original);
			store.limited = false;
			Object.defineProperty(store, "supportsAtomicSubmissionState", { value: true });
			const saved = await chat.submitWithState(write, update);
			expect((await saved.status()).status).toBe("done");
			expect((await chat.entries()).items.filter((entry) => entry.kind === "receipt")).toHaveLength(1);
			expect(update).toHaveBeenCalledTimes(1);
		} finally {
			await runtime.close();
		}
	},
);

it.each(["memory", "replay"] as const)(
	"closes unfinished owned children when a manual %s parent returns",
	async (kind) => {
		const cleanup = Promise.withResolvers<void>();
		const Engine = kind === "memory" ? InProcessEngine : ReplayTestEngine;
		const engine = new Engine({
			terminalParticipants: [
				{
					async beforeTerminal({ runId }) {
						if (runId === "cancel") await cleanup.promise;
					},
				},
			],
		});
		try {
			engine.register({
				workflows: [
					wait,
					{
						name: "parent",
						supervision: "manual",
						async run(wf) {
							for (const parentClosePolicy of ["abandon", "cancel"] as const) {
								await wf.startChild(parentClosePolicy, {
									runId: parentClosePolicy,
									workflow: "wait",
									input: null,
									parentClosePolicy,
								});
							}
							return "done";
						},
					},
				],
				activities: {},
			});
			await engine.startRun({ runId: "parent", workflow: "parent", input: null });
			expect(await engine.waitForRun("parent", AbortSignal.timeout(3000))).toEqual({
				status: "completed",
				value: "done",
			});
			cleanup.resolve();
			expect(await engine.waitForRun("cancel", AbortSignal.timeout(3000))).toMatchObject({
				status: "cancelled",
				reason: "Parent run ended",
			});
			await release(engine, "abandon");
			expect(await engine.waitForRun("abandon", AbortSignal.timeout(3000))).toEqual({
				status: "completed",
				value: "done",
			});
		} finally {
			cleanup.resolve();
			await engine.close();
		}
	},
);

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

it("does not create or dispatch owned chats when the adapter cannot check ownership", async () => {
	const store = new MemoryConversationStore();
	const engine = new InProcessEngine();
	const runtime = createRuntime({ models: createModels(), engine, store, ownsStore: true, ownsEngine: true });
	try {
		vi.spyOn(engine, "canOwnConversation").mockResolvedValue(undefined);
		await expect(runtime.createConversation({ ownerRunId: "job" })).rejects.toThrow("cannot verify");
		Object.defineProperty(engine, "startRunForOwner", { value: undefined });
		await expect(runtime.createConversation({ ownerRunId: "job" })).rejects.toThrow("must support task-owned");
		expect((await store.listConversations()).items).toHaveLength(0);
		const { id } = await store.createConversation({ ownerRunId: "job" });
		const chat = expectPresent(await runtime.openConversation(id));
		await expect(chat.submit({ type: "input", content: "do not dispatch" })).rejects.toThrow("task-owned");
		expect(await store.getActiveRun(id)).toBeUndefined();
	} finally {
		await runtime.close();
	}
});
