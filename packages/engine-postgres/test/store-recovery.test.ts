import { conversationId, submissionId, ConversationNotFound } from "@tome/agent";
import { BACKGROUND_CONTEXT } from "@tome/spine/context";
import { expect, it, vi } from "vitest";
import { expectPresent } from "../../../test/expect-present.ts";
import { PostgresConversationStore } from "../src/index.ts";
import { withDatabase } from "./database-fixture.ts";
const input = { type: "input", content: "first" } as const;
const start = { now: 1, runIdFactory: () => "active" };
const finish = { runId: "active", settlement: { status: "done" }, afterFailedRun: "keep", now: 2 } as const;
const boundary = { runId: "active", now: 2, at: "final", steeringMode: "all", followUpMode: "all" } as const;

it("rolls back the whole submission when a write was suppressed and permits a retry", async () => {
	await withDatabase(async (db) => {
		const store = await PostgresConversationStore.open(db);
		const { id } = await store.createConversation();
		const changed = vi.fn();
		store.subscribeCommits(changed);
		await db.exec(`CREATE FUNCTION skip_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$`);
		for (const [table, operation, notice] of [
			["counters", "INSERT", "counter"],
			["entries", "INSERT", "entry"],
			["submissions", "INSERT", "submission"],
			["conversations", "UPDATE", "active run"],
		] as const) {
			await db.exec(
				`CREATE TRIGGER refuse BEFORE ${operation} ON tome_store_${table} FOR EACH ROW EXECUTE FUNCTION skip_write()`,
			);
			await expect(store.admitSubmission(id, input, start)).rejects.toThrow(new RegExp(notice, "i"));
			expect(await store.latestEntryId(id)).toBeUndefined();
			expect(await store.getActiveRun(id)).toBeUndefined();
			expect(await store.getSubmission(submissionId(1))).toBeUndefined();
			expect(changed).not.toHaveBeenCalled();
			await db.exec(`DROP TRIGGER refuse ON tome_store_${table}`);
		}
		await db.exec(
			"CREATE TRIGGER refuse BEFORE INSERT ON tome_store_memos FOR EACH ROW EXECUTE FUNCTION skip_write()",
		);
		await expect(store.updateStateWithMemo(id, "test", () => 1, { scopeKey: "memo", value: true })).rejects.toThrow(
			"Missing memo",
		);
		expect(await store.getState(id, "test")).toBeUndefined();
		await store.admitSubmission(id, input, start);
		expect(await store.latestEntryId(id)).toBe(1);
		expect(changed).toHaveBeenCalledOnce();
	});
});

it("keeps retired document owners closed until an explicit restart and reuses one transaction view", async () => {
	await withDatabase(async (db) => {
		const store = await PostgresConversationStore.open(db);
		await store.transaction(async (tx) => {
			expect(await store.joinTransaction({ kind: "postgres", scope: tx.scope })).toBe(tx);
			const nested = expectPresent(tx.store.transaction);
			expect(() => nested.call(tx.store, async () => null)).toThrow("Nested");
		});
		await db.transaction(async (sql) => {
			const scope = { kind: "postgres", owner: db, sql } as const;
			await store.prepareTaskDocumentStart("task", scope);
			await store.prepareTaskDocumentRetirement("task", scope);
			await expect(store.prepareTaskDocumentStart("task", scope)).rejects.toThrow("already retired");
			await store.prepareTaskDocumentStart("task", scope, { restart: true });
		});
	});
});

it("handles missing conversations, missing submissions and duplicate queue boundaries without notifications", async () => {
	await withDatabase(async (db) => {
		const store = await PostgresConversationStore.open(db);
		const id = conversationId(100);
		const source = store.observationSource((view) => view.getConversation(id));
		expect((await source.read(BACKGROUND_CONTEXT)).value).toBeUndefined();
		expect(await store.getConversation(id)).toBeUndefined();
		await expect(store.latestEntryId(id)).rejects.toBeInstanceOf(ConversationNotFound);
		await expect(store.scanEntries({ conversationId: id }, 0)).rejects.toBeInstanceOf(ConversationNotFound);
		await expect(store.getActiveRun(id)).rejects.toBeInstanceOf(ConversationNotFound);
		await expect(store.clearActiveRun(id, "active")).rejects.toBeInstanceOf(ConversationNotFound);
		expect(await store.acknowledgeRunDispatch(id, "active")).toBe(false);
		expect(await store.abortSubmission(submissionId(1))).toBe("not_found");
		expect(await store.consumeSignal("job", [])).toBeUndefined();
		const saved = await store.createConversation();
		const changed = vi.fn();
		store.subscribeCommits(changed);
		expect(await store.clearActiveRun(saved.id, "active")).toBe(false);
		expect(await store.drainBoundary(saved.id, boundary)).toEqual({
			placed: [],
			entries: [],
			stale: [],
			reset: false,
		});
		expect(await store.drainBoundary(saved.id, { ...boundary, idempotencyKey: "idle" })).toMatchObject({
			placed: [],
		});
		expect(await store.settleRun(saved.id, finish)).toMatchObject({ settled: [] });
		changed.mockClear();
		await store.appendEntries(saved.id, []);
		expect(changed).not.toHaveBeenCalled();
		await store.appendEntries(saved.id, [], { memo: { scopeKey: "mark", makeValue: (entries) => entries.length } });
		expect(await store.getMemo("mark")).toBe(0);
		expect(changed).toHaveBeenCalledOnce();
		await store.admitSubmission(saved.id, input, start);
		expect(await store.drainBoundary(saved.id, { ...boundary, idempotencyKey: "idle" })).toMatchObject({
			placed: [],
		});
		expect(await store.acknowledgeRunDispatch(saved.id, "other")).toBe(false);
		expect(await store.clearActiveRun(saved.id, "other")).toBe(false);
		expect(await store.clearActiveRun(saved.id, "active")).toBe(true);
	});
});

it("keeps writes before a continuation and starts one successor for a batch of follow-ups", async () => {
	await withDatabase(async (db) => {
		const store = await PostgresConversationStore.open(db);
		const { id } = await store.createConversation();
		await store.admitSubmission(id, input, start);
		await store.admitSubmission(id, { type: "write", entry: { kind: "note" } }, start);
		const result = await store.settleRun(id, { ...finish, continuation: "continue" });
		expect(result.continued).toBe(true);
		expect(result.appendedEntries?.map((e) => e.kind)).toEqual(["note", expect.any(String)]);
		for (const content of ["second", "third"]) await store.admitSubmission(id, { ...input, content }, start);
		const next = await store.settleRun(id, { ...finish, continuation: "unused", followUpMode: "all" });
		expect(next.continued).toBeUndefined();
		expect(next.nextRun?.entries).toHaveLength(2);
		expect((await store.getActiveRun(id))?.firstEntryId).toBe(next.nextRun?.entry?.id);
	});
});

it("rejects a foreign boundary instead of showing later messages from the parent", async () => {
	await withDatabase(async (db) => {
		const store = await PostgresConversationStore.open(db);
		const { id } = await store.createConversation();
		const marker = expectPresent((await store.appendEntries(id, [{ kind: "checkpoint" }]))[0]);
		const branch = await store.forkConversation(id, marker.id);
		const later = expectPresent((await store.appendEntries(id, [{ kind: "after-fork" }]))[0]);
		const other = await store.createConversation();
		const foreign = expectPresent((await store.appendEntries(other.id, [{ kind: "unrelated" }]))[0]);
		expect(await store.getEntry(branch.id, later.id)).toBeUndefined();
		await db.query("UPDATE tome_store_conversations SET fork_at_entry_id=$1 WHERE id=$2", [foreign.id, branch.id]);
		await expect(store.latestEntryId(branch.id)).rejects.toThrow(/fork/);
		await expect(store.getEntry(branch.id, later.id)).rejects.toThrow(/fork/);
		await expect(store.scanEntries({ conversationId: branch.id }, 10)).rejects.toThrow(/fork/);
		await expect(store.forkConversation(branch.id, later.id)).rejects.toThrow(/fork/);
	});
});

it("detects damaged history and stops traversing unavailable fork entries", async () => {
	await withDatabase(async (db) => {
		const store = await PostgresConversationStore.open(db);
		const { id } = await store.createConversation();
		const marker = expectPresent((await store.appendEntries(id, [{ kind: "note" }]))[0]);
		const branch = await store.forkConversation(id, marker.id, { ownerRunId: "owner" });
		expect(branch.ownerRunId).toBe("owner");
		const child = expectPresent((await store.appendEntries(branch.id, [{ kind: "other" }]))[0]);
		await db.query("DELETE FROM tome_store_entries WHERE id=$1", [marker.id]);
		await expect(store.getState(branch.id, "unknown", { atEntryId: child.id })).rejects.toThrow(/fork/);
		await db.query("UPDATE tome_store_conversations SET parent_id=id WHERE id=$1", [branch.id]);
		await expect(store.scanEntries({ conversationId: branch.id }, 10)).rejects.toThrow("Cycle");
		await db.query("UPDATE tome_store_conversations SET fork_at_entry_id=NULL WHERE id=$1", [branch.id]);
		await expect(store.scanEntries({ conversationId: branch.id }, 10)).rejects.toThrow("Missing fork boundary");
	});
});

it("copies fork state at the selected entry, honoring each document's policy and child overrides", async () => {
	await withDatabase(async (db) => {
		const store = await PostgresConversationStore.open(db);
		const { id } = await store.createConversation();
		const identity = (conversationId: typeof id, name: string) => ({
			scope: { kind: "conversation" as const, conversationId },
			name,
			key: "",
		});
		const docs = store.documents;
		const write = (target: typeof id, policy: "asOf" | "current" | "initial", value: number) =>
			docs.mutate(identity(target, policy), () => ({
				document: { incarnation: 1, version: 1, history: "rewindable", forkPolicy: policy, retired: false, value },
				result: true,
			}));
		const spy = vi.fn();
		store.subscribeCommits(spy);
		expect(await docs.mutate(identity(id, "none"), (prior) => ({ result: prior }))).toBeUndefined();
		expect(spy).not.toHaveBeenCalled();
		await write(id, "asOf", 10);
		const marker = expectPresent((await store.appendEntries(id, [{ kind: "checkpoint" }]))[0]);
		await write(id, "asOf", 11);
		await write(id, "current", 5);
		await write(id, "initial", 4);
		expect(await docs.snapshot(identity(id, "asOf"), { atSequence: marker.seq })).toMatchObject({ value: 10 });
		const child = await store.forkConversation(id, marker.id);
		const atChild = expectPresent((await store.appendEntries(child.id, [{ kind: "note" }]))[0]);
		expect(await docs.snapshot(identity(child.id, "current"))).toMatchObject({ value: 5 });
		expect(await docs.snapshot(identity(child.id, "initial"))).toBeUndefined();
		await write(child.id, "current", 9);
		const next = await store.forkConversation(child.id, atChild.id);
		expect(await docs.snapshot(identity(next.id, "current"))).toMatchObject({ value: 9 });
		expect(await docs.snapshot(identity(next.id, "asOf"))).toMatchObject({ value: 10 });
	});
});
