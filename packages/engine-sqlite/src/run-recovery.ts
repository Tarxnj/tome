import { claimNextRun as claimLease, reclaimRowsTx, type ClaimedRun } from "./run-claims.ts";
import { workerCapacitySql } from "./worker-capacity.ts";
import type { RunOutcome } from "@tome/core/engine";
import type { SqliteEngineHost } from "./run-host.ts";
import { eligibleRuns } from "./worker-wake.ts";

export async function recover(
	host: SqliteEngineHost,
	options?: {
		readonly forceReclaimAll?: boolean;
		readonly reclaimOwnLeases?: boolean;
	},
): Promise<number> {
	host.ensureWritable();
	if (host.isClosing()) throw new Error("Engine is closed");
	const now = host.now();
	const reclaimed = await host.db.transaction(async (tx) => {
		const activeIds = [...new Set([...host.active.keys(), ...host.claims.justClaimed])];
		const excludeClause = activeIds.length > 0 ? ` AND run_id NOT IN (${activeIds.map(() => "?").join(", ")})` : "";
		if (options?.forceReclaimAll) {
			return reclaimRowsTx(host.claims, tx, `status = 'running'${excludeClause}`, [...activeIds], now);
		}
		if (options?.reclaimOwnLeases) {
			return reclaimRowsTx(
				host.claims,
				tx,
				`status = 'running' AND lease_owner = ?${excludeClause}`,
				[host.workerId, ...activeIds],
				now,
			);
		}
		return reclaimRowsTx(
			host.claims,
			tx,
			`status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?${excludeClause}`,
			[now, ...activeIds],
			now,
		);
	});
	notifyRecoveredRuns(host, reclaimed);
	host.poke();
	return reclaimed.count;
}

export async function claimNextRun(host: SqliteEngineHost, borrowOnly: boolean): Promise<ClaimedRun | undefined> {
	const now = host.now();
	const leaseExpiresAt = now + host.leaseMs;
	const eligible = eligibleRuns(host);
	const activeIds = [...host.active.keys()];
	const scheduling = workerCapacitySql({
		prefix: host.prefix,
		workerId: host.workerId,
		active: host.active,
		borrowedSlots: host.borrowedSlots,
		childWaits: host.activityChildWaits,
	});
	const claimed = await claimLease(host.claims, {
		now,
		leaseExpiresAt,
		eligible,
		activeIds,
		scheduling,
		borrowOnly,
	});
	if (!claimed) return;
	notifyRecoveredRuns(host, claimed.reclaimed);
	return claimed.run;
}

function notifyRecoveredRuns(
	host: SqliteEngineHost,
	reclaimed: {
		readonly settledRuns: readonly { readonly runId: string; readonly outcome: RunOutcome }[];
		readonly settledChildren: readonly { readonly runId: string; readonly reason: string }[];
		readonly abortLocal: readonly string[];
	},
): void {
	for (const item of reclaimed.settledChildren) {
		host.notifySettled(item.runId, { status: "cancelled", reason: item.reason });
	}
	for (const runId of reclaimed.abortLocal) {
		host.active.get(runId)?.controller.abort(new Error("Parent run failed"));
	}
	for (const item of reclaimed.settledRuns) {
		host.notifySettled(item.runId, item.outcome);
	}
}
