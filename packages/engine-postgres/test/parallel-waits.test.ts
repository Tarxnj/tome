import { expect, it, vi } from "vitest";
import { expectCapability } from "../../../test/expect-present.ts";
import type { WorkflowContext } from "@tome/core/engine";
import { PostgresDurableEngine } from "../src/index.ts";
import { withDatabase } from "./database-fixture.ts";

const task = { workflow: "report", runId: "sample", input: null };
const options = { notifyChannel: false as const, pollIntervalMs: 60000 };

it("replays the same identity and sleeps to the earliest pending deadline after an activity", async () => {
	await withDatabase(async (db) => {
		let now = 1000;
		const identities: string[] = [];
		const slow = vi.fn(async () => {
			await new Promise((resolve) => setTimeout(resolve, 15));
			return "ready";
		});
		const worker = await PostgresDurableEngine.open(db, { ...options, now: () => now });
		try {
			worker.register({
				workflows: [
					{
						name: task.workflow,
						async run(wf) {
							identities.push(await wf.uuid("id"));
							const [, , result] = await Promise.all([
								wf.sleepUntil("second", 3000),
								wf.sleepUntil("first", 2000),
								wf.step("action", "slow", null),
							]);
							return result;
						},
					},
				],
				activities: { slow },
			});
			await worker.startRun(task);
			for (const wakeAt of [2000, 3000]) {
				await expect.poll(() => worker.getRunRecord(task.runId)).toMatchObject({ status: "suspended", wakeAt });
				now = wakeAt;
				await worker.drive();
			}
			expect(await worker.waitForRun(task.runId, AbortSignal.timeout(3000))).toEqual({
				status: "completed",
				value: "ready",
			});
			expect(identities).toHaveLength(3);
			expect(new Set(identities).size).toBe(1);
			expect(slow).toHaveBeenCalledOnce();
		} finally {
			await worker.close();
		}
	});
});

it("discards a detached timer and prevents new operations using an expired workflow context", async () => {
	await withDatabase(async (db) => {
		const worker = await PostgresDurableEngine.open(db, options);
		const retained = Promise.withResolvers<WorkflowContext>();
		try {
			worker.register({
				workflows: [
					{
						name: task.workflow,
						async run(wf) {
							retained.resolve(wf);
							void wf.sleepUntil("ignored", Date.now() + 60000);
							return true;
						},
					},
				],
				activities: {},
			});
			await worker.startRun(task);
			expect(await worker.waitForRun(task.runId, AbortSignal.timeout(3000))).toEqual({
				status: "completed",
				value: true,
			});
			const stale = await retained.promise;
			await expect(stale.now("late")).rejects.toThrow("shutting down");
			expect(await worker.getRunHistory(task.runId)).toEqual([]);
		} finally {
			await worker.close();
		}
	});
});

it("keeps a signal arriving at its deadline available for a later subscription", async () => {
	await withDatabase(async (db) => {
		const client = await PostgresDurableEngine.open(db, { ...options, worker: false, now: () => 400 });
		let now = 399;
		const worker = await PostgresDurableEngine.open(db, { ...options, now: () => now });
		const target = { signal: "done", key: "one" };
		try {
			client.register({
				workflows: [
					{
						name: task.workflow,
						async run() {
							return null;
						},
					},
				],
				activities: {},
			});
			await client.startRun(task);
			await client.sendSignal({ ...target, runId: task.runId, payload: "saved" });
			worker.register({
				workflows: [
					{
						name: task.workflow,
						async run(wf) {
							return [
								await wf.waitForSignal("first", [target], { deadlineMs: 400 }),
								await wf.waitForSignal("again", [target]),
							];
						},
					},
				],
				activities: {},
			});
			await expect.poll(() => worker.getRunRecord(task.runId)).toMatchObject({ status: "suspended", wakeAt: 400 });
			now = 401;
			await worker.drive();
			expect(await worker.waitForRun(task.runId, AbortSignal.timeout(3000))).toMatchObject({
				status: "completed",
				value: [{ kind: "timeout" }, { kind: "signal", value: "saved" }],
			});
		} finally {
			await worker.close();
			await client.close();
		}
	});
});

it("blocks commits immediately on abort and records the failed cleanup", async () => {
	await withDatabase(async (db) => {
		const started = Promise.withResolvers<void>(),
			refused = Promise.withResolvers<unknown>();
		const effect = vi.fn(async () => true);
		const worker = await PostgresDurableEngine.open(db, options);
		try {
			worker.register({
				workflows: [
					{
						name: task.workflow,
						async run(wf) {
							try {
								return await wf.step("prepare", "park", null);
							} finally {
								await wf.nonCancellable(() => wf.step("undo", "undo", null));
							}
						},
					},
				],
				activities: {
					async park(_, ctx) {
						started.resolve();
						return new Promise<null>((_, reject) => {
							ctx.signal.addEventListener(
								"abort",
								() => {
									void expectCapability(ctx, "commit").commit(effect).then(refused.resolve, refused.resolve);
									reject(ctx.signal.reason);
								},
								{ once: true },
							);
						});
					},
					undo: async () => {
						throw new Error("could not undo");
					},
				},
			});
			await worker.startRun(task);
			await started.promise;
			await worker.cancelRun(task.runId, "stop work");
			expect(await refused.promise).toMatchObject({ message: "stop work" });
			expect(await worker.waitForRun(task.runId, AbortSignal.timeout(4000))).toMatchObject({
				status: "cancelled",
				reason: "stop work",
			});
			expect(effect).not.toHaveBeenCalled();
			expect(await worker.getRunHistory(task.runId)).toContainEqual(
				expect.objectContaining({
					stepKey: "step:undo",
					status: "err",
					value: expect.objectContaining({ message: "could not undo" }),
				}),
			);
		} finally {
			await worker.close();
		}
	});
});
