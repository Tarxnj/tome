import { PGlite } from "@electric-sql/pglite";
import { defineSignal } from "@tome/agent";
import { Type } from "@tome/ai";
import type { WorkflowDefinition, WorkflowMigrationResult } from "@tome/core/engine";
import { fromPglite, PostgresDurableEngine } from "@tome/engine-postgres";
import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";
import { expect, it } from "vitest";

for (const backend of ["sqlite", "postgres"]) {
	it(`${backend} preserves a parked run and its signals across rejected and successful upgrades`, async () => {
		const pg = backend === "postgres" ? new PGlite() : undefined;
		const options = { pollIntervalMs: 15, missingCodePolicy: "wait" } as const;
		const engine = pg
			? await PostgresDurableEngine.open(fromPglite(pg), { ...options, notifyChannel: false })
			: await openNodeSqliteEngine(":memory:", options);
		try {
			const runId = "waiting";
			const original: WorkflowDefinition = {
				name: "review",
				version: 1,
				async run(wf) {
					const step = await wf.step("prepare", "later", null);
					const decision = await wf.waitForSignal("decision", [{ signal: "approve", key: "k1" }]);
					return { step, decision };
				},
			};
			engine.register({ workflows: [original], activities: {} });
			await engine.startRun({ runId, workflow: original.name, input: null });
			await expect.poll(async () => (await engine.getRunRecord(runId))?.status).toBe("suspended");
			await engine.sendSignal({ runId, signal: "approve", key: "k1", payload: { who: "alice" } });
			const approve = defineSignal({ name: "approve", schema: Type.Object({ approvedBy: Type.String() }) });
			engine.register({ workflows: [{ ...original, version: 2, signals: [approve] }], activities: {} });
			// A JavaScript caller can return an async result or malformed replacement history.
			for (const invalid of [Promise.resolve({ input: 3 }), [], { journal: "" }, { signals: "" }]) {
				await expect(
					engine.migrateRun(runId, {
						toVersion: 2,
						migrate: () => invalid as unknown as WorkflowMigrationResult,
					}),
				).rejects.toThrow(/migration/i);
				expect(await engine.getRunRecord(runId)).toMatchObject({ version: 1, status: "suspended" });
			}

			expect(
				await engine.migrateRun(runId, {
					toVersion: 2,
					migrate: ({ signals }) => ({
						signals: (signals ?? []).map((entry) => ({
							...entry,
							payload: { approvedBy: (entry.payload as { who: string }).who },
						})),
					}),
				}),
			).toBe(true);
			engine.register({ workflows: [], activities: { later: async () => "ready" } });
			expect(await engine.waitForRun(runId, AbortSignal.timeout(5000))).toEqual({
				status: "completed",
				value: {
					step: "ready",
					decision: { kind: "signal", signal: "approve", key: "k1", value: { approvedBy: "alice" } },
				},
			});
		} finally {
			await engine.close();
			await pg?.close();
		}
	});
}
