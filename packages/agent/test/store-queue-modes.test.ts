import { expectPresent } from "../../../test/expect-present.ts";
import { stores, type TestStore } from "./fixtures/conversation-stores.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";
import type { ConversationStore } from "../src/store/conversation-store.ts";
import type { ConversationId } from "../src/conversations/record-ids.ts";

async function queueMixed(store: ConversationStore, conversationId: ConversationId) {
	await store.admitSubmission(
		conversationId,
		{ type: "input", content: "start" },
		{ now: 1, runIdFactory: () => "run" },
	);
	const inputs = [];
	for (const [index, whenBusy] of (["followUp", "steer", "steer"] as const).entries()) {
		const result = await store.admitSubmission(
			conversationId,
			{ type: "input", content: `queued-${index}`, whenBusy },
			{ now: index + 2, runIdFactory: () => "unused" },
		);
		inputs.push(result.submission.id);
	}
	return inputs;
}

for (const { name: adapter, open } of stores) {
	describe(`${adapter} queue modes`, () => {
		let store: TestStore;
		beforeEach(async () => {
			store = await open();
		});
		afterEach(async () => {
			await store.close();
		});

		it.each(["continue", "input"] as const)(
			"places queued writes before the oldest input when starting with %s",
			async (type) => {
				const { id } = await store.createConversation();
				const opts = { now: 1, runIdFactory: () => "first" };
				await store.admitSubmission(id, { type: "input", content: "open" }, opts);
				const first = await store.admitSubmission(
					id,
					{ type: "write", entry: { kind: "app.write", head: "self" } },
					opts,
				);
				const stale = await store.admitSubmission(
					id,
					{ type: "write", entry: { kind: "app.stale" }, expectedHead: null },
					opts,
				);
				const input = await store.admitSubmission(id, { type: "input", content: "oldest" }, opts);
				expect(await store.clearActiveRun(id, "first")).toBe(true);
				const result = await store.admitSubmission(id, type === "input" ? { type, content: "new" } : { type }, {
					now: 2,
					runIdFactory: () => "next",
				});
				expect(result.action).toBe("start_run");
				if (result.action !== "start_run") return;
				expect(result.drainedEntries?.map((entry) => entry.kind)).toEqual(["app.write"]);
				expect(result.drainedSettled).toMatchObject([
					{ id: first.submission.id, status: "done", runId: "next" },
					{ id: stale.submission.id, settlement: { status: "unanswered", reason: "stale" } },
				]);
				expect(await store.getSubmission(input.submission.id)).toMatchObject({
					entryId: result.entry?.id,
					status: "placed",
					runId: "next",
				});
				expect(result.submission.status).toBe(type === "input" ? "queued" : "placed");
				const active = await store.getActiveRun(id);
				expect(active?.firstEntryId).toBe(result.drainedEntries?.[0]?.id);
				expect(active?.submissions).toEqual(
					type === "input" ? [input.submission.id] : [input.submission.id, result.submission.id],
				);
			},
		);

		it.each(["one-at-a-time", "all"] as const)("selects both queues at a final boundary in %s mode", async (mode) => {
			const conversation = await store.createConversation(),
				queued = await queueMixed(store, conversation.id);
			const options = {
				runId: "run",
				at: "final" as const,
				steeringMode: mode,
				followUpMode: mode,
				now: 5,
				idempotencyKey: "first",
			};
			const result = await store.drainBoundary(conversation.id, options);
			const selected = mode === "all" ? queued : queued.slice(0, 2);
			expect(result.placed.map((submission) => submission.id)).toEqual(selected);
			expect((await store.getActiveRun(conversation.id))?.submissions.slice(1)).toEqual(selected);
			expect(await store.drainBoundary(conversation.id, options)).toEqual(result);
			const following = await store.drainBoundary(conversation.id, { ...options, idempotencyKey: "second" });
			expect(following.placed.map((submission) => submission.id)).toEqual(mode === "all" ? [] : queued.slice(2));
		});

		it("keeps follow-ups queued at postTools and applies each queue's mode independently", async () => {
			const conversation = await store.createConversation(),
				queued = await queueMixed(store, conversation.id);
			const result = await store.drainBoundary(conversation.id, {
				runId: "run",
				at: "postTools",
				steeringMode: "one-at-a-time",
				followUpMode: "all",
				now: 5,
			});
			expect(result.placed.map((submission) => submission.id)).toEqual(queued.slice(1, 2));
			expect((await store.getSubmission(expectPresent(queued[0])))?.status).toBe("queued");
			const final = await store.drainBoundary(conversation.id, {
				runId: "run",
				at: "final",
				steeringMode: "all",
				followUpMode: "one-at-a-time",
				now: 6,
			});
			expect(final.placed.map((submission) => submission.id)).toEqual([queued[0], queued[2]]);
		});

		it.each(["one-at-a-time", "all"] as const)(
			"hands an ordered %s batch to the successor after retained settlement",
			async (mode) => {
				const conversation = await store.createConversation(),
					queued = await queueMixed(store, conversation.id);
				await store.settleRun(conversation.id, {
					runId: "run",
					settlement: { status: "done" },
					afterFailedRun: "drain",
					retainActiveRun: true,
					now: 5,
				});
				const options = {
					runId: "run",
					settlement: { status: "done" as const },
					afterFailedRun: "drain" as const,
					steeringMode: mode,
					followUpMode: mode,
					now: 6,
					idempotencyKey: "final",
				};
				const result = await store.settleRun(conversation.id, options);
				const selected = mode === "all" ? queued : queued.slice(0, 2);
				const active = await store.getActiveRun(conversation.id);
				expect(active?.submissions).toEqual(selected);
				expect(active?.pendingDispatch).toEqual({ parentRunId: "run" });
				expect(result.nextRun?.submission.id).toBe(queued[0]);
				expect(
					result.nextRun?.entries?.map((entry) =>
						entry.model?.[0]?.role === "user" ? entry.model[0].content : undefined,
					),
				).toEqual(selected.map((_, index) => `queued-${index}`));
				expect(await store.settleRun(conversation.id, options)).toEqual(result);
				if (!active) throw new Error("missing successor");
				const following = await store.settleRun(conversation.id, {
					...options,
					runId: active.runId,
					idempotencyKey: "next",
				});
				expect(following.settled.map((submission) => submission.id)).toEqual(selected);
				expect(following.nextRun?.submission.id).toBe(mode === "all" ? undefined : queued[2]);
			},
		);

		it("applies passive writes before an explicitly configured successor batch", async () => {
			const conversation = await store.createConversation(),
				queued = await queueMixed(store, conversation.id);
			const write = await store.admitSubmission(
				conversation.id,
				{ type: "write", entry: { kind: "app.passive", data: { value: 1 } } },
				{ now: 5, runIdFactory: () => "unused" },
			);
			const result = await store.settleRun(conversation.id, {
				runId: "run",
				settlement: { status: "done" },
				afterFailedRun: "drain",
				steeringMode: "all",
				followUpMode: "all",
				now: 6,
			});
			expect(result.appendedEntries?.map((entry) => entry.kind)).toEqual(["app.passive"]);
			expect((await store.getSubmission(write.submission.id))?.status).toBe("done");
			expect((await store.getActiveRun(conversation.id))?.submissions).toEqual(queued);
			expect(expectPresent(expectPresent(result.appendedEntries)[0]).id).toBeLessThan(
				expectPresent(expectPresent(result.nextRun).entry).id,
			);
		});

		it("preserves single-input handover when queue modes are absent", async () => {
			const conversation = await store.createConversation(),
				queued = await queueMixed(store, conversation.id);
			await store.settleRun(conversation.id, {
				runId: "run",
				settlement: { status: "done" },
				afterFailedRun: "drain",
				now: 6,
			});
			expect((await store.getActiveRun(conversation.id))?.submissions).toEqual(queued.slice(0, 1));
		});
	});
}

it("replays a multi-input handover after reopening its SQLite file", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tome-queue-batch-")),
		path = join(directory, "state.sqlite");
	let store = await openNodeSqliteStore(path);
	try {
		const conversation = await store.createConversation(),
			queued = await queueMixed(store, conversation.id);
		const options = {
			runId: "run",
			settlement: { status: "done" as const },
			afterFailedRun: "drain" as const,
			steeringMode: "all" as const,
			followUpMode: "all" as const,
			now: 6,
			idempotencyKey: "batch",
		};
		const first = await store.settleRun(conversation.id, options);
		await store.close();
		store = await openNodeSqliteStore(path);
		expect(await store.settleRun(conversation.id, options)).toEqual(first);
		expect((await store.getActiveRun(conversation.id))?.submissions).toEqual(queued);
		expect((await store.getActiveRun(conversation.id))?.pendingDispatch).toEqual({ parentRunId: "run" });
		expect((await store.scanEntries({ conversationId: conversation.id }, 10)).items).toHaveLength(4);
	} finally {
		await store.close();
		await rm(directory, { recursive: true, force: true });
	}
});
