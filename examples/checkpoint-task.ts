import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineCheckpointTask } from "@tome/core/engine";
import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";

type Progress = { phase: "prepare" } | { phase: "review"; draft: string };
const task = defineCheckpointTask<{ title: string }, Progress, string>({
	name: "review-draft",
	initial: () => ({ phase: "prepare" }),
	phases: {
		async prepare({ input }) {
			console.log("Prepared draft once.");
			return {
				status: "sleeping",
				checkpoint: { phase: "review", draft: input.title.toUpperCase() },
				signals: [{ signal: "decision", key: "editor" }],
			};
		},
		async review({ checkpoint, wake }) {
			if (wake?.kind !== "signal" || wake.value !== "approve") return { status: "failed", error: "Draft rejected" };
			return { status: "completed", result: checkpoint.draft };
		},
	},
});

const runId = "draft-1";
async function run(path: string, action: string) {
	const engine = await openNodeSqliteEngine(path, { hostTimers: false });
	try {
		engine.register({ workflows: [task.workflow], activities: task.activities });
		if (action === "start") {
			await engine.startRun({ runId, workflow: task.name, input: { title: "First draft" } });
			await engine.drive();
			assert.equal((await engine.getRunRecord(runId))?.status, "suspended");
			console.log("Waiting for review.");
		} else {
			await engine.sendSignal({ runId, signal: "decision", key: "editor", payload: "approve" });
			await engine.drive();
			assert.deepEqual(await engine.getRun(runId), { status: "completed", value: "FIRST DRAFT" });
			console.log("Approved the saved draft.");
		}
	} finally {
		await engine.close();
	}
}

const [, , action, path] = process.argv;
if ((action === "start" || action === "approve") && path) {
	await run(path, action);
} else {
	const folder = await mkdtemp(join(tmpdir(), "tome-review-"));
	try {
		const file = join(folder, "review.sqlite");
		const output = ["start", "approve"].map((command) =>
			execFileSync(process.execPath, [fileURLToPath(import.meta.url), command, file], { encoding: "utf8" }),
		);
		assert.equal(output.join(""), "Prepared draft once.\nWaiting for review.\nApproved the saved draft.\n");
		process.stdout.write(output.join(""));
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
}
