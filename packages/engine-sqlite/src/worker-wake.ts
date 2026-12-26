import { claimableWorkflows, claimableSuspensions, type workerPartition } from "./run-eligibility.ts";
import { workerCapacitySql } from "./worker-capacity.ts";
import { readyToSettleSql } from "./run-settlement.ts";
import type { EngineWakeSchedule } from "./engine-api.ts";
import type { SqliteEngineHost } from "./run-host.ts";

export function eligibleRuns(
	host: SqliteEngineHost,
	partition: ReturnType<typeof workerPartition> | null = host.partition,
) {
	const claimable = claimableWorkflows(host.workflows, host.missingCodePolicy);
	const suspended = claimableSuspensions(host.workflows, host.activities, claimable);
	const sql = `((r.status = 'queued' AND ${claimable.sql}) OR (${suspended.sql}))`;
	const params = [...claimable.params, ...suspended.params];
	return forWorker({ sql, params }, partition);
}

export function forWorker(
	{ sql, params }: ReturnType<typeof claimableWorkflows>,
	partition: ReturnType<typeof workerPartition> | null,
) {
	return partition
		? { sql: `${sql} AND ${partition.column} IS ?`, params: [...params, partition.value] }
		: { sql, params };
}

export async function listRunnablePartitions(host: SqliteEngineHost): Promise<number[]> {
	if (!host.partition) throw new Error("Configure workerPartition to discover partitions");
	const eligible = eligibleRuns(host, null);
	const rows = await host.db.all<{ id: number | null }>(
		`SELECT DISTINCT ${host.partition.column} AS id FROM ${host.prefix}runs r
			 WHERE r.status='running' OR (r.status='suspended' AND r.wake_at <= ?) OR (${eligible.sql})`,
		host.now(),
		...eligible.params,
	);
	return rows.flatMap((row) => (row.id === null ? [] : [row.id]));
}

export async function nextWake(host: SqliteEngineHost): Promise<EngineWakeSchedule> {
	if (host.isClosing()) return { active: false };
	const now = host.now();
	let row:
		| {
				readonly active: number;
				readonly runnable: number;
				readonly next_wake_at: number | null;
				readonly next_lease_at: number | null;
				readonly next_schedule_at: number | null;
		  }
		| undefined;
	if (host.worker) {
		const eligible = eligibleRuns(host);
		const scheduling = workerCapacitySql({
			prefix: host.prefix,
			workerId: host.workerId,
			active: host.active,
			borrowedSlots: host.borrowedSlots,
			childWaits: host.activityChildWaits,
		});
		row = await host.db.get<{
			readonly active: number;
			readonly runnable: number;
			readonly next_wake_at: number | null;
			readonly next_lease_at: number | null;
			readonly next_schedule_at: number | null;
		}>(
			`${scheduling.cte}
				 SELECT
				   EXISTS (SELECT 1 FROM ${host.prefix}runs WHERE status IN ('queued', 'running', 'completing')) AS active,
				   (
				     EXISTS (
				       SELECT 1 FROM ${host.prefix}runs r
				       WHERE ${eligible.sql}
				         AND (${scheduling.keyAvailableSql})
				         AND (${scheduling.childAvailableSql})
				     )
				     OR EXISTS (SELECT 1 FROM ${host.prefix}runs p WHERE ${readyToSettleSql(host.prefix)})
				   ) AS runnable,
				   (SELECT MIN(wake_at) FROM ${host.prefix}runs WHERE status = 'suspended' AND wake_at IS NOT NULL) AS next_wake_at,
				   (SELECT MIN(lease_expires_at) FROM ${host.prefix}runs WHERE status = 'running' AND lease_expires_at IS NOT NULL) AS next_lease_at,
				   (SELECT MIN(next_run_at) FROM ${host.prefix}schedules WHERE paused = 0 AND next_run_at IS NOT NULL) AS next_schedule_at`,
			...scheduling.params,
			...eligible.params,
		);
	} else {
		row = await host.db.get<{
			readonly active: number;
			readonly runnable: number;
			readonly next_wake_at: number | null;
			readonly next_lease_at: number | null;
			readonly next_schedule_at: number | null;
		}>(
			`SELECT
				   EXISTS (SELECT 1 FROM ${host.prefix}runs WHERE status IN ('queued', 'running', 'completing')) AS active,
				   0 AS runnable,
				   (SELECT MIN(wake_at) FROM ${host.prefix}runs WHERE status = 'suspended' AND wake_at IS NOT NULL) AS next_wake_at,
				   (SELECT MIN(lease_expires_at) FROM ${host.prefix}runs WHERE status = 'running' AND lease_expires_at IS NOT NULL) AS next_lease_at,
				   (SELECT MIN(next_run_at) FROM ${host.prefix}schedules WHERE paused = 0 AND next_run_at IS NOT NULL) AS next_schedule_at`,
		);
	}
	let at: number | undefined;
	if (row?.runnable === 1) at = now;
	if (row?.next_wake_at !== null && row?.next_wake_at !== undefined) {
		at = at === undefined ? row.next_wake_at : Math.min(at, row.next_wake_at);
	}
	if (row?.next_lease_at !== null && row?.next_lease_at !== undefined) {
		at = at === undefined ? row.next_lease_at : Math.min(at, row.next_lease_at);
	}
	if (row?.next_schedule_at !== null && row?.next_schedule_at !== undefined) {
		at = at === undefined ? row.next_schedule_at : Math.min(at, row.next_schedule_at);
	}
	return {
		active: row?.active === 1 || host.active.size > 0,
		...(at === undefined ? {} : { at }),
	};
}
