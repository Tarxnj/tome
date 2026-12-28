import { expectPresent } from "../../../test/expect-present.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ApplicationTransactionScope, RunTerminalParticipant } from "@tome/core/engine";
import { openObservedSqliteDatabase } from "@tome/spine/sqlite";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { Type } from "typebox";
import { describe, expect, it } from "vitest";
import { createDocuments, defineDocument, documentLifecycle } from "../../agent/src/documents/index.ts";
import { SqliteConversationStore } from "../../agent/src/store/sqlite/conversation-store.ts";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";

const hostDocument = defineDocument({
	name: "host-counter",
	scope: "session",
	schema: Type.Object({ value: Type.Number() }),
	initial: () => ({ value: 0 }),
});
const taskDocument = defineDocument({
	name: "task-counter",
	scope: "task",
	schema: Type.Object({ value: Type.Number() }),
	initial: () => ({ value: 0 }),
});

async function setup(options: { worker?: boolean; failStart?: boolean } = {}) {
	const db = await openNodeSqliteDatabase(":memory:");
	const store = await SqliteConversationStore.open(db);
	await db.exec("CREATE TABLE host_notes (value TEXT); CREATE TABLE start_hooks (run_id TEXT)");
	const participant: RunTerminalParticipant = {
		async beforeStart(transition, scope) {
			if (scope.kind !== "sqlite") throw new Error("Expected SQLite");
			await scope.sql.run("INSERT INTO start_hooks VALUES (?)", transition.runId);
			if (options.failStart) throw new Error("start hook rejected");
		},
		beforeTerminal() {},
	};
	const engine = await SqliteDurableEngine.open(db, {
		worker: options.worker ?? false,
		pollIntervalMs: 10,
		terminalParticipants: [documentLifecycle(store), participant],
	});
	const effects: string[] = [];
	engine.register({
		workflows: [
			{
				name: "custom.atomic",
				async run(wf) {
					return wf.step("effect", "effect", null);
				},
			},
		],
		activities: {
			async effect() {
				effects.push((await db.get<{ value: string }>("SELECT value FROM host_notes"))?.value ?? "missing");
				return "done";
			},
		},
	});
	const conversation = await store.createConversation({});
	return {
		db,
		store,
		engine,
		effects,
		conversationId: conversation.id,
		async close() {
			await engine.close();
			await store.close();
			await db.close();
		},
	};
}

describe("SQLite transaction-bound workflow admission", () => {
	it("commits host SQL, conversation state, host documents and task documents with one new run", async () => {
		const fixture = await setup();
		const { store, engine, db, conversationId } = fixture;
		try {
			await store.transaction(async (tx) => {
				await tx.store.putState(conversationId, "host", { accepted: true });
				await tx.sql.run("INSERT INTO host_notes VALUES ('committed')");
				const host = await tx.documents.acquire(hostDocument, { sessionId: "app" });
				await tx.documents.write(host, { value: 7 });
				expect(
					await engine.startRunInTransaction(tx, { runId: "atomic", workflow: "custom.atomic", input: null }),
				).toEqual({ runId: "atomic", created: true });
				const task = await tx.documents.acquire(taskDocument, { runId: "atomic" });
				await tx.documents.write(task, { value: 9 });
			});
			expect(await engine.getRun("atomic")).toEqual({ status: "running" });
			expect(await store.getState(conversationId, "host")).toEqual({ accepted: true });
			expect(await db.all("SELECT * FROM host_notes")).toEqual([{ value: "committed" }]);
			const documents = createDocuments(store);
			expect(await documents.read(expectPresent(await documents.open(hostDocument, { sessionId: "app" })))).toEqual({
				value: 7,
			});
			expect(await documents.read(expectPresent(await documents.open(taskDocument, { runId: "atomic" })))).toEqual({
				value: 9,
			});
			expect(await db.all("SELECT * FROM start_hooks")).toEqual([{ run_id: "atomic" }]);
		} finally {
			await fixture.close();
		}
	});

	it("rolls back every mixed write and never dispatches a rolled-back run", async () => {
		const fixture = await setup({ worker: true });
		const { store, engine, db, effects, conversationId } = fixture;
		try {
			await expect(
				store.transaction(async (tx) => {
					await tx.sql.run("INSERT INTO host_notes VALUES ('discarded')");
					await tx.store.putState(conversationId, "host", true);
					await tx.documents.acquire(hostDocument, { sessionId: "discarded" });
					await engine.startRunInTransaction(tx, { runId: "rollback", workflow: "custom.atomic", input: null });
					await tx.documents.acquire(taskDocument, { runId: "rollback" });
					await new Promise((resolve) => setTimeout(resolve, 30));
					expect(effects).toEqual([]);
					throw new Error("abort mixed writes");
				}),
			).rejects.toThrow("abort mixed writes");
			expect(await engine.getRun("rollback")).toBeUndefined();
			expect(await store.getState(conversationId, "host")).toBeUndefined();
			expect(await db.all("SELECT * FROM host_notes")).toEqual([]);
			expect(await db.all("SELECT * FROM start_hooks")).toEqual([]);
			expect(await store.documents.scan()).toEqual([]);
			expect(effects).toEqual([]);
			await store.transaction(async (tx) => {
				await tx.sql.run("INSERT INTO host_notes VALUES ('committed')");
				expect(
					await engine.startRunInTransaction(tx, { runId: "rollback", workflow: "custom.atomic", input: null }),
				).toEqual({ runId: "rollback", created: true });
				expect(effects).toEqual([]);
			});
			expect(await engine.waitForRun("rollback")).toEqual({ status: "completed", value: "done" });
			expect(effects).toEqual(["committed"]);
		} finally {
			await fixture.close();
		}
	});

	it("deduplicates a new ID within one transaction and an existing ID without repeating lifecycle writes", async () => {
		const fixture = await setup();
		const { store, engine, db } = fixture;
		try {
			await store.transaction(async (tx) => {
				const options = { runId: "same", workflow: "custom.atomic", input: null };
				expect((await engine.startRunInTransaction(tx, options)).created).toBe(true);
				expect((await engine.startRunInTransaction(tx, options)).created).toBe(false);
			});
			expect((await engine.startRun({ runId: "same", workflow: "custom.atomic", input: null })).created).toBe(false);
			expect(await db.all("SELECT * FROM start_hooks")).toEqual([{ run_id: "same" }]);
		} finally {
			await fixture.close();
		}
	});

	it.each(["standalone", "owned"])("rolls back a caught %s admission hook failure", async (mode) => {
		const fixture = await setup({ failStart: true });
		try {
			await expect(
				fixture.store.transaction(async (tx) => {
					await tx.sql.run("INSERT INTO host_notes VALUES ('discarded')");
					const request = { runId: "failed", workflow: "custom.atomic", input: null };
					await expect(
						mode === "owned"
							? fixture.engine.startRunForOwnerInTransaction(tx.scope, "owner", request)
							: fixture.engine.startRunInTransaction(tx, request),
					).rejects.toThrow("start hook rejected");
				}),
			).rejects.toThrow("start hook rejected");
			expect(await fixture.engine.getRun("failed")).toBeUndefined();
			expect(await fixture.db.all("SELECT * FROM host_notes")).toEqual([]);
			expect(await fixture.db.all("SELECT * FROM start_hooks")).toEqual([]);
		} finally {
			await fixture.close();
		}
	});

	it("rejects foreign databases, copied tokens and escaped transaction scopes", async () => {
		const fixture = await setup();
		const other = await setup();
		let escaped: { readonly scope: ApplicationTransactionScope } | undefined;
		try {
			await expect(
				fixture.store.transaction(async (tx) => {
					await tx.sql.run("INSERT INTO host_notes VALUES ('discarded')");
					await other.engine.startRunInTransaction(tx, {
						runId: "foreign",
						workflow: "custom.atomic",
						input: null,
					});
				}),
			).rejects.toThrow("same SQLite database");
			expect(await fixture.db.all("SELECT * FROM host_notes")).toEqual([]);
			expect(await other.engine.getRun("foreign")).toBeUndefined();
			await fixture.store.transaction(async (tx) => {
				escaped = tx;
				await expect(
					fixture.engine.startRunInTransaction(
						{ scope: { ...tx.scope } },
						{ runId: "copy", workflow: "custom.atomic", input: null },
					),
				).rejects.toThrow("Unrecognized");
			});
			await expect(
				fixture.engine.startRunInTransaction(expectPresent(escaped), {
					runId: "stale",
					workflow: "custom.atomic",
					input: null,
				}),
			).rejects.toThrow("no longer active");
			expect(await fixture.engine.getRun("stale")).toBeUndefined();
		} finally {
			await fixture.close();
			await other.close();
		}
	});

	it("uses only the selected engine prefix when engines share one database", async () => {
		const fixture = await setup();
		const second = await SqliteDurableEngine.open(fixture.db, { prefix: "second_engine_", worker: false });
		second.register({
			workflows: [
				{
					name: "custom.atomic",
					async run() {
						return null;
					},
				},
			],
			activities: {},
		});
		try {
			await fixture.store.transaction(async (tx) => {
				await second.startRunInTransaction(tx, { runId: "routed", workflow: "custom.atomic", input: null });
			});
			expect(await fixture.engine.getRun("routed")).toBeUndefined();
			expect(await second.getRun("routed")).toEqual({ status: "running" });
			await fixture.store.transaction(async (tx) => {
				expect(
					(
						await fixture.engine.startRunInTransaction(tx, {
							runId: "routed",
							workflow: "custom.atomic",
							input: null,
						})
					).created,
				).toBe(true);
			});
		} finally {
			await second.close();
			await fixture.close();
		}
	});

	it("accepts separate observation wrappers only when they own the same underlying connection", async () => {
		const db = await openNodeSqliteDatabase(":memory:");
		const storeDatabase = await openObservedSqliteDatabase(db, { prefix: "store_observation_" });
		const engineDatabase = await openObservedSqliteDatabase(db, { prefix: "engine_observation_" });
		const store = await SqliteConversationStore.open(storeDatabase);
		const engine = await SqliteDurableEngine.open(engineDatabase, { worker: false });
		engine.register({
			workflows: [
				{
					name: "wrapped",
					async run() {
						return null;
					},
				},
			],
			activities: {},
		});
		try {
			expect(storeDatabase).not.toBe(engineDatabase);
			await store.transaction(async (tx) => {
				expect(
					await engine.startRunInTransaction(tx, { runId: "wrapped", workflow: "wrapped", input: null }),
				).toEqual({
					runId: "wrapped",
					created: true,
				});
			});
			expect(await engine.getRun("wrapped")).toEqual({ status: "running" });
		} finally {
			await engine.close();
			await store.close();
			await db.close();
		}
	});

	it("rejects a second connection even when both connections open the same file", async () => {
		const directory = await mkdtemp(join(tmpdir(), "tome-atomic-admission-"));
		const path = join(directory, "state.sqlite");
		const storeDatabase = await openNodeSqliteDatabase(path);
		const engineDatabase = await openNodeSqliteDatabase(path);
		const store = await SqliteConversationStore.open(storeDatabase);
		const engine = await SqliteDurableEngine.open(engineDatabase, { worker: false });
		engine.register({
			workflows: [
				{
					name: "separate",
					async run() {
						return null;
					},
				},
			],
			activities: {},
		});
		const conversation = await store.createConversation({});
		try {
			await expect(
				store.transaction(async (tx) => {
					await tx.store.putState(conversation.id, "discarded", true);
					await engine.startRunInTransaction(tx, { runId: "separate", workflow: "separate", input: null });
				}),
			).rejects.toThrow("same SQLite database");
			expect(await store.getState(conversation.id, "discarded")).toBeUndefined();
			expect(await engine.getRun("separate")).toBeUndefined();
		} finally {
			await engine.close();
			await store.close();
			await storeDatabase.close();
			await engineDatabase.close();
			await rm(directory, { recursive: true, force: true });
		}
	});
});

it("admits races over a shared transaction once, including the start hook", async () => {
	const fixture = await setup();
	const { store, engine, db } = fixture;
	const job = { runId: "raced", workflow: "custom.atomic", input: null };
	try {
		const results = await store.transaction((tx) =>
			Promise.all([engine.startRunInTransaction(tx, job), engine.startRunInTransaction(tx, job)]),
		);
		expect(results.map((result) => result.created).sort()).toEqual([false, true]);
		expect(await db.all("SELECT * FROM start_hooks")).toEqual([{ run_id: "raced" }]);
	} finally {
		await fixture.close();
	}
});
