import { taskTree, type TaskTree, type TaskBlockedReason } from "@tome/core/engine";
import type { SqliteExecutor } from "@tome/core/sqlite";
import { decodeRunRecord, isSettledStatus, type RunRow } from "./engine-records.ts";

export async function readTaskTree(sql: SqliteExecutor, prefix: string, rootRunId: string): Promise<TaskTree> {
	const owned = `WITH RECURSIVE owned(run_id) AS (
		SELECT run_id FROM ${prefix}runs WHERE run_id = ?
		UNION SELECT r.run_id FROM ${prefix}runs r JOIN owned o ON r.parent_run_id = o.run_id
		WHERE r.parent_close_policy IS NULL OR r.parent_close_policy != 'abandon'
	)`;
	const rows = await sql.all<RunRow>(
		`${owned} SELECT * FROM ${prefix}runs
		WHERE run_id IN (SELECT run_id FROM owned)
		OR (parent_run_id IN (SELECT run_id FROM owned) AND parent_close_policy = 'abandon')`,
		rootRunId,
	);
	const waits = await sql.all<{ target_run_id: string; waiter_run_id: string }>(
		`${owned} SELECT target_run_id, waiter_run_id FROM ${prefix}waiters
		WHERE waiter_run_id IN (SELECT run_id FROM owned)
		   OR waiter_run_id IN (
		     SELECT run_id FROM ${prefix}runs
		     WHERE parent_run_id IN (SELECT run_id FROM owned) AND parent_close_policy = 'abandon'
		   )`,
		rootRunId,
	);
	return taskTree(
		rows.map((row) => {
			const record = decodeRunRecord(row);
			const blocked: TaskBlockedReason[] = [];
			if (row.status === "suspended") {
				if (record.wakeAt !== undefined) blocked.push({ kind: "sleep", until: record.wakeAt });
				if (record.waitingSignals !== undefined)
					blocked.push({ kind: "signal", subscriptions: record.waitingSignals });
				const runIds = [
					...new Set(waits.filter((wait) => wait.waiter_run_id === row.run_id).map((wait) => wait.target_run_id)),
				];
				if (runIds.length > 0) blocked.push({ kind: "children", runIds });
				if (blocked.length === 0) blocked.push({ kind: "suspended" });
			} else if (row.status === "completing") {
				const runIds = rows
					.filter(
						(child) =>
							child.parent_run_id === row.run_id &&
							child.parent_close_policy !== "abandon" &&
							!isSettledStatus(child.status),
					)
					.map((child) => child.run_id);
				blocked.push(runIds.length > 0 ? { kind: "children", runIds } : { kind: "unknown" });
			} else if (row.status === "queued") blocked.push({ kind: "unknown" });
			return { ...record, blocked };
		}),
		rootRunId,
	);
}
