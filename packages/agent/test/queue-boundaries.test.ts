import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { expect, it, vi } from "vitest";
import { expectPresent } from "../../../test/expect-present.ts";
import { MemoryConversationStore } from "../src/index.ts";
import { SqliteConversationStore } from "../src/store/sqlite/conversation-store.ts";
import { stores } from "./fixtures/conversation-stores.ts";
import { buildInputEntry } from "../src/store/submission-admission.ts";
import { parseDrainResult } from "../src/store/submission-validation.ts";

it("publishes a memo-only append once and does not create an empty transcript entry", async () => {
	const store = new MemoryConversationStore();
	try {
		const { id } = await store.createConversation();
		const source = store.observationSource(async (current) => current.latestEntryId(id));
		const observer = vi.fn();
		const detach = expectPresent(source.subscribe)(observer);
		const makeValue = vi.fn(() => ({ ok: true }));
		const options = { memo: { scopeKey: "memo-only", makeValue }, idempotencyKey: "empty" };
		await store.appendEntries(id, [], options);
		await store.appendEntries(id, [], options);
		expect(await store.getMemo("memo-only")).toEqual({ ok: true });
		expect(await store.latestEntryId(id)).toBeUndefined();
		expect(observer).toHaveBeenCalledTimes(1);
		expect(makeValue).toHaveBeenCalledOnce();
		detach();
	} finally {
		await store.close();
	}
});

it("distinguishes empty text from missing input when adapters construct history entries", () => {
	expect(buildInputEntry({ type: "input", content: "" }, 7).model).toEqual([
		{ role: "user", content: "", timestamp: 7 },
	]);
	expect(() => Reflect.apply(buildInputEntry, undefined, [{ type: "input" }, 7])).toThrow(/content or entry/);
});

it("rejects an invalid input before reserving its request or dispatching a run", async () => {
	const store = new MemoryConversationStore();
	try {
		const { id } = await store.createConversation();
		const runIdFactory = vi.fn(() => "r");
		const options = { runIdFactory, now: 1 };
		await expect(
			store.admitSubmission(id, { type: "input", entry: { kind: "tome.system" } }, options),
		).rejects.toThrow(/Custom input/);
		await expect(Reflect.apply(store.admitSubmission, store, [id, { type: "input" }, options])).rejects.toThrow(
			/content or entry/,
		);
		expect(runIdFactory).not.toHaveBeenCalled();
		expect(await store.getActiveRun(id)).toBeUndefined();
	} finally {
		await store.close();
	}
});

it.each(stores)("$name rejects unreadable drafts before a state change or queue insertion", async ({ open }) => {
	const store = await open();
	try {
		const { id } = await store.createConversation();
		const options = { now: 1, runIdFactory: vi.fn(() => "run") };
		const update = vi.fn(async () => {});
		const input = { type: "input", content: "next", requestId: "retry" } as const;
		await store.admitSubmission(id, { type: "input", content: "first" }, options);
		for (const [field, invalid] of [
			["whenBusy", "queue"],
			["whenIdle", "start"],
			["onAbort", "drop"],
			["content", [{ type: "text", text: 7 }]],
			["entry", { kind: "feedback", model: [{}] }],
			["entry", { kind: "tome.system" }],
		] as const) {
			const draft = { ...input };
			Reflect.set(draft, field, invalid);
			await expect(store.admitSubmission(id, draft, options)).rejects.toThrow(TypeError);
			await expect(store.admitSubmissionWithState(id, draft, options, update)).rejects.toThrow(TypeError);
		}
		expect(update).not.toHaveBeenCalled();
		const queued = await store.admitSubmissionWithState(id, { ...input, whenBusy: "followUp" }, options, update);
		expect(queued).toMatchObject({ action: "queued", duplicate: false });
		expect(update).toHaveBeenCalledOnce();
		expect(options.runIdFactory).toHaveBeenCalledOnce();
		expect(await store.abortSubmission(queued.submission.id)).toBe("aborted");
		expect((await store.admitSubmission(id, input, options)).submission.status).toBe("unanswered");
	} finally {
		await store.close();
	}
});

it("replays stale writes exactly and rejects a receipt assigned to the wrong queue", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const store = await SqliteConversationStore.open(db);
	try {
		const { id } = await store.createConversation();
		const other = await store.createConversation();
		const admit = { runIdFactory: () => "run", now: 1 };
		const first = await store.admitSubmission(id, { type: "input", content: "hello" }, admit);
		expect(
			await store.getState(id, "missing", { atEntryId: expectPresent(first.submission.entryId) }),
		).toBeUndefined();
		await store.admitSubmission(id, { type: "write", entry: { kind: "cut", head: "self" } }, admit);
		const queued = await store.admitSubmission(
			id,
			{ type: "write", entry: { kind: "revision" }, expectedHead: null },
			admit,
		);
		expect(await store.abortSubmission(queued.submission.id, { conversationId: other.id })).toBe("not_found");
		const options = {
			runId: "run",
			at: "final",
			steeringMode: "all",
			followUpMode: "all",
			now: 2,
			idempotencyKey: "boundary",
		} as const;
		const result = await store.drainBoundary(id, options);
		expect(result.stale).toMatchObject([{ id: queued.submission.id, settlement: { reason: "stale" } }]);
		expect(await store.drainBoundary(id, options)).toEqual(result);
		const stale = expectPresent(result.stale[0]);
		const wrong = { ...stale, status: "done", settlement: { status: "done" } };
		expect(() => parseDrainResult(JSON.stringify({ ...result, stale: [wrong] }))).toThrow(/Invalid cached queue/);
		expect(() => parseDrainResult(JSON.stringify({ ...result, placed: [stale] }))).toThrow(/Invalid cached queue/);
	} finally {
		await store.close();
		await db.close();
	}
});

it("does not reapply an update when the original state receipt is damaged", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const store = await SqliteConversationStore.open(db);
	try {
		const { id } = await store.createConversation();
		const options = { idempotencyKey: "change" };
		await store.updateState(id, "theme", () => "dark", options);
		const update = vi.fn(() => "light");
		for (const row of ["[]", "null", '{"unknown":1}']) {
			await db.run("UPDATE tome_idempotency SET result_json=? WHERE idempotency_key=?", row, options.idempotencyKey);
			await expect(store.updateState(id, "theme", update, options)).rejects.toThrow(/Invalid cached state/);
		}
		expect(update).not.toHaveBeenCalled();
		expect(await store.getState(id, "theme")).toBe("dark");
	} finally {
		await store.close();
		await db.close();
	}
});
