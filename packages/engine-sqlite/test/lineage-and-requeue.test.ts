import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { WorkflowDefinition } from "@tome/agent/engine";
import { applySqliteMigrations } from "@tome/spine/sqlite";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { expect, it } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";
import { openNodeSqliteEngine } from "../src/node.ts";
import { engineMigrations } from "../src/engine-schema.ts";

it("keeps settled ancestors through purge while a parked keyed descendant needs its lineage", async () => {
	const engine = await openNodeSqliteEngine(":memory:", { pollIntervalMs: 10 });
	engine.register({
		workflows: [
			{
				name: "root",
				async run(ctx) {
					await ctx.startChild("bridge1", {
						runId: "bridge1",
						workflow: "bridge1",
						input: null,
						parentClosePolicy: "abandon",
					});
					await ctx.waitForSignal("hold", [{ signal: "hold", key: "hold" }]);
					return null;
				},
			},
			{
				name: "bridge1",
				async run(ctx) {
					await ctx.startChild("bridge2", {
						runId: "bridge2",
						workflow: "bridge2",
						input: null,
						parentClosePolicy: "abandon",
					});
					return null;
				},
			},
			{
				name: "bridge2",
				async run(ctx) {
					await ctx.startChild("child", {
						runId: "child",
						workflow: "child",
						concurrencyKey: "shared",
						input: null,
						parentClosePolicy: "abandon",
					});
					return null;
				},
			},
			{
				name: "child",
				async run(ctx) {
					await ctx.waitForSignal("go", [{ signal: "go", key: "go" }]);
					return "resumed";
				},
			},
		],
		activities: {},
	});
	try {
		await engine.startRun({ runId: "root", workflow: "root", concurrencyKey: "shared", input: null });
		await expect.poll(async () => (await engine.getRunRecord("child"))?.status).toBe("suspended");
		await Promise.all([engine.waitForRun("bridge1"), engine.waitForRun("bridge2")]);
		expect(await engine.purgeSettledRuns()).toBe(0);
		expect(await engine.getRunRecord("bridge2")).toBeDefined();
		await engine.sendSignal({ runId: "child", signal: "go", key: "go", payload: null });
		expect(await engine.waitForRun("child", AbortSignal.timeout(2_000))).toEqual({
			status: "completed",
			value: "resumed",
		});
		await engine.cancelRun("root");
		expect(await engine.purgeSettledRuns()).toBe(4);
	} finally {
		await engine.close();
	}
});

it("readmits multiple same-key operator requeues after restart without reusing old ownership", async () => {
	const directory = mkdtempSync(join(tmpdir(), "tome-requeue-key-"));
	const path = join(directory, "engine.sqlite");
	let engine = await openNodeSqliteEngine(path, { pollIntervalMs: 10 });
	let peer: Awaited<ReturnType<typeof openNodeSqliteEngine>> | undefined;
	let active = 0;
	let maximum = 0;
	const recovered: WorkflowDefinition = {
		name: "recover",
		async run(ctx) {
			return ctx.step("work", "work", null);
		},
	};
	const activities = {
		work: async () => {
			active++;
			maximum = Math.max(active, maximum);
			try {
				await new Promise((resolve) => setTimeout(resolve, 20));
				return "recovered";
			} finally {
				active--;
			}
		},
	};
	try {
		engine.register({
			workflows: [
				{
					name: "recover",
					async run() {
						throw new Error("ordinary failure");
					},
				},
			],
			activities: {},
		});
		for (const runId of ["a", "b"]) {
			await engine.startRun({ runId, workflow: "recover", concurrencyKey: "same", input: null });
			expect((await engine.waitForRun(runId)).status).toBe("failed");
		}
		await engine.close();
		engine = await openNodeSqliteEngine(path, { worker: false, pollIntervalMs: 10 });
		expect(await engine.requeueFailedRun("a")).toBe(true);
		expect(await engine.requeueFailedRun("b")).toBe(true);
		await engine.close();
		engine = await openNodeSqliteEngine(path, { concurrency: 8, pollIntervalMs: 10 });
		peer = await openNodeSqliteEngine(path, { concurrency: 8, pollIntervalMs: 10 });
		engine.register({ workflows: [recovered], activities });
		peer.register({ workflows: [recovered], activities });
		expect(
			await Promise.all(["a", "b"].map((runId) => engine.waitForRun(runId, AbortSignal.timeout(2_000)))),
		).toEqual([
			{ status: "completed", value: "recovered" },
			{ status: "completed", value: "recovered" },
		]);
		expect(maximum).toBe(1);
	} finally {
		await engine.close();
		await peer?.close();
		rmSync(directory, { recursive: true, force: true });
	}
});

it("migrates old queued attempts without losing suspended key ownership or resetting fencing epochs", async () => {
	const database = await openNodeSqliteDatabase(":memory:");
	await applySqliteMigrations(
		database,
		engineMigrations("tome_engine_").filter((migration) => migration.version <= 2),
		{ table: "tome_engine_schema_version" },
	);
	for (const row of [
		{ id: "held", key: "held", status: "suspended", epoch: 7, wait: true },
		{ id: "outside", key: "held", status: "queued", epoch: 0, wait: false },
		{ id: "a", key: "same", status: "queued", epoch: 4, wait: false },
		{ id: "b", key: "same", status: "queued", epoch: 6, wait: false },
	]) {
		await database.run(
			`INSERT INTO tome_engine_runs (run_id, workflow, concurrency_key, status, input_json, lease_epoch, waiting_signals_json, created_at, updated_at) VALUES (?, 'resume', ?, ?, ?, ?, ?, 0, 0)`,
			row.id,
			row.key,
			row.status,
			JSON.stringify({ wait: row.wait }),
			row.epoch,
			row.wait ? JSON.stringify([{ signal: "go", key: "legacy" }]) : null,
		);
	}
	const engine = await SqliteDurableEngine.open(database, { concurrency: 8, pollIntervalMs: 10 });
	let active = 0;
	let maximum = 0;
	engine.register({
		workflows: [
			{
				name: "resume",
				async run(ctx, input: { wait: boolean }) {
					if (input.wait) await ctx.waitForSignal("gate", [{ signal: "go", key: "legacy" }]);
					return ctx.step("work", "work", null);
				},
			},
		],
		activities: {
			work: async () => {
				active++;
				maximum = Math.max(active, maximum);
				try {
					await new Promise((resolve) => setTimeout(resolve, 15));
					return "resumed";
				} finally {
					active--;
				}
			},
		},
	});
	try {
		await Promise.all(["a", "b"].map((runId) => engine.waitForRun(runId, AbortSignal.timeout(2_000))));
		expect((await engine.getRunRecord("outside"))?.status).toBe("queued");
		await engine.sendSignal({ runId: "held", signal: "go", key: "legacy", payload: null });
		await Promise.all(["held", "outside"].map((runId) => engine.waitForRun(runId, AbortSignal.timeout(2_000))));
		expect(maximum).toBe(1);
		expect(await database.get("SELECT lease_epoch FROM tome_engine_runs WHERE run_id = 'a'")).toEqual({
			lease_epoch: 5,
		});
		expect(await database.get("SELECT lease_epoch FROM tome_engine_runs WHERE run_id = 'b'")).toEqual({
			lease_epoch: 7,
		});
		expect(await database.get("SELECT lease_epoch FROM tome_engine_runs WHERE run_id = 'held'")).toEqual({
			lease_epoch: 8,
		});
	} finally {
		await engine.close();
		await database.close();
	}
});
