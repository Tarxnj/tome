import { entryId, submissionId } from "../src/conversations/record-ids.ts";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { it, expect } from "vitest";
import { SqliteConversationStore } from "../src/store/index.ts";

it("refuses a damaged fork policy before inheriting, copying or replacing private state", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const store = await SqliteConversationStore.open(db);
	try {
		const { id } = await store.createConversation();
		await store.putState(id, "private", "value", { forkPolicy: "initial" });
		const [entry] = await store.appendEntries(id, [{ kind: "here" }]);
		if (!entry) throw new Error("No entry");
		await db.run("UPDATE tome_state SET fork_policy='damaged'");
		await expect(store.forkConversation(id, entry.id)).rejects.toThrow(/fork policy/i);
		await expect(store.getState(id, "private", { atEntryId: entry.id })).rejects.toThrow(/fork policy/i);
		await expect(store.getState(id, "private")).rejects.toThrow(/fork policy/i);
		await expect(store.putState(id, "private", "new")).rejects.toThrow(/fork policy/i);
		await db.run("UPDATE tome_state SET fork_policy='initial'");
		expect(await store.getState(id, "private")).toBe("value");
		const copy = await store.forkConversation(id, entry.id);
		expect(await store.getState(copy.id, "private")).toBeUndefined();
	} finally {
		await store.close();
		await db.close();
	}
});

it("rejects invalid run, usage and metadata rows on read", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		const store = await SqliteConversationStore.open(db);
		const { id } = await store.createConversation();
		const valid = {
			runId: "a",
			turn: 0,
			startedAt: 0,
			submissions: [1],
			firstEntryId: 1,
			pendingDispatch: { parentRunId: "parent" },
		};
		for (const update of [
			{ turn: -1 },
			{ firstEntryId: 0.5 },
			{ submissions: [null] },
			{ pendingDispatch: false },
			{ runId: 42 },
		]) {
			await db.run(
				"UPDATE tome_conversations SET active_run_json=? WHERE id=?",
				JSON.stringify({ ...valid, ...update }),
				id,
			);
			await expect(store.getActiveRun(id)).rejects.toThrow(/active run/i);
		}
		await db.run(
			"UPDATE tome_conversations SET active_run_json=?, metadata_json='[]' WHERE id=?",
			JSON.stringify(valid),
			id,
		);
		expect(await store.getActiveRun(id)).toEqual(valid);
		await expect(store.getConversation(id)).rejects.toThrow(/object|metadata/i);
		await db.run("INSERT INTO tome_usage VALUES (?, 'models', 'x', '{}')", id);
		await expect(store.getUsage(id)).rejects.toThrow(/usage/i);
		await store.close();
	} finally {
		await db.close();
	}
});

it("does not turn damaged history, progress or settlement rows into live state", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		const store = await SqliteConversationStore.open(db);
		const { id } = await store.createConversation();
		await db.run(
			"INSERT INTO tome_entries(id,conversation_id,seq,kind,timestamp,model_json) VALUES (1,?,1,'message',1,?)",
			id,
			JSON.stringify([{ role: "assistant", content: false }]),
		);
		await expect(store.getEntry(id, entryId(1))).rejects.toThrow(/messages/);
		await db.run(
			"UPDATE tome_entries SET model_json='[]', edits_json=?",
			JSON.stringify([{ action: "omit", target: -1 }]),
		);
		await expect(store.getEntry(id, entryId(1))).rejects.toThrow(/edits/);
		await db.run(
			"INSERT INTO tome_progress VALUES (?, 'run', 'tool', ?, 1)",
			id,
			JSON.stringify({ kind: "tool", output: [] }),
		);
		await expect(store.getProgress(id, "run", "tool")).rejects.toThrow(/progress/);
		const draft = JSON.stringify({ type: "input", content: "hello" });
		await db.run(
			"INSERT INTO tome_submissions(id,conversation_id,type,status,created_at,draft_json) VALUES (1,?,'input','queued',1,?)",
			id,
			draft,
		);
		const load = () => store.getSubmission(submissionId(1));
		await expect(load()).resolves.toMatchObject({ draft: { content: "hello" } });
		for (const [field, value] of [
			["delivery", "later"],
			["status", "done"],
			["type", "write"],
			["draft_json", '{"type":"input"}'],
			["draft_json", '{"type":"input","content":123}'],
			["draft_json", '{"type":"input","content":"ok","notify":{"key":1}}'],
			["settlement_json", '{"status":"done"}'],
		] as const) {
			await db.run(`UPDATE tome_submissions SET ${field}=?`, value);
			await expect(load()).rejects.toThrow(/submission/);
			await db.run(
				"UPDATE tome_submissions SET status='queued', type='input', delivery=NULL, draft_json=?,settlement_json=NULL",
				draft,
			);
		}
		await store.close();
	} finally {
		await db.close();
	}
});

it("rejects damaged document lifecycle flags rather than treating them as active", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		const store = await SqliteConversationStore.open(db);
		await db.run("INSERT INTO tome_documents VALUES ('session','room','note','',1,1,1,'latest','current',2,'false')");
		await expect(
			store.documents.snapshot({ scope: { kind: "session", sessionId: "room" }, name: "note", key: "" }),
		).rejects.toThrow(/retirement/);
		await store.close();
	} finally {
		await db.close();
	}
});
