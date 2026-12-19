import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";
import { fromPgPool, PostgresDurableEngine } from "@tome/engine-postgres";
import { waitForAnyChild } from "@tome/agent";

async function selection(name, open) {
	let engine;
	const observed = [];
	const timeout = AbortSignal.timeout(12000);
	const start = (id, flow) => engine.startRun({ workflow: flow, input: id, runId: id });
	const signal = async (runId) => {
		await engine.sendSignal({ signal: "go", key: runId, runId, payload: null });
	};
	const pending = async (id) => {
		while ((await engine.getRunRecord(id))?.status !== "suspended") await delay(10, null, { signal: timeout });
	};
	const setup = async () => {
		engine = await open();
		engine.register({
			activities: {},
			workflows: [
				{
					name: "child",
					async run(wf, id) {
						if (id === "A") await wf.waitForSignal("release", [{ signal: "go", key: id }]);
						return id;
					},
				},
				{
					name: "parent",
					async run(wf, id) {
						const winner = await waitForAnyChild(wf, "select", ["A", "B"]);
						observed.push(winner.runId);
						await wf.waitForSignal("release", [{ signal: "go", key: id }]);
						return winner.runId;
					},
				},
			],
		});
	};
	try {
		await setup();
		await start("A", "child");
		await pending("A");
		await start("B", "child");
		assert.equal((await engine.waitForRun("B", timeout)).value, "B");
		await start("P", "parent");
		await pending("P");
		assert.equal(observed.at(-1), "B");
		await signal("A");
		assert.equal((await engine.waitForRun("A", timeout)).value, "A");
		await engine.close();
		await setup();
		await signal("P");
		const result = await engine.waitForRun("P", timeout);
		console.log({ selection: name, observed, result });
		assert.deepEqual(result, { status: "completed", value: "B" });
		assert.ok(observed.length >= 2 && observed.every((id) => id === "B"));
	} finally {
		await engine?.close();
	}
}
const folder = await mkdtemp(join(tmpdir(), "first-result-"));
try {
	await selection("sqlite", () => openNodeSqliteEngine(join(folder, "db"), { pollIntervalMs: 20 }));
} finally {
	await rm(folder, { recursive: true, force: true });
}
if (process.env.RUN_RESTART_PROBE === "disposable-cluster") {
	const { Pool } = createRequire(import.meta.url)("pg");
	assert.ok(process.env.PGHOST?.startsWith("/"));
	await selection("postgres", async () => {
		const pool = new Pool({ options: "-c search_path=first_result" });
		await pool.query("CREATE SCHEMA IF NOT EXISTS first_result");
		return PostgresDurableEngine.open(fromPgPool(pool, { ownsPool: true }), { pollIntervalMs: 20, ownsDb: true });
	});
}
