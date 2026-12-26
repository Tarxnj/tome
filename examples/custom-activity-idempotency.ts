import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RuntimeClosedError } from "@tome/agent";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";

const directory = await mkdtemp(join(tmpdir(), "tome-activity-idempotency-"));
// This separate durable database stands in for an external service and application intent records.
const external = await openNodeSqliteDatabase(join(directory, "external.sqlite"));
const engine = await openNodeSqliteEngine(join(directory, "engine.sqlite"), { pollIntervalMs: 10 });
await external.exec("CREATE TABLE operations (key TEXT PRIMARY KEY, effects INTEGER NOT NULL, result TEXT)");
let reservations = 0;
let deliveries = 0;

engine.register({
	workflows: [
		{
			name: "checkout",
			async run(wf) {
				const reservation = await wf.step("reserve", "reserve", null, {
					retry: { maxAttempts: 2, initialDelayMs: 1 },
				});
				const delivery = await wf.step("deliver", "deliver", null);
				return { reservation, delivery };
			},
		},
	],
	activities: {
		reserve: async (_input, activity) => {
			reservations++;
			const key = JSON.stringify([activity.runId, activity.stepKey]);
			const created = await external.runCounted("INSERT OR IGNORE INTO operations VALUES (?, 1, 'reserved')", key);
			if (created) throw new Error("Simulated response loss after the external effect committed");
			const receipt = await external.get<{ result: string }>("SELECT result FROM operations WHERE key = ?", key);
			assert.ok(receipt);
			return { status: "completed", receipt: receipt.result, idempotencyKey: key };
		},
		deliver: async (_input, activity) => {
			deliveries++;
			const key = JSON.stringify([activity.runId, activity.stepKey]);
			const created = await external.runCounted("INSERT OR IGNORE INTO operations VALUES (?, 0, NULL)", key);
			if (!created)
				return {
					status: "interrupted",
					idempotencyKey: key,
					reason: "The prior external outcome needs operator reconciliation",
				};
			await external.run("UPDATE operations SET effects = 1 WHERE key = ?", key);
			// Simulate a host interruption before the application can record an acknowledgement.
			throw new RuntimeClosedError();
		},
	},
});

try {
	await engine.startRun({ runId: "checkout:order-1", workflow: "checkout", input: null });
	const outcome = await engine.waitForRun("checkout:order-1", AbortSignal.timeout(5_000));
	assert.equal(outcome.status, "completed");
	if (outcome.status === "completed") {
		assert.deepEqual(outcome.value, {
			reservation: { status: "completed", receipt: "reserved", idempotencyKey: '["checkout:order-1","reserve"]' },
			delivery: {
				status: "interrupted",
				idempotencyKey: '["checkout:order-1","deliver"]',
				reason: "The prior external outcome needs operator reconciliation",
			},
		});
	}
	assert.equal(reservations, 2);
	assert.equal(deliveries, 2);
	assert.deepEqual(
		(await external.all<{ effects: number }>("SELECT effects FROM operations ORDER BY key")).map(
			(row) => row.effects,
		),
		[1, 1],
	);
	console.log(
		"Two reservation attempts reused one external receipt; the unacknowledged delivery returned an interrupted application result.",
	);
} finally {
	await engine.close();
	await external.close();
	await rm(directory, { recursive: true, force: true });
}
