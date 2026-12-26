import { stores, type TestStore } from "./fixtures/conversation-stores.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";

for (const { name: adapter, open } of stores) {
	describe(`${adapter} atomic continuations`, () => {
		let store: TestStore;
		beforeEach(async () => {
			store = await open();
		});
		afterEach(async () => {
			await store.close();
		});

		it("places passive writes and a continuation without settling original inputs", async () => {
			expect(store.supportsAtomicContinuations).toBe(true);
			const conversation = await store.createConversation();
			const first = await store.admitSubmission(
				conversation.id,
				{ type: "input", content: "start" },
				{ now: 1, runIdFactory: () => "run" },
			);
			const passive = await store.admitSubmission(
				conversation.id,
				{ type: "write", entry: { kind: "app.passive" } },
				{ now: 2, runIdFactory: () => "unused" },
			);
			const options = {
				runId: "run",
				settlement: { status: "done" as const },
				afterFailedRun: "drain" as const,
				continuation: "continue",
				retainActiveRun: true,
				now: 3,
				idempotencyKey: "yield",
			};
			const result = await store.settleRun(conversation.id, options);
			expect(result.continued).toBe(true);
			expect(result.retainedActiveRun).toBeUndefined();
			expect(result.nextRun).toBeUndefined();
			expect(result.settled.map((submission) => submission.id)).toEqual([passive.submission.id]);
			expect(result.appendedEntries?.map((entry) => entry.kind)).toEqual(["app.passive", "tome.user"]);
			expect((await store.getSubmission(first.submission.id))?.status).toBe("placed");
			expect((await store.getActiveRun(conversation.id))?.submissions).toEqual([first.submission.id]);
			expect(await store.settleRun(conversation.id, options)).toEqual(result);
			expect((await store.scanEntries({ conversationId: conversation.id }, 10)).items).toHaveLength(3);
			const { continuation: _prior, ...finish } = options;
			await store.settleRun(conversation.id, {
				...finish,
				retainActiveRun: false,
				idempotencyKey: "done",
			});
			expect((await store.getSubmission(first.submission.id))?.status).toBe("done");
		});

		it("lets queued user input take precedence over a candidate continuation", async () => {
			const conversation = await store.createConversation();
			const first = await store.admitSubmission(
				conversation.id,
				{ type: "input", content: "start" },
				{ now: 1, runIdFactory: () => "run" },
			);
			const next = await store.admitSubmission(
				conversation.id,
				{ type: "input", content: "queued", whenBusy: "steer" },
				{ now: 2, runIdFactory: () => "unused" },
			);
			const result = await store.settleRun(conversation.id, {
				runId: "run",
				settlement: { status: "done" },
				afterFailedRun: "drain",
				continuation: "ignored",
				steeringMode: "all",
				followUpMode: "all",
				now: 3,
			});
			expect(result.continued).toBeUndefined();
			expect(result.nextRun?.submission.id).toBe(next.submission.id);
			expect((await store.getSubmission(first.submission.id))?.status).toBe("done");
			expect(
				(await store.scanEntries({ conversationId: conversation.id }, 10)).items.map((entry) =>
					entry.model?.[0]?.role === "user" ? entry.model[0].content : undefined,
				),
			).toEqual(["start", "queued"]);
		});

		it.each(["tome.reset", "app.head"])(
			"lets a queued %s head marker take precedence over continuation",
			async (kind) => {
				const conversation = await store.createConversation();
				await store.admitSubmission(
					conversation.id,
					{ type: "input", content: "start" },
					{ now: 1, runIdFactory: () => "run" },
				);
				await store.admitSubmission(
					conversation.id,
					{ type: "write", entry: { kind, head: "self" } },
					{ now: 2, runIdFactory: () => "unused" },
				);
				const result = await store.settleRun(conversation.id, {
					runId: "run",
					settlement: { status: "done" },
					afterFailedRun: "drain",
					continuation: "ignored",
					now: 3,
				});
				expect(result.continued).toBeUndefined();
				expect(result.appendedEntries?.map((entry) => entry.kind)).toEqual([kind]);
				expect(await store.getActiveRun(conversation.id)).toBeUndefined();
				expect((await store.scanEntries({ conversationId: conversation.id }, 10)).items).toHaveLength(2);
			},
		);

		it("ignores a continuation from a failed or superseded run", async () => {
			const conversation = await store.createConversation();
			await store.admitSubmission(
				conversation.id,
				{ type: "input", content: "start" },
				{ now: 1, runIdFactory: () => "run" },
			);
			const failed = await store.settleRun(conversation.id, {
				runId: "run",
				settlement: { status: "unanswered", reason: "failed" },
				afterFailedRun: "keep",
				continuation: "ignored",
				now: 2,
			});
			expect(failed.continued).toBeUndefined();
			await store.admitSubmission(
				conversation.id,
				{ type: "input", content: "next" },
				{ now: 3, runIdFactory: () => "successor" },
			);
			const stale = await store.settleRun(conversation.id, {
				runId: "run",
				settlement: { status: "done" },
				afterFailedRun: "drain",
				continuation: "ignored",
				now: 4,
			});
			expect(stale.continued).toBeUndefined();
			expect((await store.getActiveRun(conversation.id))?.runId).toBe("successor");
			expect((await store.scanEntries({ conversationId: conversation.id }, 10)).items).toHaveLength(2);
		});

		it("rolls back passive writes when a candidate contains invalid JSON", async () => {
			const conversation = await store.createConversation();
			const first = await store.admitSubmission(
				conversation.id,
				{ type: "input", content: "start" },
				{ now: 1, runIdFactory: () => "run" },
			);
			const passive = await store.admitSubmission(
				conversation.id,
				{ type: "write", entry: { kind: "app.passive" } },
				{ now: 2, runIdFactory: () => "unused" },
			);
			const continuation = [{ type: "text" as const, text: "invalid", extra: NaN }];
			await expect(
				store.settleRun(conversation.id, {
					runId: "run",
					settlement: { status: "done" },
					afterFailedRun: "drain",
					continuation,
					now: 3,
					idempotencyKey: "yield",
				}),
			).rejects.toThrow(TypeError);
			expect((await store.getSubmission(first.submission.id))?.status).toBe("placed");
			expect((await store.getSubmission(passive.submission.id))?.status).toBe("queued");
			expect((await store.scanEntries({ conversationId: conversation.id }, 10)).items).toHaveLength(1);
			const retry = await store.settleRun(conversation.id, {
				runId: "run",
				settlement: { status: "done" },
				afterFailedRun: "drain",
				continuation: "valid",
				now: 4,
				idempotencyKey: "yield",
			});
			expect(retry.continued).toBe(true);
		});
	});
}

it("replays a committed continuation after SQLite reopen", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tome-continuation-")),
		path = join(directory, "state.sqlite");
	let store = await openNodeSqliteStore(path);
	try {
		const conversation = await store.createConversation();
		const first = await store.admitSubmission(
			conversation.id,
			{ type: "input", content: "start" },
			{ now: 1, runIdFactory: () => "run" },
		);
		const options = {
			runId: "run",
			settlement: { status: "done" as const },
			afterFailedRun: "drain" as const,
			continuation: "continue",
			now: 2,
			idempotencyKey: "yield",
		};
		const result = await store.settleRun(conversation.id, options);
		await store.close();
		store = await openNodeSqliteStore(path);
		expect(await store.settleRun(conversation.id, options)).toEqual(result);
		expect((await store.getSubmission(first.submission.id))?.status).toBe("placed");
		expect((await store.scanEntries({ conversationId: conversation.id }, 10)).items).toHaveLength(2);
	} finally {
		await store.close();
		await rm(directory, { recursive: true, force: true });
	}
});
