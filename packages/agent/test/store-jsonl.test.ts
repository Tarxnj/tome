import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openNodeJsonlDatabase } from "@tome/spine/sqlite/jsonl/node";
import { describe, expect, it } from "vitest";
import { registerStoreConformance } from "../src/conformance/store-conformance.ts";
import { SqliteConversationStore } from "../src/store/sqlite/conversation-store.ts";

registerStoreConformance({ describe, it }, "SqliteConversationStore (authoritative JSONL)", async (use) => {
	const dir = mkdtempSync(join(tmpdir(), "tome-store-jsonl-"));
	const db = await openNodeJsonlDatabase(join(dir, "state.jsonl"));
	const store = await SqliteConversationStore.open(db);
	try {
		await use(store);
	} finally {
		await store.close();
		await db.close();
		rmSync(dir, { recursive: true, force: true });
	}
});

it("reopens accepted submissions, buffered signals, replay memos, counters and atomic state changes", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tome-store-jsonl-reopen-"));
	const file = join(dir, "state.jsonl");
	let db = await openNodeJsonlDatabase(file);
	let store = await SqliteConversationStore.open(db);
	try {
		const conversation = await store.createConversation();
		const input = { type: "input", content: "accepted", requestId: "durable-request" } as const;
		const accepted = await store.admitSubmission(conversation.id, input, {
			now: 1,
			runIdFactory: () => "durable-run",
		});
		await store.saveSignal("durable-run", "approve", "one", { approved: true });
		await store.updateStateWithMemo(conversation.id, "count", () => 3, { scopeKey: "memo", value: { step: "done" } });
		await store.close();
		await db.close();
		db = await openNodeJsonlDatabase(file);
		store = await SqliteConversationStore.open(db);
		expect(await store.getSubmission(accepted.submission.id)).toEqual(accepted.submission);
		expect(await store.getActiveRun(conversation.id)).toMatchObject({ runId: "durable-run" });
		expect(
			await store.admitSubmission(conversation.id, input, {
				now: 2,
				runIdFactory: () => {
					throw new Error("must replay");
				},
			}),
		).toMatchObject({ duplicate: true, submission: accepted.submission });
		expect(
			await store.consumeSignal("durable-run", [{ signal: "approve", key: "one" }], { consumerKey: "step" }),
		).toMatchObject({ kind: "signal", value: { approved: true } });
		expect(await store.getState(conversation.id, "count")).toBe(3);
		expect(await store.getMemo("memo")).toEqual({ step: "done" });
		await db.run("DELETE FROM tome_conversations WHERE id = ?", conversation.id);
		expect((await store.createConversation()).id).toBeGreaterThan(conversation.id);
		const size = statSync(file).size;
		await store.listConversations();
		expect(statSync(file).size).toBe(size);
		expect(
			readFileSync(file, "utf8")
				.split("\n")
				.filter(Boolean)
				.every((line) => JSON.parse(line).format === "tome-sqlite-jsonl-v1"),
		).toBe(true);
	} finally {
		await store.close();
		await db.close();
		rmSync(dir, { recursive: true, force: true });
	}
});
