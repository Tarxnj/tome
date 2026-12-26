import { agentLoop, contextCompaction } from "@tome/agent/workflows";
import { applySqliteMigrations } from "@tome/spine/sqlite";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { expect, it } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";
import { engineMigrations } from "../src/engine-schema.ts";

it("renames stored built-in workflows and resumes their recorded steps under the new names", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const prefix = "custom_";
	await applySqliteMigrations(db, engineMigrations(prefix).slice(0, 5), { table: `${prefix}schema_version` });
	for (const [id, name, parent, status] of [
		["turn", "tome.agent.loop", null, "queued"],
		["compact", "tome.agent.compaction", "turn", "queued"],
		["history", "tome.agent.compaction", null, "completed"],
		["other", "app.report", null, "completed"],
	] as const) {
		await db.run(
			`INSERT INTO custom_runs (run_id, workflow, parent_run_id, parent_close_policy, status, input_json, output_json, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, '{"conversationId":1}', 'null', 1, 1)`,
			id,
			name,
			parent,
			parent ? "abandon" : null,
			status,
		);
	}
	for (const [id, key, activity, result] of [
		["turn", "step:turn:0:prepare", "turn.prepare", { kind: "stop", superseded: true }],
		["compact", "step:select", "compaction.select", { kind: "skip" }],
	] as const) {
		await db.run(
			`INSERT INTO custom_journal (run_id, step_key, kind, activity, status, value_json, created_at)
			 VALUES (?, ?, 'step', ?, 'ok', ?, 1)`,
			id,
			key,
			activity,
			JSON.stringify(result),
		);
	}
	const engine = await SqliteDurableEngine.open(db, { prefix });
	try {
		expect((await engine.getRunRecord("turn"))?.workflow).toBe("tome.agentLoop");
		expect(await engine.getRunRecord("compact")).toMatchObject({
			workflow: "tome.contextCompaction",
			parentRunId: "turn",
		});
		expect(await engine.getRunRecord("history")).toMatchObject({
			workflow: "tome.contextCompaction",
			status: "completed",
		});
		expect((await engine.getRunRecord("other"))?.workflow).toBe("app.report");
		engine.register({ workflows: [agentLoop, contextCompaction], activities: {} });
		expect(await engine.waitForRun("turn", AbortSignal.timeout(2000))).toEqual({
			status: "completed",
			value: { status: "unanswered", reason: "interrupted", turns: 0 },
		});
		expect(await engine.waitForRun("compact", AbortSignal.timeout(2000))).toEqual({
			status: "completed",
			value: { status: "skipped" },
		});
	} finally {
		await engine.close();
		await db.close();
	}
});
