import { waitForChild } from "./child-runs.ts";
import { fallbackVersion } from "./run-claim.ts";
import { cloneJson } from "@tome/spine/json";
import { assertRunId, LeaseLostError, WaitCycleError, type RunOutcome } from "@tome/core/engine";
import { CancellationBatch, type ActiveExecution, type PostgresEngineHost } from "./run-host.ts";

import { toNumber, type PostgresExecutor } from "./database.ts";
import { type PgRunRow, isSettledStatus } from "./engine-records.ts";

export async function cascadeCancelTx(
	host: PostgresEngineHost,
	tx: PostgresExecutor,
	rootRunId: string,
	reason: string,
	now: number,
	effects: CancellationBatch,
	deferTerminal = false,
): Promise<void> {
	const queue = [rootRunId];
	const visited = new Set<string>();
	for (const currentId of queue) {
		if (visited.has(currentId)) continue;
		visited.add(currentId);
		const row = (
			await tx.query<PgRunRow>(`SELECT * FROM ${host.prefix}runs WHERE run_id = $1 FOR UPDATE`, [currentId])
		).rows[0];
		if (!row || isSettledStatus(row.status)) continue;

		const children = (
			await tx.query<{ run_id: string }>(
				`SELECT run_id FROM ${host.prefix}runs
					 WHERE parent_run_id = $1 AND parent_close_policy = 'cancel'
					   AND status NOT IN ('completed', 'failed', 'cancelled')`,
				[currentId],
			)
		).rows;
		for (const child of children) queue.push(child.run_id);

		// A first signal wait can suspend without writing a journal entry. Only an unclaimed run has no cleanup.
		const effectiveReason = row.cancel_reason ?? reason;
		if (row.status === "queued" && toNumber(row.lease_epoch) === 0) {
			const outcome = { status: "cancelled", reason: effectiveReason } as const;
			if (!deferTerminal && (row.supervision !== "drain" || children.length === 0)) {
				await commitTerminalTx(host, tx, currentId, outcome, now);
				effects.settled.push({ runId: currentId, reason: effectiveReason });
				continue;
			}
			await tx.query(
				`UPDATE ${host.prefix}runs SET status='completing', completion_json=$1, cancel_requested=1,
					cancel_reason=$2, updated_at=$3 WHERE run_id=$4`,
				[JSON.stringify(outcome), effectiveReason, now, currentId],
			);
		} else {
			const nextStatus = row.status === "suspended" ? "queued" : row.status;
			await tx.query(
				`UPDATE ${host.prefix}runs
					 SET cancel_requested = 1, cancel_reason = COALESCE(cancel_reason, $1),
					     status = $2, wake_at = CASE WHEN status = 'suspended' THEN NULL ELSE wake_at END,
					     waiting_signals_json = CASE WHEN status = 'suspended' THEN NULL ELSE waiting_signals_json END,
					     updated_at = $3
					 WHERE run_id = $4`,
				[reason, nextStatus, now, currentId],
			);
		}
		effects.pending.push({
			runId: currentId,
			reason: effectiveReason,
			workflow: row.workflow,
			version: toNumber(row.version),
		});
	}
}

export async function cancelRun(
	host: PostgresEngineHost,
	runId: string,
	reason?: string,
	parent?: ActiveExecution,
): Promise<"cancelled" | "settled" | "not_found"> {
	assertRunId(runId);
	if (host.isClosing()) throw new Error("Engine is closed");
	const now = host.now();
	const effects = new CancellationBatch();
	const target = await host.db.transaction(async (tx) => {
		if (parent) {
			parent.infraController.signal.throwIfAborted();
			await host.assertLeaseTx(tx, parent.runId, parent.leaseEpoch);
		}
		const row = (await tx.query<PgRunRow>(`SELECT * FROM ${host.prefix}runs WHERE run_id = $1 FOR UPDATE`, [runId]))
			.rows[0];
		if (!row) return "not_found" as const;
		if (isSettledStatus(row.status)) return "settled" as const;
		await cascadeCancelTx(host, tx, runId, reason ?? `Run ${runId} cancelled`, now, effects);
		return row;
	});
	if (typeof target === "string") return target;
	effects.publish(host);
	host.poke();
	await host.notifyChannelPeers("cancel");
	if (host.worker) {
		// A draining parent also needs its children. Leave the request queued if a different worker must finish it.
		for (const { workflow, version } of effects.pending) {
			if (!host.resolveWorkflow(workflow, version) && version >= (fallbackVersion(host, workflow) ?? 1))
				return "cancelled";
		}
		const owner =
			parent ??
			(target.parent_close_policy === "cancel" && target.parent_run_id !== null
				? host.active.get(target.parent_run_id)
				: undefined);
		await Promise.allSettled(
			effects.pending.map(({ runId }) => (owner ? waitForChild(host, owner, runId) : host.waitForRun(runId))),
		);
	}
	return "cancelled";
}

export async function recover(
	host: PostgresEngineHost,
	options?: { readonly forceReclaimAll?: boolean },
): Promise<number> {
	if (host.isClosing()) return 0;
	const now = host.now();
	const effects = new CancellationBatch();
	const reclaimed = await host.db.transaction(async (tx) => {
		const rows = options?.forceReclaimAll
			? (
					await tx.query<PgRunRow>(
						`SELECT * FROM ${host.prefix}runs WHERE status = 'running' FOR UPDATE SKIP LOCKED`,
					)
				).rows
			: (
					await tx.query<PgRunRow>(
						`SELECT * FROM ${host.prefix}runs
							 WHERE status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at <= $1
							 FOR UPDATE SKIP LOCKED`,
						[now],
					)
				).rows;
		let count = 0;
		for (const row of rows) {
			if (host.active.has(row.run_id)) continue;
			const nextReclaims = toNumber(row.reclaim_count) + 1;
			if (Number.isFinite(host.maxReclaims) && nextReclaims > host.maxReclaims) {
				const ownedChildren = (
					await tx.query<{ run_id: string }>(
						`SELECT run_id FROM ${host.prefix}runs
							 WHERE parent_run_id = $1 AND parent_close_policy = 'cancel'
							   AND status NOT IN ('completed', 'failed', 'cancelled')`,
						[row.run_id],
					)
				).rows;
				const deferTerminal = host.participants.length > 0;
				for (const child of ownedChildren) {
					await cascadeCancelTx(
						host,
						tx,
						child.run_id,
						`Parent run ${row.run_id} exceeded restart limit`,
						now,
						effects,
						deferTerminal,
					);
				}
				const outcome = {
					status: "failed",
					error: {
						message: `Run exceeded maximum lease reclaims (${host.maxReclaims})`,
						code: "RESTART_LIMIT",
					},
				} as const;
				await tx.query(`UPDATE ${host.prefix}runs SET reclaim_count=$1 WHERE run_id=$2`, [
					nextReclaims,
					row.run_id,
				]);
				if (deferTerminal || (row.supervision === "drain" && ownedChildren.length)) {
					await tx.query(
						`UPDATE ${host.prefix}runs SET status='completing', completion_json=$1, lease_owner=NULL, lease_expires_at=NULL,
							wake_at=NULL, waiting_signals_json=NULL, updated_at=$2 WHERE run_id=$3`,
						[JSON.stringify(outcome), now, row.run_id],
					);
				} else {
					await commitTerminalTx(host, tx, row.run_id, outcome, now);
				}
			} else {
				await tx.query(
					`UPDATE ${host.prefix}runs
						 SET status = 'queued', lease_owner = NULL, lease_expires_at = NULL,
						     reclaim_count = $1, updated_at = $2
						 WHERE run_id = $3`,
					[nextReclaims, now, row.run_id],
				);
			}
			count++;
		}
		return count;
	});
	effects.publish(host);
	if (reclaimed > 0) host.poke();
	return reclaimed;
}

async function wakeWaitersTx(
	host: PostgresEngineHost,
	tx: PostgresExecutor,
	targetRunId: string,
	outcome: RunOutcome,
	now: number,
): Promise<void> {
	const selected = await tx.query<{ waiter_run_id: string; step_key: string }>(
		`WITH cleared_signals AS (
				DELETE FROM ${host.prefix}signal_waits WHERE run_id = $1
			), released AS (
				DELETE FROM ${host.prefix}waiters
				WHERE waiter_run_id = $1 OR (waiter_run_id, step_key) IN (
					SELECT waiter_run_id, step_key FROM ${host.prefix}waiters WHERE target_run_id = $1
				)
				RETURNING target_run_id, waiter_run_id, step_key
			), resumed AS (
				UPDATE ${host.prefix}runs
				SET status = 'queued', wake_at = NULL, waiting_signals_json = NULL, updated_at = $2
				WHERE status = 'suspended' AND run_id <> $1 AND run_id IN (SELECT waiter_run_id FROM released)
			)
			SELECT waiter_run_id, step_key FROM released
			WHERE target_run_id = $1 AND starts_with(step_key, 'wait_any_child:')`,
		[targetRunId, now],
	);
	if (selected.rows.length) {
		await tx.query(
			`INSERT INTO ${host.prefix}journal (run_id, step_key, kind, status, value_json, created_at)
			SELECT waiter_run_id, step_key, 'wait_any_child', 'ok', $2, $3
			FROM jsonb_to_recordset($1::jsonb) AS selections(waiter_run_id text, step_key text)
			ON CONFLICT (run_id, step_key) DO NOTHING`,
			[JSON.stringify(selected.rows), JSON.stringify({ runId: targetRunId, outcome }), now],
		);
	}
}

export async function commitTerminalTx(
	host: PostgresEngineHost,
	tx: PostgresExecutor,
	runId: string,
	outcome: RunOutcome,
	now: number,
): Promise<void> {
	if (outcome.status === "completed") {
		await tx.query(
			`UPDATE ${host.prefix}runs
				 SET status = 'completed', output_json = $1, error_json = NULL, completion_json = NULL,
				     concurrency_acquired = 0, lease_owner = NULL, lease_expires_at = NULL,
				     wake_at = NULL, waiting_signals_json = NULL, updated_at = $2, settled_at = $2
				 WHERE run_id = $3`,
			[JSON.stringify(cloneJson(outcome.value)), now, runId],
		);
	} else if (outcome.status === "failed") {
		await tx.query(
			`UPDATE ${host.prefix}runs
				 SET status = 'failed', error_json = $1, completion_json = NULL,
				     concurrency_acquired = 0, lease_owner = NULL, lease_expires_at = NULL,
				     wake_at = NULL, waiting_signals_json = NULL, updated_at = $2, settled_at = $2
				 WHERE run_id = $3`,
			[JSON.stringify(outcome.error), now, runId],
		);
	} else {
		await tx.query(
			`UPDATE ${host.prefix}runs
				 SET status = 'cancelled', cancel_requested = 1, cancel_reason = COALESCE(cancel_reason, $1),
				     completion_json = NULL, concurrency_acquired = 0, lease_owner = NULL, lease_expires_at = NULL,
				     wake_at = NULL, waiting_signals_json = NULL, updated_at = $2, settled_at = $2
				 WHERE run_id = $3`,
			[outcome.reason ?? null, now, runId],
		);
	}

	if (host.participants.length) {
		const row = (
			await tx.query<Pick<PgRunRow, "workflow" | "parent_run_id">>(
				`SELECT workflow,parent_run_id FROM ${host.prefix}runs WHERE run_id=$1`,
				[runId],
			)
		).rows[0];
		if (!row) throw new Error(`Missing run during settlement: ${runId}`);
		for (const participant of host.participants)
			await participant.beforeTerminal(
				{
					runId,
					outcome,
					workflow: row.workflow,
					...(row.parent_run_id === null ? {} : { parentRunId: row.parent_run_id }),
				},
				{ kind: "postgres", owner: host.db, sql: tx },
			);
	}
	await wakeWaitersTx(host, tx, runId, outcome, now);
}

export async function assertNoWaitCycleTx(
	host: PostgresEngineHost,
	tx: PostgresExecutor,
	waiterRunId: string,
	targetRunIds: readonly string[],
): Promise<void> {
	await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${host.prefix}waiters`]);
	for (const targetRunId of targetRunIds) {
		if (targetRunId === waiterRunId) throw new WaitCycleError(waiterRunId, targetRunId);
		const cycle = (
			await tx.query<{ cycle: number }>(
				`WITH RECURSIVE dependents(id) AS (
						SELECT $1::text
						UNION
						SELECT edge.id FROM dependents d CROSS JOIN LATERAL (
							SELECT w.waiter_run_id FROM ${host.prefix}waiters w WHERE w.target_run_id=d.id
							UNION ALL
							SELECT p.run_id FROM ${host.prefix}runs c JOIN ${host.prefix}runs p ON p.run_id=c.parent_run_id
							WHERE c.run_id=d.id AND c.parent_close_policy='cancel' AND p.supervision='drain'
							  AND c.status NOT IN ('completed','cancelled','failed')
							  AND p.status NOT IN ('completed','cancelled','failed')
						) AS edge(id)
					) SELECT 1 AS cycle FROM dependents WHERE id=$2 LIMIT 1`,
				[waiterRunId, targetRunId],
			)
		).rows[0];
		if (cycle) throw new WaitCycleError(waiterRunId, targetRunId);
	}
}

export async function assertLeaseTx(
	host: PostgresEngineHost,
	tx: PostgresExecutor,
	runId: string,
	epoch: number,
): Promise<void> {
	const row = (
		await tx.query<{ ok: number }>(
			`SELECT 1 AS ok FROM ${host.prefix}runs
				 WHERE run_id = $1 AND status = 'running' AND lease_owner = $2 AND lease_epoch = $3
				 FOR UPDATE`,
			[runId, host.workerId, epoch],
		)
	).rows[0];
	if (!row) throw new LeaseLostError(runId);
}
