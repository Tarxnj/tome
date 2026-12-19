import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { fromPgPool, PostgresDurableEngine } from "@tome/engine-postgres";
import { appendFileSync, readFileSync } from "node:fs";
const { Pool } = createRequire(import.meta.url)("pg");
const prefix = process.env.WITNESS;
assert.ok(prefix && process.env.RUN_RESTART_PROBE === "disposable-cluster" && process.env.PGHOST?.startsWith("/"));
const init = process.argv.at(-1) === "start";
const guarded = process.env.PROBE_DEDUPE === "yes";
const schema = guarded ? "dedupe" : "probe";
const pool = new Pool({ options: `-c search_path=${schema}` });
const sink = guarded ? new DatabaseSync(`${prefix}.sqlite`) : null;
sink?.exec("CREATE TABLE IF NOT EXISTS delivery (request TEXT PRIMARY KEY, result INTEGER)");
const db = fromPgPool(pool, { ownsPool: true });
if (init) await db.exec(`CREATE SCHEMA ${schema}`);
const engine = await PostgresDurableEngine.open(db, { pollIntervalMs: 25, leaseMs: 600, ownsDb: false });
try {
	engine.register({
		workflows: [
			{
				name: "resume",
				async run(wf) {
					const first = await wf.step("checkpoint", "prior", null);
					const next = await wf.step("upload", "retryable", null);
					return [first, next];
				},
			},
		],
		activities: {
			async prior() {
				appendFileSync(prefix, "prior\n");
				return 7;
			},
			async retryable(_input, ctx) {
				const key = JSON.stringify([ctx.runId, ctx.stepKey]);
				if (sink) {
					sink.prepare("INSERT INTO delivery VALUES (?,12) ON CONFLICT(request) DO NOTHING").run(key);
					appendFileSync(prefix, "attempt\n");
					if (init) process.exit(77);
					return sink.prepare("SELECT result FROM delivery WHERE request=?").get(key).result;
				}
				appendFileSync(prefix, "sent\n");
				if (init) process.exit(77);
				return 12;
			},
		},
	});
	if (init) {
		await engine.startRun({ runId: "test", workflow: "resume", input: null });
	}
	const completed = await engine.waitForRun("test", AbortSignal.timeout(12000));
	assert.deepEqual(completed, { status: "completed", value: [7, 12] });
	const events = readFileSync(prefix, "utf8").trim().split("\n");
	if (guarded) {
		const deliveries = sink.prepare("SELECT * FROM delivery").all();
		console.log(JSON.stringify({ completed, events, deliveries }));
		assert.deepEqual(events, ["prior", "attempt", "attempt"]);
		assert.equal(deliveries.length, 1);
		assert.equal(deliveries[0].request, JSON.stringify(["test", "upload"]));
	} else {
		console.log(
			JSON.stringify({
				completed,
				events,
				committedStep: events.filter((s) => s === "prior").length,
				inFlightEffects: events.filter((s) => s === "sent").length,
			}),
		);
		assert.deepEqual(events, ["prior", "sent", "sent"]);
	}
} finally {
	sink?.close();
	await engine.close();
	await db.close();
}
