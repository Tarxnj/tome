import { toNumber, type PostgresValue } from "./database.ts";
import type { childLoans } from "./child-runs.ts";
import type { PostgresEngineHost } from "./run-host.ts";
import type { PgRunRow } from "./engine-records.ts";
import { prepareStart } from "./run-admission.ts";

export type ClaimedRun = PgRunRow & { readonly borrowed_from: string | null };
function stableAdvisoryLockKey(namespace: string, key: string): number {
	const text = `${namespace}:${key}`;
	let hash = 2166136261;
	for (let i = 0; i < text.length; i++) {
		hash ^= text.charCodeAt(i);
		hash = Math.imul(hash, 16777619);
	}
	return hash | 0;
}

/** The newest definition can handle unregistered older versions only through migration or explicit failure. */
export function fallbackVersion(host: PostgresEngineHost, name: string): number | undefined {
	const latest = host.resolveWorkflow(name);
	return latest?.migrate !== undefined || host.missingCodePolicy === "fail" ? latest?.version : undefined;
}

export async function claimNextRun(
	host: PostgresEngineHost,
	leaseMs: number,
	loans: ReturnType<typeof childLoans> | undefined,
): Promise<ClaimedRun | undefined> {
	const now = host.now();
	const leaseExpiresAt = now + leaseMs;
	const registeredPairs: [string, number][] = [];
	const migratableBounds: [string, number][] = [];
	for (const [name, versions] of host.workflows) {
		for (const version of versions.keys()) registeredPairs.push([name, version]);
		const fallback = fallbackVersion(host, name);
		if (fallback !== undefined) migratableBounds.push([name, fallback]);
	}
	if (registeredPairs.length === 0) return undefined;

	return host.db.transaction(async (tx) => {
		const params: PostgresValue[] = [];
		// Restrict a borrowed slot to a specific child or a run that child is durably waiting on.
		const dependencies = loans
			? `WITH RECURSIVE needed(waiter,target) AS (
    SELECT waiter, target FROM jsonb_to_recordset($1::jsonb) AS loans(waiter text, target text)
    UNION SELECT n.waiter, dependency.id FROM needed n
    JOIN ${host.prefix}runs r ON r.run_id=n.target
    CROSS JOIN LATERAL (
      SELECT w.target_run_id FROM ${host.prefix}waiters w
      WHERE r.status='suspended' AND w.waiter_run_id=r.run_id
      UNION ALL
      SELECT child.run_id FROM ${host.prefix}runs child
      WHERE r.status='completing' AND r.supervision='drain' AND child.parent_run_id=r.run_id
        AND child.parent_close_policy='cancel' AND child.status NOT IN ('completed','failed','cancelled')
    ) AS dependency(id)
   )`
			: "";
		if (loans) params.push(JSON.stringify(loans));
		const lender = loans ? "(SELECT MIN(waiter) FROM needed WHERE target=r.run_id)" : "NULL";
		const restricted = loans ? "AND r.run_id IN (SELECT target FROM needed)" : "";
		const pairClauses = [
			...registeredPairs.map(([wf, ver]) => {
				params.push(wf, ver);
				return `(r.workflow = $${params.length - 1} AND r.version = $${params.length})`;
			}),
			...migratableBounds.map(([wf, maxVer]) => {
				params.push(wf, maxVer);
				return `(r.workflow = $${params.length - 1} AND r.version < $${params.length})`;
			}),
		];
		params.push(JSON.stringify(Object.keys(host.activities)));
		// Filter occupied keys before ordering the queue. A child can share its ancestors' key.
		const keyFree = availableKey(host.prefix);
		const candidate = (
			await tx.query<ClaimedRun>(
				`${dependencies} SELECT r.*,${lender} AS borrowed_from FROM ${host.prefix}runs r
					 WHERE (r.status = 'queued' OR (r.status = 'suspended' AND r.waiting_activities_json::jsonb ?| ARRAY(SELECT jsonb_array_elements_text($${params.length}::jsonb))))
					   AND (${pairClauses.join(" OR ")}) ${restricted}
					 AND (r.concurrency_key IS NULL OR r.concurrency_acquired=1 OR ${keyFree})
 ORDER BY r.created_at ASC, r.run_id ASC
					 LIMIT 1
					 FOR UPDATE SKIP LOCKED`,
				params,
			)
		).rows[0];
		if (!candidate) return undefined;
		if (candidate.concurrency_key !== null && toNumber(candidate.concurrency_acquired) === 0) {
			// A peer may have acquired the key since this transaction selected its candidate.
			await tx.query("SELECT pg_advisory_xact_lock($1)", [
				stableAdvisoryLockKey(`${host.prefix}ck`, candidate.concurrency_key),
			]);
			const available = await tx.query(`SELECT 1 FROM ${host.prefix}runs r WHERE r.run_id=$1 AND ${keyFree}`, [
				candidate.run_id,
			]);
			if (!available.rows.length) return undefined;
		}
		const nextEpoch = toNumber(candidate.lease_epoch) + 1;
		const updated = (
			await tx.query<PgRunRow>(
				`UPDATE ${host.prefix}runs
						 SET status = 'running', waiting_activities_json = NULL, concurrency_acquired = CASE WHEN concurrency_key IS NOT NULL THEN 1 ELSE 0 END,
						     lease_owner = $1, lease_expires_at = $2, lease_epoch = $3, updated_at = $4
						 WHERE run_id = $5 AND status = $6
						 RETURNING *`,
				[host.workerId, leaseExpiresAt, nextEpoch, now, candidate.run_id, candidate.status],
			)
		).rows[0];
		if (updated) {
			await prepareStart(host, tx, {
				runId: updated.run_id,
				workflow: updated.workflow,
				...(updated.parent_run_id === null ? {} : { parentRunId: updated.parent_run_id }),
			});
			return { ...updated, borrowed_from: candidate.borrowed_from };
		}
		return undefined;
	});
}

export function availableKey(prefix: string) {
	return `NOT EXISTS (
   SELECT 1 FROM ${prefix}runs held
   WHERE held.concurrency_key = r.concurrency_key AND held.concurrency_acquired = 1
     AND held.status NOT IN ('completed', 'failed', 'cancelled')
     AND held.run_id NOT IN (
       WITH RECURSIVE lineage(id) AS (
         SELECT r.parent_run_id WHERE r.parent_run_id IS NOT NULL
         UNION SELECT owner.parent_run_id FROM ${prefix}runs owner
           JOIN lineage ON lineage.id=owner.run_id WHERE owner.parent_run_id IS NOT NULL
       ) SELECT id FROM lineage
     )
 )`;
}
