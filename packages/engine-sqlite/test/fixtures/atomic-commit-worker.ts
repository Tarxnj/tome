import { expectCapability, expectPresent } from "../../../../test/expect-present.ts";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { SqliteDurableEngine } from "../../src/sqlite-engine.ts";
import { crashWorker } from "../../../../test/fixtures/worker-crash.ts";

const [, , dbPath, mode] = process.argv;
if (!dbPath || !mode) {
	console.error("Usage: atomic-commit-worker.ts <dbPath> <kill-after-commit|kill-before-commit>");
	process.exit(2);
}

const db = await openNodeSqliteDatabase(dbPath);
await db.exec("CREATE TABLE IF NOT EXISTS app_counters (id TEXT PRIMARY KEY, value INTEGER NOT NULL) STRICT");
await db.run("INSERT OR IGNORE INTO app_counters (id, value) VALUES ('hits', 0)");

const engine = await SqliteDurableEngine.open(db, {
	workerId: "sigkill-atomic-worker",
	leaseMs: 500,
	pollIntervalMs: 10,
	ownsDb: true,
});

engine.register({
	workflows: [
		{
			name: "atomic-counter",
			async run(wf) {
				return wf.step("increment", "counter.inc", null);
			},
		},
	],
	activities: {
		"counter.inc": async (_input, ctx) => {
			const result = await expectCapability(ctx, "commit").commit(async (tx) => {
				if (tx.kind !== "sqlite") throw new Error("Expected SQLite transaction");
				await tx.sql.run("UPDATE app_counters SET value = value + 1 WHERE id = 'hits'");
				const row = await tx.sql.get<{ value: number }>("SELECT value FROM app_counters WHERE id = 'hits'");
				if (mode === "kill-before-commit") {
					crashWorker();
				}
				return { count: expectPresent(row).value };
			});
			if (mode === "kill-after-commit") {
				crashWorker();
			}
			return result;
		},
	},
});

await engine.startRun({ runId: "atomic-1", workflow: "atomic-counter", input: null });
await new Promise(() => {});
