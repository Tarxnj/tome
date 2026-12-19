import assert from "node:assert/strict";
import type { WorkflowDefinition } from "@tome/core/engine";
import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";

const child: WorkflowDefinition<null, string> = {
	name: "supervision.child",
	async run(wf) {
		await wf.waitForSignal("release", [{ signal: "release", key: "release" }]);
		return "child finished";
	},
};
const parent: WorkflowDefinition<null, string> = {
	name: "supervision.parent",
	supervision: "drain",
	async run(wf) {
		await wf.startChild("owned", { runId: "owned", workflow: child.name, input: null });
		await wf.startChild("detached", {
			runId: "detached",
			workflow: child.name,
			input: null,
			parentClosePolicy: "abandon",
		});
		return "saved body result";
	},
};

const engine = await openNodeSqliteEngine(":memory:", { concurrency: 1, pollIntervalMs: 10 });
engine.register({ workflows: [parent, child], activities: {} });
try {
	await engine.startRun({ runId: "parent", workflow: parent.name, input: null });
	const deadline = AbortSignal.timeout(2_000);
	while ((await engine.getRunRecord("parent"))?.status !== "completing") {
		deadline.throwIfAborted();
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
	assert.deepEqual(await engine.getRun("parent"), { status: "running" });
	assert.deepEqual((await engine.getRunRecord("parent"))?.candidateOutcome, {
		status: "completed",
		value: "saved body result",
	});
	await engine.sendSignal({ runId: "owned", signal: "release", key: "release", payload: null });
	const result = await engine.waitForRun("parent", deadline);
	assert.deepEqual(result, { status: "completed", value: "saved body result" });
	assert.deepEqual(await engine.getRun("detached"), { status: "running" });
	console.log("Parent completed after owned work drained:", result);
	console.log("Detached child is still running.");
} finally {
	await engine.close();
}
