import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { NodeSqliteDatabase, openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import type { SqliteDatabase } from "@tome/spine/sqlite";
import { describe, expect, it } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";
import { openNodeSqliteEngine } from "../src/node.ts";

const workflow = {
	name: "identity",
	async run() {
		return "ok";
	},
};
const start = { runId: "same-id", workflow: "identity", input: null };

describe("durable start identity describes the backing database", () => {
	it.each([":memory:", "", "file::memory:?cache=shared", "file:tome-id-test?mode=memory&cache=shared"])(
		"does not advertise cross-process identity for %j through either open API",
		async (path) => {
			const engine = await openNodeSqliteEngine(path, { worker: false });
			try {
				expect(engine.durableStartIds).toBeUndefined();
			} finally {
				await engine.close();
			}
			const db = await openNodeSqliteDatabase(path);
			try {
				expect(db.persistent).toBe(false);
				const generic = await SqliteDurableEngine.open(db, { worker: false });
				try {
					expect(generic.durableStartIds).toBeUndefined();
				} finally {
					await generic.close();
				}
			} finally {
				await db.close();
			}
		},
	);

	it("detects a directly wrapped native memory connection and does not trust unknown adapters", async () => {
		const db = new NodeSqliteDatabase(new DatabaseSync(":memory:"));
		try {
			expect(db.persistent).toBe(false);
			const unknown: SqliteDatabase = {
				exec: db.exec.bind(db),
				run: db.run.bind(db),
				runCounted: db.runCounted.bind(db),
				get: db.get.bind(db),
				all: db.all.bind(db),
				transaction: db.transaction.bind(db),
				close: db.close.bind(db),
			};
			const engine = await SqliteDurableEngine.open(unknown, { worker: false });
			try {
				expect(engine.durableStartIds).toBeUndefined();
			} finally {
				await engine.close();
			}
		} finally {
			await db.close();
		}
	});

	it("keeps persisted IDs readable after close and reopen without migrating their identity", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-persistent-identity-"));
		try {
			const path = join(dir, "engine.sqlite");
			const engine = await openNodeSqliteEngine(path, { worker: false });
			try {
				expect(engine.durableStartIds).toBe(true);
				engine.register({ workflows: [workflow], activities: {} });
				expect(await engine.startRun(start)).toEqual({ runId: start.runId, created: true });
			} finally {
				await engine.close();
			}
			const db = new NodeSqliteDatabase(new DatabaseSync(path));
			try {
				expect(db.persistent).toBe(true);
				const reopened = await SqliteDurableEngine.open(db, { worker: false });
				try {
					expect(reopened.durableStartIds).toBe(true);
					reopened.register({ workflows: [workflow], activities: {} });
					expect(await reopened.startRun(start)).toEqual({ runId: start.runId, created: false });
				} finally {
					await reopened.close();
				}
				const custom: SqliteDatabase = {
					persistent: true,
					exec: db.exec.bind(db),
					run: db.run.bind(db),
					runCounted: db.runCounted.bind(db),
					get: db.get.bind(db),
					all: db.all.bind(db),
					transaction: db.transaction.bind(db),
					close: db.close.bind(db),
				};
				const optedIn = await SqliteDurableEngine.open(custom, { worker: false });
				try {
					expect(optedIn.durableStartIds).toBe(true);
					optedIn.register({ workflows: [workflow], activities: {} });
					expect(await optedIn.startRun(start)).toEqual({ runId: start.runId, created: false });
				} finally {
					await optedIn.close();
				}
			} finally {
				await db.close();
			}
		} finally {
			rmSync(dir, { force: true, recursive: true });
		}
	});
});
