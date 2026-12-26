import { decodeRunOutcome, type RunOutcome, type SignalSubscription, WaitCycleError } from "@tome/core/engine";
import { findWaitCycle } from "./child-waits.ts";
import { isSettledStatus, type RunRow } from "./engine-records.ts";
import type { ExecutionHost } from "./run-host.ts";
import type { SqliteRunSettlement, RunSettlement } from "./run-settlement.ts";
import type { SuspendReason } from "./suspension-reason.ts";

export function suspendRun(
	{ db, prefix, workerId, now: clock }: Pick<ExecutionHost, "db" | "prefix" | "workerId" | "now">,
	settlement: SqliteRunSettlement,
	runId: string,
	leaseEpoch: number,
	reasons: readonly SuspendReason[],
): Promise<"ready" | RunSettlement | undefined> {
	const now = clock();
	let wakeAt: number | null = null;
	const signalMap = new Map<string, SignalSubscription>();
	const signalDeadlines = new Map<string, number | null>();
	const activeSignalStepKeys = new Set<string>();
	const childWaits: { readonly targetRunId: string; readonly stepKey: string }[] = [];

	for (const reason of reasons) {
		if (reason.kind === "sleep") {
			wakeAt = wakeAt === null ? reason.wakeAt : Math.min(wakeAt, reason.wakeAt);
		} else if (reason.kind === "signal") {
			if (reason.stepKey !== undefined) activeSignalStepKeys.add(reason.stepKey);
			for (const sub of reason.subscriptions) {
				const k = `${sub.signal}\0${sub.key}`;
				signalMap.set(k, sub);
				const prev = signalDeadlines.get(k);
				if (reason.wakeAt === undefined || prev === null) {
					signalDeadlines.set(k, null);
				} else {
					signalDeadlines.set(k, prev === undefined ? reason.wakeAt : Math.max(prev, reason.wakeAt));
				}
			}
			if (reason.wakeAt !== undefined) {
				wakeAt = wakeAt === null ? reason.wakeAt : Math.min(wakeAt, reason.wakeAt);
			}
		} else if (reason.kind === "child") {
			childWaits.push({ targetRunId: reason.targetRunId, stepKey: reason.stepKey });
		}
	}
	const signals = [...signalMap.values()];
	const missing = reasons.flatMap((reason) => (reason.kind === "activity" ? [reason.name] : []));

	return db.transaction(async (tx) => {
		const row = await tx.get<RunRow>(`SELECT * FROM ${prefix}runs WHERE run_id = ?`, runId);
		if (row?.status !== "running" || row.lease_owner !== workerId || row.lease_epoch !== leaseEpoch) {
			return;
		}

		const allNonCancellable = reasons.length > 0 && reasons.every((reason) => reason.nonCancellable === true);
		let shouldResumeImmediately =
			(row.cancel_requested === 1 && !allNonCancellable) || (wakeAt !== null && wakeAt <= now);

		if (!shouldResumeImmediately && signals.length > 0) {
			const consumed = new Set<string>();
			for (const sub of signals) {
				const found = await tx.get<{ consumed: number; created_at: number }>(
					`SELECT consumed, created_at FROM ${prefix}signals WHERE run_id = ? AND signal = ? AND key = ?`,
					runId,
					sub.signal,
					sub.key,
				);
				const key = `${sub.signal}\0${sub.key}`;
				if (found?.consumed) consumed.add(key);
				const maxDeadline = signalDeadlines.get(key) ?? null;
				if (found && found.consumed === 0 && (maxDeadline === null || found.created_at < maxDeadline)) {
					shouldResumeImmediately = true;
					break;
				}
			}
			// A sibling may have consumed the last key after this wait parked. Replay to report it to the workflow.
			shouldResumeImmediately ||= reasons.some(
				(reason) =>
					reason.kind === "signal" &&
					reason.wakeAt === undefined &&
					reason.subscriptions.every((sub) => consumed.has(`${sub.signal}\0${sub.key}`)),
			);
		}

		if (!shouldResumeImmediately && childWaits.length > 0) {
			for (const wait of childWaits) {
				const target = await tx.get<RunRow>(`SELECT * FROM ${prefix}runs WHERE run_id = ?`, wait.targetRunId);
				if (!target || isSettledStatus(target.status)) {
					if (target && wait.stepKey.startsWith("wait_any_child:")) {
						await tx.run(
							`INSERT OR IGNORE INTO ${prefix}journal (run_id, step_key, kind, status, value_json, created_at) VALUES (?, ?, 'wait_any_child', 'ok', ?, ?)`,
							runId,
							wait.stepKey,
							JSON.stringify({ runId: wait.targetRunId, outcome: decodeRunOutcome(target) }),
							now,
						);
					} else if (target && wait.stepKey.startsWith("wait_child:")) {
						await tx.run(
							`INSERT OR IGNORE INTO ${prefix}journal (run_id, step_key, kind, status, value_json, created_at) VALUES (?, ?, 'wait_child', 'ok', ?, ?)`,
							runId,
							wait.stepKey,
							JSON.stringify(decodeRunOutcome(target)),
							now,
						);
					}
					shouldResumeImmediately = true;
					break;
				}
			}
		}

		if (shouldResumeImmediately) {
			const changed = await tx.runCounted(
				`UPDATE ${prefix}runs
					 SET status = 'queued', wake_at = NULL, waiting_signals_json = NULL,
					     lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
					 WHERE run_id = ? AND status = 'running' AND lease_owner = ? AND lease_epoch = ?`,
				now,
				runId,
				workerId,
				leaseEpoch,
			);
			return changed > 0 ? "ready" : undefined;
		}

		if (childWaits.length > 0) {
			const cycleTarget = await findWaitCycle(
				tx,
				prefix,
				runId,
				childWaits.map((w) => w.targetRunId),
			);
			if (cycleTarget !== undefined) {
				const cycleErr = new WaitCycleError(runId, cycleTarget);
				const errorObj = { message: cycleErr.message, code: cycleErr.code };
				const failedOutcome: RunOutcome = { status: "failed", error: errorObj };
				return settlement.settle(tx, row, failedOutcome, now);
			}
		}

		for (const wait of childWaits) {
			await tx.run(
				`INSERT OR IGNORE INTO ${prefix}waiters (target_run_id, waiter_run_id, step_key) VALUES (?, ?, ?)`,
				wait.targetRunId,
				runId,
				wait.stepKey,
			);
		}

		if (activeSignalStepKeys.size === 0) {
			await tx.run(
				`DELETE FROM ${prefix}signal_waits WHERE run_id = ? AND step_key NOT IN (SELECT step_key FROM ${prefix}journal WHERE run_id = ?)`,
				runId,
				runId,
			);
		} else {
			const placeholders = [...activeSignalStepKeys].map(() => "?").join(", ");
			await tx.run(
				`DELETE FROM ${prefix}signal_waits WHERE run_id = ? AND step_key NOT IN (${placeholders}) AND step_key NOT IN (SELECT step_key FROM ${prefix}journal WHERE run_id = ?)`,
				runId,
				...activeSignalStepKeys,
				runId,
			);
		}

		await tx.runCounted(
			`UPDATE ${prefix}runs
				 SET status = 'suspended', wake_at = ?, waiting_signals_json = ?, waiting_activities_json = ?,
				     lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
				 WHERE run_id = ? AND status = 'running' AND lease_owner = ? AND lease_epoch = ?`,
			wakeAt === null ? null : Math.ceil(wakeAt),
			signals.length > 0 ? JSON.stringify(signals) : null,
			missing.length > 0 ? JSON.stringify(missing) : null,
			now,
			runId,
			workerId,
			leaseEpoch,
		);
		return;
	});
}
