import { BACKGROUND_CONTEXT } from "@tome/spine/context";
import { expect, it } from "vitest";
import { watchTaskGraph } from "@tome/agent";
import { PostgresDurableEngine } from "../src/index.ts";
import { withDatabase } from "./database-fixture.ts";

it("observes a second worker's waiting tasks, then drops settled work", async () => {
	await withDatabase(async (db) => {
		const writer = await PostgresDurableEngine.open(db, { pollIntervalMs: 10 });
		const reader = await PostgresDurableEngine.open(db, { worker: false });
		try {
			writer.register({
				workflows: [
					{
						name: "wait",
						async run(wf) {
							await wf.waitForSignal("ready", [{ signal: "ready", key: "yes" }]);
							return "done";
						},
					},
				],
				activities: {},
			});
			const graph = await watchTaskGraph(reader, { pollIntervalMs: 10 });
			graph.start(async () => {});
			try {
				expect(graph.value.value.nodes).toEqual([]);
				await writer.startRun({
					runId: "waiting",
					workflow: "wait",
					input: { conversationId: 1, secret: "hidden" },
				});
				await expect.poll(() => graph.value.value.nodes[0]?.blocked[0]?.kind).toBe("signal");
				const snapshot = await reader.taskGraphSource().read(BACKGROUND_CONTEXT);
				expect(JSON.stringify(snapshot.value)).not.toContain("hidden");
				expect(snapshot.value.nodes[0]?.conversationId).toBe(1);
				expect(graph.value.value.conversations).toEqual([]);
				expect(JSON.stringify(graph.value.value)).not.toContain("hidden");
				await writer.sendSignal({ runId: "waiting", signal: "ready", key: "yes", payload: null });
				await expect.poll(() => graph.value.value.nodes).toEqual([]);
			} finally {
				await graph.stop();
			}
		} finally {
			await reader.close();
			await writer.close();
		}
	});
});
