import {
	assertScheduleId,
	snapshotScheduleFilter,
	decodeScheduleRecord,
	scheduleRunOptions,
	scheduleRunValues,
	type ScheduleRow,
	nextScheduleRun,
	type CreateScheduleOptions,
	type EngineJsonValue,
	type ListSchedulesOptions,
	type ScheduleRecord,
	type ScheduleTriggerResult,
	type UpdateScheduleOptions,
} from "@tome/core/engine";
import { writeOne, toNumber, type PostgresExecutor, type PostgresValue } from "./database.ts";
import { CancellationBatch, type PostgresEngineHost } from "./run-host.ts";
import { isSettledStatus } from "./engine-records.ts";
import { cascadeCancelTx } from "./run-settlement.ts";
import { workerFilter } from "./run-claim.ts";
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

async function admitOccurrence(
	host: PostgresEngineHost,
	tx: PostgresExecutor,
	effects: CancellationBatch,
	record: ScheduleRecord,
	now: number,
	due?: { scheduledFor: number; following: number },
): Promise<string | undefined> {
	if (record.lastRunId !== undefined && record.overlap === "skip") {
		const previous = (
			await tx.query<{ status: string }>(`SELECT status FROM ${host.prefix}runs WHERE run_id = $1`, [
				record.lastRunId,
			])
		).rows[0];
		if (previous && !isSettledStatus(previous.status)) return;
	}
	const options = scheduleRunOptions(record, due?.scheduledFor ?? now, due === undefined ? host.uuid() : undefined);
	if (!(await admitRunTx(host, tx, options))) {
		if (due !== undefined) return;
		throw new Error("Manual schedule run ID already exists");
	}
	if (record.lastRunId !== undefined && record.overlap === "cancel_previous") {
		const reason = `Superseded by schedule ${record.scheduleId}`;
		await cascadeCancelTx(host, tx, record.lastRunId, reason, now, effects);
	}
	await writeOne(
		tx,
		"schedule",
		`UPDATE ${host.prefix}schedules
		 SET last_run_at = $1, last_run_id = $2, run_count = $3, paused = $4, next_run_at = $5, updated_at = $6
		 WHERE schedule_id = $7`,
		scheduleRunValues(record, options.runId, now, due),
	);
	return options.runId;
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
			await writeOne(
				tx,
				"schedule",
				`UPDATE ${host.prefix}schedules SET paused = 1, next_run_at = NULL, updated_at = $1 WHERE schedule_id = $2`,
				[now, scheduleId],
			);
			return { scheduleId, scheduledFor: now, action: "completed_cap" };
		}
		const runId = await admitOccurrence(host, tx, effects, record, now);
		if (runId === undefined) return { scheduleId, scheduledFor: now, action: "skipped_overlap" };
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
		const params: PostgresValue[] = [now];
		const dueRows = (
			await tx.query<ScheduleRow<string | number> & { next_run_at: number | string }>(
				`SELECT * FROM ${host.prefix}schedules r
 WHERE paused = 0 AND next_run_at <= $1 AND ${workerFilter(host, params, "schedule")}
 ORDER BY next_run_at ASC, schedule_id ASC
 FOR UPDATE SKIP LOCKED`,
				params,
			)
		).rows;
		for (const row of dueRows) {
			const record = decodeScheduleRecord(row);
			const scheduledFor = toNumber(row.next_run_at);
			if (record.maxRuns !== undefined && record.runCount >= record.maxRuns) {
				await writeOne(
					tx,
					"schedule",
					`UPDATE ${host.prefix}schedules SET paused = 1, next_run_at = NULL, updated_at = $1 WHERE schedule_id = $2`,
					[now, record.scheduleId],
				);
				continue;
			}
			const following = nextScheduleRun(record.spec, Math.max(now, scheduledFor));
			const missed = record.misfire === "skip" && nextScheduleRun(record.spec, scheduledFor) <= now;
			const runId = missed
				? undefined
				: await admitOccurrence(host, tx, effects, record, now, { scheduledFor, following });
			if (runId === undefined) {
				await writeOne(
					tx,
					"schedule",
					`UPDATE ${host.prefix}schedules SET next_run_at = $1, updated_at = $2 WHERE schedule_id = $3`,
					[following, now, record.scheduleId],
				);
			}
		}
	});

	effects.publish(host);
}
