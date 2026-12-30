import { fauxAssistantMessage } from "@tome/ai";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import { expect, it, onTestFinished } from "vitest";
import { SqliteConversationStore, conversationId, entryId, submissionId } from "../src/index.ts";

async function database() {
	const db = await openNodeSqliteDatabase(":memory:");
	const store = await SqliteConversationStore.open(db, { ownsDb: true });
	onTestFinished(() => store.close());
	const skip = (table: string, action: "UPDATE" | "INSERT" = "INSERT") =>
		db.exec(`CREATE TEMP TRIGGER skip_write BEFORE ${action} ON tome_${table} BEGIN SELECT RAISE(IGNORE); END`);
	const allow = () => db.exec("DROP TRIGGER skip_write");
	const { id } = await store.createConversation();
	const admit = () =>
		store.admitSubmission(
			id,
			{ type: "input", content: "hello", requestId: "request" },
			{ now: 1, runIdFactory: () => "run" },
		);
	return { db, store, skip, allow, id, admit };
}

it.each(["entries", "submissions", "conversations"])(
	"rolls back admission if an expected %s statement is ignored",
	async (table) => {
		const { store, skip, allow, id, admit } = await database();
		await skip(table, table === "conversations" ? "UPDATE" : "INSERT");
		await expect(admit()).rejects.toThrow(/row/);
		expect(await store.getActiveRun(id)).toBeUndefined();
		expect(await store.latestEntryId(id)).toBeUndefined();
		await allow();
		expect(await admit()).toMatchObject({ action: "start_run", submission: { id: 1, status: "placed" } });
	},
);

it("settles the receipt, active run and idempotency result together", async () => {
	const { store, skip, allow, id, admit } = await database();
	const { submission } = await admit();
	const settle = () =>
		store.settleRun(id, {
			now: 2,
			runId: "run",
			afterFailedRun: "drain",
			settlement: { status: "done" },
			idempotencyKey: "end",
		});
	await skip("submissions", "UPDATE");
	await expect(settle()).rejects.toThrow(/row/);
	expect(await store.getActiveRun(id)).toMatchObject({ runId: "run" });
	expect(await store.getSubmission(submission.id)).toMatchObject({ status: "placed" });
	await allow();
	expect(await settle()).toMatchObject({ settled: [{ id: submission.id, status: "done" }] });
	expect(await store.getSubmission(submission.id)).toMatchObject({ status: "done" });
});

it.each(["state", "idempotency"])("keeps a state update retryable if %s was skipped", async (table) => {
	const { store, skip, allow, id } = await database();
	const put = () => store.putState(id, "status", "saved", { idempotencyKey: "once" });
	await skip(table);
	await expect(put()).rejects.toThrow(/row/);
	expect(await store.getState(id, "status")).toBeUndefined();
	await allow();
	await put();
	await store.putState(id, "status", "overwritten", { idempotencyKey: "once" });
	expect(await store.getState(id, "status")).toBe("saved");
});

it("distinguishes a suppressed signal from a genuine duplicate and preserves failed consumptions", async () => {
	const { store, skip, allow } = await database();
	const send = () => store.saveSignal("run", "message", "reply", "yes");
	const take = () => store.consumeSignal("run", [{ signal: "message", key: "reply" }]);
	await skip("signals");
	await expect(send()).rejects.toThrow(/signal/);
	await allow();
	expect(await send()).toBe("delivered");
	expect(await send()).toBe("duplicate");
	await skip("signals", "UPDATE");
	await expect(take()).rejects.toThrow(/signal/);
	await allow();
	expect(await store.consumeSignal("run", [])).toBeUndefined();
	expect(await take()).toMatchObject({ value: "yes" });
	expect(await take()).toBeUndefined();
});

it("checks counter and memo receipts after ignored insertions", async () => {
	const { store, skip, allow } = await database();
	await skip("counters");
	await expect(store.createConversation()).rejects.toThrow(/counter/);
	await allow();
	await skip("memos");
	await expect(store.putMemo("first", true, { ifAbsent: true })).rejects.toThrow(/memo/);
	await expect(store.putMemo("second", true)).rejects.toThrow(/memo/);
});

it("rejects a missing conversation schema on an otherwise initialized observer", async () => {
	const { db } = await database();
	await expect(SqliteConversationStore.open(db, { prefix: "different_", readOnly: true })).rejects.toThrow(
		/writer upgrade/,
	);
});

it("separates missing conversations, expired entries and invalid receipts", async () => {
	const { db, store, id } = await database();
	const absent = conversationId(400);
	expect(await store.getConversation(absent)).toBeUndefined();
	await expect(store.getActiveRun(absent)).rejects.toThrow(/does not exist/);
	await expect(store.getState(id, "missing", { atEntryId: entryId(300) })).rejects.toThrow(/not visible/);
	await db.run("INSERT INTO tome_idempotency VALUES ('createConversation','lost','400')");
	await expect(store.createConversation({ idempotencyKey: "lost" })).rejects.toThrow(
		/Missing idempotent conversation/,
	);
});

it.each(["no boundary", "absent entry", "absent parent", "foreign entry", "later ancestor", "cyclic"] as const)(
	"refuses an incomplete or inconsistent fork with %s",
	async (which) => {
		const { db, store, id } = await database();
		const { id: other } = await store.createConversation();
		const entries = await store.appendEntries(id, [{ kind: "base" }, { kind: "later" }]);
		const [base, later] = entries;
		const [foreign] = await store.appendEntries(other, [{ kind: "unrelated" }]);
		if (!base || !later || !foreign) throw new Error("Missing history");
		const child = await store.forkConversation(id, base.id);
		const branch = await store.forkConversation(child.id, base.id);
		const at = {
			cyclic: base.id,
			"no boundary": null,
			"absent entry": 400,
			"absent parent": base.id,
			"foreign entry": foreign.id,
			"later ancestor": later.id,
		};
		await db.run(
			"UPDATE tome_conversations SET parent_id=?, fork_at_entry_id=? WHERE id=?",
			which === "cyclic" ? branch.id : child.id,
			at[which],
			branch.id,
		);
		if (which === "absent parent") await db.run("DELETE FROM tome_conversations WHERE id=?", child.id);
		await expect(store.scanEntries({ conversationId: branch.id }, 10)).rejects.toThrow(/fork/);
	},
);

it("reads nested forks at the earliest applicable entry including its historical state", async () => {
	const { store, id } = await database();
	await store.putState(id, "note", "before");
	const [e] = await store.appendEntries(id, [{ kind: "previous" }]);
	await store.putState(id, "note", "after");
	const [t] = await store.appendEntries(id, [{ kind: "latest" }]);
	if (!e || !t) throw new Error("Missing history");
	const child = await store.forkConversation(id, t.id);
	const fork = await store.forkConversation(child.id, e.id);
	expect((await store.scanEntries({ conversationId: fork.id }, 10)).items).toEqual([e]);
	expect(await store.getState(fork.id, "note")).toEqual("before");
	expect(await store.getState(fork.id, "note", { atEntryId: e.id })).toEqual("before");
});

it("reads the visible prefix across more forks than SQLite permits in one expression", async () => {
	const { db, store, id } = await database();
	const [base, hidden] = await store.appendEntries(id, [{ kind: "base", head: "self" }, { kind: "hidden" }]);
	if (!base || !hidden) throw new Error("Missing history");
	const leaf = conversationId(id + 1001);
	await db.run(
		`WITH RECURSIVE branches(id) AS (SELECT ? UNION ALL SELECT id+1 FROM branches WHERE id < ?)
		 INSERT INTO tome_conversations(id,parent_id,fork_at_entry_id,created_at) SELECT id,id-1,?,1 FROM branches`,
		id + 1,
		leaf,
		base.id,
	);
	const [local] = await store.appendEntries(leaf, [{ kind: "local" }]);
	if (!local) throw new Error("Missing leaf entry");
	const page = await store.scanEntries({ conversationId: leaf, order: "descending" }, 1);
	expect(page.items).toEqual([local]);
	expect((await store.scanEntries({ conversationId: leaf, order: "descending" }, 1, page.next)).items).toEqual([base]);
	expect(await store.findLatestHeadMarker(leaf)).toEqual(base);
	expect(await store.getEntry(leaf, hidden.id)).toBeUndefined();
	expect(await store.latestEntryId(leaf)).toBe(local.id);
});

it("rejects damaged cached entries, placements and settlements before they can drive another turn", async () => {
	const { id, store, db } = await database();
	const options = { idempotencyKey: "invalid", now: 1, runId: "run" };
	for (const part of ["append", "boundary", "settle"]) {
		await db.run("INSERT INTO tome_idempotency VALUES (?, 'invalid','{}')", `${part}:${id}`);
	}
	await expect(store.appendEntries(id, [{ kind: "new" }], options)).rejects.toThrow(/cached entries/);
	await expect(
		store.drainBoundary(id, { ...options, at: "final", steeringMode: "all", followUpMode: "all" }),
	).rejects.toThrow(/cached queue/);
	await expect(
		store.settleRun(id, { ...options, settlement: { status: "done" }, afterFailedRun: "keep" }),
	).rejects.toThrow(/cached settlement/);
	expect(await store.latestEntryId(id)).toBeUndefined();
});

it("replays old state receipts without calling an updater twice", async () => {
	const { db, id, store } = await database();
	await store.putState(id, "sync", 1);
	await db.run("INSERT INTO tome_idempotency VALUES (?, 'legacy','true')", `state:${id}:sync`);
	expect(
		await store.updateState(
			id,
			"sync",
			() => {
				throw new Error("second update");
			},
			{ idempotencyKey: "legacy" },
		),
	).toBe(1);
});

it("leaves idle runs and completed requests alone on late control messages", async () => {
	const { id, store, admit } = await database();
	expect(await store.acknowledgeRunDispatch(id, "old")).toBe(false);
	expect(await store.acknowledgeRunDispatch(conversationId(44), "old")).toBe(false);
	expect(await store.clearActiveRun(id, "old")).toBe(false);
	const opts = { runId: "run", now: 1 };
	expect(await store.drainBoundary(id, { ...opts, at: "final", steeringMode: "all", followUpMode: "all" })).toEqual({
		reset: false,
		placed: [],
		entries: [],
		stale: [],
	});
	const done = { ...opts, settlement: { status: "done" } as const, afterFailedRun: "keep" as const };
	expect(await store.settleRun(id, done)).toEqual({ settled: [] });
	const { submission } = await admit();
	expect(await store.clearActiveRun(id, "old")).toBe(false);
	expect(await store.abortSubmission(submission.id)).toBe("already_placed");
	await store.settleRun(id, done);
	expect(await store.abortSubmission(submission.id)).toBe("settled");
	expect(await store.getSubmission(submissionId(44))).toBeUndefined();
});

it("keeps unknown usage categories separate from model and tool totals", async () => {
	const { db, store, id } = await database();
	await store.recordUsage(id, "tools", "work", fauxAssistantMessage("test").usage);
	expect((await store.getUsage(id)).tools.work).toBeDefined();
	const known = fauxAssistantMessage("test").usage;
	await store.recordUsage(id, "models", "chat", known);
	await db.run("UPDATE tome_usage SET bucket='future' WHERE bucket='tools'");
	expect(await store.getUsage(id)).toEqual({ models: { chat: known }, tools: {} });
	expect(await db.get("SELECT key FROM tome_usage WHERE bucket='future'")).toMatchObject({ key: "work" });
});

it("skips commit notifications after replaying a state key without changing storage", async () => {
	const { store, id } = await database();
	let commits = 0;
	const stop = store.subscribeCommits(() => {
		commits++;
	});
	const write = () => store.putState(id, "note", true, { idempotencyKey: "retry" });
	await write();
	await write();
	stop();
	expect(commits).toBe(1);
});

it("refuses a root that still points to a fork entry", async () => {
	const { store, db, id } = await database();
	const [first] = await store.appendEntries(id, [{ kind: "first" }]);
	if (!first) throw new Error("Missing entry");
	await db.run("UPDATE tome_conversations SET fork_at_entry_id=? WHERE id=?", first.id, id);
	await expect(store.scanEntries({ conversationId: id }, 1)).rejects.toThrow(/fork ancestry/);
});
