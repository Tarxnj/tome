import { describe, expect, it, vi } from "vitest";
import { InProcessEngine } from "../src/engine/in-process-engine.ts";
import { ReplayTestEngine } from "../src/engine/replay-test-engine.ts";

describe.each([
	{ name: "in-process", Engine: InProcessEngine },
	{ name: "replay", Engine: ReplayTestEngine },
])("$name deadlines", ({ Engine }) => {
	it.each(["empty", "reused", "overlapping"])(
		"rejects an impossible %s wait instead of parking forever",
		async (scenario) => {
			const engine = new Engine();
			const listening = Promise.withResolvers<void>();
			const key = { signal: "answer", key: "once" };
			try {
				engine.register({
					workflows: [
						{
							name: "followUp",
							async run(wf) {
								if (scenario === "empty") return wf.waitForSignal("empty", []);
								const first = wf.waitForSignal("first", [key]);
								listening.resolve();
								if (scenario === "overlapping") {
									const [, second] = await Promise.all([first, wf.waitForSignal("other", [key])]);
									return second;
								}
								await first;
								return wf.waitForSignal("again", [key]);
							},
						},
					],
					activities: {},
				});
				await engine.startRun({ workflow: "followUp", runId: "ask", input: null });
				if (scenario !== "empty") {
					await listening.promise;
					expect(await engine.sendSignal({ runId: "ask", ...key, payload: true })).toBe("delivered");
				}
				expect(await engine.waitForRun("ask", AbortSignal.timeout(1000))).toMatchObject({
					status: "failed",
					error: {
						message: expect.stringContaining(scenario === "empty" ? "requires a signal" : "already consumed"),
					},
				});
			} finally {
				await engine.close();
			}
		},
	);

	it("keeps timeout and fresh alternatives usable with a spent key", async () => {
		const engine = new Engine();
		const first = { signal: "answer", key: "once" };
		const next = { ...first, key: "twice" };
		try {
			engine.register({
				workflows: [
					{
						name: "choice",
						async run(wf) {
							await wf.waitForSignal("first", [first]);
							const expired = await wf.waitForSignal("poll", [first], { deadlineMs: 0 });
							const other = await wf.waitForSignal("another", [first, next]);
							return [expired.kind, other.kind === "signal" ? other.value : null];
						},
					},
				],
				activities: {},
			});
			await engine.startRun({ workflow: "choice", runId: "ask", input: null });
			await engine.sendSignal({ runId: "ask", ...first, payload: "old" });
			await engine.sendSignal({ runId: "ask", ...next, payload: "new" });
			expect(await engine.waitForRun("ask", AbortSignal.timeout(1000))).toEqual({
				status: "completed",
				value: ["timeout", "new"],
			});
		} finally {
			await engine.close();
		}
	});
	it.each([
		["signal", 1],
		["sleep", 1],
		["signal", 2],
		["sleep", 2],
	] as const)("observes cancellation on %s clock read %i", async (operation, read) => {
		vi.useFakeTimers();
		vi.setSystemTime(0);
		let untilCancel = 0;
		const engine = new Engine({
			now() {
				if (untilCancel > 0 && --untilCancel === 0) {
					void engine.cancelRun("request", "left the room");
				}
				return Date.now();
			},
		});
		try {
			engine.register({
				activities: {},
				workflows: [
					{
						name: "park",
						async run(wf) {
							untilCancel = read;
							if (operation === "signal")
								await wf.waitForSignal("answer", [{ signal: "answer", key: "a" }], { deadlineMs: 60000 });
							else await wf.sleepUntil("delay", 60000);
							return true;
						},
					},
				],
			});
			await engine.startRun({ workflow: "park", runId: "request", input: null });
			await vi.advanceTimersByTimeAsync(1);
			expect(await engine.getRun("request")).toEqual({ status: "cancelled", reason: "left the room" });
			expect(vi.getTimerCount()).toBe(0);
		} finally {
			await vi.advanceTimersByTimeAsync(60000);
			await engine.close();
			vi.useRealTimers();
		}
	});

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
