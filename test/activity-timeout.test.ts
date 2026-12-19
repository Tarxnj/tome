import { expect, it } from "vitest";
import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";

it("enforces defaultStepTimeoutMs on hanging activities without explicit per-step timeoutMs", async () => {
	const sq = await openNodeSqliteEngine(":memory:", { pollIntervalMs: 10, defaultStepTimeoutMs: 60 });
	try {
		sq.register({
			workflows: [
				{
					name: "hang.wf",
					async run(wf) {
						return wf.step("hang", "hang.act", null);
					},
				},
			],
			activities: {
				"hang.act": async (_input, ctx) => {
					await new Promise<void>((_, reject) => {
						ctx.signal.addEventListener("abort", () => reject(ctx.signal.reason), { once: true });
					});
					return "never";
				},
			},
		});
		await sq.startRun({ runId: "hang-1", workflow: "hang.wf", input: null });
		const out = await sq.waitForRun("hang-1", AbortSignal.timeout(3_000));
		expect(out.status).toBe("failed");
		if (out.status === "failed") expect(out.error.message).toMatch(/timed out/i);
	} finally {
		await sq.close();
	}
});
