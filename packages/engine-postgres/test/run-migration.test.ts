import { PGlite } from "@electric-sql/pglite";
import type { ActivityContext, WorkflowDefinition } from "@tome/core/engine";
import { fromPglite, PostgresDurableEngine } from "@tome/engine-postgres";
import { expect, it } from "vitest";

it("filters queued runs and returns an empty result when no statuses are selected", async () => {
	const client = new PGlite();
	const engine = await PostgresDurableEngine.open(fromPglite(client), { worker: false, notifyChannel: false });
	try {
		engine.register({ workflows: [{ name: "review", run: async () => null }], activities: {} });
		for (const runId of ["a", "b"]) {
			await engine.startRun({ workflow: "review", input: null, runId, concurrencyKey: "inbox" });
		}
		expect(await engine.listRuns({ status: [] })).toEqual([]);
		expect(await engine.listRuns({ status: "queued", limit: 1 })).toMatchObject([{ runId: "a" }]);
		const filter = { concurrencyKey: "inbox", workflow: "review" };
		expect(await engine.listRuns({ ...filter, status: ["completed", "queued"] })).toHaveLength(2);
		expect(await engine.listRuns({ ...filter, parentRunId: "absent" })).toEqual([]);
		expect(await engine.listRuns({ ...filter, limit: Number.NaN })).toHaveLength(2);
		expect(await engine.listRunRecords()).toMatchObject([{ runId: "a" }, { runId: "b" }]);
		expect(await engine.getRunHistory("a")).toEqual([]);
		await expect(engine.waitForRun("absent")).rejects.toThrow("Unknown run");
		await expect(engine.migrateRun("a", { toVersion: 0, migrate: () => ({}) })).rejects.toThrow("positive integer");
		await expect(engine.migrateRun("a", { toVersion: 2, migrate: () => ({}) })).rejects.toThrow("not registered");
		expect(await engine.migrateRun("a", { toVersion: 1, migrate: () => ({}) })).toBe(false);
		expect(await engine.migrateRun("absent", { toVersion: 2, migrate: () => ({}) })).toBe(false);
	} finally {
		await engine.close();
		await client.close();
	}
});

it("replays removed signal and retry steps after a PostgreSQL journal migration", async () => {
	const client = new PGlite();
	const engine = await PostgresDurableEngine.open(fromPglite(client), { pollIntervalMs: 10, notifyChannel: false });
	const runId = "upgrade";
	const attempts: number[] = [];
	const activities = {
		deliver: async (_input: null, context: ActivityContext) => {
			attempts.push(context.attempt);
			if (context.attempt === 1) throw new Error("Transient");
			return "delivered";
		},
	};
	const updated: WorkflowDefinition = {
		name: "delivery",
		version: 2,
		async run(wf) {
			const signal = await wf.waitForSignal("received", [{ signal: "data", key: "one" }]);
			await wf.step("deliver", "deliver", null, { retry: { maxAttempts: 2, initialDelayMs: 1 } });
			return signal.kind === "signal" ? signal.value : null;
		},
	};
	const original: WorkflowDefinition = {
		...updated,
		version: 1,
		async run(wf, input) {
			await updated.run(wf, input);
			await wf.waitForSignal("hold", [{ signal: "hold", key: "one" }]);
			return null;
		},
	};
	try {
		engine.register({ workflows: [original, updated], activities });
		await engine.startRun({ workflow: "delivery", version: 1, runId, input: null });
		await engine.sendSignal({ runId, signal: "data", key: "one", payload: "original payload" });
		await expect
			.poll(async () => (await engine.getRunRecord(runId))?.waitingSignals)
			.toEqual([{ signal: "hold", key: "one" }]);
		expect(await engine.migrateRun(runId, { toVersion: 2, migrate: () => ({ journal: [] }) })).toBe(true);
		await expect
			.poll(async () => (await engine.getRunRecord(runId))?.outcome, { timeout: 4000 })
			.toEqual({
				status: "completed",
				value: "original payload",
			});
		expect(attempts).toEqual([1, 2, 1, 2]);
		expect(await engine.getRunHistory(runId)).toContainEqual(
			expect.objectContaining({ activity: "deliver", status: "ok" }),
		);
		await expect(engine.migrateRun(runId, { toVersion: 1, migrate: () => ({}) })).rejects.toThrow(
			"only queued or suspended",
		);
	} finally {
		await engine.close();
		await client.close();
	}
});
