import { appendFileSync } from "node:fs";
import type { RunTerminalParticipant } from "@tome/core/engine";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { SqliteDurableEngine } from "../../src/sqlite-engine.ts";
import { crashWorker } from "../../../../test/fixtures/worker-crash.ts";

const [mode, path, log] = process.argv.slice(2);
if (!mode || !path || !log) throw new Error("Expected mode, database and log");
const db = await openNodeSqliteDatabase(path);
await db.exec("CREATE TABLE IF NOT EXISTS test_scopes (run_id TEXT PRIMARY KEY, live INTEGER NOT NULL)");
const participant: RunTerminalParticipant = {
	async beforeStart(transition, scope) {
		if (scope.kind !== "sqlite") throw new Error("Expected SQLite");
		await scope.sql.run("INSERT OR IGNORE INTO test_scopes VALUES (?, 1)", transition.runId);
	},
	async beforeTerminal(transition, scope) {
		if (scope.kind !== "sqlite") throw new Error("Expected SQLite");
		await scope.sql.run("UPDATE test_scopes SET live = 0 WHERE run_id = ?", transition.runId);
		if (mode === "terminal" && transition.runId === "parent") crashWorker();
	},
};
const engine = await SqliteDurableEngine.open(db, { pollIntervalMs: 10, terminalParticipants: [participant] });
engine.register({
	workflows: [
		{
			name: "parent",
			supervision: "drain",
			async run(wf) {
				appendFileSync(log, "body\n");
				if (mode === "owned") await wf.startChild("child", { runId: "child", workflow: "child", input: null });
				return "saved result";
			},
		},
		{
			name: "child",
			async run(wf) {
				await wf.waitForSignal("release", [{ signal: "release", key: "release" }]);
				return "released";
			},
		},
	],
	activities: {},
});
await engine.startRun({ runId: "parent", workflow: "parent", input: null });
if (mode === "owned") {
	while (
		(await engine.getRunRecord("parent"))?.status !== "completing" ||
		(await engine.getRunRecord("child"))?.status !== "suspended"
	)
		await new Promise((resolve) => setTimeout(resolve, 5));
	crashWorker();
}
await engine.waitForRun("parent");
