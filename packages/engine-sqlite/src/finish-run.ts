import { suspendRun as persistSuspension } from "./suspend-run.ts";
import { readyToSettleSql, type RunSettlement, type CancellationEffects } from "./run-settlement.ts";
import type { RunRow } from "./engine-records.ts";
import type { RunOutcome } from "@tome/core/engine";
import type { SuspendReason } from "./suspension-reason.ts";
import type { SqliteEngineHost } from "./run-host.ts";

export async function suspendRun(
	host: SqliteEngineHost,
	runId: string,
	leaseEpoch: number,
	reasons: readonly SuspendReason[],
): Promise<void> {
	const result = await persistSuspension(host, host.settlement, runId, leaseEpoch, reasons);
	if (result === "ready") host.poke();
	else if (result) afterSettlement(host, runId, result);
}

export async function settleRun(
	host: SqliteEngineHost,
	runId: string,
	leaseEpoch: number,
	outcome: RunOutcome,
): Promise<void> {
	const now = host.now();
	const result = await host.db.transaction(async (tx) => {
		const row = await tx.get<RunRow>(`SELECT * FROM ${host.prefix}runs WHERE run_id = ?`, runId);
		if (row?.status !== "running" || row.lease_owner !== host.workerId || row.lease_epoch !== leaseEpoch) return;
		return host.settlement.settle(tx, row, outcome, now);
	});
	if (result) afterSettlement(host, runId, result);
}

export function applyCancellations(host: SqliteEngineHost, effects: CancellationEffects, reason?: string) {
	for (const item of effects.settledImmediately) {
		host.notifySettled(item.runId, { status: "cancelled", reason: item.reason });
	}
	for (const runId of effects.needsExecution.toReversed()) {
		const live = host.active.get(runId);
		if (live && !live.controller.signal.aborted) {
			live.controller.abort(new Error(reason ?? `Run ${runId} cancelled`));
		}
	}
}

function afterSettlement(host: SqliteEngineHost, runId: string, result: RunSettlement) {
	applyCancellations(host, result, "Parent run ended");
	if (!result.completing) host.notifySettled(runId, result.effectiveOutcome);
	host.poke();
}

export async function drainCompletingRuns(host: SqliteEngineHost): Promise<void> {
	const attempted = new Set<string>();
	let drainedAny = false;
	for (;;) {
		const ready = await host.db.all<{ run_id: string }>(
			`SELECT p.run_id FROM ${host.prefix}runs p WHERE ${readyToSettleSql(host.prefix)}`,
		);
		const pending = ready.filter((row) => !attempted.has(row.run_id));
		if (pending.length === 0) {
			if (drainedAny) host.poke();
			return;
		}
		for (const target of pending) {
			attempted.add(target.run_id);
			try {
				const outcome = await host.db.transaction((tx) => host.settlement.drain(tx, target.run_id, host.now));
				if (outcome) {
					drainedAny = true;
					host.notifySettled(target.run_id, outcome);
				}
			} catch (error) {
				host.reportError(error);
			}
		}
	}
}
