import assert from "node:assert/strict";
import { createModels } from "@tome/ai";
import {
	createDocuments,
	createRuntime,
	defineDocument,
	MemoryConversationStore,
	type WorkflowDefinition,
} from "@tome/agent";
import { Type } from "typebox";

const store = new MemoryConversationStore();
const approvedJob: WorkflowDefinition<null, { approved: boolean }> = {
	name: "approved-job",
	async run(wf) {
		await wf.waitForSignal("approval", [{ signal: "approve", key: "request" }]);
		return { approved: true };
	},
};
const runtime = createRuntime({ store, models: createModels(), workflows: [approvedJob] });
const documents = createDocuments(store);
const Note = defineDocument({
	name: "note",
	scope: "conversation",
	schema: Type.Object({ text: Type.String() }),
	initial: () => ({ text: "" }),
});
const Progress = defineDocument({
	name: "progress",
	scope: "task",
	schema: Type.Object({ completed: Type.Integer() }),
	initial: () => ({ completed: 0 }),
});

try {
	const conversation = await runtime.createConversation();
	const entry = await store.transaction(async ({ store: tx, documents }) => {
		const note = await documents.acquire(Note, { conversationId: conversation.id });
		await documents.write(note, { text: "Awaiting approval." });
		const [entry] = await tx.appendEntries(conversation.id, [{ kind: "notice", data: "accepted" }]);
		assert.ok(entry);
		return entry;
	});
	const note = await documents.open(Note, { conversationId: conversation.id });
	assert.ok(note);
	assert.deepEqual((await documents.readAt(note, entry.seq))?.value, { text: "Awaiting approval." });
	const job = await runtime.startWorkflow(approvedJob, null, { runId: "approved-job-1" });
	const progress = await documents.acquire(Progress, { runId: job.runId });
	await documents.write(progress, { completed: 1 });
	await job.signal("approve", "request", null);
	assert.deepEqual(await job.result(), { status: "completed", value: { approved: true } });
	assert.equal((await store.documents.snapshot(progress.identity))?.retired, true);
	console.log("Committed note history and retired task documents verified.");
} finally {
	await runtime.close();
	await store.close();
}
