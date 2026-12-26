import type { RunOutcome } from "@tome/core/engine";
import type { SqliteDatabase, SqliteExecutor, SqliteValue } from "@tome/spine/sqlite";
import type { RunRow } from "./engine-records.ts";
import type { SqliteRunSettlement } from "./run-settlement.ts";
import type { workerCapacitySql } from "./worker-capacity.ts";

export type ClaimedRun = RunRow & { readonly borrowed_from: string | null };
export interface Claims {
	readonly db: SqliteDatabase;
	readonly prefix: string;
	readonly workerId: string;
	readonly maxReclaims: number;
	readonly settlement: SqliteRunSettlement;
	readonly justClaimed: Set<string>;
}
export async function claimNextRun(
	ctx: Claims,
	input: {
		now: number;
		leaseExpiresAt: number;
		activeIds: readonly string[];
		eligible: { sql: string; params: readonly SqliteValue[] };
		scheduling: ReturnType<typeof workerCapacitySql>;
		borrowOnly: boolean;
	},
) {
	const { now, leaseExpiresAt, eligible, activeIds, scheduling, borrowOnly } = input;
	const excludeSql = activeIds.length > 0 ? ` AND run_id NOT IN (${activeIds.map(() => "?").join(", ")})` : "";
	const excludeAliasSql = activeIds.length > 0 ? ` AND r.run_id NOT IN (${activeIds.map(() => "?").join(", ")})` : "";
	const { cte: schedulingCte, params: schedulingParams, loanSql, childAvailableSql, keyAvailableSql } = scheduling;

	const workAvailable = await ctx.db.get<{ found: number }>(
		`${schedulingCte} SELECT 1 AS found WHERE
			 EXISTS (SELECT 1 FROM ${ctx.prefix}runs WHERE status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?${excludeSql})
			 OR EXISTS (SELECT 1 FROM ${ctx.prefix}runs WHERE status = 'suspended' AND wake_at IS NOT NULL AND wake_at <= ?)
			 OR EXISTS (
			   SELECT 1 FROM ${ctx.prefix}runs r
			   WHERE ${eligible.sql}${excludeAliasSql}
			     AND (${keyAvailableSql})
			     AND (${childAvailableSql})
			     ${borrowOnly ? `AND ${loanSql}` : ""}
			 )`,
		...schedulingParams,
		now,
		...activeIds,
		now,
		...eligible.params,
		...activeIds,
	);
	if (!workAvailable) return undefined;

	let claimedId: string | undefined;
	try {
		const claimed = await ctx.db.transaction(async (tx) => {
			const reclaimed = await reclaimRowsTx(
				ctx,
				tx,
				`status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?${excludeSql}`,
				[now, ...activeIds],
				now,
			);
			await tx.run(
				`UPDATE ${ctx.prefix}runs
				 SET status = 'queued', wake_at = NULL, waiting_signals_json = NULL, updated_at = ?
				 WHERE status = 'suspended' AND wake_at IS NOT NULL AND wake_at <= ?`,
				now,
				now,
			);
			const candidate = await tx.get<ClaimedRun>(
				`${schedulingCte} SELECT r.*, ${borrowOnly ? "(SELECT parent_id FROM loans WHERE loans.run_id = r.run_id ORDER BY parent_id LIMIT 1)" : "NULL"} AS borrowed_from
				 FROM ${ctx.prefix}runs r
				 WHERE ${eligible.sql}${excludeAliasSql}
				   AND (${keyAvailableSql})
				   AND (${childAvailableSql})
				   ${borrowOnly ? `AND ${loanSql}` : ""}
				 ORDER BY r.cancel_requested DESC, r.created_at ASC, r.run_id ASC
				 LIMIT 1`,
				...schedulingParams,
				...eligible.params,
				...activeIds,
			);
			if (!candidate) return { reclaimed, run: undefined };
			const nextEpoch = candidate.lease_epoch + 1;
			const acquired = await tx.runCounted(
				`UPDATE ${ctx.prefix}runs
				 SET status = 'running', lease_owner = ?, lease_expires_at = ?, lease_epoch = ?,
				     concurrency_acquired = 1, wake_at = NULL, waiting_signals_json = NULL, waiting_activities_json = NULL, updated_at = ?
				 WHERE run_id = ?`,
				ctx.workerId,
				leaseExpiresAt,
				nextEpoch,
				now,
				candidate.run_id,
			);
			if (acquired === 0) return { reclaimed, run: undefined };
			await tx.run(`DELETE FROM ${ctx.prefix}waiters WHERE waiter_run_id = ?`, candidate.run_id);
			claimedId = candidate.run_id;
			ctx.justClaimed.add(candidate.run_id);
			return {
				reclaimed,
				run: {
					...candidate,
					status: "running",
					lease_owner: ctx.workerId,
					lease_expires_at: leaseExpiresAt,
					lease_epoch: nextEpoch,
					concurrency_acquired: 1,
					wake_at: null,
					waiting_signals_json: null,
					updated_at: now,
				},
			};
		});
		claimedId = undefined;
		return claimed;
	} catch (error) {
		if (claimedId !== undefined) ctx.justClaimed.delete(claimedId);
		throw error;
	}
}

export async function reclaimRowsTx(
	ctx: Claims,
	tx: SqliteExecutor,
	whereSql: string,
	params: readonly SqliteValue[],
	now: number,
): Promise<{
	readonly count: number;
	readonly failedRuns: readonly { readonly runId: string; readonly outcome: RunOutcome }[];
	readonly settledChildren: readonly { readonly runId: string; readonly reason: string }[];
	readonly abortLocal: readonly string[];
}> {
	const rows = await tx.all<RunRow>(`SELECT * FROM ${ctx.prefix}runs WHERE ${whereSql}`, ...params);
	const failedRuns: { readonly runId: string; readonly outcome: RunOutcome }[] = [];
	const settledChildren: { readonly runId: string; readonly reason: string }[] = [];
	const abortLocal: string[] = [];

	for (const row of rows) {
		const nextCount = row.reclaim_count + 1;
		if (nextCount > ctx.maxReclaims) {
			const errorObj = {
				code: "RESTART_LIMIT",
				message: `Run exceeded maxReclaims (${ctx.maxReclaims}) after repeated worker interruptions`,
			};
			if (await ctx.settlement.needsTerminalDrain(tx, row)) {
				await tx.run(
					`UPDATE ${ctx.prefix}runs SET status = 'completing', completion_json = ?, reclaim_count = ?,
						 lease_owner = NULL, lease_expires_at = NULL, wake_at = NULL, waiting_signals_json = NULL,
						 updated_at = ? WHERE run_id = ?`,
					JSON.stringify({ status: "failed", error: errorObj }),
					nextCount,
					now,
					row.run_id,
				);
				await tx.run(`DELETE FROM ${ctx.prefix}waiters WHERE waiter_run_id = ?`, row.run_id);
				const cascaded = await ctx.settlement.cancelTree(tx, row.run_id, "Parent run failed", now, false);
				settledChildren.push(...cascaded.settledImmediately);
				abortLocal.push(...cascaded.needsExecution);
				continue;
			}
			await ctx.settlement.beforeTerminal(tx, row, { status: "failed", error: errorObj });
			await tx.run(
				`UPDATE ${ctx.prefix}runs
					 SET status = 'failed', error_json = ?, reclaim_count = ?, concurrency_acquired = 0,
					     lease_owner = NULL, lease_expires_at = NULL,
					     wake_at = NULL, waiting_signals_json = NULL,
					     settled_at = ?, updated_at = ?
					 WHERE run_id = ?`,
				JSON.stringify(errorObj),
				nextCount,
				now,
				now,
				row.run_id,
			);
			await ctx.settlement.releaseWaiters(tx, row.run_id, { status: "failed", error: errorObj }, now);
			const cascaded = await ctx.settlement.cancelTree(tx, row.run_id, "Parent run failed", now, false);
			settledChildren.push(...cascaded.settledImmediately);
			abortLocal.push(...cascaded.needsExecution);
			failedRuns.push({ runId: row.run_id, outcome: { status: "failed", error: errorObj } });
		} else {
			await tx.run(
				`UPDATE ${ctx.prefix}runs
					 SET status = 'queued', reclaim_count = ?, lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
					 WHERE run_id = ?`,
				nextCount,
				now,
				row.run_id,
			);
		}
	}
	return { count: rows.length, failedRuns, settledChildren, abortLocal };
}
