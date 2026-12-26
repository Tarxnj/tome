import { InProcessEngine, ReplayTestEngine } from "@tome/agent/engine";
import { BACKGROUND_CONTEXT } from "@tome/spine/context";
import { expect, it, vi } from "vitest";

for (const kind of ["in-process", "replay-test"] as const)
	it(`${kind} removes losing child waits after selecting a winner`, async () => {
		const Engine = kind === "in-process" ? InProcessEngine : ReplayTestEngine;
		const waits = vi.spyOn(Engine.prototype, "waitForRun");
		const engine = new Engine();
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
			const losingWait = waits.mock.calls.find(([id]) => id === "second");
			expect(losingWait?.[1]?.aborted).toBe(true);
			expect(parentSignal.aborted).toBe(false);
			expect(await engine.getRun("second")).toEqual({ status: "running" });
			expect(await engine.cancelRun("parent")).toBe("cancelled");
			expect((await engine.waitForRun("parent")).status).toBe("cancelled");
			expect(parentSignal.aborted).toBe(true);
		} finally {
			waits.mockRestore();
			await engine.close();
		}
	});
