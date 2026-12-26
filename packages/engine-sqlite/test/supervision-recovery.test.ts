import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { RunTerminalParticipant, WorkflowDefinition } from "@tome/core/engine";
import { applySqliteMigrations } from "@tome/spine/sqlite";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { expect, it, vi } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";
import { engineMigrations } from "../src/engine-schema.ts";
import { assertWorkerCrash } from "../../../test/fixtures/worker-crash.ts";

const worker = fileURLToPath(new URL("./fixtures/supervision-crash-worker.ts", import.meta.url));

it("rolls back queued cancellation and explicit requeue when a lifecycle participant refuses", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	await db.exec("CREATE TABLE test_scope (run_id TEXT PRIMARY KEY, generation INTEGER, live INTEGER)");
	let rejectTerminal = true;
	let rejectRestart = true;
	const participant: RunTerminalParticipant = {
		async beforeStart(transition, scope) {
			if (scope.kind !== "sqlite") throw new Error("Expected SQLite");
			if (transition.restart) {
				await scope.sql.run(
					"UPDATE test_scope SET generation = generation + 1, live = 1 WHERE run_id = ?",
					transition.runId,
				);
				if (rejectRestart) throw new Error("Requeue refused");
			} else await scope.sql.run("INSERT OR IGNORE INTO test_scope VALUES (?, 1, 1)", transition.runId);
		},
		async beforeTerminal(transition, scope) {
			if (scope.kind !== "sqlite") throw new Error("Expected SQLite");
			await scope.sql.run("UPDATE test_scope SET live = 0 WHERE run_id = ?", transition.runId);
			if (rejectTerminal) throw new Error("Cancellation refused");
		},
	};
	const engine = await SqliteDurableEngine.open(db, { worker: false, terminalParticipants: [participant] });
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
	try {
		await engine.startRun({ runId: "job", workflow: "job", input: null });
		await expect(engine.cancelRun("job")).rejects.toThrow("Cancellation refused");
		expect((await engine.getRunRecord("job"))?.status).toBe("queued");
		expect(await db.get("SELECT * FROM test_scope")).toEqual({ run_id: "job", generation: 1, live: 1 });
		rejectTerminal = false;
		expect(await engine.cancelRun("job")).toBe("cancelled");
		await expect(engine.requeueFailedRun("job")).rejects.toThrow("Requeue refused");
		expect((await engine.getRunRecord("job"))?.status).toBe("cancelled");
		expect(await db.get("SELECT * FROM test_scope")).toEqual({ run_id: "job", generation: 1, live: 0 });
		rejectRestart = false;
		expect(await engine.requeueFailedRun("job")).toBe(true);
		expect((await engine.getRunRecord("job"))?.status).toBe("queued");
		expect(await db.get("SELECT * FROM test_scope")).toEqual({ run_id: "job", generation: 2, live: 1 });
	} finally {
		await engine.close();
		await db.close();
	}
});
for (const mode of ["owned", "terminal"] as const)
	it(`recovers a SIGKILL during ${mode} drain without rerunning the completed body`, async () => {
		const directory = mkdtempSync(join(tmpdir(), "tome-supervision-kill-"));
		const path = join(directory, "engine.sqlite");
		const log = join(directory, "body.log");
		try {
			const processRun = spawn(process.execPath, ["--conditions=source", worker, mode, path, log], {
				stdio: ["ignore", "ignore", "pipe"],
			});
			let stderr = "";
			processRun.stderr.setEncoding("utf8");
			processRun.stderr.on("data", (chunk: string) => {
				stderr += chunk;
			});
			await new Promise<void>((resolve, reject) => {
				const timer = setTimeout(() => {
					processRun.kill("SIGKILL");
					reject(new Error(`Crash worker timeout: ${stderr}`));
				}, 15_000);
				processRun.once("close", () => {
					clearTimeout(timer);
					resolve();
				});
				processRun.once("error", (error) => {
					clearTimeout(timer);
					reject(error);
				});
			});
			assertWorkerCrash(processRun.exitCode, processRun.signalCode, stderr);
			const db = await openNodeSqliteDatabase(path);
			let bodyCalls = 0;
			const participant: RunTerminalParticipant = {
				async beforeStart(transition, scope) {
					if (scope.kind !== "sqlite") throw new Error("Expected SQLite");
					await scope.sql.run("INSERT OR IGNORE INTO test_scopes VALUES (?, 1)", transition.runId);
				},
				async beforeTerminal(transition, scope) {
					if (scope.kind !== "sqlite") throw new Error("Expected SQLite");
					await scope.sql.run("UPDATE test_scopes SET live = 0 WHERE run_id = ?", transition.runId);
				},
			};
			expect(await db.get("SELECT status FROM tome_engine_runs WHERE run_id = 'parent'")).toEqual({
				status: "completing",
			});
			expect(await db.get("SELECT live FROM test_scopes WHERE run_id = 'parent'")).toEqual({ live: 1 });
			const engine = await SqliteDurableEngine.open(db, { terminalParticipants: [participant], pollIntervalMs: 10 });
			try {
				engine.register({
					workflows: [
						{
							name: "parent",
							version: 2,
							async run() {
								bodyCalls++;
								throw new Error("Old body must not run");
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
				if (mode === "owned")
					await engine.sendSignal({ runId: "child", signal: "release", key: "release", payload: null });
				expect(await engine.waitForRun("parent", AbortSignal.timeout(5_000))).toEqual({
					status: "completed",
					value: "saved result",
				});
				expect(bodyCalls).toBe(0);
				expect(readFileSync(log, "utf8")).toBe("body\n");
				expect(await db.get("SELECT live FROM test_scopes WHERE run_id = 'parent'")).toEqual({ live: 0 });
			} finally {
				await engine.close();
				await db.close();
			}
		} finally {
			rmSync(directory, { recursive: true, force: true });
		}
	});

it("isolates a failing terminal participant and retries the saved outcome atomically", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	await db.exec("CREATE TABLE test_scopes (run_id TEXT PRIMARY KEY, live INTEGER NOT NULL)");
	let allow = false;
	let bodies = 0;
	const errors: unknown[] = [];
	const participant: RunTerminalParticipant = {
		async beforeStart(transition, scope) {
			if (scope.kind !== "sqlite") throw new Error("Expected SQLite");
			await scope.sql.run("INSERT OR IGNORE INTO test_scopes VALUES (?, 1)", transition.runId);
		},
		async beforeTerminal(transition, scope) {
			if (scope.kind !== "sqlite") throw new Error("Expected SQLite");
			await scope.sql.run("UPDATE test_scopes SET live = 0 WHERE run_id = ?", transition.runId);
			if (transition.runId === "blocked" && !allow) throw new Error("Retirement unavailable");
		},
	};
	const engine = await SqliteDurableEngine.open(db, {
		pollIntervalMs: 10,
		terminalParticipants: [participant],
		onError: (error) => errors.push(error),
	});
	engine.register({
		workflows: [
			{
				name: "job",
				supervision: "drain",
				async run() {
					bodies++;
					return "saved";
				},
			},
		],
		activities: {},
	});
	try {
		await engine.startRun({ runId: "blocked", workflow: "job", input: null });
		await engine.startRun({ runId: "independent", workflow: "job", input: null });
		expect(await engine.waitForRun("independent", AbortSignal.timeout(5_000))).toEqual({
			status: "completed",
			value: "saved",
		});
		expect((await engine.getRunRecord("blocked"))?.status).toBe("completing");
		expect(await db.get("SELECT live FROM test_scopes WHERE run_id = 'blocked'")).toEqual({ live: 1 });
		expect(errors.length).toBeGreaterThan(0);
		allow = true;
		expect(await engine.waitForRun("blocked", AbortSignal.timeout(5_000))).toEqual({
			status: "completed",
			value: "saved",
		});
		expect(bodies).toBe(2);
		expect(await db.get("SELECT live FROM test_scopes WHERE run_id = 'blocked'")).toEqual({ live: 0 });
	} finally {
		allow = true;
		await engine.close();
		await db.close();
	}
});

it.each(["parent", "child"])(
	"keeps a manual result across a rejected %s terminal hook and restart",
	async (blocked) => {
		const db = await openNodeSqliteDatabase(":memory:");
		let calls = 0;
		const child = { runId: "child", workflow: "child", input: { lane: 2 } };
		const parent: WorkflowDefinition = {
			name: "parent",
			supervision: "manual",
			async run(wf) {
				if (blocked === "child") await wf.startChild("child", child);
				return ++calls;
			},
		};
		const childBody = vi.fn(async () => null);
		const definitions = { workflows: [parent, { name: "child", run: childBody }], activities: {} };
		const errors: unknown[] = [];
		const failure = new Error("Retirement unavailable");
		let reject = true;
		const retired: string[] = [];
		const participant: RunTerminalParticipant = {
			beforeTerminal({ runId }) {
				if (runId === blocked && reject) throw failure;
				retired.push(runId);
			},
		};
		const options = {
			hostTimers: false,
			now: () => 1000,
			workerPartition: { field: "lane", value: 1 },
			onError: (error: unknown) => errors.push(error),
			terminalParticipants: [participant],
		};
		let engine = await SqliteDurableEngine.open(db, options);
		try {
			engine.register(definitions);
			await engine.startRun({ runId: "parent", workflow: "parent", input: { lane: 1 } });
			await engine.drive();
			expect(errors).toContain(failure);
			const beforeRestart = await engine.getRunRecord("parent");
			if (blocked === "parent") await engine.startRunForOwner("parent", child);
			const wake = await engine.nextWake();
			await engine.close();
			reject = false;
			engine = await SqliteDurableEngine.open(db, { ...options, workerPartition: { field: "lane", value: 2 } });
			engine.register(definitions);
			await engine.drive();
			expect(await engine.getRun("parent")).toEqual({ status: "completed", value: 1 });
			expect(calls).toBe(1);
			expect(retired).toContain(blocked);
			expect(wake).toEqual({ active: true, at: 1000 });
			if (blocked === "parent") {
				expect(beforeRestart).toMatchObject({
					status: "completing",
					candidateOutcome: { status: "completed", value: 1 },
				});
				expect(await engine.getRunRecord("child")).toMatchObject({ cancelRequested: true });
				expect(await engine.getRun("child")).toEqual({ status: "cancelled", reason: "Owner run ended" });
			} else {
				expect(beforeRestart?.status).toBe("completed");
				expect(await engine.getRun("child")).toEqual({ status: "cancelled", reason: "Parent run ended" });
			}
			expect(childBody).not.toHaveBeenCalled();
			expect(retired).toContain("child");
		} finally {
			await engine.close();
			await db.close();
		}
	},
);

for (const [ending, supervision] of [
	["version", "drain"],
	["reclaim", "drain"],
	["reclaim", "manual"],
] as const)
	it(`routes ${ending} failure through terminal participants with ${supervision} supervision`, async () => {
		const db = await openNodeSqliteDatabase(":memory:");
		await db.exec("CREATE TABLE terminal_log (run_id TEXT PRIMARY KEY, status TEXT)");
		let bodies = 0;
		let ready = false;
		const participant: RunTerminalParticipant = {
			async beforeTerminal(transition, scope) {
				if (!ready) throw new Error("Retirement unavailable during recovery");
				if (scope.kind !== "sqlite") throw new Error("Expected SQLite");
				await scope.sql.run("INSERT INTO terminal_log VALUES (?, ?)", transition.runId, transition.outcome.status);
			},
		};
		let engine = await SqliteDurableEngine.open(db, {
			worker: false,
			maxReclaims: 0,
			now: () => 10_000,
			terminalParticipants: [participant],
		});
		engine.register({
			workflows: [
				{
					name: "job",
					version: 1,
					supervision,
					async run() {
						return null;
					},
				},
			],
			activities: {},
		});
		try {
			await engine.startRun({ runId: "job", workflow: "job", input: null });
			if (ending === "reclaim") {
				await db.run(
					"UPDATE tome_engine_runs SET status = 'running', lease_owner = 'lost', lease_epoch = 1, lease_expires_at = 9999, concurrency_acquired = 1 WHERE run_id = 'job'",
				);
				expect(await engine.recover()).toBe(1);
				expect((await engine.getRunRecord("job"))?.status).toBe("completing");
			}
			await engine.close();
			ready = true;
			engine = await SqliteDurableEngine.open(db, {
				missingCodePolicy: "fail",
				pollIntervalMs: 10,
				maxReclaims: 0,
				terminalParticipants: [participant],
			});
			engine.register({
				workflows: [
					{
						name: "job",
						version: ending === "version" ? 2 : 1,
						async run() {
							bodies++;
							return null;
						},
					},
				],
				activities: {},
			});
			const outcome = await engine.waitForRun("job", AbortSignal.timeout(5_000));
			expect(outcome.status).toBe("failed");
			if (outcome.status === "failed")
				expect(outcome.error.code).toBe(ending === "version" ? "WORKFLOW_VERSION_MISMATCH" : "RESTART_LIMIT");
			expect(bodies).toBe(0);
			expect(await db.all("SELECT * FROM terminal_log")).toEqual([{ run_id: "job", status: "failed" }]);
		} finally {
			await engine.close();
			await db.close();
		}
	});

it("migrates old runs without enabling newly registered supervision", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	await applySqliteMigrations(
		db,
		engineMigrations("tome_engine_").filter((migration) => migration.version <= 3),
		{ table: "tome_engine_schema_version" },
	);
	await db.run(
		"INSERT INTO tome_engine_runs (run_id, workflow, status, input_json, created_at, updated_at) VALUES ('old', 'parent', 'queued', 'null', 0, 0)",
	);
	const engine = await SqliteDurableEngine.open(db, { pollIntervalMs: 10 });
	engine.register({
		workflows: [
			{
				name: "parent",
				supervision: "drain",
				async run(wf) {
					await wf.startChild("child", { runId: "child", workflow: "child", input: null });
					return "legacy";
				},
			},
			{
				name: "child",
				async run(wf) {
					await wf.waitForSignal("hold", [{ signal: "hold", key: "hold" }]);
					return null;
				},
			},
		],
		activities: {},
	});
	try {
		expect(await engine.waitForRun("old", AbortSignal.timeout(5_000))).toEqual({
			status: "completed",
			value: "legacy",
		});
		expect((await engine.getRunRecord("old"))?.supervision).toBeUndefined();
		expect((await engine.getRunRecord("child"))?.supervision).toBeUndefined();
		expect(await engine.getRun("child")).toEqual({ status: "running" });
	} finally {
		await engine.close();
		await db.close();
	}
});
