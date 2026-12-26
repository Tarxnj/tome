import type { DurableEngine, WorkflowDefinition } from "@tome/core/engine";
import { expect, vi } from "vitest";
import { expectCapability } from "./expect-present.ts";

export async function checkWorkflowRevision(open: () => Promise<DurableEngine>): Promise<void> {
	const name = "versioned-job";
	const gate = { signal: "go", key: "k" };
	const write = vi.fn(async () => "A");
	const previous: WorkflowDefinition = {
		name,
		async run(wf) {
			const a = await wf.step("a", "step.a", null);
			const b = await wf.step("b", "step.b", null);
			await wf.waitForSignal("go", [gate]);
			return `${a}-${b}`;
		},
	};
	const next: WorkflowDefinition = {
		name,
		async run(wf, input) {
			const options = {
				previousActivity: input === "mismatch" ? "other" : "step.a",
				get timeoutMs() {
					if (input !== "new") throw new Error("A recorded activity needs no timeout");
					return 0;
				},
			};
			const pending = wf.step("a", "step.a2", null, options);
			options.previousActivity = input === "mismatch" ? "step.a" : "other";
			const a = await pending;
			const version = await expectCapability(wf, "version").version("replace-b", 1, 2);
			const b = version === 1 ? await wf.step("b", "step.b", null) : await wf.step("b2", "step.b2", null);
			await wf.waitForSignal("go", [gate]);
			return `${a}-${b}`;
		},
	};
	async function suspend(engine: DurableEngine, runId: string) {
		await engine.startRun({ runId, workflow: name, input: runId });
		await expect
			.poll(async () => (await expectCapability(engine, "getRunRecord").getRunRecord(runId))?.status, {
				timeout: 5000,
			})
			.toBe("suspended");
	}
	const old = await open();
	try {
		old.register({ workflows: [previous], activities: { "step.a": write, "step.b": async () => "B" } });
		for (const id of ["legacy", "mismatch"]) await suspend(old, id);
		expect(write).toHaveBeenCalledTimes(2);
	} finally {
		await old.close();
	}
	const edit = vi.fn(async () => "A2");
	const current = await open();
	try {
		current.register({
			workflows: [next],
			activities: { "step.a2": edit, "step.b": async () => "B", "step.b2": async () => "B2" },
		});
		await suspend(current, "new");
		for (const runId of ["legacy", "mismatch", "new"]) await current.sendSignal({ runId, ...gate, payload: null });
		const deadline = AbortSignal.timeout(5000);
		expect(await current.waitForRun("legacy", deadline)).toEqual({ status: "completed", value: "A-B" });
		expect(await current.waitForRun("new", deadline)).toEqual({ status: "completed", value: "A2-B2" });
		expect(await current.waitForRun("mismatch", deadline)).toMatchObject({
			status: "failed",
			error: { message: expect.stringContaining("Replay mismatch") },
		});
		expect(edit).toHaveBeenCalledTimes(1);
	} finally {
		await current.close();
	}
}
