import { assertPresent, expectPresent } from "../../../test/expect-present.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { NodeSqliteDatabase, openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";
import { describe, expect, it, vi } from "vitest";
import {
	ConversationIdle,
	createRuntime,
	MemoryConversationStore,
	SqliteConversationStore,
	type ConversationStore,
} from "../src/index.ts";

async function setup() {
	const db = await openNodeSqliteDatabase(":memory:");
	const store = await SqliteConversationStore.open(db, { ownsDb: true });
	const conversation = await store.createConversation();
	return { db, store, id: conversation.id };
}

async function submissionStore(backend: "memory" | "sqlite") {
	const store =
		backend === "memory"
			? new MemoryConversationStore()
			: await SqliteConversationStore.open(await openNodeSqliteDatabase(":memory:"), { ownsDb: true });
	return { store, id: (await store.createConversation()).id };
}

describe("host conversation transactions", () => {
	it("reads committed transcript and state while a separate writer holds the SQLite file", async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-transcript-"));
		const path = join(dir, "data.sqlite");
		const writer = await SqliteConversationStore.open(await openNodeSqliteDatabase(path), { ownsDb: true });
		const reader = await SqliteConversationStore.open(
			new NodeSqliteDatabase(new DatabaseSync(path, { timeout: 50 })),
			{ ownsDb: true },
		);
		try {
			const { id } = await writer.createConversation();
			const [entry] = await writer.appendEntries(id, [{ kind: "notice" }]);
			await writer.putState(id, "label", "committed");
			await writer.transaction(async ({ store }) => {
				await store.putState(id, "label", "pending");
				await store.appendEntries(id, [{ kind: "notice" }]);
				expect((await reader.scanEntries({ conversationId: id }, 10)).items).toEqual([entry]);
				expect((await reader.scanEntries({ conversationId: id }, 0)).items).toEqual([]);
				assertPresent(entry);
				expect(await reader.getEntry(id, entry.id)).toEqual(entry);
				expect(await reader.latestEntryId(id)).toBe(entry.id);
				expect(await reader.documents.scan({})).toEqual([]);
				expect(await reader.listStateNamespaces(id)).toEqual(["label"]);
				expect(await reader.getState(id, "label")).toBe("committed");
				expect(await reader.readTransaction((view) => view.getState(id, "label"))).toBe("committed");
			});
			expect(await reader.getState(id, "label")).toBe("pending");
			expect((await reader.scanEntries({ conversationId: id }, 10)).items).toHaveLength(2);
		} finally {
			await reader.close();
			await writer.close();
			await rm(dir, { recursive: true, force: true });
		}
	});

	it("publishes a signal write once and gives read transactions only read operations", async () => {
		const { store, id } = await setup();
		try {
			let commits = 0;
			store.subscribeCommits(() => {
				commits++;
			});
			expect(await store.saveSignal("run", "event", "key", {})).toBe("delivered");
			expect(await store.saveSignal("run", "event", "key", {})).toBe("duplicate");
			await store.readTransaction(async (tx) => {
				expect(await tx.getConversation(id)).toBeDefined();
				expect("putState" in tx).toBe(false);
				expect("transaction" in tx).toBe(false);
			});
			expect(commits).toBe(1);
		} finally {
			await store.close();
		}
	});

	it("shares a commit snapshot across state, entries and host tables; revokes escaped handles", async () => {
		const { db, store, id } = await setup();
		try {
			await db.exec("CREATE TABLE host_notes (id TEXT PRIMARY KEY, text TEXT)");
			let escaped: ConversationStore | undefined;
			let commits = 0;
			const unsubscribe = store.subscribeCommits(() => {
				commits++;
			});
			const first = await store.transaction(async ({ store: tx, sql }) => {
				escaped = tx;
				const [entry] = await tx.appendEntries(id, [{ kind: "notice", data: "first" }]);
				await tx.putState(id, "notes", { text: "first snapshot" });
				await tx.putState(id, "notes", { text: "final snapshot" });
				await sql.run("INSERT INTO host_notes VALUES (?, ?)", "first", "saved");
				expect(commits).toBe(0);
				return expectPresent(entry);
			});
			expect(commits).toBe(1);
			await store.putState(id, "notes", { text: "later" });
			expect(await store.getState(id, "notes", { atEntryId: first.id })).toEqual({ text: "final snapshot" });
			const fork = await store.forkConversation(id, first.id);
			expect(await store.getState(fork.id, "notes")).toEqual({ text: "final snapshot" });
			expect(await db.get("SELECT text FROM host_notes")).toEqual({ text: "saved" });
			await expect(expectPresent(escaped).getState(id, "notes")).rejects.toThrow("no longer active");
			unsubscribe();
		} finally {
			await store.close();
		}
	});

	it("rolls back host state, entries, admission and counters and never notifies on rollback", async () => {
		const { db, store, id } = await setup();
		try {
			await db.exec("CREATE TABLE host_notes (text TEXT)");
			let commits = 0;
			store.subscribeCommits(() => {
				commits++;
			});
			await expect(
				store.transaction(async ({ store: tx, sql }) => {
					await tx.putState(id, "notes", { text: "discard" });
					await tx.admitSubmission(
						id,
						{ type: "write", requestId: "rolled-back", entry: { kind: "notice" } },
						{ now: 1, runIdFactory: () => "unused" },
					);
					await sql.run("INSERT INTO host_notes VALUES ('discard')");
					throw new Error("rollback");
				}),
			).rejects.toThrow("rollback");
			expect(commits).toBe(0);
			expect(await store.getState(id, "notes")).toBeUndefined();
			expect((await store.scanEntries({ conversationId: id }, 10)).items).toEqual([]);
			expect(await db.all("SELECT * FROM host_notes")).toEqual([]);
			const [entry] = await store.appendEntries(id, [{ kind: "notice" }]);
			expect(expectPresent(entry).id).toBe(1);
		} finally {
			await store.close();
		}
	});

	it.each(["memory", "sqlite"] as const)(
		"%s deduplicates state+admission and serializes concurrent application increments",
		async (backend) => {
			const { store, id } = await submissionStore(backend);
			try {
				const update = async (tx: Pick<ConversationStore, "updateState">) => {
					await tx.updateState<number>(id, "count", (n) => (n ?? 0) + 1);
				};
				const options = { now: 1, runIdFactory: () => "unused" };
				const submit = (key: string) =>
					store.admitSubmissionWithState(
						id,
						{ type: "write", requestId: key, entry: { kind: "notice" } },
						options,
						update,
					);
				const [a, b] = await Promise.all([submit("same"), submit("same")]);
				expect(a.submission.id).toBe(b.submission.id);
				await Promise.all(Array.from({ length: 10 }, (_, n) => submit(`unique-${n}`)));
				expect(await store.getState(id, "count")).toBe(11);
				expect((await store.scanEntries({ conversationId: id }, 100)).items).toHaveLength(11);
			} finally {
				await store.close();
			}
		},
	);

	it("uses one coherent read snapshot and isolates observer errors", async () => {
		const { store, id } = await setup();
		try {
			store.subscribeCommits(() => {
				throw new Error("observer failed");
			});
			await store.transaction(async ({ store: tx }) => {
				await tx.appendEntries(id, [{ kind: "notice" }]);
				await tx.putState(id, "count", 1);
			});
			expect(
				await store.readTransaction(async (tx) => ({
					entries: (await tx.scanEntries({ conversationId: id }, 10)).items.length,
					count: await tx.getState(id, "count"),
				})),
			).toEqual({ entries: 1, count: 1 });
		} finally {
			await store.close();
		}
	});

	it("holds a coherent read snapshot while a concurrent writer waits", async () => {
		const { store, id } = await setup();
		try {
			await store.putState(id, "count", 0);
			let writing: Promise<void> | undefined;
			const snapshot = await store.readTransaction(async (tx) => {
				const before = await tx.getState(id, "count");
				writing = store.transaction(async ({ store: writer }) => {
					await writer.appendEntries(id, [{ kind: "notice" }]);
					await writer.putState(id, "count", 1);
				});
				const entries = await tx.scanEntries({ conversationId: id }, 10);
				const after = await tx.getState(id, "count");
				return { before, after, count: entries.items.length };
			});
			expect(snapshot).toEqual({ before: 0, after: 0, count: 0 });
			await writing;
			expect(await store.getState(id, "count")).toBe(1);
			expect((await store.scanEntries({ conversationId: id }, 10)).items).toHaveLength(1);
		} finally {
			await store.close();
		}
	});

	it.each(["memory", "sqlite"] as const)(
		"%s publishes and starts work only after host state commits; rejects idle atomically",
		async (backend) => {
			const { store, id } = await submissionStore(backend);
			const faux = fauxProvider();
			const models = createModels();
			models.setProvider(faux.provider);
			faux.setResponses([fauxAssistantMessage("accepted")]);
			const runtime = createRuntime({ store, models, ownsStore: true });
			try {
				const conversation = expectPresent(await runtime.openConversation(id));
				const model = faux.getModel();
				await conversation.configure({ model: { provider: model.provider, modelId: model.id } });
				let events = 0;
				runtime.subscribe(() => {
					events++;
				});
				let escaped: Pick<ConversationStore, "putState"> | undefined;
				await expect(
					conversation.submitWithState({ type: "input", content: "work", requestId: "accepted" }, async (tx) => {
						escaped = tx;
						await tx.putState(id, "count", 99);
						throw new Error("discard");
					}),
				).rejects.toThrow("discard");
				expect(events).toBe(0);
				expect(await store.getState(id, "count")).toBeUndefined();
				await expect(expectPresent(escaped).putState(id, "count", 100)).rejects.toThrow("no longer active");
				await expect(
					conversation.submitWithState({ type: "input", content: "only busy", whenIdle: "reject" }, async (tx) => {
						await tx.putState(id, "count", 1);
					}),
				).rejects.toBeInstanceOf(ConversationIdle);
				expect(events).toBe(0);
				expect(await store.getState(id, "count")).toBeUndefined();

				const { promise: inside, resolve: entered } = Promise.withResolvers<void>();
				const { promise: gate, resolve: release } = Promise.withResolvers<void>();
				const pending = conversation.submitWithState(
					{ type: "input", content: "work", requestId: "accepted" },
					async (tx) => {
						expect(Object.keys(tx).sort()).toEqual(["getState", "putState", "updateState"]);
						await tx.putState(id, "count", 2);
						entered();
						await gate;
						expect(events).toBe(0);
					},
				);
				await inside;
				expect(events).toBe(0);
				release();
				await (await pending).wait();
				expect(events).toBeGreaterThan(0);
				expect(await store.getState(id, "count")).toBe(2);
				await conversation.submitWithState({ type: "input", content: "work", requestId: "accepted" }, async () => {
					throw new Error("duplicate callback");
				});
			} finally {
				await runtime.close();
			}
		},
	);
});

it("closes an owned database on invalid setup and leaves a borrowed database usable", async () => {
	for (const ownsDb of [true, false]) {
		const db = await openNodeSqliteDatabase(":memory:");
		const close = vi.spyOn(db, "close");
		try {
			await expect(SqliteConversationStore.open(db, { prefix: "not valid", ownsDb })).rejects.toThrow(
				/schema prefix/,
			);
			expect(close).toHaveBeenCalledTimes(ownsDb ? 1 : 0);
			if (!ownsDb) expect(await db.get("SELECT 1 AS ok")).toMatchObject({ ok: 1 });
		} finally {
			close.mockRestore();
			await db.close();
		}
	}
});

it("preserves setup and cleanup errors when an owned database also fails to close", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const secondary = new Error("close failed");
	const close = vi.spyOn(db, "close").mockRejectedValueOnce(secondary);
	try {
		await expect(SqliteConversationStore.open(db, { readOnly: true, ownsDb: true })).rejects.toMatchObject({
			cause: expect.any(Error),
			errors: [expect.objectContaining({ message: expect.stringMatching(/observation|writer|schema/i) }), secondary],
		});
	} finally {
		close.mockRestore();
		await db.close();
	}
});

it("releases a factory connection once after a failed migration", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-setup-"));
	const path = join(dir, "data.sqlite");
	try {
		const db = await openNodeSqliteDatabase(path);
		try {
			await db.exec("CREATE TABLE tome_schema_version (unrelated INTEGER)");
		} finally {
			await db.close();
		}
		const close = vi.spyOn(NodeSqliteDatabase.prototype, "close");
		try {
			for (const ownsDb of [true, false]) {
				close.mockClear();
				const forwarded = { prefix: "tome_", ownsDb };
				await expect(openNodeSqliteStore(path, forwarded)).rejects.toThrow(/column/);
				expect(close).toHaveBeenCalledTimes(1);
			}
		} finally {
			close.mockRestore();
		}
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

it("closes a path-owned connection even if a caller forwards borrowed database settings", async () => {
	const close = vi.spyOn(NodeSqliteDatabase.prototype, "close");
	const forwarded = { prefix: "single_", ownsDb: false };
	try {
		const store = await openNodeSqliteStore(":memory:", forwarded);
		await store.createConversation();
		await store.close();
		expect(close).toHaveBeenCalledOnce();
	} finally {
		close.mockRestore();
	}
});
