import { PGlite } from "@electric-sql/pglite";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { fromPglite, PostgresDurableEngine } from "@tome/engine-postgres";
import { SqliteDurableEngine } from "@tome/engine-sqlite";
import { expect, it, vi } from "vitest";

it.each(["SQLite", "PostgreSQL"])("%s validates recorded steps before invoking an upgrade", async (backend) => {
	const db =
		backend === "PostgreSQL"
			? fromPglite(new PGlite(), { ownsClient: true })
			: await openNodeSqliteDatabase(":memory:");
	const execute = (sql: string) => ("query" in db ? db.query(sql) : db.run(sql));
	const engine =
		"query" in db
			? await PostgresDurableEngine.open(db, { worker: false, notifyChannel: false })
			: await SqliteDurableEngine.open(db, { worker: false });
	try {
		engine.register({
			workflows: [1, 2].map((version) => ({ name: "review", version, run: async () => null })),
			activities: {},
		});
		const runId = "awaiting-review";
		await engine.startRun({ runId, workflow: "review", version: 1, input: { done: false } });
		await execute(`INSERT INTO tome_engine_journal (run_id, step_key, kind, activity, status, value_json, created_at)
			VALUES ('awaiting-review', 'step:check', 'step', 'check', 'unrecognized', 'false', 19)`);
		const change = vi.fn(() => ({ input: { done: true } }));
		const upgrade = () => engine.migrateRun(runId, { toVersion: 2, migrate: change });
		await expect(upgrade()).rejects.toThrow("Unknown journal status");
		await execute("UPDATE tome_engine_journal SET status='ok',kind='other'");
		await expect(upgrade()).rejects.toThrow("Unknown journal kind");
		expect(change).not.toHaveBeenCalled();
		expect(await engine.getRunRecord(runId)).toMatchObject({ status: "queued", version: 1, input: { done: false } });
		await execute("UPDATE tome_engine_journal SET kind='step'");
		await expect(
			engine.migrateRun(runId, {
				toVersion: 2,
				migrate: () => ({ signals: [{ signal: "review", key: "now", payload: null, createdAt: 1.9 }] }),
			}),
		).rejects.toThrow("timestamp");
		expect(await upgrade()).toBe(true);
		expect(change).toHaveBeenCalledTimes(1);
		expect(change).toHaveBeenCalledWith(
			expect.objectContaining({
				fromVersion: 1,
				toVersion: 2,
				journal: [{ stepKey: "step:check", kind: "step", activity: "check", status: "ok", value: false }],
			}),
		);
		expect(await engine.getRunRecord(runId)).toMatchObject({ version: 2, input: { done: true } });
		expect(await engine.getRunHistory(runId)).toMatchObject([{ stepKey: "step:check", createdAt: 19 }]);
	} finally {
		await engine.close();
		await db.close();
	}
});
