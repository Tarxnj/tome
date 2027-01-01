import { expectPresent } from "../../../test/expect-present.ts";
import { stores, type TestStore } from "./fixtures/conversation-stores.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, type Usage } from "@tome/ai";
import { BACKGROUND_CONTEXT } from "@tome/kit/context";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConversationTranscript } from "../src/conversations/transcript.ts";
import { defineEntry } from "../src/conversations/entries.ts";
import { defineState } from "../src/conversations/state.ts";
import { InProcessEngine } from "../src/engine/in-process-engine.ts";
import type { EngineJsonValue, RunOutcome } from "@tome/core/engine";
import { createRuntime } from "../src/runtime/create-runtime.ts";
import { MemoryConversationStore } from "../src/store/memory-conversation-store.ts";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";
import type { EntryDraft, EntryRecord } from "../src/conversations/conversation-records.ts";
import { defineWorkflow } from "../src/execution/workflow-definition.ts";

const tokenUsage: Usage = {
	input: 1,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 1,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function changeData(entry: Pick<EntryRecord, "data"> | undefined): void {
	if (entry?.data && typeof entry.data === "object" && !Array.isArray(entry.data)) {
		entry.data.value = "caller-changed";
	}
}

describe.each(["memory", "sqlite"])("%s queued writes", (name) => {
	let store: TestStore;
	beforeEach(async () => {
		store = name === "memory" ? new MemoryConversationStore() : await openNodeSqliteStore(":memory:");
	});
	afterEach(async () => {
		await store.close();
	});

	it("rejects entry kinds that cannot round-trip before consuming a request or append key", async () => {
		const { id } = await store.createConversation();
		const options = { now: 1, runIdFactory: () => "job" };
		await store.admitSubmission(id, { type: "input", content: "start" }, options);
		const queue = (kind: string) =>
			store.admitSubmission(id, { type: "input", entry: { kind }, requestId: "next", whenBusy: "steer" }, options);
		const append = (kind: string) => store.appendEntries(id, [{ kind }], { idempotencyKey: "next" });
		for (const kind of ["part\0rest", "bad\ud800", ""]) {
			expect(() => defineEntry(kind)).toThrow(/kind/);
			await expect(queue(kind)).rejects.toThrow(/kind/);
			await expect(append(kind)).rejects.toThrow(/kind/);
		}
		const valid = defineEntry("app.📚");
		expect((await queue(valid.kind)).submission.draft).toMatchObject({ entry: { kind: valid.kind } });
		const [saved] = await append(valid.kind);
		if (!saved) throw new Error("Missing entry");
		expect(valid.is(await store.getEntry(id, saved.id))).toBe(true);
	});

	it("captures state, usage, memo and progress inputs before a queued write", async () => {
		const { id } = await store.createConversation();
		const memo = { scopeKey: "first", value: { revision: 1 } };
		const update = { idempotencyKey: "update" };
		const record = { idempotencyKey: "charge" };
		const usage = structuredClone(tokenUsage);
		const draft = {
			kind: "tool" as const,
			stepKey: "fetch",
			toolName: "fetch",
			callId: "1",
			output: "original",
			droppedBytes: 0,
			droppedLines: 0,
		};
		const writes = Promise.all([
			store.transaction(async () => {}),
			store.updateStateWithMemo(id, "review", () => "saved", memo),
			store.updateState(id, "attempt", () => 1, update),
			store.recordUsage(id, "tools", "fetch", usage, record),
			store.putProgress(id, "run", "progress", draft),
		]);
		memo.scopeKey = "second";
		memo.value.revision = 2;
		update.idempotencyKey = "other";
		record.idempotencyKey = "other";
		usage.cost.total = 2;
		draft.output = "changed";
		await writes;
		await store.recordUsage(id, "tools", "fetch", tokenUsage, { idempotencyKey: "charge" });
		expect.soft(await store.getMemo("first")).toEqual({ revision: 1 });
		expect.soft(await store.getMemo("second")).toBeUndefined();
		expect.soft(await store.updateState(id, "attempt", () => 2, { idempotencyKey: "update" })).toBe(1);
		expect.soft((await store.getUsage(id)).tools.fetch).toEqual(tokenUsage);
		expect((await store.getProgress(id, "run", "progress"))?.payload).toMatchObject({ output: "original" });
	});

	it("uses the original signal payload, subscriptions and consumer while queued", async () => {
		const payload = { approved: false };
		const target = { signal: "review", key: "first" };
		const options = { consumerKey: "worker" };
		const writes = Promise.all([
			store.transaction(async () => {}),
			store.saveSignal("run", "review", "first", payload),
			store.saveSignal("run", "review", "second", true),
			store.consumeSignal("run", [target], options),
		]);
		payload.approved = true;
		target.key = "second";
		options.consumerKey = "other";
		const [, , , result] = await writes;
		const expected = { kind: "signal", signal: "review", key: "first", value: { approved: false } };
		expect.soft(result).toEqual(expected);
		expect(await store.consumeSignal("run", [expected], { consumerKey: "worker" })).toEqual(expected);
	});

	it("does not consume an approval or delete a draft through a malformed key", async () => {
		const { id } = await store.createConversation();
		const good = "step\ufffd";
		const bad = "step\ud800";
		const target = { signal: "approval", key: good };
		await store.saveSignal("run", "approval", good, true);
		await expect.soft(store.saveSignal("run", "approval", bad, false)).rejects.toThrow(/Unicode/);
		await expect.soft(store.consumeSignal("run", [{ ...target, key: bad }])).rejects.toThrow(/Unicode/);
		expect.soft(await store.consumeSignal("run", [target])).toMatchObject({ value: true });
		const draft = {
			kind: "tool" as const,
			stepKey: "step",
			toolName: "fetch",
			callId: "job",
			output: "saved",
			droppedBytes: 0,
			droppedLines: 0,
		};
		await store.putProgress(id, "run", good, draft);
		await expect.soft(store.putProgress(id, "run", bad, draft)).rejects.toThrow(/Unicode/);
		await expect.soft(store.getProgress(id, "run", bad)).rejects.toThrow(/Unicode/);
		await expect.soft(store.deleteProgress(id, "run", bad)).rejects.toThrow(/Unicode/);
		expect(await store.getProgress(id, "run", good)).toMatchObject({ payload: draft });
	});

	it("rejects an invalid state policy before calling the updater or recording a memo", async () => {
		const { id } = await store.createConversation();
		let calls = 0;
		const update = () => {
			calls++;
			return undefined;
		};
		const invalid = { forkPolicy: "unknown" };
		const memo = { scopeKey: "draft", value: 1 };
		await expect(Reflect.apply(store.updateState, store, [id, "draft", update, invalid])).rejects.toThrow(
			/fork policy/,
		);
		await expect(
			Reflect.apply(store.updateStateWithMemo, store, [id, "draft", update, memo, invalid]),
		).rejects.toThrow(/fork policy/);
		expect(calls).toBe(0);
		expect(await store.getMemo(memo.scopeKey)).toBeUndefined();
	});

	it("keeps the checked idempotency key and receipt if an updater mutates its request", async () => {
		const { id } = await store.createConversation();
		const options = { idempotencyKey: "claim" };
		await store.updateState(
			id,
			"claim",
			() => {
				options.idempotencyKey = "other";
				return 1;
			},
			options,
		);
		const memo = { scopeKey: "expected", value: { revision: 1 } };
		await store.updateStateWithMemo(
			id,
			"review",
			() => {
				memo.scopeKey = "different";
				memo.value.revision = 2;
				return "saved";
			},
			memo,
		);
		expect.soft(await store.updateState(id, "claim", () => 2, { idempotencyKey: "claim" })).toBe(1);
		expect.soft(await store.getMemo("expected")).toEqual({ revision: 1 });
		expect(await store.getMemo("different")).toBeUndefined();
	});

	it("applies usage and a result receipt to their original keys when the memo callback reuses them", async () => {
		const { id } = await store.createConversation();
		const usage = { bucket: "tools" as const, key: "charged", usage: tokenUsage };
		const memo = {
			scopeKey: "receipt",
			makeValue() {
				usage.key = "other";
				memo.scopeKey = "other";
				return "saved";
			},
		};
		await store.appendEntries(id, [{ kind: "result" }], { usage, memo });
		expect.soft((await store.getUsage(id)).tools).toEqual({ charged: tokenUsage });
		expect.soft(await store.getMemo("receipt")).toBe("saved");
		expect(await store.getMemo("other")).toBeUndefined();
	});

	it("preserves usage counters for tool names shared with object properties", async () => {
		const { id } = await store.createConversation();
		await store.transaction(async ({ store }) => {
			await store.recordUsage(id, "tools", "__proto__", tokenUsage);
			await store.appendEntries(id, [{ kind: "test.usage" }], {
				usage: { bucket: "models", key: "constructor", usage: tokenUsage },
			});
		});
		const { tools, models } = await store.getUsage(id);
		expect(Object.entries(tools)).toEqual([["__proto__", tokenUsage]]);
		expect(Object.entries(models)).toEqual([["constructor", tokenUsage]]);
	});

	it("separates valid state and usage keys from malformed text in direct and batched writes", async () => {
		const { id } = await store.createConversation();
		const good = "review\ufffd",
			bad = "review\ud800";
		expect.soft(() => defineState({ namespace: bad, initial: () => false })).toThrow(/Unicode/);
		await store.putState(id, good, false);
		await expect.soft(store.getState(id, bad)).rejects.toThrow(/Unicode/);
		await expect.soft(store.putState(id, bad, true)).rejects.toThrow(/Unicode/);
		await expect.soft(store.updateState(id, bad, () => true)).rejects.toThrow(/Unicode/);
		await expect
			.soft(store.updateStateWithMemo(id, bad, () => true, { scopeKey: "unseen", value: 1 }))
			.rejects.toThrow(/Unicode/);
		expect.soft(await store.getState(id, good)).toBe(false);
		expect.soft(await store.getMemo("unseen")).toBeUndefined();
		await store.recordUsage(id, "tools", good, tokenUsage);
		await expect.soft(store.recordUsage(id, "tools", bad, tokenUsage)).rejects.toThrow(/Unicode/);
		await expect
			.soft(
				store.appendEntries(id, [{ kind: "usage" }], { usage: { bucket: "tools", key: bad, usage: tokenUsage } }),
			)
			.rejects.toThrow(/Unicode/);
		expect(await store.getUsage(id)).toMatchObject({ tools: { [good]: tokenUsage } });
	});

	it("captures a historical state read before looking up its entry", async () => {
		const { id } = await store.createConversation();
		await store.putState(id, "counter", 1);
		const first = expectPresent((await store.appendEntries(id, [{ kind: "one" }]))[0]);
		await store.putState(id, "counter", 2);
		const second = expectPresent((await store.appendEntries(id, [{ kind: "two" }]))[0]);
		const options = { atEntryId: first.id };
		const old = store.getState(id, "counter", options);
		options.atEntryId = second.id;
		expect(await old).toBe(1);
	});

	it("keeps a queued submission tied to the idempotency key that authorized its state change", async () => {
		const { id } = await store.createConversation();
		const request = {
			type: "write" as const,
			requestId: "first",
			entry: { kind: "review", data: { approved: false } },
		};
		const opts = { now: 1, runIdFactory: () => "idle" };
		await store.admitSubmission(id, { ...request, requestId: "used" }, opts);
		const submitted = await store.admitSubmissionWithState(id, request, opts, async (tx) => {
			await tx.putState(id, "review", "recorded");
			request.requestId = "used";
			request.entry.data.approved = true;
		});
		expect(submitted.duplicate).toBe(false);
		expect(submitted.submission.requestId).toBe("first");
		expect(submitted.entry?.data).toEqual({ approved: false });
		expect(await store.getState(id, "review")).toBe("recorded");
	});

	it("captures the intended conversation and run before aborting or draining the queue", async () => {
		const { id } = await store.createConversation();
		const other = await store.createConversation();
		const start = { now: 1, runIdFactory: () => "job" };
		await store.admitSubmission(id, { type: "input", content: "first" }, start);
		const queued = await store.admitSubmission(id, { type: "input", content: "second", whenBusy: "steer" }, start);
		const guard = { conversationId: other.id };
		const drain = {
			runId: "previous",
			now: 2,
			at: "final" as const,
			steeringMode: "all" as const,
			followUpMode: "all" as const,
		};
		const pending = Promise.all([
			store.transaction(async () => {}),
			store.abortSubmission(queued.submission.id, guard),
			store.drainBoundary(id, drain),
		]);
		guard.conversationId = id;
		drain.runId = "job";
		const [, aborted, drained] = await pending;
		expect(aborted).toBe("not_found");
		expect(drained.placed).toEqual([]);
		expect((await store.getSubmission(queued.submission.id))?.status).toBe("queued");
	});

	it("uses the accepted run and request when the caller reuses queued drafts and settlement options", async () => {
		const { id } = await store.createConversation();
		const draft = { type: "input" as const, content: "first" };
		const start = { now: 1, runIdFactory: () => "job" };
		const options = {
			runId: "job",
			now: 2,
			settlement: { status: "unanswered" as const, reason: "failed" as const, error: "offline" },
			afterFailedRun: "keep" as const,
		};
		const writes = Promise.all([
			store.transaction(async () => {}),
			store.admitSubmission(id, draft, start),
			store.settleRun(id, options),
		]);
		draft.content = "second";
		start.runIdFactory = () => "other";
		options.settlement.error = "changed";
		const [, { submission }] = await writes;
		expect(await store.getSubmission(submission.id)).toMatchObject({
			draft: { content: "first" },
			runId: "job",
			settlement: { error: "offline" },
		});
	});
});

for (const { name: adapter, open } of stores) {
	describe(`${adapter} store mutation boundaries`, () => {
		let store: TestStore;
		beforeEach(async () => {
			store = await open();
		});
		afterEach(async () => {
			await store.close();
		});

		it("reads a consistent conversation and progress snapshot across duplicate requests and settlement", async () => {
			const { id } = await store.createConversation();
			const submit = () =>
				store.admitSubmissionWithState(
					id,
					{ type: "input", content: "inspect", requestId: "scan" },
					{ now: 1, runIdFactory: () => "job" },
					async (tx) => {
						expect(await tx.getState(id, "count")).toBeUndefined();
						await tx.putState(id, "count", 1);
						await tx.updateState<number>(id, "count", (current) => (current ?? 0) + 1);
					},
				);
			const admitted = await submit();
			expect((await submit()).duplicate).toBe(true);
			const partial = {
				kind: "tool" as const,
				stepKey: "ls",
				callId: "call",
				toolName: "ls",
				output: "one",
				droppedBytes: 0,
				droppedLines: 0,
			};
			await store.putProgress(id, "job", "first", partial, { now: 2 });
			await store.putProgress(id, "job", "second", { ...partial, output: "two" }, { now: 3 });
			const records = await store.listProgress(id);
			expect(records.map((r) => r.key)).toEqual(["first", "second"]);
			await store.readTransaction(async (view) => {
				expect((await view.getConversation(id))?.id).toBe(id);
				expect(await view.getState(id, "count")).toBe(2);
				expect((await view.getActiveRun(id))?.runId).toBe("job");
				const entry = expectPresent((await view.scanEntries({ conversationId: id }, 1)).items[0]);
				expect(await view.getEntry(id, entry.id)).toEqual(entry);
				expect(await view.latestEntryId(id)).toEqual(entry.id);
				expect(entry.id).toBe(admitted.submission.entryId);
				expect(await view.getUsage(id)).toMatchObject({ tools: {}, models: {} });
				expect(await view.getProgress?.(id, "job", "first")).toEqual(records[0]);
				expect(await view.listProgress?.(id)).toEqual(records);
				expect(await view.listProgress?.(id, { runId: "other" })).toEqual([]);
			});
			await store.deleteProgress(id, "job", "first");
			expect(await store.getProgress(id, "job", "first")).toBeUndefined();
			expect(await store.listProgress(id, { runId: "job" })).toEqual(records.slice(1));
			await store.settleRun(id, { runId: "job", settlement: { status: "done" }, afterFailedRun: "drain", now: 4 });
			expect(await store.listProgress(id)).toEqual([]);
		});

		it.each(["continue", "input"] as const)(
			"preserves queued input before a later %s after failure",
			async (type) => {
				const { id } = await store.createConversation();
				const options = (now: number) => ({ now, runIdFactory: () => `job-${now}` });
				const write = await store.admitSubmission(
					id,
					{ type: "write", entry: { kind: "app.initial" }, requestId: "initial" },
					options(1),
				);
				expect(write.action).toBe("done");
				await expect(
					store.admitSubmission(id, { type: "input", content: "reject", whenIdle: "reject" }, options(2)),
				).rejects.toThrow();
				await store.admitSubmission(id, { type: "input", content: "start" }, options(3));
				await expect(store.admitSubmission(id, { type: "continue" }, options(4))).rejects.toThrow();
				const queued = await store.admitSubmission(
					id,
					{ type: "input", content: "old", requestId: "queued" },
					options(5),
				);
				expect(
					(await store.admitSubmission(id, { type: "input", content: "old", requestId: "queued" }, options(6)))
						.duplicate,
				).toBe(true);
				await store.settleRun(id, {
					runId: "job-3",
					settlement: { status: "unanswered", reason: "failed" },
					afterFailedRun: "keep",
					now: 7,
				});
				expect((await store.getSubmission(queued.submission.id))?.status).toBe("queued");
				const later = await store.admitSubmission(
					id,
					type === "input" ? { type, content: "new" } : { type },
					options(8),
				);
				expect(later.action).toBe("start_run");
				expect(await store.getSubmission(queued.submission.id)).toMatchObject({ status: "placed", runId: "job-8" });
				const finished = await store.settleRun(id, {
					runId: "job-8",
					settlement: { status: "done" },
					afterFailedRun: "drain",
					now: 9,
				});
				expect(finished.nextRun?.submission.id).toBe(type === "input" ? later.submission.id : undefined);
			},
		);

		it("checks the expected head atomically and returns one result for a duplicate key", async () => {
			const conversation = await store.createConversation();
			const conditional = await Promise.all(
				[1, 2].map((value) =>
					store.appendEntries(conversation.id, [{ kind: "app.marker", head: "self", data: { value } }], {
						expectedHead: null,
					}),
				),
			);
			expect(conditional.map((entries) => entries.length)).toEqual([1, 0]);

			const other = await store.createConversation();
			const duplicates = await Promise.all(
				[1, 2].map((value) =>
					store.appendEntries(other.id, [{ kind: "app.marker", head: "self", data: { value } }], {
						expectedHead: null,
						idempotencyKey: "one-step",
					}),
				),
			);
			expect(duplicates[1]).toEqual(duplicates[0]);
			expect((await store.scanEntries({ conversationId: other.id }, 10)).items).toHaveLength(1);
		});

		it("publishes no entries or usage when a memo callback fails and permits a clean retry", async () => {
			const conversation = await store.createConversation();
			const drafts = [{ kind: "app.event", data: { value: "original" } }];
			const options = {
				idempotencyKey: "one-step",
				usage: { bucket: "models" as const, key: "fixture", usage: tokenUsage },
				memo: {
					scopeKey: "fixture",
					makeValue() {
						throw new Error("memo failed");
					},
				},
			};
			await expect(store.appendEntries(conversation.id, drafts, options)).rejects.toThrow("memo failed");
			expect((await store.scanEntries({ conversationId: conversation.id }, 10)).items).toEqual([]);
			expect(await store.getUsage(conversation.id)).toEqual({ models: {}, tools: {} });
			expect(await store.getMemo("fixture")).toBeUndefined();
			const entries = await store.appendEntries(conversation.id, drafts, {
				...options,
				memo: { scopeKey: "fixture", makeValue: () => ({ done: true }) },
			});
			expect(entries[0]?.id).toBe(1);
			expect((await store.getUsage(conversation.id)).models.fixture?.totalTokens).toBe(1);
		});

		it("rejects a whole append batch before publishing any of its valid prefix", async () => {
			const conversation = await store.createConversation();
			await expect(
				store.appendEntries(conversation.id, [
					{ kind: "app.valid", data: { value: 1 } },
					{ kind: "app.invalid", data: { value: NaN } },
				]),
			).rejects.toThrow(TypeError);
			expect((await store.scanEntries({ conversationId: conversation.id }, 10)).items).toEqual([]);
			expect((await store.appendEntries(conversation.id, [{ kind: "app.retry" }]))[0]?.id).toBe(1);
		});

		it.each(["input", "continue"] as const)(
			"does not partially admit %s when its run factory fails",
			async (type) => {
				const conversation = await store.createConversation();
				const draft =
					type === "input" ? { type, content: "hello", requestId: "request" } : { type, requestId: "request" };
				await expect(
					store.admitSubmission(conversation.id, draft, {
						now: 1,
						runIdFactory() {
							throw new Error("factory failed");
						},
					}),
				).rejects.toThrow("factory failed");
				expect((await store.scanEntries({ conversationId: conversation.id }, 10)).items).toEqual([]);
				expect(await store.getActiveRun(conversation.id)).toBeUndefined();
				const admitted = await store.admitSubmission(conversation.id, draft, {
					now: 2,
					runIdFactory: () => "retry",
				});
				expect(admitted.submission.id).toBe(1);
				expect(admitted.duplicate).toBe(false);
			},
		);

		it("detaches conversation results, queued drafts, boundary results and cached replays", async () => {
			const conversation = await store.createConversation({ metadata: { label: "original" } });
			const metadata = conversation.metadata;
			if (!metadata) throw new Error("missing fixture metadata");
			metadata.label = "caller-changed";
			const page = await store.listConversations();
			const listedMetadata = page.items[0]?.metadata;
			if (!listedMetadata) throw new Error("missing listed metadata");
			listedMetadata.label = "listed-change";
			expect((await store.getConversation(conversation.id))?.metadata).toEqual({ label: "original" });
			await store.admitSubmission(
				conversation.id,
				{ type: "input", content: "start" },
				{ now: 1, runIdFactory: () => "run" },
			);
			const payload = { value: "original" };
			const queued = await store.admitSubmission(
				conversation.id,
				{ type: "input", entry: { kind: "app.input", data: payload }, whenBusy: "steer" },
				{ now: 2, runIdFactory: () => "unused" },
			);
			payload.value = "caller-changed";
			if (queued.submission.draft.type === "input" && queued.submission.draft.entry) {
				changeData(queued.submission.draft.entry);
			}
			const options = {
				runId: "run",
				at: "postTools" as const,
				steeringMode: "all" as const,
				followUpMode: "all" as const,
				now: 3,
				idempotencyKey: "boundary",
			};
			const drained = await store.drainBoundary(conversation.id, options);
			expect(drained.entries[0]?.data).toEqual({ value: "original" });
			changeData(drained.entries[0]);
			expect((await store.drainBoundary(conversation.id, options)).entries[0]?.data).toEqual({ value: "original" });
			expect((await store.getEntry(conversation.id, expectPresent(drained.entries[0]).id))?.data).toEqual({
				value: "original",
			});
		});

		it("isolates memo-builder inputs from committed entries and cached results", async () => {
			const conversation = await store.createConversation();
			const options = {
				idempotencyKey: "one-step",
				memo: {
					scopeKey: "fixture",
					makeValue(entries: readonly EntryRecord[]) {
						changeData(entries[0]);
						return { done: true };
					},
				},
			};
			const entries = await store.appendEntries(
				conversation.id,
				[{ kind: "app.event", data: { value: "original" } }],
				options,
			);
			expect(entries[0]?.data).toEqual({ value: "original" });
			changeData(entries[0]);
			const replay = await store.appendEntries(conversation.id, [], options);
			expect(replay[0]?.data).toEqual({ value: "original" });
			expect((await store.getEntry(conversation.id, expectPresent(entries[0]).id))?.data).toEqual({
				value: "original",
			});
		});

		it.each(["failed", "aborted"] as const)(
			"ignores a stale %s cleanup when its successor owns the queue",
			async (reason) => {
				const conversation = await store.createConversation();
				await store.admitSubmission(
					conversation.id,
					{ type: "input", content: "A" },
					{ now: 1, runIdFactory: () => "run-A" },
				);
				await store.admitSubmission(
					conversation.id,
					{ type: "input", content: "B" },
					{ now: 2, runIdFactory: () => "unused" },
				);
				const settled = await store.settleRun(conversation.id, {
					runId: "run-A",
					settlement: { status: "done" },
					afterFailedRun: "drain",
					now: 3,
				});
				const queued = await store.admitSubmission(
					conversation.id,
					{ type: "input", content: "C" },
					{ now: 4, runIdFactory: () => "unused" },
				);
				const stale = await store.settleRun(conversation.id, {
					runId: "run-A",
					settlement: { status: "unanswered", reason },
					afterFailedRun: "withdraw",
					now: 5,
				});
				expect(stale.settled).toEqual([]);
				expect((await store.getActiveRun(conversation.id))?.runId).toBe(settled.nextRun?.runId);
				expect((await store.getSubmission(queued.submission.id))?.status).toBe("queued");
			},
		);

		it("retains run ownership until final settlement and then hands the queue over once", async () => {
			const conversation = await store.createConversation();
			await store.admitSubmission(
				conversation.id,
				{ type: "input", content: "A" },
				{ now: 1, runIdFactory: () => "run-A" },
			);
			const queued = await store.admitSubmission(
				conversation.id,
				{ type: "input", content: "B" },
				{ now: 2, runIdFactory: () => "unused" },
			);
			const first = await store.settleRun(conversation.id, {
				runId: "run-A",
				settlement: { status: "done" },
				afterFailedRun: "drain",
				retainActiveRun: true,
				idempotencyKey: "settle",
				now: 3,
			});
			expect(store.supportsRetainedActiveRun).toBe(true);
			expect(first.settled).toHaveLength(1);
			expect(first.nextRun).toBeUndefined();
			expect((await store.getActiveRun(conversation.id))?.runId).toBe("run-A");
			expect((await store.getSubmission(queued.submission.id))?.status).toBe("queued");
			const final = await store.settleRun(conversation.id, {
				runId: "run-A",
				settlement: { status: "done" },
				afterFailedRun: "drain",
				idempotencyKey: "finalize",
				now: 4,
			});
			expect(final.settled).toEqual([]);
			expect(final.nextRun?.submission.id).toBe(queued.submission.id);
			expect(
				await store.settleRun(conversation.id, {
					runId: "run-A",
					settlement: { status: "done" },
					afterFailedRun: "drain",
					idempotencyKey: "finalize",
					now: 5,
				}),
			).toEqual(final);
		});

		it("commits state and a first-wins memo together, merging concurrent updates", async () => {
			const conversation = await store.createConversation();
			const outcomes = await Promise.all(
				["left", "right"].map((key) =>
					store.updateStateWithMemo<Record<string, number>, { key: string }>(
						conversation.id,
						"saved",
						(current) => ({ ...current, [key]: 1 }),
						{ scopeKey: key, value: { key } },
					),
				),
			);
			expect(outcomes.map((outcome) => outcome.created)).toEqual([true, true]);
			expect(await store.getState(conversation.id, "saved")).toEqual({ left: 1, right: 1 });
			const replay = await store.updateStateWithMemo(
				conversation.id,
				"saved",
				() => {
					throw new Error("must not replay updater");
				},
				{ scopeKey: "left", value: { key: "different" } },
			);
			expect(replay.memo).toEqual({ key: "left" });
			expect(replay.created).toBe(false);
			await expect(
				store.updateStateWithMemo(
					conversation.id,
					"saved",
					() => {
						throw new Error("updater failed");
					},
					{ scopeKey: "failed", value: { done: true } },
				),
			).rejects.toThrow("updater failed");
			expect(await store.getMemo("failed")).toBeUndefined();
			expect(await store.getState(conversation.id, "saved")).toEqual({ left: 1, right: 1 });
		});

		it("returns the authoritative first memo to concurrent reservations", async () => {
			const outcomes = await Promise.all(
				[1, 2].map((owner) => store.putMemo("reservation", { owner }, { ifAbsent: true })),
			);
			expect(outcomes).toEqual([{ owner: 1 }, { owner: 1 }]);
		});

		it("acknowledges only the current dispatch and enumerates unacknowledged successors", async () => {
			const conversation = await store.createConversation();
			await store.admitSubmission(
				conversation.id,
				{ type: "input", content: "A" },
				{ now: 1, runIdFactory: () => "run-A" },
			);
			expect(await store.listPendingRunDispatches()).toEqual([{ conversationId: conversation.id, runId: "run-A" }]);
			expect((await store.getActiveRun(conversation.id))?.pendingDispatch).toBe(true);
			expect(await store.acknowledgeRunDispatch(conversation.id, "different")).toBe(false);
			expect(await store.acknowledgeRunDispatch(conversation.id, "run-A")).toBe(true);
			expect(await store.acknowledgeRunDispatch(conversation.id, "run-A")).toBe(true);
			expect((await store.getActiveRun(conversation.id))?.pendingDispatch).toBeUndefined();
			expect(await store.listPendingRunDispatches()).toEqual([]);
			await store.admitSubmission(
				conversation.id,
				{ type: "input", content: "B" },
				{ now: 2, runIdFactory: () => "unused" },
			);
			const settled = await store.settleRun(conversation.id, {
				runId: "run-A",
				settlement: { status: "done" },
				afterFailedRun: "drain",
				now: 3,
			});
			expect(await store.acknowledgeRunDispatch(conversation.id, "run-A")).toBe(false);
			expect(await store.listPendingRunDispatches()).toEqual([
				{ conversationId: conversation.id, runId: settled.nextRun?.runId },
			]);
			expect((await store.getActiveRun(conversation.id))?.pendingDispatch).toEqual({ parentRunId: "run-A" });
			if (!settled.nextRun) throw new Error("missing successor dispatch");
			expect(await store.acknowledgeRunDispatch(conversation.id, settled.nextRun.runId)).toBe(true);
			expect((await store.getActiveRun(conversation.id))?.pendingDispatch).toBeUndefined();
		});

		it("preserves completed submissions when retained cleanup aborts the queued remainder", async () => {
			const conversation = await store.createConversation();
			const first = await store.admitSubmission(
				conversation.id,
				{ type: "input", content: "A" },
				{ now: 1, runIdFactory: () => "run-A" },
			);
			const queued = await store.admitSubmission(
				conversation.id,
				{ type: "input", content: "B" },
				{ now: 2, runIdFactory: () => "unused" },
			);
			const kept = await store.admitSubmission(
				conversation.id,
				{ type: "input", content: "C", onAbort: "keep" },
				{ now: 3, runIdFactory: () => "unused" },
			);
			const retainOptions = {
				runId: "run-A",
				settlement: { status: "done" as const },
				afterFailedRun: "drain" as const,
				retainActiveRun: true,
				idempotencyKey: "retain",
				now: 4,
			};
			const retained = await store.settleRun(conversation.id, retainOptions);
			expect(retained.retainedActiveRun).toBe(true);
			expect(await store.settleRun(conversation.id, retainOptions)).toEqual(retained);
			await store.settleRun(conversation.id, {
				runId: "run-A",
				settlement: { status: "unanswered", reason: "aborted" },
				afterFailedRun: "withdraw",
				now: 5,
			});
			expect((await store.getSubmission(first.submission.id))?.status).toBe("done");
			expect((await store.getSubmission(queued.submission.id))?.settlement).toEqual({
				status: "unanswered",
				reason: "aborted",
			});
			expect((await store.getSubmission(kept.submission.id))?.status).toBe("queued");
			expect(await store.getActiveRun(conversation.id)).toBeUndefined();
		});

		it("does not reserve state or memo keys when validation or an updater fails", async () => {
			const conversation = await store.createConversation();
			await expect(store.putState(conversation.id, "saved", NaN, { idempotencyKey: "state" })).rejects.toThrow(
				TypeError,
			);
			await store.putState(conversation.id, "saved", { value: "original" }, { idempotencyKey: "state" });
			await expect(
				store.updateStateWithMemo(conversation.id, "saved", () => ({ value: "changed" }), {
					scopeKey: "invalid",
					value: NaN,
				}),
			).rejects.toThrow(TypeError);
			expect(await store.getState(conversation.id, "saved")).toEqual({ value: "original" });
			expect(await store.getMemo("invalid")).toBeUndefined();
		});

		it.each([false, true])(
			"merges empty and limited public snapshots in either order, reversed: %s",
			async (reverse) => {
				const runtime = createRuntime({ models: createModels(), store });
				try {
					const conversation = await runtime.createConversation();
					const transcript = new ConversationTranscript(
						(query, limit, context) => conversation.entries(query, limit, undefined, context),
						{ pageSize: 1 },
					);
					const empty = await conversation.snapshot();
					await store.appendEntries(
						conversation.id,
						[1, 2, 3].map((value): EntryDraft => ({ kind: "app.entry", data: { value } })),
					);
					const limited = await conversation.snapshot({ limit: 1 });
					transcript.merge(reverse ? limited : empty);
					const merged = transcript.merge(reverse ? empty : limited);
					expect(merged.items.map((item) => item.kind)).toEqual(["earlier", "entry"]);
					await transcript.loadEarlier(BACKGROUND_CONTEXT);
					const full = await transcript.loadEarlier(BACKGROUND_CONTEXT);
					expect(full.items.filter((item) => item.kind === "entry").map((item) => item.entry.id)).toEqual([
						1, 2, 3,
					]);
					await store.appendEntries(
						conversation.id,
						[4, 5, 6].map((value): EntryDraft => ({ kind: "app.entry", data: { value } })),
					);
					const jumped = transcript.merge(await conversation.snapshot({ limit: 1 }));
					const gap = jumped.items.find((item) => item.kind === "gap");
					if (!gap) throw new Error("missing reconnect gap");
					await transcript.fillGap(gap, BACKGROUND_CONTEXT);
					const filled = await transcript.fillGap(gap, BACKGROUND_CONTEXT);
					expect(filled.items.filter((item) => item.kind === "entry").map((item) => item.entry.id)).toEqual([
						1, 2, 3, 4, 5, 6,
					]);
					expect(filled.items.some((item) => item.kind === "gap")).toBe(false);
				} finally {
					await runtime.close();
				}
			},
		);

		it("keeps a successor's queued input during delayed public reconciliation", async () => {
			const statusRead = Promise.withResolvers<void>(),
				releaseStatus = Promise.withResolvers<void>();
			class DelayedStatusEngine extends InProcessEngine {
				delayed = false;
				override async getRun<R extends EngineJsonValue = EngineJsonValue>(
					runId: string,
				): Promise<{ readonly status: "running" } | RunOutcome<R> | undefined> {
					const value = await super.getRun<R>(runId);
					if (runId === "failed-A" && !this.delayed) {
						this.delayed = true;
						statusRead.resolve();
						await releaseStatus.promise;
					}
					return value;
				}
			}
			const releaseModel = Promise.withResolvers<void>(),
				enteredModel = Promise.withResolvers<void>();
			const scripted = fauxProvider(),
				models = createModels(),
				engine = new DelayedStatusEngine();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();
			scripted.setResponses([
				async () => {
					enteredModel.resolve();
					await releaseModel.promise;
					return fauxAssistantMessage("B completed");
				},
			]);
			const runtime = createRuntime({
				models,
				store,
				engine,
				orphanGraceMs: 0,
				settings: { afterFailedRun: "withdraw" },
			});
			let pending: ReturnType<Awaited<ReturnType<typeof runtime.createConversation>>["submit"]> | undefined;
			try {
				engine.register({
					workflows: [
						defineWorkflow({
							name: "fixture.failure",
							async run() {
								throw new Error("worker failed before cleanup");
							},
						}),
					],
					activities: {},
				});
				await engine.startRun({ runId: "failed-A", workflow: "fixture.failure", input: {} });
				await engine.waitForRun("failed-A");
				const conversation = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id } },
				});
				await store.admitSubmission(
					conversation.id,
					{ type: "input", content: "A" },
					{ now: 0, runIdFactory: () => "failed-A" },
				);
				pending = conversation.submit({ type: "write", entry: { kind: "app.write" } });
				await statusRead.promise;
				const second = await conversation.submit({ type: "input", content: "B" });
				await enteredModel.promise;
				const third = await conversation.submit({ type: "input", content: "C", whenBusy: "followUp" });
				releaseStatus.resolve();
				await pending;
				expect((await store.getActiveRun(conversation.id))?.runId).toBe(second.runId);
				expect((await store.getSubmission(third.id))?.status).toBe("queued");
			} finally {
				releaseStatus.resolve();
				releaseModel.resolve();
				await pending?.catch(() => {});
				await runtime.close();
				await engine.close();
			}
		});
	});
}

it("keeps atomic state/memo commits and first-wins reservations across SQLite reopen", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tome-state-memo-")),
		path = join(directory, "state.sqlite");
	let store = await openNodeSqliteStore(path);
	try {
		const conversation = await store.createConversation();
		await store.updateStateWithMemo(conversation.id, "saved", () => ({ left: 1 }), {
			scopeKey: "commit",
			value: { done: true },
		});
		await store.close();
		store = await openNodeSqliteStore(path);
		const replay = await store.updateStateWithMemo(
			conversation.id,
			"saved",
			() => {
				throw new Error("must not replay");
			},
			{ scopeKey: "commit", value: { done: false } },
		);
		expect(replay.memo).toEqual({ done: true });
		expect(await store.getState(conversation.id, "saved")).toEqual({ left: 1 });
		expect(await store.putMemo("commit", { done: false }, { ifAbsent: true })).toEqual({ done: true });
	} finally {
		await store.close();
		await rm(directory, { recursive: true, force: true });
	}
});

describe.each(stores)("$name admission state lifetime", ({ open }) => {
	it("rolls back a caught admission failure together with its state change", async () => {
		const store = await open();
		try {
			const { id } = await store.createConversation();
			const fail = new Error("unable to queue");
			await expect
				.soft(
					store.transaction(async ({ store: tx }) => {
						if (!tx.admitSubmissionWithState) throw new Error("Missing admission support");
						await expect(
							tx.admitSubmissionWithState(
								id,
								{ type: "input", content: "attempt" },
								{ now: 1, runIdFactory: () => "run" },
								async (view) => {
									await view.putState(id, "approval", true);
									throw fail;
								},
							),
						).rejects.toBe(fail);
					}),
				)
				.rejects.toBe(fail);
			expect.soft(await store.getState(id, "approval")).toBeUndefined();
			expect(await store.getActiveRun(id)).toBeUndefined();
		} finally {
			await store.close();
		}
	});
	it("expires the admission state handle when its operation returns", async () => {
		const store = await open();
		try {
			const { id } = await store.createConversation();
			let late: (() => Promise<void>) | undefined;
			await store.admitSubmissionWithState(
				id,
				{ type: "input", content: "attempt" },
				{ now: 1, runIdFactory: () => "run" },
				async (view) => {
					late = () => view.putState(id, "late", true);
				},
			);
			await expect.soft(expectPresent(late)()).rejects.toThrow();
			expect(await store.getState(id, "late")).toBeUndefined();
		} finally {
			await store.close();
		}
	});
});

it("records standalone memo writes without inventing history entries", async () => {
	const store = new MemoryConversationStore();
	try {
		const { id } = await store.createConversation();
		const events = store.observationSource((view) => view.getUsage(id));
		const before = await events.read(BACKGROUND_CONTEXT);
		await store.appendEntries(id, [], { memo: { scopeKey: "usage-marker", makeValue: () => false } });
		const after = await events.read(BACKGROUND_CONTEXT);
		expect(after.cursor.revision).toBeGreaterThan(before.cursor.revision);
		await store.appendEntries(id, [], { usage: { bucket: "models", key: "base", usage: tokenUsage } });
		const charged = await events.read(BACKGROUND_CONTEXT);
		expect(charged.cursor.revision).toBeGreaterThan(after.cursor.revision);
		expect(charged.value.models.base).toEqual(tokenUsage);
		expect(await store.getMemo("usage-marker")).toBe(false);
		expect(await store.latestEntryId(id)).toBeUndefined();
	} finally {
		await store.close();
	}
});

it("queues a run release behind its committing transaction", async () => {
	const store = new MemoryConversationStore();
	try {
		const { id } = await store.createConversation();
		let cleared: Promise<boolean> | undefined;
		await store.transaction(async (tx) => {
			await tx.store.admitSubmission(id, { type: "input", content: "test" }, { now: 1, runIdFactory: () => "turn" });
			cleared = store.clearActiveRun(id, "turn");
		});
		expect(await cleared).toBe(true);
		expect(await store.getActiveRun(id)).toBeUndefined();
	} finally {
		await store.close();
	}
});
