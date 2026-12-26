import { WaitCycleError, type RunOutcome } from "@tome/core/engine";
import type { SqliteExecutor } from "@tome/spine/sqlite";

export async function findWaitCycle(
	sql: Pick<SqliteExecutor, "get">,
	prefix: string,
	waiterRunId: string,
	targetRunIds: readonly string[],
): Promise<string | undefined> {
	for (const targetRunId of targetRunIds) {
		if (targetRunId === waiterRunId) return targetRunId;
		const cycle = await sql.get<{ cycle: number }>(
			`WITH RECURSIVE dependents(id) AS (
				SELECT ?
				UNION
				SELECT w.waiter_run_id FROM ${prefix}waiters w JOIN dependents d ON w.target_run_id=d.id
				UNION
				SELECT p.run_id FROM dependents d JOIN ${prefix}runs c ON c.run_id=d.id
					JOIN ${prefix}runs p ON p.run_id=c.parent_run_id
				WHERE c.parent_close_policy='cancel' AND p.supervision='drain'
					AND c.status NOT IN ('completed','cancelled','failed')
					AND p.status NOT IN ('completed','cancelled','failed')
			) SELECT 1 AS cycle FROM dependents WHERE id=? LIMIT 1`,
			waiterRunId,
			targetRunId,
		);
		if (cycle) return targetRunId;
	}
	return undefined;
}

export async function assertNoWaitCycle(
	sql: Pick<SqliteExecutor, "get">,
	prefix: string,
	waiterRunId: string,
	targetRunIds: readonly string[],
): Promise<void> {
	const target = await findWaitCycle(sql, prefix, waiterRunId, targetRunIds);
	if (target !== undefined) throw new WaitCycleError(waiterRunId, target);
}

export async function wakeChildWaiters(
	tx: SqliteExecutor,
	prefix: string,
	runId: string,
	outcome: RunOutcome,
	now: number,
): Promise<void> {
	const waiters = await tx.all<{ waiter_run_id: string; step_key: string }>(
		`SELECT waiter_run_id, step_key FROM ${prefix}waiters WHERE target_run_id = ?`,
		runId,
	);
	for (const waiter of waiters) {
		if (waiter.step_key.startsWith("wait_any_child:")) {
			await tx.run(
				`INSERT OR IGNORE INTO ${prefix}journal (run_id, step_key, kind, status, value_json, created_at) VALUES (?, ?, 'wait_any_child', 'ok', ?, ?)`,
				waiter.waiter_run_id,
				waiter.step_key,
				JSON.stringify({ runId, outcome }),
				now,
			);
			await tx.run(
				`DELETE FROM ${prefix}waiters WHERE waiter_run_id = ? AND step_key = ?`,
				waiter.waiter_run_id,
				waiter.step_key,
			);
		} else if (waiter.step_key.startsWith("wait_child:")) {
			await tx.run(
				`INSERT OR IGNORE INTO ${prefix}journal (run_id, step_key, kind, status, value_json, created_at) VALUES (?, ?, 'wait_child', 'ok', ?, ?)`,
				waiter.waiter_run_id,
				waiter.step_key,
				JSON.stringify(outcome),
				now,
			);
		}
		await tx.run(
			`UPDATE ${prefix}runs SET status = 'queued', wake_at = NULL, waiting_signals_json = NULL, updated_at = ? WHERE run_id = ? AND status = 'suspended'`,
			now,
			waiter.waiter_run_id,
		);
	}
}
