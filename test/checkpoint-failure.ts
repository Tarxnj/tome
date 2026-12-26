import { defineCheckpointTask, type DurableEngine } from "@tome/core/engine";
import { expect } from "vitest";

const decline = defineCheckpointTask<null, { phase: "review" }, string>({
	name: "request-review",
	initial: () => ({ phase: "review" }),
	phases: {
		review: async () => ({ status: "failed", error: "Declined", code: "DECLINED" }),
	},
});

export const reviewTask = {
	workflows: [decline.workflow],
	activities: decline.activities,
};

export async function checkCheckpointFailure(
	engine: DurableEngine,
	fields: "name and code" | "name" = "name and code",
) {
	try {
		engine.register(reviewTask);
		const { runId } = await engine.startRun({ runId: "review", workflow: decline.workflow.name, input: null });
		const result = await engine.waitForRun(runId, AbortSignal.timeout(4000));
		if (result.status !== "failed") throw new Error("The review should fail");
		expect(result.error.name).toBe("CheckpointTaskFailedError");
		expect(result).toEqual({
			status: "failed",
			error: {
				name: "CheckpointTaskFailedError",
				message: "Declined",
				...(fields === "name and code" ? { code: "DECLINED" } : {}),
			},
		});
	} finally {
		await engine.close();
	}
}
