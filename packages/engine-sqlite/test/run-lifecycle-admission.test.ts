import type { RunTerminalParticipant } from "@tome/core/engine";
import { openNodeSqliteDatabase } from "@tome/core/sqlite/node";
import { expect, it } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";

it("commits run admission and participant state together and preserves the admitted policy", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	await db.exec("CREATE TABLE scopes (run_id TEXT PRIMARY KEY)");
	let reject = true;
	const participant: RunTerminalParticipant = {
		async beforeStart(transition, scope) {
			if (scope.kind !== "sqlite") throw new Error("Expected SQLite scope");
			await scope.sql.run("INSERT INTO scopes VALUES (?)", transition.runId);
			if (reject) throw new Error("scope refused");
		},
		beforeTerminal() {},
	};
	const engine = await SqliteDurableEngine.open(db, { worker: false, terminalParticipants: [participant] });
	try {
		engine.register({
			workflows: [
				{
					name: "job",
					supervision: "drain",
					async run() {
						return null;
					},
				},
			],
			activities: {},
		});
		await expect(engine.startRun({ runId: "job", workflow: "job", input: null })).rejects.toThrow("scope refused");
		expect(await engine.getRun("job")).toBeUndefined();
		expect(await db.all("SELECT * FROM scopes")).toEqual([]);
		reject = false;
		expect(await engine.startRun({ runId: "job", workflow: "job", input: null })).toEqual({
			runId: "job",
			created: true,
		});
		expect((await engine.getRunRecord("job"))?.supervision).toBe("drain");
		engine.register({
			workflows: [
				{
					name: "job",
					async run() {
						return null;
					},
				},
			],
			activities: {},
		});
		expect(await engine.startRun({ runId: "job", workflow: "job", input: null })).toEqual({
			runId: "job",
			created: false,
		});
		expect((await engine.getRunRecord("job"))?.supervision).toBe("drain");
		expect(await db.all("SELECT * FROM scopes")).toEqual([{ run_id: "job" }]);
		await engine.startRun({ runId: "new", workflow: "job", input: null });
		expect((await engine.getRunRecord("new"))?.supervision).toBe("drain");
	} finally {
		await engine.close();
		await db.close();
	}
});
