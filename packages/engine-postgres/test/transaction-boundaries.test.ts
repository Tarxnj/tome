import { deferredDocumentCases } from "../../../test/deferred-document-cases.ts";
import { retryTransaction } from "../../../test/retry-transaction.ts";
import { createDocuments, defineDocument, openDeferredDocument, flushDeferredDocuments } from "@tome/agent/documents";
import { Type } from "typebox";
import { BACKGROUND_CONTEXT } from "@tome/kit/context";
import { useApplicationTransactionScope } from "@tome/core/engine";
import { expect, it } from "vitest";
import { PostgresConversationStore, PostgresDurableEngine } from "../src/index.ts";
import { boundDatabase, postgresTransaction } from "../src/transactions.ts";
import { withDatabase } from "./database-fixture.ts";

it("returns the run ID captured by transactional admission", async () => {
	await withDatabase(async (db) => {
		const store = await PostgresConversationStore.open(db);
		const engine = await PostgresDurableEngine.open(db, { worker: false });
		try {
			engine.register({ workflows: [{ name: "job", run: async () => null }], activities: {} });
			let reads = 0;
			const admission = await store.transaction((tx) =>
				engine.startRunInTransaction(tx, {
					get runId() {
						return ++reads === 1 ? "accepted" : "changed";
					},
					workflow: "job",
					input: null,
				}),
			);
			expect(admission).toEqual({ runId: "accepted", created: true });
			expect(await engine.getRun(admission.runId)).toEqual({ status: "running" });
			expect(await engine.getRun("changed")).toBeUndefined();
		} finally {
			await engine.close();
			await store.close();
		}
	});
});

it("refuses a late store write while the adapter is committing", async () => {
	await withDatabase(async (db) => {
		const store = await PostgresConversationStore.open(db);
		try {
			const { id } = await store.createConversation();
			let late: (() => Promise<unknown>) | undefined;
			const transaction = db.transaction.bind(db);
			db.transaction = (callback) =>
				transaction(async (tx) => {
					db.transaction = transaction;
					const result = await callback(tx);
					if (!late) throw new Error("Missing transaction view");
					await expect(late()).rejects.toThrow(/no longer active/);
					return result;
				});
			await store.transaction(async (tx) => {
				late = () => tx.store.putState(id, "amount", 2);
				await tx.store.putState(id, "amount", 1);
			});
			expect(await store.getState(id, "amount")).toBe(1);
		} finally {
			await store.close();
		}
	});
});

it("retires a discarded transaction before the adapter retries the callback", async () => {
	await withDatabase(async (db) => {
		const store = await PostgresConversationStore.open(db);
		const { id } = await store.createConversation();
		retryTransaction(db);
		let attempt = 0;
		let previous: (() => void) | undefined;
		const events: string[] = [];
		try {
			await store.transaction(async (tx) => {
				if (previous) expect(previous).toThrow("no longer active");
				const scope = useApplicationTransactionScope(tx.scope);
				previous = scope.assertActive;
				const current = ++attempt;
				scope.onRollback(() => events.push(`discard ${current}`));
				scope.afterCommit(() => events.push(`publish ${current}`));
				await tx.store.putState(id, "attempt", current);
			});
			expect(events).toEqual(["discard 1", "publish 2"]);
			expect(await store.getState(id, "attempt")).toBe(2);
		} finally {
			await store.close();
		}
	});
});

it("guards borrowed connections and rolls back even if a nested failure is caught", async () => {
	await withDatabase(async (db) => {
		await db.exec("CREATE TABLE entries (id integer primary key)");
		const other = { ...db };
		await expect(
			postgresTransaction(db, async (scope) => {
				expect(() => boundDatabase(scope, other)).toThrow("same PostgreSQL adapter");
				const view = boundDatabase(scope, db);
				await expect(view.close()).rejects.toThrow("Cannot close");
				await view.exec("INSERT INTO entries VALUES (1)");
				await expect(
					view.transaction(async (child) => {
						await child.query("INSERT INTO entries VALUES (2)");
						throw new Error("abort nested edits");
					}),
				).rejects.toThrow("abort nested edits");
			}),
		).rejects.toThrow("abort nested edits");
		expect((await db.query("SELECT * FROM entries")).rows).toEqual([]);
	});
});

it("rejects an unrelated document owner and invalid stored idempotency records", async () => {
	await withDatabase(async (db) => {
		const store = await PostgresConversationStore.open(db);
		try {
			const scope = { kind: "postgres", sql: db, owner: {} } as const;
			await expect(store.prepareTaskDocumentStart("task", scope)).rejects.toThrow("same PostgreSQL adapter");
			await expect(store.prepareTaskDocumentRetirement("task", scope)).rejects.toThrow("same PostgreSQL adapter");
			const { id } = await store.createConversation({ ownerRunId: "owner", idempotencyKey: "same" });
			await expect(store.createConversation({ idempotencyKey: "same" })).rejects.toThrow("different owner");
			await store.updateState(id, "theme", () => "dark", { idempotencyKey: "request" });
			await db.query("UPDATE tome_store_idempotency SET result_json=$1 WHERE scope='state'", [
				JSON.stringify({ defined: true }),
			]);
			await expect(store.updateState(id, "theme", () => "other", { idempotencyKey: "request" })).rejects.toThrow(
				"Invalid cached state",
			);
			expect(await store.getState(id, "theme")).toBe("dark");
		} finally {
			await store.close();
		}
	});
});

async function withStore(test: (store: PostgresConversationStore) => Promise<void>) {
	await withDatabase(async (db) => {
		const store = await PostgresConversationStore.open(db);
		try {
			await test(store);
		} finally {
			await store.close();
		}
	});
}

function exampleUsage() {
	return {
		input: 2,
		output: 1,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 3,
		cost: { input: 1, output: 0, cacheRead: 0, cacheWrite: 0, total: 1 },
	};
}

it("keeps state, memo and usage writes under their original keys while waiting for the transaction", async () => {
	await withStore(async (store) => {
		const { id } = await store.createConversation({});
		const state = { idempotencyKey: "original" };
		const update = store.updateState(id, "review", () => 1, state);
		state.idempotencyKey = "later";
		await update;
		expect.soft(await store.updateState(id, "review", () => 2, { idempotencyKey: "original" })).toBe(1);

		const memo = { scopeKey: "claim", value: { revision: 1 } };
		const write = store.updateStateWithMemo(id, "claim", () => true, memo);
		memo.scopeKey = "moved";
		memo.value.revision = 2;
		expect.soft((await write).memo).toEqual({ revision: 1 });
		expect.soft(await store.getMemo("claim")).toEqual({ revision: 1 });
		expect.soft(await store.getMemo("moved")).toBeUndefined();

		const usage = exampleUsage();
		const request = { idempotencyKey: "tokens" };
		const record = store.recordUsage(id, "tools", "__proto__", usage, request);
		request.idempotencyKey = "changed";
		usage.cost.total = 20;
		await record;
		await store.recordUsage(id, "tools", "__proto__", usage, { idempotencyKey: "tokens" });
		const { tools } = await store.getUsage(id);
		expect.soft(Object.keys(tools)).toEqual(["__proto__"]);
		expect.soft(Object.values(tools)).toMatchObject([{ cost: { total: 1 }, totalTokens: 3 }]);
	});
});

it("keeps signal delivery, subscription and replay identity together across a queued read", async () => {
	await withStore(async (store) => {
		const payload = { accepted: false };
		const sent = store.saveSignal("order", "review", "one", payload);
		payload.accepted = true;
		await sent;
		const target = { signal: "review", key: "one" };
		const options = { consumerKey: "worker" };
		const receive = store.consumeSignal("order", [target], options);
		target.key = "two";
		options.consumerKey = "other";
		const original = { signal: "review", key: "one" };
		const expected = { kind: "signal", ...original, value: { accepted: false } };
		expect.soft(await receive).toEqual(expected);
		expect.soft(await store.consumeSignal("order", [original], options)).toBeUndefined();
		expect.soft(await store.consumeSignal("order", [original], { consumerKey: "worker" })).toEqual(expected);
	});
});

it("uses the submitted request and run even when the admission callback updates the caller's objects", async () => {
	await withStore(async (store) => {
		const { id } = await store.createConversation();
		const input = { type: "input" as const, requestId: "initial", content: "original" };
		const options = { now: 10, runIdFactory: () => "first" };
		const result = await store.admitSubmissionWithState(id, input, options, async () => {
			input.requestId = "later";
			input.content = "edited";
			options.now = 20;
			options.runIdFactory = () => "changed";
		});
		expect.soft(result.submission).toMatchObject({
			requestId: "initial",
			runId: "first",
			createdAt: 10,
			draft: { content: "original" },
		});
		const another = { type: "input" as const, requestId: "second", content: "queued" };
		const pending = store.admitSubmission(id, another, options);
		another.content = "modified";
		const queued = (await pending).submission;
		expect.soft(queued.draft).toMatchObject({ content: "queued" });
		const foreign = await store.createConversation();
		const filter = { conversationId: foreign.id };
		const abort = store.abortSubmission(queued.id, filter);
		filter.conversationId = id;
		expect.soft(await abort).toBe("not_found");
		const boundary = {
			runId: "first",
			at: "final" as const,
			now: 30,
			steeringMode: "all" as const,
			followUpMode: "all" as const,
		};
		const drain = store.drainBoundary(id, boundary);
		boundary.runId = "wrong";
		expect.soft((await drain).placed.map((item) => item.id)).toEqual([queued.id]);
	});
});

it("captures document identity, filters and reader limits before awaiting the database", async () => {
	await withStore(async (store) => {
		const docs = store.documents;
		const scope = { kind: "session" as const, sessionId: "original" };
		const identity = { name: "notes", key: "", scope };
		const address = { ...identity, scope: { ...scope } };
		const pending = docs.mutate(identity, () => {
			scope.sessionId = "other";
			return {
				document: {
					incarnation: 1,
					version: 1,
					history: "latest",
					forkPolicy: "initial",
					retired: false,
					value: 1,
				},
				result: true,
			};
		});
		identity.name = "edited";
		await pending;
		expect.soft(await docs.snapshot(address)).toMatchObject({ value: 1 });
		expect.soft(await docs.snapshot(identity)).toBeUndefined();
		const options = { atSequence: 0, expectedIncarnation: 1 };
		const historical = docs.snapshot(address, options);
		options.atSequence = Number.MAX_SAFE_INTEGER;
		options.expectedIncarnation = 5;
		await expect.soft(historical).resolves.toBeUndefined();
		const query = { name: "notes", scope: { ...address.scope } };
		const matching = docs.scan(query);
		query.name = "edited";
		query.scope.sessionId = "other";
		expect.soft(await matching).toHaveLength(1);
		await expect.soft(docs.scan({ name: "\ud800" })).rejects.toThrow("Document name");
	});
});

it("returns the same signal receipt to concurrent retries by one consumer", async () => {
	await withStore(async (store) => {
		const targets = ["first", "second", "third", "fourth"].map((key) => ({ signal: "status", key }));
		await Promise.all(targets.map(({ signal, key }) => store.saveSignal("run", signal, key, key)));
		const attempts = await Promise.all(
			targets.map(() => store.consumeSignal("run", targets, { consumerKey: "read" })),
		);
		for (const receipt of attempts)
			expect(receipt).toEqual({ kind: "signal", signal: "status", key: "first", value: "first" });
		expect(await store.consumeSignal("run", targets, { consumerKey: "next" })).toMatchObject({ key: "second" });
	});
});

it("uses the original historical entry and snapshots state writes inside admission callbacks", async () => {
	await withStore(async (store) => {
		const { id } = await store.createConversation();
		await store.putState(id, "name", "before");
		const [first] = await store.appendEntries(id, [{ kind: "checkpoint" }]);
		await store.putState(id, "name", "after");
		const [last] = await store.appendEntries(id, [{ kind: "checkpoint" }]);
		if (!first || !last) throw new Error("Missing state checkpoints");
		const read = { atEntryId: first.id };
		const pending = store.getState(id, "name", read);
		read.atEntryId = last.id;
		expect.soft(await pending).toBe("before");
		await store.admitSubmissionWithState(
			id,
			{ type: "input", content: "hello" },
			{
				now: 1,
				runIdFactory: () => "run",
			},
			async (state) => {
				const payload = { saved: true };
				const putOptions = { idempotencyKey: "original" };
				const put = state.putState(id, "data", payload, putOptions);
				payload.saved = false;
				putOptions.idempotencyKey = "other";
				await put;
				await state.putState(id, "data", { saved: false }, { idempotencyKey: "original" });
				expect.soft(await state.getState(id, "data")).toEqual({ saved: true });
				const updateOptions = { idempotencyKey: "once" };
				const update = state.updateState(id, "count", () => 1, updateOptions);
				updateOptions.idempotencyKey = "twice";
				await update;
				expect.soft(await state.updateState(id, "count", () => 2, { idempotencyKey: "once" })).toBe(1);
			},
		);
	});
});

it("rejects malformed text before it can alias a valid signal or progress key", async () => {
	await withStore(async (store) => {
		const { id } = await store.createConversation();
		const malformed = "\ud800";
		const key = "\ufffd";
		const progress = {
			kind: "tool" as const,
			stepKey: "step",
			callId: "id",
			toolName: "run",
			output: "working",
			droppedBytes: 0,
			droppedLines: 0,
		};
		await store.putProgress(id, "run", key, progress);
		await store.saveSignal("run", "ready", key, true);
		await expect.soft(store.consumeSignal("run", [{ signal: "ready", key: malformed }])).rejects.toThrow(TypeError);
		await expect.soft(store.saveSignal("run", malformed, key, false)).rejects.toThrow(TypeError);
		await expect
			.soft(store.consumeSignal("run", [{ signal: "ready", key }], { consumerKey: malformed }))
			.rejects.toThrow(TypeError);
		await expect.soft(store.getProgress(id, "run", malformed)).rejects.toThrow(TypeError);
		await expect.soft(store.putProgress(id, malformed, key, progress)).rejects.toThrow(TypeError);
		await expect.soft(store.listProgress(id, { runId: malformed })).rejects.toThrow(TypeError);
		await expect.soft(store.deleteProgress(id, "run", malformed)).rejects.toThrow(TypeError);
		expect.soft(await store.consumeSignal("run", [{ signal: "ready", key }])).toMatchObject({ value: true });
		expect.soft(await store.getProgress(id, "run", key)).toMatchObject({ payload: progress });
	});
});

it("keeps malformed state namespaces and usage keys distinct from valid Unicode text", async () => {
	await withStore(async (store) => {
		const { id } = await store.createConversation();
		const malformed = "\ud800";
		const key = "\ufffd";
		await store.putState(id, key, "saved");
		await expect.soft(store.getState(id, malformed)).rejects.toThrow(TypeError);
		await expect.soft(store.putState(id, malformed, "wrong")).rejects.toThrow(TypeError);
		await expect.soft(store.updateState(id, malformed, () => "wrong")).rejects.toThrow(TypeError);
		await expect
			.soft(store.updateStateWithMemo(id, malformed, () => "wrong", { scopeKey: "receipt", value: 1 }))
			.rejects.toThrow(TypeError);
		await expect.soft(store.recordUsage(id, "tools", malformed, exampleUsage())).rejects.toThrow(TypeError);
		expect.soft(await store.getState(id, key)).toBe("saved");
		expect.soft(await store.getMemo("receipt")).toBeUndefined();
		expect.soft((await store.getUsage(id)).tools).toEqual({});
	});
});

it("commits only one state update when two conversations claim the same memo", async () => {
	await withStore(async (store) => {
		const conversations = await Promise.all([store.createConversation(), store.createConversation()]);
		let updates = 0;
		const replies = await Promise.all(
			conversations.map(({ id }) =>
				store.updateStateWithMemo(
					id,
					"count",
					() => {
						updates++;
						return 1;
					},
					{ scopeKey: "shared", value: { owner: id } },
				),
			),
		);
		expect(replies.filter((reply) => reply.created)).toHaveLength(1);
		expect(updates).toBe(1);
		const memo = await store.getMemo<{ owner: number }>("shared");
		for (const [index, reply] of replies.entries()) {
			expect(reply.memo).toEqual(memo);
			const conversation = conversations[index];
			if (!conversation) throw new Error("Missing conversation");
			expect(await store.getState(conversation.id, "count")).toBe(reply.created ? 1 : undefined);
		}
	});
});

it("expires admission and snapshot handles before releasing the client", async () => {
	await withStore(async (store) => {
		const { id } = await store.createConversation();
		let write: (() => Promise<void>) | undefined;
		let read: (() => Promise<unknown>) | undefined;
		await store.admitSubmissionWithState(
			id,
			{ type: "input", content: "request" },
			{ now: 1, runIdFactory: () => "run" },
			async (view) => {
				write = () => view.putState(id, "leak", true);
			},
		);
		await store.readTransaction(async (view) => {
			read = () => view.getState(id, "leak");
		});
		if (!write || !read) throw new Error("Missing transaction views");
		await expect.soft(write()).rejects.toThrow();
		await expect.soft(read()).rejects.toThrow();
		expect(await store.getState(id, "leak")).toBeUndefined();
	});
});

it("advances the snapshot once when a memo is recorded without changing the state", async () => {
	await withStore(async (store) => {
		const { id } = await store.createConversation();
		await store.putState(id, "progress", 4);
		const source = store.observationSource((view) => view.getState(id, "progress"));
		const read = () => source.read(BACKGROUND_CONTEXT);
		const first = await read();
		let commits = 0;
		const unsubscribe = store.subscribeCommits(() => {
			commits++;
		});
		try {
			const record = () =>
				store.updateStateWithMemo(id, "progress", () => undefined, { scopeKey: "keep", value: 0 });
			expect(await record()).toEqual({ created: true, value: 4, memo: 0 });
			const second = await read();
			expect(second.value).toBe(4);
			expect(second.cursor.revision).toBe(first.cursor.revision + 1);
			expect(await store.getMemo("keep")).toBe(0);
			expect(await record()).toEqual({ created: false, value: 4, memo: 0 });
			expect(await read()).toEqual(second);
			expect(commits).toBe(1);
		} finally {
			unsubscribe();
		}
	});
});

deferredDocumentCases((run) =>
	withDatabase(async (db) => {
		const store = await PostgresConversationStore.open(db);
		try {
			await run(store);
		} finally {
			await store.close();
		}
	}),
);

it("saves edits from a queued transaction and stops accepting drafts at shutdown", async () => {
	await withDatabase(async (db) => {
		const store = await PostgresConversationStore.open(db);
		const { id } = await store.createConversation();
		const progress = defineDocument({
			name: "progress",
			scope: "conversation",
			history: "latest",
			schema: Type.Integer(),
			initial: () => 0,
		});
		const docs = createDocuments(store);
		const handle = await docs.create(progress, { conversationId: id });
		const writer = await openDeferredDocument(store, handle, { withinMs: Infinity });
		const save = writer.commitWith(async () => writer.write(1));
		await Promise.all([save, flushDeferredDocuments(store)]);
		expect(await docs.read(handle)).toBe(1);
		writer.write(2);
		const closing = store.close();
		try {
			expect(() => writer.write(3)).toThrow(/clos/i);
		} finally {
			await closing;
		}
		const next = await PostgresConversationStore.open(db);
		try {
			expect(await createDocuments(next).read(handle)).toBe(2);
		} finally {
			await next.close();
		}
	});
});
