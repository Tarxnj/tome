import { InProcessEngine, ReplayTestEngine } from "@tome/agent";
import { describe, expect, it } from "vitest";
import { openNodeSqliteEngine } from "../src/node.ts";

describe.each([
	{ name: "in-process", open: () => new InProcessEngine() },
	{ name: "replay", open: () => new ReplayTestEngine() },
	{ name: "SQLite", open: () => openNodeSqliteEngine(":memory:") },
])("$name activity limits", ({ open }) => {
	it.each(["timeoutMs", "heartbeatTimeoutMs"] as const)("honors a 30-day %s", async (limit) => {
		const engine = await open();
		try {
			engine.register({
				workflows: [{ name: "job", run: (wf) => wf.step("work", "work", null, { [limit]: 30 * 86_400_000 }) }],
				activities: {
					work: async () => {
						await new Promise((resolve) => setTimeout(resolve, 20));
						return "finished";
					},
				},
			});
			await engine.startRun({ workflow: "job", runId: "one", input: null });
			expect(await engine.waitForRun("one", AbortSignal.timeout(2000))).toEqual({
				status: "completed",
				value: "finished",
			});
		} finally {
			await engine.close();
		}
	});
});
