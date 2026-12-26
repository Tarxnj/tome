import type { DurableEngine } from "@tome/core/engine";
import { expect } from "vitest";

const first = { signal: "delivery", key: "a" };
const second = { signal: "delivery", key: "b" };
const exhausted = "All signal keys for this wait were already consumed";

export async function checkSignalConsumption(engine: DurableEngine, registered: () => Promise<boolean>): Promise<void> {
	const gate = Promise.withResolvers<void>();
	engine.register({
		workflows: [
			{
				name: "review",
				async run(wf, mode) {
					if (mode === "interleaved") {
						return Promise.all([
							wf.waitForSignal("early", [first]),
							wf.step("hold", "hold", null).then(() => wf.waitForSignal("late", [first])),
						]);
					}
					if (mode === "race" || mode === "cancel" || mode === "all") {
						const waits = [wf.waitForSignal("left", [first]), wf.waitForSignal("right", [first])];
						if (mode === "all") return Promise.all(waits);
						return Promise.race(waits);
					}
					const initial = await wf.waitForSignal("first", [first]);
					if (mode === "deadline") return wf.waitForSignal("later", [first], { deadlineMs: 0 });
					if (mode === "mixed") {
						const later = await wf.waitForSignal("later", [first, second]);
						return [initial, later];
					}
					return wf.waitForSignal("later", [first]);
				},
			},
		],
		activities: {
			hold: async () => {
				await gate.promise;
				return null;
			},
		},
	});
	const settle = (runId: string) => engine.waitForRun(runId, AbortSignal.timeout(3000));
	const send = (runId: string, key = first) => engine.sendSignal({ runId, ...key, payload: key.key });
	const wake = (key: typeof first) => ({ kind: "signal", ...key, value: key.key });
	await engine.startRun({ runId: "interleaved", workflow: "review", input: "interleaved" });
	try {
		await expect.poll(registered, { timeout: 3000 }).toBe(true);
		expect(await send("interleaved")).toBe("delivered");
	} finally {
		gate.resolve();
	}
	for (const runId of ["deadline", "mixed", "race", "cancel", "single", "all"]) {
		await engine.startRun({ runId, workflow: "review", input: runId });
		await expect.poll(() => engine.getRunRecord?.(runId), { timeout: 3000 }).toMatchObject({ status: "suspended" });
		if (runId === "cancel") {
			await engine.cancelRun(runId);
			expect(await settle(runId)).toMatchObject({ status: "cancelled" });
			expect(await send(runId)).toBe("closed");
			continue;
		}
		expect(await send(runId)).toBe("delivered");
		if (runId === "mixed") {
			await expect
				.poll(() => engine.getRunRecord?.(runId), { timeout: 3000 })
				.toMatchObject({ status: "suspended", waitingSignals: expect.arrayContaining([second]) });
			expect(await send(runId, second)).toBe("delivered");
			expect(await settle(runId)).toEqual({ status: "completed", value: [wake(first), wake(second)] });
		} else if (runId === "deadline") {
			expect(await settle(runId)).toEqual({ status: "completed", value: { kind: "timeout" } });
		} else if (runId === "race") {
			expect(await settle(runId)).toEqual({ status: "completed", value: wake(first) });
		} else {
			await expect
				.poll(() => engine.getRun(runId), { timeout: 3000 })
				.toMatchObject({ status: "failed", error: { name: "RangeError", message: exhausted } });
			expect(await send(runId)).toBe("closed");
		}
	}

	await expect
		.poll(() => engine.getRun("interleaved"), { timeout: 3000 })
		.toMatchObject({ status: "failed", error: { name: "RangeError", message: exhausted } });
}
