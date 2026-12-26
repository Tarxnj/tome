import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModels } from "@tome/ai";
import {
	createDocuments,
	createRuntime,
	defineDocument,
	documentLifecycle,
	SqliteConversationStore,
	watchDocument,
	watchTaskTree,
	type WorkflowDefinition,
} from "@tome/agent";
import { openNodeSqliteStore } from "@tome/agent/store/sqlite/node";
import type { NativeWatchHandle } from "@tome/spine/watch";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { SqliteDurableEngine } from "@tome/engine-sqlite";
import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";
import { Type } from "typebox";

const dir = await mkdtemp(join(tmpdir(), "tome-committed-views-"));
const path = join(dir, "app.sqlite");
const db = await openNodeSqliteDatabase(path);
const store = await SqliteConversationStore.open(db);
const engine = await SqliteDurableEngine.open(db, {
	terminalParticipants: [documentLifecycle(store)],
	pollIntervalMs: 10,
});
const approval: WorkflowDefinition = {
	name: "example.observed-approval",
	async run(wf) {
		await wf.waitForSignal("approval", [{ signal: "approve", key: "request" }]);
		return "approved";
	},
};
const parent: WorkflowDefinition = {
	name: "example.observed-parent",
	supervision: "drain",
	async run(wf) {
		await wf.startChild("approval", { runId: `${wf.runId}:approval`, workflow: approval.name, input: null });
		return "parent body finished";
	},
};
const runtime = createRuntime({
	models: createModels(),
	store,
	engine,
	ownsEngine: true,
	workflows: [parent, approval],
});
const readerStore = await openNodeSqliteStore(path, { mode: "read-only" });
const readerEngine = await openNodeSqliteEngine(path, { mode: "read-only" });
const watches: NativeWatchHandle<unknown>[] = [];
const documents = createDocuments(store);
const Progress = defineDocument({
	name: "example.progress",
	scope: "task",
	schema: Type.Object({ completed: Type.Integer() }),
	initial: () => ({ completed: 0 }),
});

async function until(check: () => boolean): Promise<void> {
	for (let n = 0; n < 1000; n++) {
		if (check()) return;
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
	throw new Error("Committed viewer did not converge");
}

try {
	const work = await runtime.startWorkflow(parent, null, { runId: "observed-parent" });
	const progress = await documents.acquire(Progress, { runId: work.runId });
	const tree = await watchTaskTree(readerEngine, work.runId, { pollIntervalMs: 10 });
	watches.push(tree);
	tree.start(async () => {});
	await until(() => tree.value.value.nodes.some((node) => node.blocked.some((reason) => reason.kind === "signal")));
	assert.equal(tree.value.value.nodes.length, 2);
	const view = await watchDocument(readerStore, progress.identity, { pollIntervalMs: 10 });
	watches.push(view);
	view.start(async () => {});
	await documents.write(progress, { completed: 1 });
	await until(() => JSON.stringify(view.value.value?.value) === JSON.stringify({ completed: 1 }));
	const cursor = view.value.cursor;
	await view.stop();
	await documents.write(progress, { completed: 2 });
	const resumed = await watchDocument(readerStore, progress.identity, { after: cursor, pollIntervalMs: 10 });
	watches.push(resumed);
	resumed.start(async () => {});
	assert.equal(resumed.value.continuity, "continuous");
	assert.deepEqual(resumed.value.value?.value, { completed: 2 });
	await runtime.sendSignal(`${work.runId}:approval`, "approve", "request", null);
	assert.deepEqual(await work.result(), { status: "completed", value: "parent body finished" });
	await until(() => resumed.value.value?.retired === true);
	await until(() => tree.value.value.nodes.every((node) => node.status === "completed"));
	console.log(
		"Independent read-only viewers resumed documents and observed an owned task tree and atomic retirement.",
	);
} finally {
	await Promise.all(watches.map((watch) => watch.stop()));
	await readerEngine.close();
	await readerStore.close();
	await runtime.close();
	await store.close();
	await db.close();
	await rm(dir, { recursive: true, force: true });
}
