import { availableKey } from "./worker-capacity.ts";
import { inputIdColumn } from "./run-eligibility.ts";
import {
	persistedTaskGraph,
	type ActiveRunRow,
	persistedTaskTree,
	type TaskTree,
	type TaskGraph,
} from "@tome/core/engine";
import type { SqliteExecutor } from "@tome/spine/sqlite";
import { decodeRunRecord, type RunRow } from "./engine-records.ts";

function blockedKey(prefix: string) {
	return `CASE WHEN r.status='queued' AND NOT (${availableKey(prefix)}) THEN r.concurrency_key END AS blocked_key`;
}

export async function readTaskTree(sql: SqliteExecutor, prefix: string, rootRunId: string): Promise<TaskTree> {
	const owned = `WITH RECURSIVE owned(run_id) AS (
		SELECT run_id FROM ${prefix}runs WHERE run_id = ?
		UNION SELECT r.run_id FROM ${prefix}runs r JOIN owned o ON r.parent_run_id = o.run_id
		WHERE r.parent_close_policy IS NULL OR r.parent_close_policy != 'abandon'
	)`;
	const rows = await sql.all<RunRow>(
		`${owned} SELECT r.*, ${blockedKey(prefix)} FROM ${prefix}runs r
		WHERE run_id IN (SELECT run_id FROM owned)`,
		rootRunId,
	);
	const edges = await sql.all<{ target_run_id: string; waiter_run_id: string; detached: number }>(
		`${owned} SELECT target_run_id, waiter_run_id, 0 AS detached FROM ${prefix}waiters
		WHERE waiter_run_id IN (SELECT run_id FROM owned)
		UNION ALL SELECT run_id,parent_run_id,1 FROM ${prefix}runs
		WHERE parent_run_id IN (SELECT run_id FROM owned) AND parent_close_policy='abandon'`,
		rootRunId,
	);
	return persistedTaskTree(rootRunId, rows.map(decodeRunRecord), edges);
}
export async function readTaskGraph(sql: SqliteExecutor, prefix: string): Promise<TaskGraph> {
	const records = await sql.all<ActiveRunRow>(
		`SELECT run_id,workflow,status,parent_run_id,parent_close_policy,supervision,wake_at,waiting_signals_json,waiting_activities_json,${blockedKey(prefix)},
 ${inputIdColumn("conversationId")} AS conversation_id FROM ${prefix}runs r WHERE status IN ('queued','running','suspended','completing')`,
	);
	const waits = await sql.all<{ waiter_run_id: string; target_run_id: string }>(
		`SELECT waiter_run_id,target_run_id FROM ${prefix}waiters`,
	);
	return persistedTaskGraph(records, waits);
}
