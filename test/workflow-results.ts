import type { DurableEngine } from "@tome/core/engine";
import { expect } from "vitest";

export const outcomes = ["workflow", "retry", "replay"] as const;

export async function checkInvalidOutput(
	test: (typeof outcomes)[number],
	create: (definitions: Parameters<DurableEngine["register"]>[0]) => DurableEngine | Promise<DurableEngine>,
	replay?: (runId: string) => Promise<void>,
) {
	let calls = 0;
	const definitions: Parameters<DurableEngine["register"]>[0] = {
		workflows: [
			{
				name: "invalid-output",
				async run(wf) {
					if (test === "workflow") return { result: Number.NaN };
					if (test === "retry")
						return wf.step("work", "measure", null, { retry: { maxAttempts: 2, initialDelayMs: 5 } });
					try {
						await wf.step("work", "measure", null, { retry: { maxAttempts: 1 } });
						return "unexpected success";
					} catch (error) {
						if (!(error instanceof Error) || !error.message.includes("finite")) throw error;
						await wf.sleepUntil("resume", (await wf.now("now")) + 40);
						return "handled";
					}
				},
			},
		],
		activities: { measure: async () => (++calls === 1 ? Number.NaN : 42) },
	};
	const engine = await create(definitions);
	try {
		engine.register(definitions);
		const { runId } = await engine.startRun({ runId: "output", workflow: "invalid-output", input: null });
		const result = await engine.waitForRun(runId, AbortSignal.timeout(3000));
		if (test === "workflow") {
			expect(result).toMatchObject({ status: "failed", error: { message: expect.stringContaining("finite") } });
		} else {
			expect(result).toEqual({ status: "completed", value: test === "retry" ? 42 : "handled" });
			if (test === "replay" && replay) {
				await replay(runId);
				expect(await engine.waitForRun(runId, AbortSignal.timeout(3000))).toEqual(result);
			}
			expect(calls).toBe(test === "retry" ? 2 : 1);
		}
	} finally {
		await engine.close();
	}
}
