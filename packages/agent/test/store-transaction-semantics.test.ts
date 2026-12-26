import { createModels } from "@tome/ai";
import { describe, expect, it } from "vitest";
import { createRegistry, LiveStreamHub, MemoryConversationStore } from "../src/index.ts";
import { createActivityHost } from "../src/runtime/activity-host.ts";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";

describe("store transaction semantics", () => {
	it("looks up a committed creation key without reserving it or confusing another SQLite prefix", async () => {
		const store = await openNodeSqliteStore(":memory:", { prefix: "personal_" });
		try {
			const key = "draft";
			await expect(store.getConversationIdByCreationKey(key)).resolves.toBeUndefined();
			await expect(store.getConversationIdByCreationKey("")).rejects.toThrow(/creation key/);
			const chat = await store.createConversation({ idempotencyKey: key });
			expect(await store.getConversationIdByCreationKey(key)).toBe(chat.id);
			expect((await store.createConversation({ idempotencyKey: key })).id).toBe(chat.id);
		} finally {
			await store.close();
		}
	});

	it("handles non-positive pagination limits and duplicate aborted requestIds cleanly in both memory and SQLite stores", async () => {
		const mem = new MemoryConversationStore();
		const sql = await openNodeSqliteStore(":memory:");
		try {
			for (const store of [mem, sql]) {
				const conv = await store.createConversation();
				await store.appendEntries(conv.id, [{ kind: "test.note", data: { n: 1 } }]);

				for (const limit of [0.8, Number.NaN]) {
					expect(await store.listConversations(limit)).toEqual({ items: [] });
					expect(await store.scanEntries({ conversationId: conv.id }, limit)).toEqual({ items: [] });
				}
				expect(await store.listConversations(0)).toEqual({ items: [] });
				expect(await store.listConversations(-2)).toEqual({ items: [] });
				expect(await store.scanEntries({ conversationId: conv.id }, 0)).toEqual({ items: [] });
				expect(await store.scanEntries({ conversationId: conv.id }, -2)).toEqual({ items: [] });

				await store.admitSubmission(
					conv.id,
					{ type: "input", content: "first" },
					{ now: 1, runIdFactory: () => "run-active" },
				);
				const queued = await store.admitSubmission(
					conv.id,
					{ type: "input", content: "queued", requestId: "req-abort" },
					{ now: 2, runIdFactory: () => "run-2" },
				);
				expect(queued.action).toBe("queued");
				expect(await store.abortSubmission(queued.submission.id)).toBe("aborted");

				const dup = await store.admitSubmission(
					conv.id,
					{ type: "input", content: "queued", requestId: "req-abort" },
					{ now: 3, runIdFactory: () => "run-3" },
				);
				expect(dup.duplicate).toBe(true);
				expect(dup.action).toBe("done");
				expect(dup.submission.status).toBe("unanswered");
			}
		} finally {
			await sql.close();
		}
	});

	it("keeps distinct namespace/idempotencyKey pairs separated identically in memory and SQLite stores", async () => {
		const mem = new MemoryConversationStore();
		const sql = await openNodeSqliteStore(":memory:");
		try {
			for (const store of [mem, sql]) {
				const conv = await store.createConversation();
				await store.putState(conv.id, "a:b", { pair: 1 }, { idempotencyKey: "c" });
				await store.putState(conv.id, "a", { pair: 2 }, { idempotencyKey: "b:c" });
				expect(await store.getState(conv.id, "a:b")).toEqual({ pair: 1 });
				expect(await store.getState(conv.id, "a")).toEqual({ pair: 2 });
			}
		} finally {
			await mem.close();
			await sql.close();
		}
	});

	it.each(["memory", "sqlite"] as const)(
		"returns a single winning provider session ID across concurrent first calls (%s)",
		async (backend) => {
			const store = backend === "memory" ? new MemoryConversationStore() : await openNodeSqliteStore(":memory:");
			const hub = new LiveStreamHub();
			const registry = createRegistry();
			const host = createActivityHost({ store, stream: hub, models: () => createModels(), registry });
			try {
				const conv = await store.createConversation();
				const [idA, idB, idC] = await Promise.all([
					host.ensureProviderSessionId(conv.id),
					host.ensureProviderSessionId(conv.id),
					host.ensureProviderSessionId(conv.id),
				]);
				expect(idA).toBeTruthy();
				expect(idB).toBe(idA);
				expect(idC).toBe(idA);
				const stored = await store.getState<{ readonly sessionId?: string }>(conv.id, "tome.provider");
				expect(stored?.sessionId).toBe(idA);
			} finally {
				hub.close();
				await store.close();
			}
		},
	);

	it("does not collide recordUsage idempotency keys containing colons in MemoryConversationStore", async () => {
		const store = new MemoryConversationStore();
		try {
			const conv = await store.createConversation();
			const sample = {
				input: 10,
				output: 5,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 15,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			};
			await store.recordUsage(conv.id, "models", "openrouter:foo", sample, { idempotencyKey: "bar" });
			await store.recordUsage(conv.id, "models", "openrouter", sample, { idempotencyKey: "foo:bar" });
			const usage = await store.getUsage(conv.id);
			expect(usage.models["openrouter:foo"]?.totalTokens).toBe(15);
			expect(usage.models.openrouter?.totalTokens).toBe(15);
		} finally {
			await store.close();
		}
	});

	it("overwrites duplicate initialState namespaces inside SqliteConversationStore.transaction matching MemoryConversationStore", async () => {
		const store = await openNodeSqliteStore(":memory:");
		try {
			const created = await store.transaction(async (tx) =>
				tx.store.createConversation({
					initialState: [
						{ namespace: "cfg", value: { v: 1 } },
						{ namespace: "cfg", value: { v: 2 } },
					],
				}),
			);
			expect(await store.getState(created.id, "cfg")).toEqual({ v: 2 });
		} finally {
			await store.close();
		}
	});

	it("does not notify commit subscribers for rolled-back saveSignal and runs scope.afterCommit before commit notifications", async () => {
		const store = await openNodeSqliteStore(":memory:");
		try {
			let notifications = 0;
			store.subscribeCommits(() => {
				notifications++;
			});
			await expect(
				store.transaction(async (tx) => {
					await tx.store.saveSignal("r1", "sig", "k1", { ok: true });
					throw new Error("rollback");
				}),
			).rejects.toThrow("rollback");
			expect(notifications).toBe(0);

			const order: string[] = [];
			store.subscribeCommits(() => {
				order.push("commit-listener");
			});
			const { useApplicationTransactionScope } = await import("@tome/core/engine");
			await store.transaction(async (tx) => {
				const scope = useApplicationTransactionScope(tx.scope);
				scope.afterCommit(() => order.push("afterCommit"));
				await tx.store.createConversation();
			});
			expect(order).toEqual(["afterCommit", "commit-listener"]);
		} finally {
			await store.close();
		}
	});
});

it("queues signal, progress and state writes behind a pending memory transaction in submission order", async () => {
	const store = new MemoryConversationStore();
	const { id } = await store.createConversation();
	const release = Promise.withResolvers<void>();
	try {
		const transaction = store.transaction(async (tx) => {
			await tx.store.updateState(id, "counter", () => 1);
			await release.promise;
		});
		const payload = {
			kind: "tool",
			stepKey: "read",
			toolName: "read",
			callId: "1",
			output: "draft",
			droppedBytes: 0,
			droppedLines: 0,
		} as const;
		const subscription = { signal: "ready", key: "item" };
		const writes = Promise.all([
			store.updateStateWithMemo<number>(id, "counter", (n) => (n ?? 0) + 1, { scopeKey: "checked", value: true }),
			store.putMemo("checked", false, { ifAbsent: true }),
			store.putProgress(id, "first", "one", payload),
			store.putProgress(id, "second", "two", payload),
			store.deleteProgress(id, "first"),
			store.saveSignal("second", "ready", "item", { id: 7 }),
			store.consumeSignal("second", [subscription]),
		]);
		expect(await store.getState(id, "counter")).toBeUndefined();
		expect(await store.listProgress(id)).toEqual([]);
		release.resolve();
		await transaction;
		const [, cached, , , , status, wake] = await writes;
		expect(await store.getState(id, "counter")).toBe(2);
		expect(cached).toBe(true);
		expect(status).toBe("delivered");
		expect(wake).toEqual({ kind: "signal", ...subscription, value: { id: 7 } });
		expect((await store.listProgress(id)).map((p) => p.runId)).toEqual(["second"]);
	} finally {
		release.resolve();
		await store.close();
	}
});

it("withdraws only queued inputs and keeps a stale boundary empty after a transaction", async () => {
	const store = new MemoryConversationStore();
	try {
		const { id } = await store.createConversation();
		const options = {
			runId: "other",
			at: "final",
			steeringMode: "all",
			followUpMode: "all",
			now: 3,
			idempotencyKey: "stale",
		} as const;
		const admit = (content: string) =>
			store.admitSubmission(id, { type: "input", content }, { now: 1, runIdFactory: () => "active" });
		const [, , queued, ack, empty, removed] = await Promise.all([
			store.transaction(async (tx) => {
				await tx.store.appendEntries(id, [{ kind: "test.begin", data: {} }]);
			}),
			admit("first"),
			admit("next"),
			store.acknowledgeRunDispatch(id, "active"),
			store.drainBoundary(id, options),
			store.withdrawQueuedSubmissions(id, "failed"),
		]);
		expect(ack).toBe(true);
		expect(empty.placed).toEqual([]);
		expect(await store.drainBoundary(id, options)).toEqual(empty);
		expect(removed).toMatchObject([
			{ id: queued.submission.id, status: "unanswered", settlement: { reason: "failed" } },
		]);
		expect((await store.getActiveRun(id))?.runId).toBe("active");
		expect(await store.withdrawQueuedSubmissions(id, "aborted")).toEqual([]);
		const other = await store.createConversation();
		expect(await store.abortSubmission(queued.submission.id, { conversationId: other.id })).toBe("not_found");
	} finally {
		await store.close();
	}
});

it.each(["memory", "sqlite"])(
	"commits state once per request and rolls back a queued withdrawal in %s",
	async (adapter) => {
		const store = adapter === "memory" ? new MemoryConversationStore() : await openNodeSqliteStore(":memory:");
		try {
			const { id } = await store.createConversation();
			const queued = await store.transaction(async ({ store: bound }) => {
				if (!bound.admitSubmissionWithState) throw new Error("Transaction cannot submit with state");
				const admit = bound.admitSubmissionWithState.bind(bound);
				const submit = (requestId?: string) =>
					admit(
						id,
						{ type: "input", content: "hello", ...(requestId ? { requestId } : {}) },
						{ now: 1, runIdFactory: () => "active" },
						async (tx) => {
							await tx.updateState<number>(id, "count", (n) => (n ?? 0) + 1);
						},
					);
				const first = await submit("once");
				const duplicate = await submit("once");
				expect(duplicate.duplicate).toBe(true);
				expect(duplicate.submission.id).toBe(first.submission.id);
				return (await submit()).submission.id;
			});
			expect(await store.getState(id, "count")).toBe(2);
			await expect(
				store.transaction(async (tx) => {
					const removed = await tx.store.withdrawQueuedSubmissions(id, "failed");
					expect(removed.map((sub) => sub.id)).toEqual([queued]);
					throw new Error("Interrupted");
				}),
			).rejects.toThrow("Interrupted");
			expect((await store.getSubmission(queued))?.status).toBe("queued");
			expect(await store.withdrawQueuedSubmissions(id, "aborted")).toMatchObject([
				{ id: queued, settlement: { status: "unanswered", reason: "aborted" } },
			]);
			expect((await store.getActiveRun(id))?.runId).toBe("active");
			expect(await store.withdrawQueuedSubmissions(id, "failed")).toEqual([]);
		} finally {
			await store.close();
		}
	},
);

it.each(["memory", "SQLite"])("rejects malformed %s cursors instead of quietly changing the page", async (kind) => {
	const store = kind === "memory" ? new MemoryConversationStore() : await openNodeSqliteStore(":memory:");
	try {
		const conv = await store.createConversation({ ownerRunId: "owner" });
		const query = { conversationId: conv.id };
		await store.appendEntries(conv.id, [
			{ kind: "test", data: 1 },
			{ kind: "test", data: 2 },
		]);
		for (const token of ["", "-1", "1.5", "NaN", "1e0", " 1", "9007199254740992"]) {
			await expect(store.listConversations(1, token)).rejects.toThrow(/cursor/i);
			await expect(store.listOwnedConversations("owner", 1, token)).rejects.toThrow(/cursor/i);
			await expect(store.scanEntries(query, 1, token)).rejects.toThrow(/cursor/i);
		}
		const first = await store.scanEntries(query, 1);
		expect(first.next).toBeDefined();
		expect((await store.scanEntries(query, 1, first.next)).items).toMatchObject([{ data: 2 }]);
	} finally {
		await store.close();
	}
});
