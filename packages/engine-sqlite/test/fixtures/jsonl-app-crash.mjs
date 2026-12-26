import assert from "node:assert/strict";
import { openNodeJsonlDatabase } from "@tome/spine/sqlite/jsonl/node";
import { SqliteConversationStore } from "@tome/agent/store";
import { SqliteDurableEngine } from "@tome/engine-sqlite";
const [mode, path] = process.argv.slice(2);
const db = await openNodeJsonlDatabase(path);
const store = await SqliteConversationStore.open(db);
const engine = await SqliteDurableEngine.open(db, { worker: mode === "recover", pollIntervalMs: 10 });
engine.register({
	workflows: [
		{ name: "approval", run: (ctx) => ctx.waitForSignal("approval", [{ signal: "approve", key: "accepted" }]) },
	],
	activities: {},
});
if (mode === "produce") {
	const conversation = await store.createConversation();
	await store.admitSubmission(
		conversation.id,
		{ type: "input", content: "first" },
		{ now: 1, runIdFactory: () => "first" },
	);
	await store.admitSubmission(
		conversation.id,
		{ type: "input", content: "followup", whenBusy: "followUp" },
		{ now: 2, runIdFactory: () => "unused" },
	);
	const next = await store.settleRun(conversation.id, {
		runId: "first",
		settlement: { status: "done" },
		afterFailedRun: "drain",
		now: 3,
		idempotencyKey: "settle",
	});
	assert.ok(next.nextRun);
	assert.equal((await engine.startRun({ runId: "approval", workflow: "approval", input: null })).created, true);
	assert.equal(
		await engine.sendSignal({ runId: "approval", signal: "approve", key: "accepted", payload: { approved: true } }),
		"delivered",
	);
	await store.saveSignal(next.nextRun.runId, "store-approve", "accepted", { approved: true });
	process.stdout.write("ACCEPTED\n");
	setInterval(() => {}, 1000);
} else {
	const pending = await store.listPendingRunDispatches();
	assert.equal(pending.length, 1);
	assert.equal(
		await engine.sendSignal({ runId: "approval", signal: "approve", key: "accepted", payload: {} }),
		"duplicate",
	);
	assert.equal((await engine.startRun({ runId: "approval", workflow: "approval", input: null })).created, false);
	assert.deepEqual(await engine.waitForRun("approval", AbortSignal.timeout(5000)), {
		status: "completed",
		value: { kind: "signal", signal: "approve", key: "accepted", value: { approved: true } },
	});
	assert.deepEqual(await store.consumeSignal(pending[0].runId, [{ signal: "store-approve", key: "accepted" }]), {
		kind: "signal",
		signal: "store-approve",
		key: "accepted",
		value: { approved: true },
	});
	const active = await store.getActiveRun(pending[0].conversationId);
	assert.equal(active.runId, pending[0].runId);
	await store.acknowledgeRunDispatch(pending[0].conversationId, pending[0].runId);
	await engine.close();
	await store.close();
	await db.close();
	process.stdout.write(
		`${JSON.stringify({
			recovered: true,
			pendingDispatch: pending[0],
			acceptedEngineSignal: true,
			acceptedStoreSignal: true,
			idempotentStart: true,
		})}\n`,
	);
}
