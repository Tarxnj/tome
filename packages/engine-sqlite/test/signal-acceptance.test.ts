import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { WorkflowDefinition } from "@tome/core/engine";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { expect, it } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";

it("rejects a suppressed signal and accepts the same key after storage recovers", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tome-signal-acceptance-"));
	const path = join(directory, "workflow.sqlite");
	let db = await openNodeSqliteDatabase(path);
	const options = { prefix: "acceptance_", hostTimers: false, ownsDb: true } as const;
	let engine = await SqliteDurableEngine.open(db, options);
	const signal = { runId: "run", signal: "ready", key: "answer", payload: true };
	const workflow: WorkflowDefinition = {
		name: "approval",
		async run(wf) {
			const first = await wf.waitForSignal("first", [{ signal: "ready", key: "answer" }]);
			await wf.waitForSignal("finish", [{ signal: "finish", key: "answer" }]);
			return first;
		},
	};
	try {
		engine.register({ workflows: [workflow], activities: {} });
		await engine.startRun({ runId: "run", workflow: "approval", input: null });
		await engine.drive();
		const before = await engine.getRunRecord("run");
		expect(before?.status).toBe("suspended");
		await db.exec("CREATE TRIGGER refuse BEFORE INSERT ON acceptance_signals BEGIN SELECT RAISE(IGNORE); END");
		await expect(engine.sendSignal(signal)).rejects.toThrow(/signal/i);
		expect(await db.all("SELECT * FROM acceptance_signals")).toEqual([]);
		expect(await engine.getRunRecord("run")).toEqual(before);
		await db.exec("DROP TRIGGER refuse");
		expect(await engine.sendSignal(signal)).toBe("delivered");
		await engine.close();
		db = await openNodeSqliteDatabase(path);
		engine = await SqliteDurableEngine.open(db, options);
		engine.register({ workflows: [workflow], activities: {} });
		expect(await engine.sendSignal({ ...signal, payload: false })).toBe("duplicate");
		await engine.drive();
		expect((await engine.getRunRecord("run"))?.status).toBe("suspended");
		expect(await engine.sendSignal({ ...signal, payload: false })).toBe("duplicate");
		expect(await db.get("SELECT consumed, payload_json FROM acceptance_signals")).toEqual({
			consumed: 1,
			payload_json: "true",
		});
		expect(await engine.sendSignal({ ...signal, signal: "finish" })).toBe("delivered");
		await engine.drive();
		expect(await engine.getRun("run")).toEqual({
			status: "completed",
			value: { kind: "signal", signal: "ready", key: "answer", value: true },
		});
	} finally {
		await engine.close();
		await rm(directory, { recursive: true, force: true });
	}
});
