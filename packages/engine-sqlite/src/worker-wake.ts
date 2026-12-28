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

// Each aggregate can use its own index. The outer MIN ignores empty queues (NULL).
export function wakeDeadlineSql({ prefix, worker, workflows }: SqliteEngineHost) {
	const schedules = worker ? claimableWorkflows(workflows, "schedule") : { sql: "1", params: [] };
	return {
		sql: `SELECT MIN(deadline) AS next_at FROM (
   SELECT MIN(wake_at) AS deadline FROM ${prefix}runs WHERE status='suspended' AND wake_at IS NOT NULL
   UNION ALL SELECT MIN(lease_expires_at) FROM ${prefix}runs WHERE status='running' AND lease_expires_at IS NOT NULL
   UNION ALL SELECT MIN(next_run_at) FROM ${prefix}schedules r WHERE paused=0 AND next_run_at IS NOT NULL AND ${schedules.sql}
  )`,
		params: schedules.params,
	};
}

export async function nextWake(host: SqliteEngineHost): Promise<EngineWakeSchedule> {
	if (host.isClosing()) return { active: false };
	const now = host.now();
	const { db, prefix } = host;
	const deadline = wakeDeadlineSql(host);
	const state = `EXISTS (SELECT 1 FROM ${prefix}runs WHERE status IN ('queued', 'running', 'completing')) AS active,
  (${deadline.sql}) AS next_at`;
	type WakeRow = { active: number; runnable: number; next_at: number | null };
	let row: WakeRow | undefined;
	if (host.worker) {
		const eligible = eligibleRuns(host);
		const scheduling = workerCapacitySql({
			prefix,
			workerId: host.workerId,
			active: host.active,
			borrowedSlots: host.borrowedSlots,
			childWaits: host.activityChildWaits,
		});
		row = await db.get<WakeRow>(
			`${scheduling.cte}
 SELECT ${state},
 (EXISTS (
   SELECT 1 FROM ${prefix}runs r
   WHERE ${eligible.sql} AND (${scheduling.keyAvailableSql}) AND (${scheduling.childAvailableSql})
  ) OR EXISTS (SELECT 1 FROM ${prefix}runs p WHERE ${readyToSettleSql(prefix)})) AS runnable`,
			...scheduling.params,
			...deadline.params,
			...eligible.params,
		);
	} else {
		row = await db.get<WakeRow>(`SELECT ${state}, 0 AS runnable`);
	}
	const at = row?.runnable === 1 ? Math.min(now, row.next_at ?? now) : row?.next_at;
	return { active: row?.active === 1 || host.active.size > 0, ...(at == null ? {} : { at }) };
}
