import { expect, it, vi } from "vitest";
import { createMemoryRun } from "../src/engine/memory-admission.ts";
import { MemoryRunQueue } from "../src/engine/memory-run-queue.ts";
import { assertNoWaitCycle, cancelMemoryRun, settleMemoryRun, type MemoryRun } from "../src/engine/memory-runs.ts";

const completed = { status: "completed", value: "ok" } as const;
function job(runId: string) {
	return createMemoryRun({ runId, workflow: "task", input: null }, { name: "task", run: async () => null });
}
function settlement(run: MemoryRun) {
	return {
		runs: new Map([[run.runId, run]]),
		participants: [],
		closed: () => false,
		publish: vi.fn(run.done.resolve),
		onError: vi.fn(),
		changed: vi.fn(),
		cancel: vi.fn(async () => {}),
	};
}

it("publishes once when a completion races the next dispatch and a late result", async () => {
	const run = job("task");
	const host = settlement(run);
	const execute = vi.fn(async () => {});
	const queue = new MemoryRunQueue<MemoryRun>({
		related: () => false,
		execute,
		changed: host.changed,
		cancel: async () => {},
	});
	queue.enqueue(run);
	const first = settleMemoryRun(run, completed, host);
	const second = settleMemoryRun(run, { status: "cancelled" }, host);
	await Promise.all([first, second]);
	await settleMemoryRun(run, { status: "cancelled" }, host);
	expect(await run.done.promise).toEqual(completed);
	expect(host.publish).toHaveBeenCalledExactlyOnceWith(completed);
	expect(execute).not.toHaveBeenCalled();
});

it("rejects the terminal wait if the last commit fails during shutdown", async () => {
	const run = job("task");
	const failure = new Error("terminal storage unavailable");
	const host = {
		...settlement(run),
		closed: () => true,
		participants: [
			{
				beforeTerminal() {
					throw failure;
				},
			},
		],
	};
	await settleMemoryRun(run, completed, host);
	await expect(run.done.promise).rejects.toBe(failure);
	expect(host.onError).toHaveBeenCalledExactlyOnceWith(failure);
	expect(host.publish).not.toHaveBeenCalled();
	expect(run.finalizeTimer).toBeUndefined();
});

it("cancels supervised children even if the parent is interrupted during its drain", async () => {
	const parent = job("parent");
	const child = job("child");
	const host = settlement(parent);
	host.runs.set("child", child);
	parent.ownedChildren.add("child");
	const finished = settleMemoryRun(parent, completed, host);
	await Promise.resolve();
	expect(host.publish).not.toHaveBeenCalled();
	parent.controller.abort();
	expect(host.cancel).toHaveBeenCalledExactlyOnceWith("child", "Parent run cancelled");
	parent.ownedChildren.delete("child");
	child.done.resolve({ status: "cancelled" });
	await finished;
	expect(await parent.done.promise).toEqual({ status: "cancelled" });
});

it("terminates cancellation and cycle checks with repeated or stale child references", async () => {
	const run = job("parent");
	const child = job("child");
	const finished = job("former");
	finished.outcome = completed;
	run.ownedChildren.add("child").add("former").add("pruned");
	child.ownedChildren.add("parent");
	const runs = new Map([run, child, finished].map((item) => [item.runId, item]));
	expect(() => assertNoWaitCycle(runs, "outsider", ["child", "parent"])).not.toThrow();
	expect(() => assertNoWaitCycle(runs, "parent", ["child"])).toThrow(/cycle/i);
	const events: string[] = [];
	for (const item of runs.values()) item.controller.signal.addEventListener("abort", () => events.push(item.runId));
	const result = cancelMemoryRun(
		runs,
		"parent",
		undefined,
		() => {},
		async () => {},
	);
	run.done.resolve({ status: "cancelled" });
	expect(await result).toBe("cancelled");
	expect(events).toEqual(["child", "parent"]);
});
