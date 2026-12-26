import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fromPgPool, PostgresDurableEngine } from "@tome/engine-postgres";

assert.ok(process.env.RUN_RESTART_PROBE === "disposable-cluster" && process.env.PGHOST?.startsWith("/"));
const { Pool } = createRequire(import.meta.url)("pg");
const pool = new Pool({ options: "-c search_path=idle", allowExitOnIdle: true });
const db = fromPgPool(pool, { ownsPool: true });
await db.exec("CREATE SCHEMA idle");
const worker = await PostgresDurableEngine.open(db, { notifyChannel: false, pollIntervalMs: 500 });
const client = await PostgresDurableEngine.open(db, { worker: false, notifyChannel: false });
try {
	const run = { runId: "late", workflow: "deliver", input: null };
	const definitions = { workflows: [{ name: run.workflow, run: async () => "received" }], activities: {} };
	client.register(definitions);
	worker.register(definitions);
	await worker.drive();
	await client.startRun(run);
	// No foreground handles should be needed to keep an outstanding wait alive.
	assert.deepEqual(await worker.waitForRun(run.runId, AbortSignal.timeout(5000)), {
		status: "completed",
		value: "received",
	});
} finally {
	await worker.close();
	await client.close();
	await db.close();
}
