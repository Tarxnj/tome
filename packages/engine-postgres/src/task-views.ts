import { randomUUID } from "@tome/spine/platform";
import type { SnapshotSource } from "@tome/spine/state";
import {
	assertRunId,
	persistedTaskGraph,
	persistedTaskTree,
	type TaskGraph,
	type TaskTree,
	type ActiveRunRow,
} from "@tome/core/engine";
import type { PostgresExecutor } from "./database.ts";
import { decodePgRunRecord, type PgRunRow } from "./engine-records.ts";
import { availableKey } from "./run-claim.ts";
import type { PostgresEngineHost } from "./run-host.ts";

type Wait = { waiter_run_id: string; target_run_id: string; detached: number };
type Query = { cte: string; runs: string; waits: string; args: string[]; links?: string };

/** Cursor revisions belong to one reader. Keep the version and the view in one database snapshot. */
function observeTasks<T>(
	host: PostgresEngineHost,
	query: Query,
	read: (tx: PostgresExecutor, blocked: string, waits: readonly Wait[]) => Promise<T>,
): SnapshotSource<T> {
	const { prefix } = host;
	const { cte, runs, waits, args, links } = query;
	const source = randomUUID();
	let revision = 0;
	let previous: string | undefined;
	const check = () => {
		if (host.isClosing()) throw new Error("Engine is closed");
	};
	const blocked = `CASE WHEN r.status='queued' AND r.concurrency_key IS NOT NULL
	  AND r.concurrency_acquired=0 AND NOT (${availableKey(prefix)}) THEN r.concurrency_key END`;
	const stamp = async (sql: PostgresExecutor) => {
		const { rows } = await sql.query(
			`${cte} SELECT r.run_id,r.xmin::text AS stamp,NULL AS waiting_for,${links ? blocked : "NULL"} AS blocked
			   FROM ${prefix}runs r WHERE ${runs}
			 ${links ? `UNION ALL SELECT r.run_id,NULL,NULL,NULL FROM ${prefix}runs r WHERE ${links}` : ""}
			 UNION ALL SELECT waiter_run_id,xmin::text,target_run_id,NULL FROM ${prefix}waiters WHERE ${waits}
			 ORDER BY run_id,waiting_for`,
			args,
		);
		const next = JSON.stringify(rows);
		if (previous !== next) {
			revision++;
			previous = next;
		}
		return { cursor: { source, revision }, retainedFrom: 0 };
	};
	return {
		async position(context) {
			context.abortSignal?.throwIfAborted();
			check();
			return stamp(host.db);
		},
		async read(context) {
			context.abortSignal?.throwIfAborted();
			check();
			return host.db.transaction(async (tx) => {
				await tx.exec("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
				const position = await stamp(tx);
				const rows = await tx.query<Wait>(
					`${cte} SELECT target_run_id,waiter_run_id,0 AS detached FROM ${prefix}waiters WHERE ${waits}
					 ${links ? `UNION ALL SELECT run_id,parent_run_id,1 FROM ${prefix}runs r WHERE ${links}` : ""}`,
					args,
				);
				const value = await read(tx, blocked, rows.rows);
				context.abortSignal?.throwIfAborted();
				return { ...position, value };
			});
		},
	};
}

export function taskGraphSource(host: PostgresEngineHost): SnapshotSource<TaskGraph> {
	const runs = "r.status IN ('queued','running','suspended','completing')";
	return observeTasks(host, { cte: "", runs, waits: "TRUE", args: [] }, async (tx, blocked, waits) => {
		const { rows } = await tx.query<ActiveRunRow>(
			`SELECT r.run_id,workflow,status,parent_run_id,parent_close_policy,supervision,wake_at,
			         waiting_signals_json,waiting_activities_json,${blocked} AS blocked_key,
			         input_json::json -> 'conversationId' AS conversation_id
			   FROM ${host.prefix}runs r WHERE ${runs}`,
		);
		return persistedTaskGraph(rows, waits);
	});
}

export function taskTreeSource(host: PostgresEngineHost, rootRunId: string): SnapshotSource<TaskTree> {
	assertRunId(rootRunId);
	const cte = `WITH RECURSIVE owned(id) AS (
		SELECT run_id FROM ${host.prefix}runs WHERE run_id=$1
		UNION SELECT child.run_id FROM ${host.prefix}runs child JOIN owned ON child.parent_run_id=owned.id
		WHERE child.parent_close_policy IS DISTINCT FROM 'abandon'
	)`;
	const runs = "r.run_id IN (SELECT id FROM owned)";
	const links = "r.parent_run_id IN (SELECT id FROM owned) AND r.parent_close_policy='abandon'";
	const query = { cte, runs, links, waits: "waiter_run_id IN (SELECT id FROM owned)", args: [rootRunId] };
	return observeTasks(host, query, async (tx, blocked, waits) => {
		const { rows } = await tx.query<PgRunRow>(
			`${cte} SELECT r.*, ${blocked} AS blocked_key FROM ${host.prefix}runs r WHERE ${runs}`,
			query.args,
		);
		return persistedTaskTree(rootRunId, rows.map(decodePgRunRecord), waits);
	});
}
