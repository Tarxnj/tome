import { getEventListeners } from "node:events";
import { InProcessEngine, ReplayTestEngine } from "@tome/agent/engine";
import { BACKGROUND_CONTEXT } from "@tome/core/context";
import { expect, it } from "vitest";

for (const kind of ["in-process", "replay-test"] as const)
	it(`${kind} removes losing child waits after selecting a winner`, async () => {
		const engine = kind === "in-process" ? new InProcessEngine() : new ReplayTestEngine();
		let parentSignal: AbortSignal | undefined;
		engine.register({
			workflows: [
				{
					name: "parent",
					async run(wf) {
						parentSignal = wf.signal;
						for (const runId of ["first", "second"])
							await wf.startChild(runId, { runId, workflow: "child", input: null });
						await wf.waitForAnyChild?.("select", ["first", "second"]);
						await wf.waitForSignal("parent", [{ signal: "parent", key: "parent" }]);
						return null;
					},
				},
				{
					name: "child",
					async run(wf) {
						await wf.waitForSignal("release", [{ signal: "release", key: "release" }]);
						return null;
					},
				},
			],
			activities: {},
		});
		const source = engine.taskTreeSource("parent");
		const blocked = async () =>
			(await source.read(BACKGROUND_CONTEXT)).value.nodes.find((node) => node.runId === "parent")?.blocked ?? [];
		try {
			await engine.startRun({ runId: "parent", workflow: "parent", input: null });
			await expect
				.poll(async () => (await blocked()).some((reason) => reason.kind === "children"), { timeout: 500 })
				.toBe(true);
			await engine.sendSignal({ runId: "first", signal: "release", key: "release", payload: null });
			await expect.poll(async () => (await blocked()).some((reason) => reason.kind === "signal")).toBe(true);
			expect((await blocked()).some((reason) => reason.kind === "children")).toBe(false);
			if (parentSignal === undefined) throw new Error("Missing parent signal");
			expect(getEventListeners(parentSignal, "abort")).toHaveLength(1);
			expect(await engine.getRun("second")).toEqual({ status: "running" });
		} finally {
			await engine.close();
		}
	});
