import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { WorkflowDefinition } from "@tome/core/engine";
import { applySqliteMigrations } from "@tome/spine/sqlite";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { expect, it } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";
import { openNodeSqliteEngine } from "../src/node.ts";
import { engineMigrations } from "../src/engine-schema.ts";

it("discards an unfinished signal wait after a cancelled run drains its terminal hooks", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, {
		pollIntervalMs: 10,
		terminalParticipants: [{ async beforeTerminal() {} }],
	});
	try {
		engine.register({
			activities: {},
			workflows: [
				{
					name: "approval",
					async run(wf) {
						return wf.waitForSignal("approve", [{ signal: "review", key: "invoice" }], {
							deadlineMs: 4_000_000_000_000,
						});
					},
				},
			],
		});
		await engine.startRun({ workflow: "approval", runId: "cancel-wait", input: null });
		await expect.poll(async () => (await engine.getRunRecord("cancel-wait"))?.status).toBe("suspended");
		const waits = () => db.all("SELECT step_key FROM tome_engine_signal_waits WHERE run_id = 'cancel-wait'");
		expect(await waits()).toHaveLength(1);
		await engine.cancelRun("cancel-wait", "No longer needed");
		expect(await engine.waitForRun("cancel-wait", AbortSignal.timeout(2000))).toMatchObject({ status: "cancelled" });
		expect(await waits()).toHaveLength(0);
	} finally {
		await engine.close();
		await db.close();
	}
});

it("keeps independent signal deadlines across a stopped worker and accepts timely buffered answers", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-signal-deadlines-"));
	const file = join(dir, "workflow.sqlite");
	let now = 1000;
	const job: WorkflowDefinition = {
		name: "approval",
		async run(wf) {
			const [, first, second, open] = await Promise.all([
				wf.sleepUntil("earlier", 1500),
				wf.waitForSignal("first", [{ signal: "answer", key: "first" }], { deadlineMs: 2000 }),
				wf.waitForSignal("second", [{ signal: "answer", key: "second" }], { deadlineMs: 4000 }),
				wf.waitForSignal("open", [{ signal: "answer", key: "open" }]),
			]);
			return [first, second, open];
		},
	};
	let engine = await openNodeSqliteEngine(file, { pollIntervalMs: 5, now: () => now });
	try {
		engine.register({ workflows: [job], activities: {} });
		await engine.startRun({ workflow: job.name, runId: "one", input: null });
		await expect.poll(async () => (await engine.getRunRecord("one"))?.status).toBe("suspended");
		await engine.close();
		engine = await openNodeSqliteEngine(file, { worker: false, now: () => now });
		const answer = (key: string) => engine.sendSignal({ runId: "one", signal: "answer", key, payload: true });
		now = 2000;
		expect(await answer("first")).toBe("closed");
		now = 3999;
		expect(await answer("second")).toBe("delivered");
		now = 5000;
		expect(await answer("first")).toBe("closed");
		expect(await answer("second")).toBe("duplicate");
		expect(await answer("open")).toBe("delivered");
		await engine.close();
		engine = await openNodeSqliteEngine(file, { pollIntervalMs: 5, now: () => now });
		engine.register({ workflows: [job], activities: {} });
		expect(await engine.waitForRun("one", AbortSignal.timeout(2500))).toEqual({
			status: "completed",
			value: [
				{ kind: "timeout" },
				{ kind: "signal", signal: "answer", key: "second", value: true },
				{ kind: "signal", signal: "answer", key: "open", value: true },
			],
		});
	} finally {
		await engine.close();
		await rm(dir, { recursive: true, force: true });
	}
});

it("rebuilds legacy timed waits and judges pre-upgrade answers by their original receipt time", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	await applySqliteMigrations(db, engineMigrations("tome_engine_").slice(0, 4), {
		table: "tome_engine_schema_version",
	});
	const subscriptions = [{ signal: "answer", key: "one" }];
	for (const id of ["early", "late", "pending"]) {
		await db.run(
			`INSERT INTO tome_engine_runs
			 (run_id, workflow, status, input_json, wake_at, waiting_signals_json, created_at, updated_at)
			 VALUES (?, 'approval', 'suspended', ?, ?, ?, 1000, 1000)`,
			id,
			id === "pending" ? "4000" : "2000",
			id === "pending" ? 4000 : 2000,
			JSON.stringify(subscriptions),
		);
		if (id !== "pending")
			await db.run(
				"INSERT INTO tome_engine_signals (run_id, signal, key, payload_json, created_at) VALUES (?, 'answer', 'one', 'true', ?)",
				id,
				id === "early" ? 1999 : 2000,
			);
	}
	let now = 3000;
	const engine = await SqliteDurableEngine.open(db, { now: () => now, pollIntervalMs: 5 });
	try {
		engine.register({
			workflows: [
				{
					name: "approval",
					run: (wf, deadline: number) => wf.waitForSignal("gate", subscriptions, { deadlineMs: deadline }),
				},
			],
			activities: {},
		});
		await expect
			.poll(() => db.get("SELECT deadline_ms FROM tome_engine_signal_waits WHERE run_id = 'pending'"))
			.toEqual({ deadline_ms: 4000 });
		now = 4000;
		expect(await engine.sendSignal({ runId: "pending", signal: "answer", key: "one", payload: false })).toBe(
			"closed",
		);
		expect(await engine.waitForRun("early", AbortSignal.timeout(2000))).toEqual({
			status: "completed",
			value: { kind: "signal", signal: "answer", key: "one", value: true },
		});
		for (const id of ["late", "pending"])
			expect(await engine.waitForRun(id, AbortSignal.timeout(2000))).toEqual({
				status: "completed",
				value: { kind: "timeout" },
			});
	} finally {
		await engine.close();
		await db.close();
	}
});
