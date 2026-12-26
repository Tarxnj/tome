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
import { toNullableNumber, toNumber } from "./database.ts";
import { CancellationBatch, type PostgresEngineHost } from "./run-host.ts";
import { isSettledStatus } from "./engine-records.ts";
import { cascadeCancelTx } from "./run-settlement.ts";
import { admitRunTx } from "./run-admission.ts";

export async function createSchedule<I extends EngineJsonValue>(
	host: PostgresEngineHost,
	options: CreateScheduleOptions<I>,
): Promise<ScheduleRecord> {
	if (host.isClosing()) throw new Error("Engine is closed");
	const result = await host.schedules.create(options);
	if (result.created && !result.record.paused) {
		host.poke();
		await host.notifyChannelPeers("schedule");
	}
	return result.record;
}

export async function getSchedule(host: PostgresEngineHost, scheduleId: string): Promise<ScheduleRecord | undefined> {
	assertScheduleId(scheduleId);
	return host.schedules.get(scheduleId);
}

export async function listSchedules(
	host: PostgresEngineHost,
	options?: ListSchedulesOptions,
): Promise<readonly ScheduleRecord[]> {
	return host.schedules.list(snapshotScheduleFilter(options));
}

export async function updateSchedule<I extends EngineJsonValue>(
	host: PostgresEngineHost,
	scheduleId: string,
	patch: UpdateScheduleOptions<I>,
): Promise<ScheduleRecord | undefined> {
	if (host.isClosing()) throw new Error("Engine is closed");
	assertScheduleId(scheduleId);
	const updated = await host.schedules.update(scheduleId, patch);
	if (updated && !updated.paused) host.poke();
	return updated;
}

export async function pauseSchedule(host: PostgresEngineHost, scheduleId: string): Promise<boolean> {
	if (host.isClosing()) throw new Error("Engine is closed");
	assertScheduleId(scheduleId);
	return host.schedules.pause(scheduleId);
}

export async function resumeSchedule(host: PostgresEngineHost, scheduleId: string): Promise<boolean> {
	if (host.isClosing()) throw new Error("Engine is closed");
	assertScheduleId(scheduleId);
	const resumed = await host.schedules.resume(scheduleId);
	if (resumed) host.poke();
	return resumed;
}

export async function deleteSchedule(host: PostgresEngineHost, scheduleId: string): Promise<boolean> {
	if (host.isClosing()) throw new Error("Engine is closed");
	assertScheduleId(scheduleId);
	return host.schedules.delete(scheduleId);
}

export async function triggerSchedule(host: PostgresEngineHost, scheduleId: string): Promise<ScheduleTriggerResult> {
	if (host.isClosing()) throw new Error("Engine is closed");
	assertScheduleId(scheduleId);
	const now = host.now();
	const effects = new CancellationBatch();

	const result = await host.db.transaction(async (tx): Promise<ScheduleTriggerResult> => {
		const row = (
			await tx.query<ScheduleRow<string | number>>(
				`SELECT * FROM ${host.prefix}schedules WHERE schedule_id = $1 FOR UPDATE`,
				[scheduleId],
			)
		).rows[0];
		if (!row) throw new Error(`Unknown schedule: ${scheduleId}`);
		const record = decodeScheduleRecord(row);
		if (record.maxRuns !== undefined && record.runCount >= record.maxRuns) {
			await tx.query(
				`UPDATE ${host.prefix}schedules SET paused = 1, next_run_at = NULL, updated_at = $1 WHERE schedule_id = $2`,
				[now, scheduleId],
			);
			return { scheduleId, scheduledFor: now, action: "completed_cap" };
		}
		if (record.lastRunId !== undefined && record.overlap !== "allow") {
			const prev = (
				await tx.query<{ status: string }>(`SELECT status FROM ${host.prefix}runs WHERE run_id = $1`, [
					record.lastRunId,
				])
			).rows[0];
			if (prev && !isSettledStatus(prev.status)) {
				if (record.overlap === "skip") return { scheduleId, scheduledFor: now, action: "skipped_overlap" };
				await cascadeCancelTx(host, tx, record.lastRunId, `Superseded by schedule ${scheduleId}`, now, effects);
			}
		}
		const runId = `sched:${scheduleId}:manual:${now}:${host.uuid()}`;
		await admitRunTx(host, tx, {
			runId,
			workflow: record.workflow,
			...(record.version === undefined ? {} : { version: record.version }),
			...(record.concurrencyKey === undefined ? {} : { concurrencyKey: record.concurrencyKey }),
			input: record.input,
		});
		const nextCount = record.runCount + 1;
		const reachedCap = record.maxRuns !== undefined && nextCount >= record.maxRuns;
		await tx.query(
			`UPDATE ${host.prefix}schedules
				 SET last_run_at = $1, last_run_id = $2, run_count = $3, paused = $4, next_run_at = $5, updated_at = $1
				 WHERE schedule_id = $6`,
			[
				now,
				runId,
				nextCount,
				reachedCap ? 1 : toNumber(row.paused),
				reachedCap ? null : toNullableNumber(row.next_run_at),
				scheduleId,
			],
		);
		return { scheduleId, scheduledFor: now, action: "started", runId };
	});

	effects.publish(host);
	if (result.action === "started") {
		host.poke();
		await host.notifyChannelPeers("schedule");
	}
	return result;
}

export async function fireDueSchedules(host: PostgresEngineHost): Promise<void> {
	if (!host.worker || host.isClosing() || host.workflows.size === 0) return;
	const now = host.now();
	const effects = new CancellationBatch();

	await host.db.transaction(async (tx) => {
		const dueRows = (
			await tx.query<ScheduleRow<string | number>>(
				`SELECT * FROM ${host.prefix}schedules
					 WHERE paused = 0 AND next_run_at IS NOT NULL AND next_run_at <= $1
					 ORDER BY next_run_at ASC, schedule_id ASC
					 FOR UPDATE SKIP LOCKED`,
				[now],
			)
		).rows;
		for (const row of dueRows) {
			const record = decodeScheduleRecord(row);
			if (!host.resolveWorkflow(record.workflow, record.version)) continue;
			const scheduledFor = record.nextRunAt;
			if (scheduledFor === undefined) throw new Error("Due schedule has no next run time");
			if (record.maxRuns !== undefined && record.runCount >= record.maxRuns) {
				await tx.query(
					`UPDATE ${host.prefix}schedules SET paused = 1, next_run_at = NULL, updated_at = $1 WHERE schedule_id = $2`,
					[now, record.scheduleId],
				);
				continue;
			}
			const following = nextScheduleRun(record.spec, Math.max(now, scheduledFor));
			if (record.misfire === "skip" && nextScheduleRun(record.spec, scheduledFor) <= now) {
				await tx.query(
					`UPDATE ${host.prefix}schedules SET next_run_at = $1, updated_at = $2 WHERE schedule_id = $3`,
					[following, now, record.scheduleId],
				);
				continue;
			}
			if (record.lastRunId !== undefined && record.overlap !== "allow") {
				const prev = (
					await tx.query<{ status: string }>(`SELECT status FROM ${host.prefix}runs WHERE run_id = $1`, [
						record.lastRunId,
					])
				).rows[0];
				if (prev && !isSettledStatus(prev.status)) {
					if (record.overlap === "skip") {
						await tx.query(
							`UPDATE ${host.prefix}schedules SET next_run_at = $1, updated_at = $2 WHERE schedule_id = $3`,
							[following, now, record.scheduleId],
						);
						continue;
					}
					await cascadeCancelTx(
						host,
						tx,
						record.lastRunId,
						`Superseded by schedule ${record.scheduleId}`,
						now,
						effects,
					);
				}
			}
			const runId = `sched:${record.scheduleId}:${scheduledFor}`;
			const created = await admitRunTx(host, tx, {
				runId,
				workflow: record.workflow,
				...(record.version === undefined ? {} : { version: record.version }),
				...(record.concurrencyKey === undefined ? {} : { concurrencyKey: record.concurrencyKey }),
				input: record.input,
			});
			const nextCount = record.runCount + (created ? 1 : 0);
			const reachedCap = record.maxRuns !== undefined && nextCount >= record.maxRuns;
			await tx.query(
				`UPDATE ${host.prefix}schedules
					 SET last_run_at = $1, last_run_id = $2, run_count = $3, paused = $4, next_run_at = $5, updated_at = $6
					 WHERE schedule_id = $7`,
				[scheduledFor, runId, nextCount, reachedCap ? 1 : 0, reachedCap ? null : following, now, record.scheduleId],
			);
		}
	});

	effects.publish(host);
}
