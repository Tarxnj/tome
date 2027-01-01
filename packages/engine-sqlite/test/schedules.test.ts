import { checkWorkflowRevision } from "../../../test/workflow-revision.ts";
import { expectPresent } from "../../../test/expect-present.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineCheckpointTask, type WorkflowDefinition } from "@tome/core/engine";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import { describe, expect, it } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";

describe("SQLite durable schedules and checkpoint tasks", () => {
	it("fires interval and cron schedules durably, honors overlap/misfire/maxRuns, and survives reopen", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-schedules-"));
		const dbPath = join(dir, "sched.sqlite");
		let clock = Date.UTC(2026, 3, 1, 9, 59, 0);
		const fired: string[] = [];

		const pingWf: WorkflowDefinition<{ label: string }, string> = {
			name: "sched.ping",
			async run(wf, input) {
				const out = (await wf.step("hit", "hit", `${input.label}:${wf.runId}`)) as string;
				return out;
			},
		};
		const activities = {
			hit: async (value: string) => {
				fired.push(value);
				return value;
			},
		};

		try {
			const db1 = await openNodeSqliteDatabase(dbPath);
			const engine1 = await SqliteDurableEngine.open(db1, {
				hostTimers: false,
				now: () => clock,
				ownsDb: true,
			});
			engine1.register({ workflows: [pingWf], activities });
			try {
				const created = await engine1.createSchedule({
					scheduleId: "hourly-report",
					spec: { kind: "cron", expression: "0 * * * *" },
					workflow: "sched.ping",
					input: { label: "hourly" },
					maxRuns: 2,
				});
				expect(created.nextRunAt).toBe(Date.UTC(2026, 3, 1, 10, 0, 0));
				expect(created.paused).toBe(false);

				const dup = await engine1.createSchedule({
					scheduleId: "hourly-report",
					spec: { kind: "cron", expression: "30 * * * *" },
					workflow: "sched.ping",
					input: { label: "other" },
				});
				expect(dup.spec).toEqual({ kind: "cron", expression: "0 * * * *" });

				const wakeBefore = await engine1.drive();
				expect(wakeBefore.at).toBe(Date.UTC(2026, 3, 1, 10, 0, 0));
				expect(fired).toHaveLength(0);

				clock = Date.UTC(2026, 3, 1, 10, 0, 0);
				const wakeAfter1 = await engine1.drive();
				expect(fired).toHaveLength(1);
				expect(wakeAfter1.at).toBe(Date.UTC(2026, 3, 1, 11, 0, 0));
			} finally {
				await engine1.close();
			}

			const db2 = await openNodeSqliteDatabase(dbPath);
			const engine2 = await SqliteDurableEngine.open(db2, {
				hostTimers: false,
				now: () => clock,
				ownsDb: true,
			});
			engine2.register({ workflows: [pingWf], activities });
			try {
				const persisted = await engine2.getSchedule("hourly-report");
				expect(persisted?.runCount).toBe(1);
				expect(persisted?.nextRunAt).toBe(Date.UTC(2026, 3, 1, 11, 0, 0));

				clock = Date.UTC(2026, 3, 1, 11, 0, 0);
				const wakeAfter2 = await engine2.drive();
				expect(fired).toHaveLength(2);
				expect(wakeAfter2.at).toBeUndefined();

				const capped = await engine2.getSchedule("hourly-report");
				expect(capped?.runCount).toBe(2);
				expect(capped?.paused).toBe(true);
				expect(capped?.nextRunAt).toBeUndefined();

				const manual = await engine2.triggerSchedule("hourly-report");
				expect(manual.action).toBe("completed_cap");
			} finally {
				await engine2.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("enforces skip and cancel_previous overlap policies and skip misfire policy", async () => {
		let clock = 1_000;
		const db = await openNodeSqliteDatabase(":memory:");
		const engine = await SqliteDurableEngine.open(db, {
			hostTimers: false,
			now: () => clock,
			ownsDb: true,
		});
		const wf: WorkflowDefinition<{ tag: string }, string> = {
			name: "sched.waiter",
			async run(wfCtx, input) {
				await wfCtx.waitForSignal("hold", [{ signal: "go", key: "k" }]);
				return input.tag;
			},
		};
		engine.register({ workflows: [wf], activities: {} });
		try {
			await engine.createSchedule({
				scheduleId: "skip-overlap",
				spec: { kind: "interval", everyMs: 100 },
				workflow: "sched.waiter",
				input: { tag: "a" },
				overlap: "skip",
			});
			clock = 1_100;
			await engine.drive();
			const afterFirst = await engine.getSchedule("skip-overlap");
			expect(afterFirst?.runCount).toBe(1);
			const firstRunId = expectPresent(expectPresent(afterFirst).lastRunId);

			clock = 1_200;
			await engine.drive();
			const afterSkip = await engine.getSchedule("skip-overlap");
			expect(afterSkip?.runCount).toBe(1);
			expect(afterSkip?.nextRunAt).toBe(1_300);

			await engine.updateSchedule("skip-overlap", { overlap: "cancel_previous" });
			clock = 1_300;
			await engine.drive();
			const firstOutcome = await engine.getRun(firstRunId);
			expect(firstOutcome?.status).toBe("cancelled");
			const afterSupersede = await engine.getSchedule("skip-overlap");
			expect(afterSupersede?.runCount).toBe(2);

			clock = 2_000;
			await engine.createSchedule({
				scheduleId: "misfire-skip",
				spec: { kind: "interval", everyMs: 100 },
				workflow: "sched.waiter",
				input: { tag: "m" },
				misfire: "skip",
			});
			clock = 2_500;
			await engine.drive();
			const misfired = await engine.getSchedule("misfire-skip");
			expect(misfired?.runCount).toBe(0);
			expect(misfired?.nextRunAt).toBe(2_600);

			expect(await engine.pauseSchedule("misfire-skip")).toBe(true);
			expect((await engine.getSchedule("misfire-skip"))?.paused).toBe(true);
			expect(await engine.resumeSchedule("misfire-skip")).toBe(true);
			expect((await engine.getSchedule("misfire-skip"))?.paused).toBe(false);
			expect(await engine.deleteSchedule("misfire-skip")).toBe(true);
			expect(await engine.getSchedule("misfire-skip")).toBeUndefined();
		} finally {
			await engine.close();
		}
	});

	it("executes defineCheckpointTask phases across sleep, signal, and abort without deterministic workflow code", async () => {
		const clock = 10_000;
		const log: string[] = [];
		const task = defineCheckpointTask<
			{ item: string },
			{ phase: "fetch" } | { phase: "await_approval"; token: string } | { phase: "finalize"; approved: boolean },
			{ item: string; approved: boolean }
		>({
			name: "app.approvalTask",
			onNoProgress: "fail",
			initial: () => ({ phase: "fetch" }),
			phases: {
				async fetch({ input }) {
					log.push(`fetch:${input.item}:${Math.random().toFixed(2)}`);
					return {
						status: "sleeping",
						checkpoint: { phase: "await_approval", token: `tok-${input.item}` },
						signals: [{ signal: "approve", key: input.item }],
					};
				},
				async await_approval({ checkpoint, wake }) {
					const approved =
						wake?.kind === "signal" &&
						typeof wake.value === "object" &&
						wake.value !== null &&
						"ok" in wake.value &&
						wake.value.ok === true;
					log.push(`approved:${checkpoint.token}:${approved}`);
					return { status: "running", checkpoint: { phase: "finalize", approved } };
				},
				async finalize({ input, checkpoint }) {
					log.push(`finalize:${input.item}`);
					return { status: "completed", result: { item: input.item, approved: checkpoint.approved } };
				},
			},
			async abort({ checkpoint }) {
				log.push(`aborted:${checkpoint.phase}`);
			},
		});

		const db = await openNodeSqliteDatabase(":memory:");
		const engine = await SqliteDurableEngine.open(db, { hostTimers: false, now: () => clock, ownsDb: true });
		engine.register({ workflows: [task.workflow], activities: task.activities });
		try {
			await engine.startRun({ runId: "cp-1", workflow: task.name, input: { item: "order-7" } });
			await engine.drive();
			expect((await engine.getRunRecord("cp-1"))?.status).toBe("suspended");

			await engine.sendSignal({ runId: "cp-1", signal: "approve", key: "order-7", payload: { ok: true } });
			await engine.drive();
			expect(await engine.getRun("cp-1")).toEqual({
				status: "completed",
				value: { item: "order-7", approved: true },
			});

			await engine.startRun({ runId: "cp-2", workflow: task.name, input: { item: "order-8" } });
			await engine.drive();
			await engine.cancelRun("cp-2", "user cancelled");
			await engine.drive();
			expect((await engine.getRun("cp-2"))?.status).toBe("cancelled");
			expect(log).toContain("aborted:await_approval");
		} finally {
			await engine.close();
		}
	});
});

it("reopens the recorded initial checkpoint and completes without rerunning finished application phases", async () => {
	const folder = mkdtempSync(join(tmpdir(), "tome-phase-"));
	const path = join(folder, "phases.sqlite");
	const tokens: string[] = [];
	let reads = 0;
	const task = defineCheckpointTask<
		null,
		{ phase: "read"; token: string } | { phase: "finish"; token: string },
		string
	>({
		name: "phase-reopen",
		initial() {
			const token = crypto.randomUUID();
			tokens.push(token);
			return { phase: "read", token };
		},
		phases: {
			async read({ checkpoint }) {
				reads++;
				return {
					status: "sleeping",
					checkpoint: { phase: "finish", token: checkpoint.token },
					signals: [{ signal: "continue", key: "signal" }],
				};
			},
			async finish({ checkpoint }) {
				return { status: "completed", result: checkpoint.token };
			},
		},
	});
	const open = async () => {
		const engine = await SqliteDurableEngine.open(await openNodeSqliteDatabase(path), {
			ownsDb: true,
			hostTimers: false,
		});
		engine.register({ workflows: [task.workflow], activities: task.activities });
		return engine;
	};
	try {
		const first = await open();
		try {
			await first.startRun({ workflow: task.name, runId: "checkpoint", input: null });
			await first.drive();
		} finally {
			await first.close();
		}
		const second = await open();
		try {
			await second.sendSignal({ runId: "checkpoint", signal: "continue", key: "signal", payload: null });
			await second.drive();
			expect(await second.getRun("checkpoint")).toEqual({ status: "completed", value: tokens[0] });
			expect(tokens).toHaveLength(1);
			expect(reads).toBe(1);
		} finally {
			await second.close();
		}
	} finally {
		rmSync(folder, { recursive: true, force: true });
	}
});

it("re-arms the host wake timer for the next schedule without ongoing runs", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const alarms: unknown[] = [];
	const tick = Promise.withResolvers<void>();
	const engine = await SqliteDurableEngine.open(db, {
		ownsDb: true,
		pollIntervalMs: 60000,
		onWake: (wake) => {
			alarms.push(wake);
		},
	});
	try {
		engine.register({
			activities: {},
			workflows: [
				{
					name: "tick",
					run: async () => {
						tick.resolve();
						return null;
					},
				},
			],
		});
		await engine.createSchedule({
			scheduleId: "fresh",
			workflow: "tick",
			spec: { kind: "interval", everyMs: 150 },
			maxRuns: 1,
			input: null,
		});
		await tick.promise;
		expect(alarms.length).toBeGreaterThan(0);
	} finally {
		await engine.close();
	}
}, 3000);

it.each([1, 2])("keeps version %i through registration, restart, completion and cancellation", async (pinned) => {
	const folder = mkdtempSync(join(tmpdir(), "tome-versions-"));
	const path = join(folder, "versions.sqlite");
	const events: string[] = [];
	function build(version: number) {
		return defineCheckpointTask<null, { phase: "await"; origin: number }, number[]>({
			name: "order",
			version,
			initial: () => ({ phase: "await", origin: version }),
			phases: {
				async await({ checkpoint, wake }) {
					if (!wake) return { status: "sleeping", checkpoint, signals: [{ signal: "accept", key: "order" }] };
					return { status: "completed", result: [checkpoint.origin, version] };
				},
			},
			async abort({ checkpoint }) {
				events.push(`${checkpoint.origin} cancelled by ${version}`);
			},
		});
	}
	const open = async (versions: number[]) => {
		const engine = await SqliteDurableEngine.open(await openNodeSqliteDatabase(path), {
			ownsDb: true,
			hostTimers: false,
		});
		for (const version of versions) {
			const task = build(version);
			engine.register({ workflows: [task.workflow], activities: task.activities });
		}
		return engine;
	};
	try {
		const first = await open([pinned]);
		try {
			for (const runId of ["accept", "cancel"])
				await first.startRun({ runId, workflow: "order", version: pinned, input: null });
			await first.drive();
		} finally {
			await first.close();
		}
		const db = await openNodeSqliteDatabase(path);
		try {
			// Earlier writers recorded unqualified activity names even on version 2.
			await db.run(
				"UPDATE tome_engine_journal SET activity = replace(activity, '@2', '') WHERE activity IS NOT NULL",
			);
		} finally {
			await db.close();
		}
		const second = await open([pinned, 3 - pinned]);
		try {
			await second.startRun({ runId: "latest", workflow: "order", input: null });
			await second.cancelRun("cancel", "cancel order");
			for (const runId of ["accept", "latest"])
				await second.sendSignal({ runId, signal: "accept", key: "order", payload: null });
			await second.drive();
			expect(await second.getRun("accept")).toEqual({ status: "completed", value: [pinned, pinned] });
			expect(await second.getRun("latest")).toEqual({ status: "completed", value: [2, 2] });
			expect((await second.getRun("cancel"))?.status).toBe("cancelled");
			expect(events).toEqual([`${pinned} cancelled by ${pinned}`]);
		} finally {
			await second.close();
		}
	} finally {
		rmSync(folder, { recursive: true, force: true });
	}
});

it("keeps in-flight versions across upgrades and accepts only the named previous activity", async () => {
	const folder = mkdtempSync(join(tmpdir(), "tome-version-"));
	try {
		await checkWorkflowRevision(async () =>
			SqliteDurableEngine.open(await openNodeSqliteDatabase(join(folder, "version.sqlite")), {
				ownsDb: true,
				pollIntervalMs: 10,
			}),
		);
	} finally {
		rmSync(folder, { recursive: true, force: true });
	}
}, 30000);
