import type { SqliteValue } from "@tome/spine/sqlite";

export type BorrowedSlot = { readonly parentRunId: string; readonly owned: boolean };

export function workerCapacitySql({
	prefix,
	workerId,
	active,
	borrowedSlots,
	childWaits,
}: {
	prefix: string;
	workerId: string;
	active: ReadonlyMap<string, { leaseEpoch: number; shutdownAborted: boolean; leaseLost: boolean }>;
	borrowedSlots: ReadonlyMap<string, BorrowedSlot>;
	childWaits: ReadonlyMap<string, ReadonlySet<string>>;
}): {
	readonly cte: string;
	readonly params: readonly SqliteValue[];
	readonly loanSql: string;
	readonly childAvailableSql: string;
	readonly keyAvailableSql: string;
} {
	const occupiedParents = new Set([...borrowedSlots.values()].map((slot) => slot.parentRunId));
	const ownedCleanupLoans = new Set(
		[...borrowedSlots.values()].filter((slot) => slot.owned).map((slot) => slot.parentRunId),
	);
	const parents: string[] = [];
	const parentParams: SqliteValue[] = [];
	const waits: string[] = [];
	const waitParams: SqliteValue[] = [];
	for (const [parentId, parent] of active) {
		if (parent.shutdownAborted || parent.leaseLost) continue;
		parents.push("(?, ?, ?, ?)");
		parentParams.push(
			parentId,
			parent.leaseEpoch,
			occupiedParents.has(parentId) ? 0 : 1,
			ownedCleanupLoans.has(parentId) ? 0 : 1,
		);
		for (const childId of childWaits.get(parentId) ?? []) {
			waits.push("(?, ?)");
			waitParams.push(parentId, childId);
		}
	}
	const cte = `WITH RECURSIVE
	  local_parents(run_id, epoch, can_lend, can_cleanup) AS (${parents.length ? `VALUES ${parents.join(", ")}` : "SELECT NULL, 0, 0, 0 WHERE 0"}),
	  live_parents AS (
	    SELECT local.* FROM local_parents local JOIN ${prefix}runs parent ON parent.run_id = local.run_id
	    WHERE parent.status = 'running' AND parent.lease_owner = ? AND parent.lease_epoch = local.epoch
	  ),
	  activity_waits(parent_id, run_id) AS (${waits.length ? `VALUES ${waits.join(", ")}` : "SELECT NULL, NULL WHERE 0"}),
	  dependencies(parent_id, run_id) AS (
	    SELECT aw.parent_id, aw.run_id FROM activity_waits aw
	    JOIN live_parents parent ON parent.run_id = aw.parent_id
	    JOIN ${prefix}runs owned ON owned.run_id = aw.run_id
	      AND owned.parent_run_id = aw.parent_id AND owned.parent_close_policy = 'cancel'
	    UNION
	    SELECT d.parent_id, w.target_run_id FROM dependencies d
	    JOIN ${prefix}waiters w ON w.waiter_run_id = d.run_id
	    JOIN ${prefix}runs waiter ON waiter.run_id = w.waiter_run_id AND waiter.status = 'suspended'
	    UNION
	    SELECT d.parent_id, child.run_id FROM dependencies d
	    JOIN ${prefix}runs parent ON parent.run_id = d.run_id AND parent.status = 'completing'
	    JOIN ${prefix}runs child ON child.parent_run_id = parent.run_id
	      AND child.parent_close_policy = 'cancel'
	      AND child.status NOT IN ('completed', 'failed', 'cancelled')
	  ),
	  cleanup_descendants(parent_id, run_id) AS (
	    SELECT p.run_id, child.run_id FROM live_parents p JOIN ${prefix}runs child
	      ON child.parent_run_id = p.run_id AND child.parent_close_policy = 'cancel'
	    WHERE p.can_cleanup = 1
	    UNION
	    SELECT cd.parent_id, grand.run_id FROM cleanup_descendants cd JOIN ${prefix}runs grand
	      ON grand.parent_run_id = cd.run_id AND grand.parent_close_policy = 'cancel'
	  ),
	  loans(parent_id, run_id) AS (
	    SELECT d.parent_id, d.run_id FROM dependencies d JOIN live_parents p ON p.run_id = d.parent_id WHERE p.can_lend = 1
	    UNION
	    SELECT cd.parent_id, cd.run_id FROM cleanup_descendants cd JOIN ${prefix}runs r ON r.run_id = cd.run_id
	    WHERE r.cancel_requested = 1
	  )`;
	const notActivityOwnedChild = `NOT EXISTS (
		    SELECT 1 FROM ${prefix}journal owner
		    WHERE owner.run_id = r.parent_run_id AND owner.kind = 'activity_child'
		      AND owner.value_json = json_quote(r.run_id)
		  )`;
	const awaitedByLiveParentActivity = `EXISTS (
		    SELECT 1 FROM activity_waits aw JOIN live_parents p ON p.run_id = aw.parent_id
		    WHERE aw.run_id = r.run_id AND aw.parent_id = r.parent_run_id AND r.parent_close_policy = 'cancel'
		  )`;
	// After handoff, either an explicit wait or the parent's final drain can run the child.
	const awaitedByWorkflow = `EXISTS (
		    SELECT 1 FROM ${prefix}runs parent
		    WHERE parent.run_id = r.parent_run_id AND (
		      parent.status = 'completing' OR (parent.status = 'suspended' AND EXISTS (
		        SELECT 1 FROM ${prefix}waiters w
		        WHERE w.target_run_id = r.run_id AND w.waiter_run_id = parent.run_id
		      ))
		    )
		  )`;
	return {
		cte,
		params: [...parentParams, workerId, ...waitParams],
		loanSql: `EXISTS (SELECT 1 FROM loans WHERE loans.run_id = r.run_id)`,
		childAvailableSql: `r.cancel_requested = 1 OR ${notActivityOwnedChild} OR ${awaitedByLiveParentActivity} OR ${awaitedByWorkflow}`,
		keyAvailableSql: availableKey(prefix),
	};
}

export function availableKey(prefix: string) {
	return `r.concurrency_key IS NULL OR NOT EXISTS (
		SELECT 1 FROM ${prefix}runs active
		WHERE active.concurrency_key = r.concurrency_key
		  AND active.run_id != r.run_id
		  AND active.concurrency_acquired = 1
		  AND CASE WHEN r.parent_run_id IS NULL AND active.parent_run_id IS NULL THEN 1 ELSE NOT EXISTS (
		    WITH RECURSIVE ancestors(run_id) AS (
		      SELECT r.run_id UNION SELECT p.parent_run_id FROM ${prefix}runs p
		      JOIN ancestors a ON p.run_id = a.run_id WHERE p.parent_run_id IS NOT NULL
		    ), descendants(run_id) AS (
		      SELECT r.run_id UNION SELECT c.run_id FROM ${prefix}runs c
		      JOIN descendants d ON c.parent_run_id = d.run_id
		    )
		    SELECT 1 FROM ancestors WHERE run_id = active.run_id
		    UNION ALL SELECT 1 FROM descendants WHERE run_id = active.run_id
		  ) END
	)`;
}
