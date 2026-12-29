import type { SqliteExecutor } from "@tome/kit/sqlite";
import type { CancellationEffects } from "./run-settlement.ts";
import { isSettledStatus } from "./engine-records.ts";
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
import type { SqliteEngineHost } from "./run-host.ts";
import { claimableWorkflows } from "./run-eligibility.ts";
import { admitRun } from "./run-admission.ts";
import { applyCancellations } from "./finish-run.ts";
import { updateScheduleRow } from "./schedule-store.ts";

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
	if (updated) host.poke();
	return updated;
}

export async function changeSchedule(
	host: SqliteEngineHost,
	scheduleId: string,
	action: "pause" | "resume" | "delete",
): Promise<boolean> {
	host.ensureWritable();
	if (host.isClosing()) throw new Error("Engine is closed");
	assertScheduleId(scheduleId);
	const changed = await host.schedules[action](scheduleId);
	if (changed) host.poke();
	return changed;
}

async function admitOccurrence(
	host: SqliteEngineHost,
	tx: SqliteExecutor,
	effects: CancellationEffects,
	record: ScheduleRecord,
	now: number,
	due?: { scheduledFor: number; following: number },
): Promise<string | undefined> {
	if (record.lastRunId !== undefined && record.overlap === "skip") {
		const previous = await tx.get<{ status: string }>(
			`SELECT status FROM ${host.prefix}runs WHERE run_id = ?`,
			record.lastRunId,
		);
		if (previous && !isSettledStatus(previous.status)) return;
	}
	const options = scheduleRunOptions(record, due?.scheduledFor ?? now, due === undefined ? host.uuid() : undefined);
	if (!(await admitRun(host, tx, options))) {
		if (due !== undefined) return;
		throw new Error("Manual schedule run ID already exists");
	}
	if (record.lastRunId !== undefined && record.overlap === "cancel_previous") {
		const reason = `Superseded by schedule ${record.scheduleId}`;
		const cascaded = await host.settlement.cancelTree(tx, record.lastRunId, reason, now, true);
		effects.settledImmediately.push(...cascaded.settledImmediately);
		effects.needsExecution.push(...cascaded.needsExecution);
	}
	await updateScheduleRow(
		tx,
		`UPDATE ${host.prefix}schedules
		 SET last_run_at = ?, last_run_id = ?, run_count = ?, paused = ?, next_run_at = ?, updated_at = ?
		 WHERE schedule_id = ?`,
		...scheduleRunValues(record, options.runId, now, due),
	);
	return options.runId;
}

async function scheduleTransaction<T>(
	host: SqliteEngineHost,
	reason: string,
	operation: (tx: SqliteExecutor, effects: CancellationEffects) => Promise<T>,
) {
	const { result, effects } = await host.db.transaction(async (tx) => {
		const effects: CancellationEffects = { settledImmediately: [], needsExecution: [] };
		return { result: await operation(tx, effects), effects };
	});
	applyCancellations(host, effects, reason);
	return result;
}

export async function triggerSchedule(host: SqliteEngineHost, scheduleId: string): Promise<ScheduleTriggerResult> {
	host.ensureWritable();
	if (host.isClosing()) throw new Error("Engine is closed");
	assertScheduleId(scheduleId);
	const now = host.now();
	const reason = `Superseded by schedule ${scheduleId}`;
	const result = await scheduleTransaction<ScheduleTriggerResult>(host, reason, async (tx, effects) => {
		const row = await tx.get<ScheduleRow>(`SELECT * FROM ${host.prefix}schedules WHERE schedule_id = ?`, scheduleId);
		if (!row) throw new Error(`Unknown schedule: ${scheduleId}`);
		if (row.max_runs !== null && row.run_count >= row.max_runs) {
			await updateScheduleRow(
				tx,
				`UPDATE ${host.prefix}schedules SET paused = 1, next_run_at = NULL, updated_at = ? WHERE schedule_id = ?`,
				now,
				scheduleId,
			);
			return { scheduleId, scheduledFor: now, action: "completed_cap" };
		}
		const record = decodeScheduleRecord(row);
		const runId = await admitOccurrence(host, tx, effects, record, now);
		if (runId === undefined) return { scheduleId, scheduledFor: now, action: "skipped_overlap" };
		return { scheduleId, scheduledFor: now, action: "started", runId };
	});

	if (result.action === "started") host.poke();
	return result;
}

export async function fireDueSchedules(host: SqliteEngineHost): Promise<void> {
	const eligible = claimableWorkflows(host.workflows, "schedule");
	const now = host.now();
	const due = `FROM ${host.prefix}schedules r
		WHERE paused = 0 AND next_run_at IS NOT NULL AND next_run_at <= ? AND ${eligible.sql}`;
	if (!(await host.db.get(`SELECT 1 ${due} LIMIT 1`, now, ...eligible.params))) return;

	await scheduleTransaction(host, "Superseded by schedule", async (tx, effects) => {
		const dueRows = await tx.all<ScheduleRow & { next_run_at: number }>(
			`SELECT * ${due} ORDER BY next_run_at ASC, schedule_id ASC`,
			now,
			...eligible.params,
		);
		for (const row of dueRows) {
			const record = decodeScheduleRecord(row);
			const scheduledFor = row.next_run_at;
			if (record.maxRuns !== undefined && record.runCount >= record.maxRuns) {
				await updateScheduleRow(
					tx,
					`UPDATE ${host.prefix}schedules SET paused = 1, next_run_at = NULL, updated_at = ? WHERE schedule_id = ?`,
					now,
					record.scheduleId,
				);
				continue;
			}
			const following = nextScheduleRun(record.spec, Math.max(now, scheduledFor));
			const missed = record.misfire === "skip" && nextScheduleRun(record.spec, scheduledFor) <= now;
			const runId = missed
				? undefined
				: await admitOccurrence(host, tx, effects, record, now, { scheduledFor, following });
			if (runId === undefined) {
				await updateScheduleRow(
					tx,
					`UPDATE ${host.prefix}schedules SET next_run_at = ?, updated_at = ? WHERE schedule_id = ?`,
					following,
					now,
					record.scheduleId,
				);
			}
		}
	});
}
