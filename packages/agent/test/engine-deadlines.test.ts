import { describe, expect, it, vi } from "vitest";
import { InProcessEngine } from "../src/engine/in-process-engine.ts";
import { ReplayTestEngine } from "../src/engine/replay-test-engine.ts";

describe.each([
	{ name: "in-process", Engine: InProcessEngine },
	{ name: "replay", Engine: ReplayTestEngine },
])("$name deadlines", ({ Engine }) => {
	it("keeps a 30-day sleep and signal wait parked until the last millisecond", async () => {
		vi.useFakeTimers();
		vi.setSystemTime(0);
		const engine = new Engine();
		try {
			const deadline = 30 * 86400 * 1000;
			engine.register({
				workflows: [
					{
						name: "sleep",
						async run(wf) {
							await wf.sleepUntil("due", deadline);
							return true;
						},
					},
					{
						name: "approval",
						run: (wf) => wf.waitForSignal("due", [{ signal: "approve", key: "a" }], { deadlineMs: deadline }),
					},
				],
				activities: {},
			});
			for (const workflow of ["sleep", "approval"])
				await engine.startRun({ workflow, runId: workflow, input: null });
			await vi.advanceTimersByTimeAsync(10);
			expect(await engine.getRun("sleep")).toEqual({ status: "running" });
			expect(await engine.getRun("approval")).toEqual({ status: "running" });
			await vi.advanceTimersByTimeAsync(deadline - 11);
			expect(await engine.getRun("sleep")).toEqual({ status: "running" });
			expect(await engine.getRun("approval")).toEqual({ status: "running" });
			await vi.advanceTimersByTimeAsync(1);
			expect(await engine.waitForRun("sleep")).toEqual({ status: "completed", value: true });
			expect(await engine.waitForRun("approval")).toEqual({ status: "completed", value: { kind: "timeout" } });
		} finally {
			await engine.close();
			vi.useRealTimers();
		}
	});

	it("refuses delivery at a declared deadline before the host timer fires", async () => {
		let now = 1000;
		const engine = new Engine({ now: () => now });
		try {
			const parked = Promise.withResolvers<void>();
			engine.register({
				workflows: [
					{
						name: "approve",
						async run(wf) {
							const result = wf.waitForSignal("reply", [{ signal: "answer", key: "one" }], { deadlineMs: 2000 });
							parked.resolve();
							return result;
						},
					},
				],
				activities: {},
			});
			await engine.startRun({ workflow: "approve", runId: "one", input: null });
			await parked.promise;
			now = 2000;
			expect(await engine.sendSignal({ runId: "one", signal: "answer", key: "one", payload: true })).toBe("closed");
			expect(await engine.waitForRun("one", AbortSignal.timeout(2000))).toEqual({
				status: "completed",
				value: { kind: "timeout" },
			});
		} finally {
			await engine.close();
		}
	});
});
