import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { expect, it } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";
import { SqliteRunSettlement } from "../src/run-settlement.ts";
import { suspendRun } from "../src/suspend-run.ts";
import type { SuspendReason } from "../src/suspension-reason.ts";

async function prepared() {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, { worker: false, hostTimers: false, ownsDb: true });
	const host = { db, prefix: "tome_engine_", workerId: engine.workerId, now: () => 100 };
	const settlement = new SqliteRunSettlement(host.prefix, [], db);
	const job = { runId: "parent", workflow: "job", input: null };
	engine.register({ workflows: [{ name: "job", run: async () => null }], activities: {} });
	await engine.startRun(job);
	await engine.startRun({ ...job, runId: "child" });
	await db.run(
		"UPDATE tome_engine_runs SET status='running',lease_owner=?,lease_epoch=2 WHERE run_id='parent'",
		engine.workerId,
	);
	const suspend = (...reasons: SuspendReason[]) => suspendRun(host, settlement, "parent", 2, reasons);
	return { db, engine, suspend };
}

it.each(["suspended", "queued"])("rolls back wait state when the fenced %s transition is refused", async (status) => {
	const { db, engine, suspend } = await prepared();
	try {
		if (status === "queued") await engine.cancelRun("child");
		await db.exec(
			`CREATE TRIGGER deny_update BEFORE UPDATE ON tome_engine_runs WHEN NEW.status='${status}' BEGIN SELECT RAISE(IGNORE); END`,
		);
		await expect(suspend({ kind: "child", stepKey: "wait_child:one", targetRunId: "child" })).rejects.toThrow(
			/suspension/,
		);
		expect(await db.all("SELECT * FROM tome_engine_waiters")).toEqual([]);
		expect(await engine.getRunHistory("parent")).toEqual([]);
		expect(await engine.getRunRecord("parent")).toMatchObject({ status: "running" });
	} finally {
		await engine.close();
	}
});

it("rechecks a child removed at the point of suspension without recording an invented result", async () => {
	const { db, engine, suspend } = await prepared();
	try {
		await db.run("DELETE FROM tome_engine_runs WHERE run_id='child'");
		expect(await suspend({ kind: "child", stepKey: "wait_child:one", targetRunId: "child" })).toBe("ready");
		expect(await engine.getRunHistory("parent")).toEqual([]);
		expect(await engine.getRunRecord("parent")).toMatchObject({ status: "queued" });
	} finally {
		await engine.close();
	}
});

it.each([299, 300])(
	"uses the last eligible subscription and the earliest pending timeout for a signal at %i",
	async (arrival) => {
		const { db, engine, suspend } = await prepared();
		try {
			await db.run(
				"INSERT INTO tome_engine_signals (run_id,signal,key,payload_json,created_at) VALUES ('parent','reply','same','true',?)",
				arrival,
			);
			const signal = { kind: "signal" as const, subscriptions: [{ signal: "reply", key: "same" }] };
			await suspend(
				{ kind: "sleep", wakeAt: 190 },
				{ kind: "sleep", wakeAt: 175 },
				{ ...signal, stepKey: "signal:short", wakeAt: 200 },
				{ ...signal, stepKey: "signal:long", wakeAt: 300 },
			);
			expect(await engine.getRunRecord("parent")).toMatchObject(
				arrival === 299 ? { status: "queued" } : { status: "suspended", wakeAt: 175 },
			);
		} finally {
			await engine.close();
		}
	},
);

it("releases a legacy child waiter without inventing a step or looping over cyclic ownership", async () => {
	const { db, engine } = await prepared();
	try {
		await db.exec(`UPDATE tome_engine_runs SET parent_close_policy='cancel', supervision='manual', parent_run_id=CASE run_id WHEN 'child' THEN 'parent' ELSE 'child' END;
 INSERT INTO tome_engine_waiters VALUES ('child','parent','legacy');`);
		expect(await engine.cancelRun("parent")).toBe("cancelled");
		expect(await engine.getRun("child")).toMatchObject({ status: "cancelled" });
		expect(await engine.getRunHistory("parent")).toEqual([]);
		expect(await db.all("SELECT * FROM tome_engine_waiters")).toEqual([]);
	} finally {
		await engine.close();
	}
});
