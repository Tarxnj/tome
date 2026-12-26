import type { CancellationEffects } from "./run-settlement.ts";
import { isSettledStatus } from "./engine-records.ts";
import {
	assertScheduleId,
	snapshotScheduleFilter,
	decodeScheduleRecord,
	type ScheduleRow,
	nextScheduleRun,
	type CreateScheduleOptions,
	type EngineJsonValue,
	type ListSchedulesOptions,
	type ScheduleRecord,
	type ScheduleTriggerResult,
	type UpdateScheduleOptions,
} from "@tome/core/engine";
import type { SqliteEngineHost } from "./run-host.ts";
import { admitRun } from "./run-admission.ts";
import { applyCancellations } from "./finish-run.ts";

export async function createSchedule<I extends EngineJsonValue>(
	host: SqliteEngineHost,
	options: CreateScheduleOptions<I>,
): Promise<ScheduleRecord> {
	host.ensureWritable();
	if (host.isClosing()) throw new Error("Engine is closed");
	const result = await host.schedules.create(options);
	if (result.created && !result.record.paused) host.poke();
	return result.record;
}

export async function getSchedule(host: SqliteEngineHost, scheduleId: string): Promise<ScheduleRecord | undefined> {
	assertScheduleId(scheduleId);
	return host.schedules.get(scheduleId);
}

export async function listSchedules(
	host: SqliteEngineHost,
	options?: ListSchedulesOptions,
): Promise<readonly ScheduleRecord[]> {
	return host.schedules.list(snapshotScheduleFilter(options));
}

export async function updateSchedule<I extends EngineJsonValue>(
	host: SqliteEngineHost,
	scheduleId: string,
	patch: UpdateScheduleOptions<I>,
): Promise<ScheduleRecord | undefined> {
	host.ensureWritable();
	if (host.isClosing()) throw new Error("Engine is closed");
	assertScheduleId(scheduleId);
	const updated = await host.schedules.update(scheduleId, patch);
	if (updated && !updated.paused) host.poke();
	return updated;
}

export async function pauseSchedule(host: SqliteEngineHost, scheduleId: string): Promise<boolean> {
	host.ensureWritable();
	if (host.isClosing()) throw new Error("Engine is closed");
	assertScheduleId(scheduleId);
	return host.schedules.pause(scheduleId);
}

export async function resumeSchedule(host: SqliteEngineHost, scheduleId: string): Promise<boolean> {
	host.ensureWritable();
	if (host.isClosing()) throw new Error("Engine is closed");
	assertScheduleId(scheduleId);
	const resumed = await host.schedules.resume(scheduleId);
	if (resumed) host.poke();
	return resumed;
}

export async function deleteSchedule(host: SqliteEngineHost, scheduleId: string): Promise<boolean> {
	host.ensureWritable();
	if (host.isClosing()) throw new Error("Engine is closed");
	assertScheduleId(scheduleId);
	return host.schedules.delete(scheduleId);
}

export async function triggerSchedule(host: SqliteEngineHost, scheduleId: string): Promise<ScheduleTriggerResult> {
	host.ensureWritable();
	if (host.isClosing()) throw new Error("Engine is closed");
	assertScheduleId(scheduleId);
	const now = host.now();
	const cancelSideEffects: CancellationEffects = { settledImmediately: [], needsExecution: [] };

	const result = await host.db.transaction(async (tx): Promise<ScheduleTriggerResult> => {
		const row = await tx.get<ScheduleRow>(`SELECT * FROM ${host.prefix}schedules WHERE schedule_id = ?`, scheduleId);
		if (!row) throw new Error(`Unknown schedule: ${scheduleId}`);
		if (row.max_runs !== null && row.run_count >= row.max_runs) {
			await tx.run(
				`UPDATE ${host.prefix}schedules SET paused = 1, next_run_at = NULL, updated_at = ? WHERE schedule_id = ?`,
				now,
				scheduleId,
			);
			return { scheduleId, scheduledFor: now, action: "completed_cap" };
		}
		const record = decodeScheduleRecord(row);
		if (record.lastRunId !== undefined && record.overlap !== "allow") {
			const prev = await tx.get<{ status: string }>(
				`SELECT status FROM ${host.prefix}runs WHERE run_id = ?`,
				record.lastRunId,
			);
			if (prev && !isSettledStatus(prev.status)) {
				if (record.overlap === "skip") {
					return { scheduleId, scheduledFor: now, action: "skipped_overlap" };
				}
				const cascaded = await host.settlement.cancelTree(
					tx,
					record.lastRunId,
					`Superseded by schedule ${scheduleId}`,
					now,
					true,
				);
				cancelSideEffects.settledImmediately.push(...cascaded.settledImmediately);
				cancelSideEffects.needsExecution.push(...cascaded.needsExecution);
			}
		}
		const runId = `sched:${scheduleId}:manual:${now}:${host.uuid()}`;
		await admitRun(host, tx, {
			runId,
			workflow: record.workflow,
			...(record.version === undefined ? {} : { version: record.version }),
			...(record.concurrencyKey === undefined ? {} : { concurrencyKey: record.concurrencyKey }),
			input: record.input,
		});
		const nextCount = record.runCount + 1;
		const reachedCap = record.maxRuns !== undefined && nextCount >= record.maxRuns;
		await tx.run(
			`UPDATE ${host.prefix}schedules
				 SET last_run_at = ?, last_run_id = ?, run_count = ?, paused = ?, next_run_at = ?, updated_at = ?
				 WHERE schedule_id = ?`,
			now,
			runId,
			nextCount,
			reachedCap ? 1 : row.paused,
			reachedCap ? null : row.next_run_at,
			now,
			scheduleId,
		);
		return { scheduleId, scheduledFor: now, action: "started", runId };
	});

	applyCancellations(host, cancelSideEffects, `Superseded by schedule ${scheduleId}`);
	if (result.action === "started") host.poke();
	return result;
}

export async function fireDueSchedules(host: SqliteEngineHost): Promise<boolean> {
	if (!host.worker || host.isClosing() || host.workflows.size === 0) return false;
	const now = host.now();
	const cancelSideEffects: CancellationEffects = { settledImmediately: [], needsExecution: [] };

	const startedAny = await host.db.transaction(async (tx) => {
		const dueRows = await tx.all<ScheduleRow>(
			`SELECT * FROM ${host.prefix}schedules
				 WHERE paused = 0 AND next_run_at IS NOT NULL AND next_run_at <= ?
				 ORDER BY next_run_at ASC, schedule_id ASC`,
			now,
		);
		if (dueRows.length === 0) return false;
		let started = false;
		for (const row of dueRows) {
			const record = decodeScheduleRecord(row);
			if (!host.resolveWorkflow(record.workflow, record.version)) continue;
			const scheduledFor = record.nextRunAt;
			if (scheduledFor === undefined) throw new Error("Due schedule has no next run time");
			if (record.maxRuns !== undefined && record.runCount >= record.maxRuns) {
				await tx.run(
					`UPDATE ${host.prefix}schedules SET paused = 1, next_run_at = NULL, updated_at = ? WHERE schedule_id = ?`,
					now,
					record.scheduleId,
				);
				continue;
			}
			const following = nextScheduleRun(record.spec, Math.max(now, scheduledFor));
			if (record.misfire === "skip" && nextScheduleRun(record.spec, scheduledFor) <= now) {
				await tx.run(
					`UPDATE ${host.prefix}schedules SET next_run_at = ?, updated_at = ? WHERE schedule_id = ?`,
					following,
					now,
					record.scheduleId,
				);
				continue;
			}
			if (record.lastRunId !== undefined && record.overlap !== "allow") {
				const prev = await tx.get<{ status: string }>(
					`SELECT status FROM ${host.prefix}runs WHERE run_id = ?`,
					record.lastRunId,
				);
				if (prev && !isSettledStatus(prev.status)) {
					if (record.overlap === "skip") {
						await tx.run(
							`UPDATE ${host.prefix}schedules SET next_run_at = ?, updated_at = ? WHERE schedule_id = ?`,
							following,
							now,
							record.scheduleId,
						);
						continue;
					}
					const cascaded = await host.settlement.cancelTree(
						tx,
						record.lastRunId,
						`Superseded by schedule ${record.scheduleId}`,
						now,
						true,
					);
					cancelSideEffects.settledImmediately.push(...cascaded.settledImmediately);
					cancelSideEffects.needsExecution.push(...cascaded.needsExecution);
				}
			}
			const runId = `sched:${record.scheduleId}:${scheduledFor}`;
			const created = await admitRun(host, tx, {
				runId,
				workflow: record.workflow,
				...(record.version === undefined ? {} : { version: record.version }),
				...(record.concurrencyKey === undefined ? {} : { concurrencyKey: record.concurrencyKey }),
				input: record.input,
			});
			const nextCount = record.runCount + (created ? 1 : 0);
			const reachedCap = record.maxRuns !== undefined && nextCount >= record.maxRuns;
			await tx.run(
				`UPDATE ${host.prefix}schedules
					 SET last_run_at = ?, last_run_id = ?, run_count = ?, paused = ?, next_run_at = ?, updated_at = ?
					 WHERE schedule_id = ?`,
				scheduledFor,
				runId,
				nextCount,
				reachedCap ? 1 : 0,
				reachedCap ? null : following,
				now,
				record.scheduleId,
			);
			if (created) started = true;
		}
		return started;
	});

	applyCancellations(host, cancelSideEffects, `Superseded by schedule`);
	return startedAny;
}
