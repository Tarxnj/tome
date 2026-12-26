import assert from "node:assert/strict";
import {
	createDocuments,
	defineDocument,
	defineWorkflow,
	documentLifecycle,
	SqliteConversationStore,
} from "@tome/agent";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { SqliteDurableEngine } from "@tome/engine-sqlite";
import { Type } from "typebox";

const Review = defineDocument({
	name: "release.review",
	scope: "session",
	keyed: true,
	schema: Type.Object({ approved: Type.Boolean() }),
	initial: () => ({ approved: false }),
});

const approval = defineWorkflow<string, string>({
	name: "review.approve",
	async run(wf, key) {
		await wf.step("ready", "review.ready", null);
		await wf.waitForSignal("decision", [{ signal: "approve", key }]);
		await wf.step("record", "review.record", key);
		return key;
	},
});

const release = defineWorkflow<string, string>({
	name: "release.prepare",
	supervision: "drain",
	async run(wf, key) {
		await wf.startChild("approval", { runId: `approval-${key}`, workflow: approval.name, input: key });
		return key;
	},
});

const db = await openNodeSqliteDatabase(":memory:");
const store = await SqliteConversationStore.open(db);
const engine = await SqliteDurableEngine.open(db, { terminalParticipants: [documentLifecycle(store)] });
try {
	const ready = Promise.withResolvers<void>();
	const documents = createDocuments(store);
	engine.register({
		workflows: [release, approval],
		activities: {
			"review.ready": async () => {
				ready.resolve();
				return null;
			},
			"review.record": async (key: string) => {
				const doc = await documents.acquire(Review, { sessionId: "releases", key });
				await documents.write(doc, { approved: true });
				return null;
			},
		},
	});

	const key = "v1";
	const runId = `release-${key}`;
	const review = await store.transaction(async (tx) => {
		const doc = await tx.documents.acquire(Review, { sessionId: "releases", key });
		await engine.startRunInTransaction(tx, { runId, workflow: release.name, input: key });
		return doc;
	});
	await ready.promise;
	await engine.sendSignal({ runId: `approval-${key}`, signal: "approve", key, payload: null });
	assert.deepEqual(await engine.waitForRun(runId), { status: "completed", value: key });
	assert.deepEqual(await documents.read(review), { approved: true });
	console.log("Release v1 completed after its approval was recorded.");
} finally {
	await engine.close();
	await store.close();
	await db.close();
}
