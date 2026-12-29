import { waitForChild } from "./child-runs.ts";
import { fallbackVersion } from "./run-claim.ts";
import { cloneJson } from "@tome/kit/json";
import {
	assertRunId,
	decodeCancellationRequest,
	LeaseLostError,
	WaitCycleError,
	type RunOutcome,
} from "@tome/core/engine";
import {
	cancellationTransaction,
	type CancellationBatch,
	type ActiveExecution,
	type PostgresEngineHost,
} from "./run-host.ts";

import { writeOne, toNumber, type PostgresExecutor } from "./database.ts";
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
			await writeOne(
				tx,
				"completion",
				`UPDATE ${host.prefix}runs SET status='completing', completion_json=$1, cancel_requested=1,
					cancel_reason=$2, updated_at=$3 WHERE run_id=$4`,
				[JSON.stringify(outcome), effectiveReason, now, currentId],
			);
		} else {
			const nextStatus = row.status === "suspended" ? "queued" : row.status;
			await writeOne(
				tx,
				"cancellation",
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
	const { result: target, pending } = await cancellationTransaction(host, async (tx, effects) => {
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
	host.poke();
	await host.notifyChannelPeers("cancel");
	if (host.worker) {
		// A draining parent also needs its children. Leave the request queued if a different worker must finish it.
		for (const { workflow, version } of pending) {
			if (!host.resolveWorkflow(workflow, version) && version >= (fallbackVersion(host, workflow) ?? 1))
				return "cancelled";
		}
		const owner =
			parent ??
			(target.parent_close_policy === "cancel" && target.parent_run_id !== null
				? host.active.get(target.parent_run_id)
				: undefined);
		await Promise.allSettled(
			pending.map(({ runId }) => (owner ? waitForChild(host, owner, runId) : host.waitForRun(runId))),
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
	const { result: reclaimed } = await cancellationTransaction(host, async (tx, effects) => {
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
			if (nextReclaims > host.maxReclaims) {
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
				const [current] = (
					await tx.query<Pick<PgRunRow, "cancel_requested" | "cancel_reason">>(
						`UPDATE ${host.prefix}runs SET reclaim_count=$1 WHERE run_id=$2 RETURNING cancel_requested,cancel_reason`,
						[nextReclaims, row.run_id],
					)
				).rows;
				if (!current) throw new Error("Run changed during recovery");
				const outcome: RunOutcome = decodeCancellationRequest(current) ?? {
					status: "failed",
					error: {
						message: `Run exceeded maximum lease reclaims (${host.maxReclaims})`,
						code: "RESTART_LIMIT",
					},
				};
				if (deferTerminal || (row.supervision === "drain" && ownedChildren.length)) {
					await writeOne(
						tx,
						"completion",
						`UPDATE ${host.prefix}runs SET status='completing', completion_json=$1, lease_owner=NULL, lease_expires_at=NULL,
							wake_at=NULL, waiting_signals_json=NULL, updated_at=$2 WHERE run_id=$3`,
						[JSON.stringify(outcome), now, row.run_id],
					);
				} else {
					await commitTerminalTx(host, tx, row.run_id, outcome, now);
				}
			} else {
				await writeOne(
					tx,
					"recovered run",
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
	const selected = await tx.query<{ waiter_run_id: string; step_key: string; kind: string }>(
		`WITH cleared_signals AS (
				DELETE FROM ${host.prefix}signal_waits WHERE run_id = $1
				AND ($3 OR step_key NOT IN (SELECT step_key FROM ${host.prefix}journal WHERE run_id = $1))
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
			SELECT waiter_run_id, step_key, split_part(step_key, ':', 1) AS kind FROM released
			WHERE target_run_id = $1 AND (starts_with(step_key, 'wait_child:') OR starts_with(step_key, 'wait_any_child:'))`,
		[targetRunId, now, outcome.status === "completed"],
	);
	if (selected.rows.length) {
		const missing = await tx.query(
			`WITH waits AS (
				SELECT * FROM jsonb_to_recordset($1::jsonb) AS w(waiter_run_id text, step_key text, kind text)
			), recorded AS (
				INSERT INTO ${host.prefix}journal (run_id, step_key, kind, status, value_json, created_at)
				SELECT waiter_run_id, step_key, kind, 'ok', CASE WHEN kind = 'wait_child' THEN $2 ELSE $3 END, $4
				FROM waits ON CONFLICT (run_id, step_key) DO NOTHING
				RETURNING run_id, step_key
			)
			SELECT 1 FROM waits w
			WHERE EXISTS (SELECT 1 FROM ${host.prefix}runs WHERE run_id = w.waiter_run_id AND status = 'suspended')
				OR (NOT EXISTS (SELECT 1 FROM recorded WHERE run_id = w.waiter_run_id AND step_key = w.step_key)
					AND NOT EXISTS (SELECT 1 FROM ${host.prefix}journal WHERE run_id = w.waiter_run_id AND step_key = w.step_key))
			LIMIT 1`,
			[JSON.stringify(selected.rows), JSON.stringify(outcome), JSON.stringify({ runId: targetRunId, outcome }), now],
		);
		if (missing.rows.length) throw new Error("Could not record or wake a child wait");
	}
}

export async function commitTerminalTx(
	host: PostgresEngineHost,
	tx: PostgresExecutor,
	runId: string,
	outcome: RunOutcome,
	now: number,
): Promise<void> {
	const [row] = (
		await tx.query<Pick<PgRunRow, "workflow" | "parent_run_id">>(
			`UPDATE ${host.prefix}runs
 SET status=$1,output_json=$2,error_json=$3,completion_json=NULL,
 cancel_requested=CASE WHEN $1='cancelled' THEN 1 ELSE cancel_requested END,
 cancel_reason=COALESCE(cancel_reason,$4), concurrency_acquired=0,
 lease_owner=NULL,lease_expires_at=NULL,wake_at=NULL,waiting_signals_json=NULL,waiting_activities_json=NULL,
 updated_at=$5,settled_at=$5 WHERE run_id=$6 RETURNING workflow,parent_run_id`,
			[
				outcome.status,
				outcome.status === "completed" ? JSON.stringify(cloneJson(outcome.value)) : null,
				outcome.status === "failed" ? JSON.stringify(outcome.error) : null,
				outcome.status === "cancelled" ? (outcome.reason ?? null) : null,
				now,
				runId,
			],
		)
	).rows;
	if (!row) throw new Error(`Run ${runId} did not settle`);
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
