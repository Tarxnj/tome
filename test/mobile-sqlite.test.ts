import { checkQueuedBindings } from "./sqlite-bindings.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ConversationId, createRuntime, defineExtension, defineTool, SqliteConversationStore } from "@tome/agent";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { SqliteDurableEngine } from "@tome/engine-sqlite";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { openExpoSqliteDatabase, type ExpoSqliteConnection } from "@tome/kit/sqlite/expo";
import type { SqliteExecutor } from "@tome/kit/sqlite";

function connection(path = ":memory:"): ExpoSqliteConnection {
	const db = new DatabaseSync(path);
	return {
		databasePath: path,
		isInTransactionAsync: async () => db.isTransaction,
		async closeAsync() {
			db.close();
		},
		async execAsync(sql) {
			db.exec(sql);
		},
		async runAsync(sql, args) {
			return { changes: Number(db.prepare(sql).run(...args).changes) };
		},
		async getFirstAsync(sql, args) {
			return db.prepare(sql).get(...args) ?? null;
		},
		async getAllAsync(sql, args) {
			return db.prepare(sql).all(...args);
		},
	};
}
function open(path?: string) {
	return openExpoSqliteDatabase(connection(path));
}

it("closes the dedicated connection when startup cannot configure SQLite", async () => {
	const raw = connection();
	const reason = new Error("Storage unavailable");
	await expect(
		openExpoSqliteDatabase({
			...raw,
			async execAsync() {
				throw reason;
			},
		}),
	).rejects.toBe(reason);
	await expect(raw.execAsync("SELECT 1")).rejects.toThrow(/not open|closed/i);
});

it("round-trips selected bytes, nulls, and safe integers without losing precision", async () => {
	const db = await open();
	try {
		await db.exec("CREATE TABLE t (k INTEGER PRIMARY KEY, value BLOB)");
		expect(await db.get("SELECT * FROM t WHERE k=?", 1)).toBeUndefined();
		const bytes = new Uint8Array([1, 2, 3, 4]);
		expect(await db.runCounted("INSERT INTO t VALUES (?,?)", 4n, bytes.subarray(1, 3))).toBe(1);
		await db.run("INSERT INTO t VALUES (?,?)", 8, null);
		expect(await db.all("SELECT * FROM t ORDER BY k")).toEqual([
			{ k: 4, value: new Uint8Array([2, 3]) },
			{ k: 8, value: null },
		]);
		await expect(db.get("SELECT ?", 2n ** 60n)).rejects.toThrow(/precision/);
	} finally {
		await db.close();
	}
});

it("rolls back failed commits before the next queued operation", async () => {
	const db = await open();
	try {
		await db.exec(
			"CREATE TABLE owner(id INTEGER PRIMARY KEY); CREATE TABLE child(parent INTEGER REFERENCES owner(id) DEFERRABLE INITIALLY DEFERRED)",
		);
		await expect(db.transaction((tx) => tx.run("INSERT INTO child VALUES(9)"))).rejects.toThrow(/foreign key/i);
		expect(await db.all("SELECT * FROM child")).toEqual([]);
		await db.transaction((tx) => tx.run("INSERT INTO owner VALUES(9)"));
	} finally {
		await db.close();
	}
});

it("does not autocommit queued statements after SQLite aborts an Expo transaction", async () => {
	const db = await open();
	try {
		await db.exec("CREATE TABLE items(id INTEGER PRIMARY KEY); INSERT INTO items VALUES(1)");
		await expect(
			db.transaction(async (tx) => {
				await Promise.allSettled([
					tx.run("INSERT OR ROLLBACK INTO items VALUES(1)"),
					tx.run("INSERT INTO items VALUES(2)"),
				]);
			}),
		).rejects.toThrow();
		expect(await db.all("SELECT * FROM items")).toEqual([{ id: 1 }]);
		await db.transaction(async (tx) => {
			await expect(tx.run("INSERT INTO items VALUES(1)")).rejects.toThrow(/unique/i);
			await tx.run("INSERT INTO items VALUES(3)");
		});
		expect(await db.all("SELECT * FROM items ORDER BY id")).toEqual([{ id: 1 }, { id: 3 }]);
	} finally {
		await db.close();
	}
});

it("rejects reads queued behind a failed rollback until the Expo connection is closed", async () => {
	const raw = connection();
	const issue = new Error("Disk offline");
	const db = await openExpoSqliteDatabase({
		...raw,
		async execAsync(sql) {
			if (sql === "ROLLBACK") throw issue;
			return raw.execAsync(sql);
		},
	});
	try {
		await db.exec("CREATE TABLE items(id INTEGER PRIMARY KEY)");
		const reason = new Error("Stop");
		const save = db.transaction(async (tx) => {
			await tx.run("INSERT INTO items VALUES(1)");
			throw reason;
		});
		const read = db.all("SELECT * FROM items");
		await expect(save).rejects.toMatchObject({ errors: [reason, issue] });
		await expect(read).rejects.toThrow(/rollback|closed/i);
	} finally {
		await db.close();
	}
});

it("fails closed on a caught statement error if the Expo adapter cannot check the transaction", async () => {
	const raw = connection();
	delete raw.isInTransactionAsync;
	const db = await openExpoSqliteDatabase(raw);
	try {
		await db.exec("CREATE TABLE items(id INTEGER PRIMARY KEY); INSERT INTO items VALUES(1)");
		await expect(
			db.transaction(async (tx) => {
				await expect(tx.run("INSERT INTO items VALUES(1)")).rejects.toThrow(/unique/i);
				await tx.run("INSERT INTO items VALUES(2)");
			}),
		).rejects.toThrow();
		expect(await db.all("SELECT * FROM items")).toEqual([{ id: 1 }]);
	} finally {
		await db.close();
	}
});

it("isolates an awaiting transaction, rolls back, and expires its handle", async () => {
	const db = await open();
	await db.exec("CREATE TABLE t (k INTEGER)");
	const ready = Promise.withResolvers<void>();
	const resume = Promise.withResolvers<void>();
	let expired: SqliteExecutor | undefined;
	const write = db.transaction(async (tx) => {
		expired = tx;
		await tx.run("INSERT INTO t VALUES (1)");
		ready.resolve();
		await resume.promise;
		expect(await tx.all("SELECT * FROM t")).toEqual([{ k: 1 }]);
		throw new Error("undo");
	});
	await ready.promise;
	const outside = db.run("INSERT INTO t VALUES (2)");
	resume.resolve();
	await expect(write).rejects.toThrow("undo");
	await outside;
	if (!expired) throw new Error("No transaction");
	await expect(expired.get("SELECT 1")).rejects.toThrow(/expired/);
	expect(await db.readTransaction((tx) => tx.all("SELECT * FROM t"))).toEqual([{ k: 2 }]);
	await expect(db.readTransaction((tx) => tx.run("DELETE FROM t"))).rejects.toThrow();
	await db.transaction((tx) => tx.run("INSERT INTO t VALUES (3)"));
	expect(await db.all("SELECT * FROM t")).toEqual([{ k: 2 }, { k: 3 }]);
	await Promise.all([db.close(), db.close()]);
	await expect(db.exec("SELECT 1")).rejects.toThrow(/closed/);
});

it("reopens a parked conversation on a fresh connection and delivers its signal once", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-mobile-"));
	const wakes: unknown[] = [];
	const wait = defineTool({
		name: "wait",
		description: "Wait for a decision",
		parameters: Type.Object({}),
		replay: "safe",
		async execute(_, api) {
			if (!api.wake) return { kind: "sleep", signals: [{ signal: "decision", key: "1" }] };
			wakes.push(api.wake);
			return { output: [{ type: "text", text: "Received" }] };
		},
	});
	async function start(response: ReturnType<typeof fauxAssistantMessage>) {
		const provider = fauxProvider();
		provider.setResponses([response]);
		const models = createModels();
		models.setProvider(provider.provider);
		const model = provider.getModel();
		const db = await open(join(dir, "agent.db"));
		const store = await SqliteConversationStore.open(db, { ownsDb: false });
		const engine = await SqliteDurableEngine.open(db, { ownsDb: false, pollIntervalMs: 15 });
		const runtime = createRuntime({
			store,
			engine,
			models,
			extensions: [defineExtension({ name: "mobile", tools: [wait] })],
			ownsEngine: true,
			ownsStore: true,
		});
		return {
			runtime,
			engine,
			model: { provider: model.provider, modelId: model.id },
			async close() {
				await runtime.close();
				await db.close();
			},
		};
	}
	try {
		const first = await start(fauxAssistantMessage([fauxToolCall("wait", {})], { stopReason: "toolUse" }));
		let id: ConversationId;
		let runId: string;
		try {
			const parked = Promise.withResolvers<string>();
			first.runtime.subscribe((event) => {
				if (event.type === "tool_parked") parked.resolve(event.runId);
			});
			const conversation = await first.runtime.createConversation({ agent: { model: first.model } });
			id = conversation.id;
			await conversation.submit({ type: "input", content: "Wait for approval." });
			runId = await parked.promise;
			// The tool event precedes the database commit that makes the run resumable.
			await expect
				.poll(async () => (await first.engine.getRunRecord(runId))?.status, { timeout: 10_000 })
				.toBe("suspended");
		} finally {
			await first.close();
		}
		const second = await start(fauxAssistantMessage("Approved."));
		try {
			const conversation = await second.runtime.openConversation(id);
			if (!conversation) throw new Error("Conversation missing after restart");
			await second.runtime.sendSignal(runId, "decision", "1", { approved: true });
			await conversation.waitForIdle();
			expect(wakes).toHaveLength(1);
			expect((await second.engine.getRunRecord(runId))?.status).toBe("completed");
		} finally {
			await second.close();
		}
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

it("keeps the mobile connection read-only after a snapshot", async () => {
	const db = await open();
	try {
		await db.exec("CREATE TABLE notes(k INTEGER); PRAGMA query_only=ON");
		expect(await db.readTransaction((tx) => tx.get("SELECT COUNT(*) AS n FROM notes"))).toEqual({ n: 0 });
		await expect(db.run("INSERT INTO notes VALUES (1)")).rejects.toThrow(/readonly/);
	} finally {
		await db.close();
	}
});

it("captures queued byte bindings before the caller reuses a view", async () => {
	await checkQueuedBindings(await open());
});
