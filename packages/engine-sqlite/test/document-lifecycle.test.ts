import { assertPresent } from "../../../test/expect-present.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModels } from "@tome/ai";
import {
	createDocuments,
	createRuntime,
	defineDocument,
	documentLifecycle,
	InProcessEngine,
	MemoryConversationStore,
	SqliteConversationStore,
} from "@tome/agent";
import type { RunTerminalParticipant } from "@tome/core/engine";
import { applySqliteMigrations, openObservedSqliteDatabase } from "@tome/spine/sqlite";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { Type } from "typebox";
import { describe, expect, it } from "vitest";
import { sqliteStoreMigrations } from "../../agent/src/store/sqlite/conversation-schema.ts";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";

const progress = defineDocument({
	name: "progress",
	scope: "task",
	schema: Type.Object({ count: Type.Integer() }),
	initial: () => ({ count: 0 }),
});

for (const backend of ["memory", "sqlite"] as const) {
	describe(`${backend} native document lifecycle`, () => {
		async function setup(participants: readonly RunTerminalParticipant[] = []) {
			const db = backend === "sqlite" ? await openNodeSqliteDatabase(":memory:") : undefined;
			const store = db ? await SqliteConversationStore.open(db) : new MemoryConversationStore();
			const hooks = [documentLifecycle(store), ...participants];
			const engine = db
				? await SqliteDurableEngine.open(db, { terminalParticipants: hooks, pollIntervalMs: 5 })
				: new InProcessEngine({ terminalParticipants: hooks });
			engine.register({
				workflows: [
					{
						name: "wait",
						async run(wf) {
							await wf.waitForSignal("release", [{ signal: "go", key: "go" }]);
							return "finished";
						},
					},
				],
				activities: {},
			});
			return {
				store,
				engine,
				docs: createDocuments(store),
				async close() {
					await engine.close();
					await store.close();
					await db?.close();
				},
			};
		}
		it("retires on real run completion and rejects delayed reacquisition", async () => {
			const { store, engine, docs, close } = await setup();
			try {
				await engine.startRun({ runId: "job", workflow: "wait", input: null });
				const handle = await docs.acquire(progress, { runId: "job" });
				await docs.write(handle, { count: 4 });
				await engine.sendSignal({ runId: "job", signal: "go", key: "go", payload: null });
				expect(await engine.waitForRun("job")).toEqual({ status: "completed", value: "finished" });
				expect(await store.documents.snapshot(handle.identity)).toMatchObject({
					retired: true,
					value: { count: 4 },
				});
				await expect(docs.read(handle)).rejects.toThrow("expired");
				await expect(docs.acquire(progress, { runId: "job" })).rejects.toThrow("owner is not live");
				await expect(docs.write(handle, { count: 99 })).rejects.toThrow();
			} finally {
				await close();
			}
		});
		it("keeps the parent document while supervised children drain", async () => {
			const { store, engine, docs, close } = await setup();
			engine.register({
				workflows: [
					{
						name: "parent",
						supervision: "drain",
						async run(wf) {
							await wf.startChild("child", { runId: "child", workflow: "wait", input: null });
							return "parent body";
						},
					},
				],
				activities: {},
			});
			try {
				await engine.startRun({ runId: "parent", workflow: "parent", input: null });
				const handle = await docs.acquire(progress, { runId: "parent" });
				await expect.poll(async () => (await engine.getRunRecord("parent"))?.status).toBe("completing");
				expect(await docs.read(handle)).toEqual({ count: 0 });
				await engine.sendSignal({ runId: "child", signal: "go", key: "go", payload: null });
				await engine.waitForRun("parent");
				expect(await store.documents.snapshot(handle.identity)).toMatchObject({ retired: true });
			} finally {
				await close();
			}
		});
	});
}

it("rolls back SQLite terminal state and document retirement when another participant rejects", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const store = await SqliteConversationStore.open(db);
	const docs = createDocuments(store);
	let reject = true;
	const engine = await SqliteDurableEngine.open(db, {
		worker: false,
		terminalParticipants: [
			documentLifecycle(store),
			{
				beforeTerminal() {
					if (reject) throw new Error("terminal rejected");
				},
			},
		],
	});
	engine.register({
		workflows: [
			{
				name: "job",
				async run() {
					return null;
				},
			},
		],
		activities: {},
	});
	try {
		await engine.startRun({ runId: "job", workflow: "job", input: null });
		const handle = await docs.acquire(progress, { runId: "job" });
		await expect(engine.cancelRun("job")).rejects.toThrow("terminal rejected");
		expect(await engine.getRun("job")).toEqual({ status: "running" });
		expect(await docs.read(handle)).toEqual({ count: 0 });
		reject = false;
		expect(await engine.cancelRun("job")).toBe("cancelled");
		expect(await engine.getRun("job")).toMatchObject({ status: "cancelled" });
		expect(await store.documents.snapshot(handle.identity)).toMatchObject({ retired: true });
	} finally {
		await engine.close();
		await store.close();
		await db.close();
	}
});

it("does not apply staged memory retirement until every participant prepares", async () => {
	const store = new MemoryConversationStore();
	const docs = createDocuments(store);
	const rejected = Promise.withResolvers<void>();
	let reject = true;
	const engine = new InProcessEngine({
		terminalParticipants: [
			documentLifecycle(store),
			{
				beforeTerminal() {
					if (reject) {
						rejected.resolve();
						throw new Error("terminal rejected");
					}
				},
			},
		],
	});
	engine.register({
		workflows: [
			{
				name: "job",
				async run(wf) {
					await wf.waitForSignal("wait", [{ signal: "go", key: "go" }]);
					return null;
				},
			},
		],
		activities: {},
	});
	try {
		await engine.startRun({ runId: "job", workflow: "job", input: null });
		const handle = await docs.acquire(progress, { runId: "job" });
		await engine.sendSignal({ runId: "job", signal: "go", key: "go", payload: null });
		await rejected.promise;
		expect(await engine.getRun("job")).toEqual({ status: "running" });
		expect(await docs.read(handle)).toEqual({ count: 0 });
		reject = false;
		await engine.waitForRun("job");
		expect(await store.documents.snapshot(handle.identity)).toMatchObject({ retired: true });
	} finally {
		reject = false;
		await engine.close();
	}
});

it("rejects a lifecycle store bound to another SQLite connection even with identical tables", async () => {
	const first = await openNodeSqliteDatabase(":memory:");
	const second = await openNodeSqliteDatabase(":memory:");
	const store = await SqliteConversationStore.open(first);
	const other = await SqliteConversationStore.open(second);
	const engine = await SqliteDurableEngine.open(second, {
		worker: false,
		terminalParticipants: [documentLifecycle(store)],
	});
	engine.register({
		workflows: [
			{
				name: "job",
				async run() {
					return null;
				},
			},
		],
		activities: {},
	});
	try {
		await expect(engine.startRun({ runId: "job", workflow: "job", input: null })).rejects.toThrow(
			"different SQLite database connection",
		);
		expect(await engine.getRun("job")).toBeUndefined();
		expect(await first.all("SELECT * FROM tome_document_task_scopes")).toEqual([]);
		expect(await second.all("SELECT * FROM tome_document_task_scopes")).toEqual([]);
	} finally {
		await engine.close();
		await store.close();
		await other.close();
		await first.close();
		await second.close();
	}
});

it("automatically wires task documents when createRuntime constructs its memory engine", async () => {
	const store = new MemoryConversationStore();
	const docs = createDocuments(store);
	const runtime = createRuntime({
		store,
		models: createModels(),
		workflows: [
			{
				name: "job",
				async run(wf) {
					await wf.waitForSignal("wait", [{ signal: "go", key: "go" }]);
					return null;
				},
			},
		],
	});
	try {
		const workflow = await runtime.startWorkflow("job", null, { runId: "automatic" });
		const handle = await docs.acquire(progress, { runId: workflow.runId });
		await workflow.signal("go", "go", null);
		await workflow.result();
		expect(await store.documents.snapshot(handle.identity)).toMatchObject({ retired: true });
	} finally {
		await runtime.close();
	}
});

it("rejects a stale memory application transaction after task ownership changes", async () => {
	const store = new MemoryConversationStore();
	const docs = createDocuments(store);
	const engine = new InProcessEngine({ terminalParticipants: [documentLifecycle(store)] });
	engine.register({
		workflows: [
			{
				name: "job",
				async run(wf) {
					await wf.waitForSignal("wait", [{ signal: "go", key: "go" }]);
					return null;
				},
			},
		],
		activities: {},
	});
	const entered = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	try {
		await engine.startRun({ runId: "job", workflow: "job", input: null });
		const handle = await docs.acquire(progress, { runId: "job" });
		const transaction = store.transaction(async ({ documents }) => {
			await documents.write(handle, { count: 20 });
			entered.resolve();
			await release.promise;
		});
		const rejected = expect(transaction).rejects.toThrow("lifecycle changed");
		await entered.promise;
		await engine.sendSignal({ runId: "job", signal: "go", key: "go", payload: null });
		await engine.waitForRun("job");
		release.resolve();
		await rejected;
		expect(await store.documents.snapshot(handle.identity)).toMatchObject({ retired: true, value: { count: 0 } });
	} finally {
		release.resolve();
		await engine.close();
	}
});

it("creates a new document incarnation on explicit requeue and preserves retirement after disk reopen", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tome-document-owner-"));
	const path = join(directory, "state.sqlite");
	let db = await openNodeSqliteDatabase(path);
	let store = await SqliteConversationStore.open(db);
	let engine = await SqliteDurableEngine.open(await openObservedSqliteDatabase(db), {
		worker: false,
		terminalParticipants: [documentLifecycle(store)],
	});
	let docs = createDocuments(store);
	try {
		engine.register({
			workflows: [
				{
					name: "job",
					async run() {
						return null;
					},
				},
			],
			activities: {},
		});
		await engine.startRun({ runId: "job", workflow: "job", input: null });
		const first = await docs.acquire(progress, { runId: "job" });
		await engine.cancelRun("job");
		await expect(docs.acquire(progress, { runId: "job" })).rejects.toThrow("owner is not live");
		expect(await engine.requeueFailedRun("job")).toBe(true);
		const second = await docs.acquire(progress, { runId: "job" });
		expect(second.incarnation).toBe(first.incarnation + 1);
		await expect(docs.read(first)).rejects.toThrow("expired");
		await engine.cancelRun("job");
		await engine.close();
		await store.close();
		await db.close();
		db = await openNodeSqliteDatabase(path);
		store = await SqliteConversationStore.open(db);
		engine = await SqliteDurableEngine.open(db, { worker: false, terminalParticipants: [documentLifecycle(store)] });
		docs = createDocuments(store);
		await expect(docs.acquire(progress, { runId: "job" })).rejects.toThrow("owner is not live");
		expect(await store.documents.snapshot(second.identity)).toMatchObject({ incarnation: 2, retired: true });
	} finally {
		await engine.close();
		await store.close();
		await db.close();
		await rm(directory, { recursive: true, force: true });
	}
});

it("upgrades a version-two store additively and preserves document history across reopen", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tome-document-upgrade-"));
	const path = join(directory, "state.sqlite");
	const old = await openNodeSqliteDatabase(path);
	await applySqliteMigrations(
		old,
		sqliteStoreMigrations("legacy_").filter((migration) => migration.version <= 2),
		{ table: "legacy_schema_version" },
	);
	await old.run("INSERT INTO legacy_conversations (id, created_at) VALUES (1, 1)");
	await old.run("INSERT INTO legacy_counters VALUES ('conversation', 1), ('seq', 1)");
	await old.run("INSERT INTO legacy_state VALUES (1, 'existing', 1, 'asOf', '{\"kept\":true}')");
	await old.close();
	let db = await openNodeSqliteDatabase(path);
	let store = await SqliteConversationStore.open(db, { prefix: "legacy_" });
	const note = defineDocument({
		name: "note",
		scope: "session",
		version: 1,
		schema: Type.Object({ text: Type.String() }),
		initial: () => ({ text: "first" }),
	});
	let docs = createDocuments(store);
	try {
		const [conversation] = (await store.listConversations()).items;
		assertPresent(conversation);
		expect(await store.getState(conversation.id, "existing")).toEqual({ kept: true });
		const handle = await docs.create(note, { sessionId: "app" });
		const before = await docs.snapshot(handle);
		await docs.write(handle, { text: "second" });
		await store.close();
		await db.close();
		db = await openNodeSqliteDatabase(path);
		store = await SqliteConversationStore.open(db, { prefix: "legacy_" });
		docs = createDocuments(store);
		const reopened = await docs.open(note, { sessionId: "app" });
		assertPresent(reopened);
		expect(await docs.read(reopened)).toEqual({ text: "second" });
		expect(await docs.readAt(reopened, before.sequence)).toMatchObject({ version: 1, value: { text: "first" } });
		expect(await store.getState(conversation.id, "existing")).toEqual({ kept: true });
	} finally {
		await store.close();
		await db.close();
		await rm(directory, { recursive: true, force: true });
	}
});
