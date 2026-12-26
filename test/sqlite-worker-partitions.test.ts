import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";
import { expect, it } from "vitest";

async function connect(path: string, value: number | null) {
	const engine = await openNodeSqliteEngine(path, {
		pollIntervalMs: 20,
		workerPartition: { field: "session", value },
	});
	engine.register({
		workflows: [
			{
				name: "job",
				async run(wf) {
					await wf.waitForSignal("wake", [{ signal: "wake", key: "1" }]);
					return value;
				},
			},
		],
		activities: {},
	});
	return engine;
}

it("routes claims and signal wakes across SQLite connections and leaves unassigned jobs on the host", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-partitions-"));
	const path = join(dir, "db.sqlite");
	const host = await connect(path, null);
	const one = await connect(path, 1);
	try {
		await host.startRun({ workflow: "job", runId: "two", input: { session: 2 } });
		await host.startRun({ workflow: "job", runId: "one", input: { session: 1 } });
		await host.startRun({ workflow: "job", runId: "fallback", input: { session: "1" } });
		await expect.poll(async () => (await host.getRunRecord("fallback"))?.status).toBe("suspended");
		await expect.poll(async () => (await host.getRunRecord("one"))?.status).toBe("suspended");
		expect((await host.getRunRecord("two"))?.status).toBe("queued");
		expect(await host.nextWake()).not.toMatchObject({ at: expect.any(Number) });
		expect(await host.listRunnablePartitions()).toEqual([2]);
		const two = await connect(path, 2);
		try {
			await expect.poll(async () => (await host.getRunRecord("two"))?.status).toBe("suspended");
			for (const [runId, value] of [
				["one", 1],
				["two", 2],
				["fallback", null],
			] as const) {
				await host.sendSignal({ runId, signal: "wake", key: "1", payload: null });
				expect(await host.waitForRun(runId)).toEqual({ status: "completed", value });
			}
			expect(await host.listRunnablePartitions()).toEqual([]);
		} finally {
			await two.close();
		}
	} finally {
		await one.close();
		await host.close();
		await rm(dir, { recursive: true, force: true });
	}
});

it("rejects invalid fields and ambiguous partition keys", async () => {
	for (const field of ["", "session.id", "session'"])
		await expect(openNodeSqliteEngine(":memory:", { workerPartition: { field, value: 1 } })).rejects.toThrow(
			/partition field/,
		);
	for (const value of [0, -1, 0.5, NaN, Number.MAX_SAFE_INTEGER + 1])
		await expect(openNodeSqliteEngine(":memory:", { workerPartition: { field: "session", value } })).rejects.toThrow(
			/partition value/,
		);
	const engine = await openNodeSqliteEngine(":memory:");
	try {
		await expect(engine.listRunnablePartitions()).rejects.toThrow(/workerPartition/);
	} finally {
		await engine.close();
	}
});

it("acknowledges cancellation while the worker that must perform cleanup is offline", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-partitions-"));
	const path = join(dir, "db.sqlite");
	const host = await connect(path, null);
	try {
		const worker = await connect(path, 1);
		try {
			await host.startRun({ workflow: "job", runId: "remote", input: { session: 1 } });
			await expect.poll(async () => (await host.getRunRecord("remote"))?.status).toBe("suspended");
		} finally {
			await worker.close();
		}
		let receipt: string | undefined;
		const cancellation = host.cancelRun("remote", "user stopped").then((status) => {
			receipt = status;
		});
		try {
			await expect.poll(() => receipt, { timeout: 1500 }).toBe("cancelled");
			expect(await host.listRunnablePartitions()).toEqual([1]);
			expect((await host.getRunRecord("remote"))?.status).toBe("queued");
		} finally {
			const replacement = await connect(path, 1);
			try {
				expect(await host.waitForRun("remote", AbortSignal.timeout(5000))).toMatchObject({
					status: "cancelled",
					reason: "user stopped",
				});
				await cancellation;
			} finally {
				await replacement.close();
			}
		}
	} finally {
		await host.close();
		await rm(dir, { recursive: true, force: true });
	}
});
