import { expectPresent } from "../../../test/expect-present.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	createOwnedConversation,
	documentLifecycle,
	InProcessEngine,
	MemoryConversationStore,
	SqliteConversationStore,
} from "@tome/agent";
import { backupNodeSqliteDatabase, openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import { SqliteDurableEngine } from "@tome/engine-sqlite";
import { Type } from "typebox";
import { describe, expect, it } from "vitest";
import { defineTable } from "../src/index.ts";

const tickets = defineTable("support.tickets", Type.Object({ conversation: Type.Integer(), title: Type.String() }));
const waiting = {
	name: "support.owner",
	async run(wf: import("@tome/core/engine").WorkflowContext) {
		await wf.waitForSignal("close", [{ signal: "close", key: "ticket" }]);
		return null;
	},
};

async function fixture(backend: "memory" | "sqlite") {
	if (backend === "memory") {
		const store = new MemoryConversationStore();
		const engine = new InProcessEngine({ terminalParticipants: [documentLifecycle(store)] });
		return {
			store,
			engine,
			async close() {
				await engine.close();
				await store.close();
			},
		};
	}
	const db = await openNodeSqliteDatabase(":memory:");
	const store = await SqliteConversationStore.open(db);
	const engine = await SqliteDurableEngine.open(db, {
		worker: false,
		terminalParticipants: [documentLifecycle(store)],
	});
	return {
		store,
		engine,
		async close() {
			await engine.close();
			await store.close();
			await db.close();
		},
	};
}

describe.each(["memory", "sqlite"] as const)("%s application tables", (backend) => {
	it("commits and rolls back the owner, conversation, transcript and typed row together", async () => {
		const { store, engine, close } = await fixture(backend);
		engine.register({ workflows: [waiting], activities: {} });
		const setup = (abort: boolean) =>
			store.transaction(async (tx) => {
				await engine.startRunInTransaction(tx, { runId: "owner", workflow: waiting.name, input: null });
				const conversation = await createOwnedConversation(engine, tx, {
					ownerRunId: "owner",
					idempotencyKey: "ticket",
				});
				const [entry] = await tx.store.appendEntries(conversation.id, [
					{ kind: "support.opened", data: { title: "Help" } },
				]);
				await tickets.put(tx.store, "one", { conversation: conversation.id, title: "Help" });
				expect(expectPresent(entry).seq).toBe(tx.sequence);
				expect(expectPresent((await tickets.list(tx.store))[0]).sequence).toBe(tx.sequence);
				if (abort) throw new Error("declined");
				return conversation;
			});
		try {
			await expect(setup(true)).rejects.toThrow("declined");
			expect(await engine.getRun("owner")).toBeUndefined();
			expect((await store.listConversations()).items).toEqual([]);
			expect(await tickets.get(store, "one")).toBeUndefined();
			const conversation = await setup(false);
			expect(await store.listOwnedConversations("owner")).toMatchObject({ items: [{ id: conversation.id }] });
			expect(await store.scanEntries({ conversationId: conversation.id }, 20)).toMatchObject({
				items: [{ kind: "support.opened" }],
			});
			expect(await tickets.list(store)).toMatchObject([
				{ key: "one", value: { conversation: conversation.id, title: "Help" } },
			]);
			await expect(
				store.transaction((tx) => createOwnedConversation(engine, tx, { ownerRunId: "unknown" })),
			).rejects.toThrow("Unknown or inactive conversation owner");
			await expect(store.createConversation({ idempotencyKey: "ticket" })).rejects.toThrow("different owner");
		} finally {
			await close();
		}
	});

	it("validates rows, isolates names and deletes and reinserts a key", async () => {
		const { store, close } = await fixture(backend);
		try {
			const other = defineTable("another.tickets", Type.String());
			const row = { conversation: 1, title: "First" };
			await tickets.put(store, "b", row);
			row.title = "Mutated";
			await tickets.put(store, "a", row);
			await other.put(store, "a", "separate");
			expect(await tickets.list(store)).toMatchObject([
				{ key: "a", value: row },
				{ key: "b", value: { conversation: 1, title: "First" } },
			]);
			await expect(tickets.put(store, "b", { conversation: NaN, title: "wrong" })).rejects.toThrow();
			expect(await tickets.delete(store, "b")).toBe(true);
			expect(await tickets.delete(store, "b")).toBe(false);
			expect(await tickets.get(store, "b")).toBeUndefined();
			expect(await tickets.list(store)).toMatchObject([{ key: "a", value: row }]);
			await tickets.put(store, "b", row);
			expect(await tickets.get(store, "b")).toEqual(row);
			expect(await other.get(store, "a")).toBe("separate");
			await tickets.put(store, "b", { ...row, title: "Revised" });
			expect((await tickets.get(store, "b"))?.title).toBe("Revised");
			const incompatible = defineTable(tickets.name, Type.String());
			await expect(incompatible.get(store, "b")).rejects.toThrow(/Invalid row/);
		} finally {
			await close();
		}
	});
});

it("reopens one SQLite backup with the original table keys, conversation IDs, transcript and resumable task", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tome-tables-"));
	const path = join(directory, "app.db");
	const backup = join(directory, "backup.db");
	try {
		const db = await openNodeSqliteDatabase(path);
		const store = await SqliteConversationStore.open(db);
		const engine = await SqliteDurableEngine.open(db, { worker: false });
		engine.register({ workflows: [waiting], activities: {} });
		const id = await store.transaction(async (tx) => {
			await engine.startRunInTransaction(tx, { runId: "supervisor", workflow: waiting.name, input: null });
			const conv = await createOwnedConversation(engine, tx, { ownerRunId: "supervisor" });
			await tx.store.appendEntries(conv.id, [{ kind: "app.note", data: { text: "retained" } }]);
			await tickets.put(tx.store, "T1", { conversation: conv.id, title: "Original" });
			return conv.id;
		});
		await backupNodeSqliteDatabase(db, backup);
		await tickets.delete(store, "T1");
		await engine.close();
		await store.close();
		await db.close();
		const reopened = await openNodeSqliteDatabase(backup);
		const restored = await SqliteConversationStore.open(reopened);
		const worker = await SqliteDurableEngine.open(reopened, { pollIntervalMs: 10 });
		try {
			worker.register({ workflows: [waiting], activities: {} });
			expect(await tickets.get(restored, "T1")).toEqual({ conversation: id, title: "Original" });
			expect(await restored.getConversation(id)).toMatchObject({ id, ownerRunId: "supervisor" });
			expect((await restored.scanEntries({ conversationId: id }, 20)).items.map((entry) => entry.data)).toEqual([
				{ text: "retained" },
			]);
			await worker.sendSignal({ runId: "supervisor", signal: "close", key: "ticket", payload: null });
			expect(await worker.waitForRun("supervisor", AbortSignal.timeout(5000))).toEqual({
				status: "completed",
				value: null,
			});
		} finally {
			await worker.close();
			await restored.close();
			await reopened.close();
		}
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

it("rejects an incompatible store, an empty table name and an empty row key", async () => {
	const store = new MemoryConversationStore();
	try {
		expect(() => defineTable(" ", Type.String())).toThrow("table");
		await expect(tickets.list({})).rejects.toThrow("document storage");
		await expect(tickets.get(store, "")).rejects.toThrow("string key");
	} finally {
		await store.close();
	}
});

it("rolls back an attempted owned conversation in a transaction from another SQLite database", async () => {
	const first = await fixture("sqlite");
	const other = await fixture("sqlite");
	try {
		first.engine.register({ workflows: [waiting], activities: {} });
		await first.engine.startRun({ runId: "elsewhere", workflow: waiting.name, input: null });
		await expect(
			other.store.transaction(async (tx) => {
				await tickets.put(tx.store, "rollback", { conversation: 1, title: "Draft" });
				await createOwnedConversation(first.engine, tx, { ownerRunId: "elsewhere" });
			}),
		).rejects.toThrow("same store transaction");
		expect(await tickets.list(other.store)).toEqual([]);
		expect((await other.store.listConversations()).items).toEqual([]);
	} finally {
		await first.close();
		await other.close();
	}
});

it("rejects table names that cannot round-trip through storage", () => {
	for (const name of ["tab\ud800", "a\0b"]) expect(() => defineTable(name, Type.String())).toThrow(TypeError);
});

it.each(["memory", "sqlite"] as const)(
	"lists %s rows in the same Unicode code point order as the store",
	async (backend) => {
		const { store, close } = await fixture(backend);
		try {
			const labels = defineTable("labels", Type.Integer());
			await labels.put(store, "\u{10000}a", 4);
			await labels.put(store, "\u{10000}", 1);
			await labels.put(store, "\ue000", 2);
			await labels.put(store, "a", 3);
			const expected = ["a", "\ue000", "\u{10000}", "\u{10000}a"];
			expect((await labels.list(store)).map((row) => row.key)).toEqual(expected);
			const rows = await store.documents.scan();
			const custom = {
				documents: {
					scan: async () => rows.toReversed(),
					snapshot: store.documents.snapshot.bind(store.documents),
				},
			};
			expect((await labels.list(custom)).map((row) => row.key)).toEqual(expected);
			const first = await labels.query().page(custom, { limit: 2 });
			expect(first.items.map((row) => row.key)).toEqual(expected.slice(0, 2));
			if (!first.next) throw Error("Missing continuation");
			expect(
				(await labels.query().page(custom, { limit: 2, after: first.next })).items.map((row) => row.key),
			).toEqual(expected.slice(2));
		} finally {
			await close();
		}
	},
);
