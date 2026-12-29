import type { TaskGraphView } from "@tome/agent";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import type { PendingWait, PendingTask } from "@tome/shared";
import { timingKey } from "./step-timing.js";

const limit = 8;
type Node = TaskGraphView["nodes"][number];
type Detail = { run_id: string; kind: PendingWait["kind"]; step_key: string | null; at: number | null };
type Page = Pick<PendingTask, "waits" | "nextWait">;
export const validTime = (value: number) => Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000;

/** Page after expanding waits so a timer matching an off-page deadline is never counted twice. */
export async function taskWaits(
	sql: SqliteExecutor,
	entries: readonly { node: Node }[],
	runs: ReadonlyMap<string, { status: string; pending: number }>,
	from = 0,
) {
	const subjects: [string, PendingWait["kind"], number?][] = [];
	const fallback = new Map<string, PendingWait>();
	for (const { node } of entries) {
		const id = node.runId;
		const run = runs.get(id);
		if (!run) continue;
		const blocks = node.status === run.status ? node.blocked : [];
		if (run.pending) subjects.push([id, "approval"]);
		if (blocks.some((b) => b.kind === "signal")) subjects.push([id, "signal"]);
		if (blocks.some((b) => b.kind === "children")) subjects.push([id, "children"]);
		if (run.status === "suspended") subjects.push([id, "retry"]);
		for (const block of blocks) {
			if (block.kind === "sleep" && validTime(block.until)) subjects.push([id, "timer", block.until]);
			else if (block.kind === "definition") subjects.push([id, "worker"]);
			else if (block.kind === "concurrency") subjects.push([id, "capacity"]);
			else if (block.kind === "suspended" || block.kind === "unknown") fallback.set(id, { kind: block.kind });
		}
	}
	const pages = new Map<string, Page>();
	const waits = subjects.length
		? await sql.all<Detail>(
				`WITH subjects AS (
 SELECT key AS position,json_extract(value,'$[0]') AS run_id,
 json_extract(value,'$[1]') AS kind,json_extract(value,'$[2]') AS at FROM json_each(?)
), steps AS (
 SELECT q.position,q.run_id,q.kind,s.step_key,MIN(s.deadline_ms) AS at FROM subjects q
 LEFT JOIN tome_engine_signal_waits s ON s.run_id=q.run_id AND NOT EXISTS(
 SELECT 1 FROM tome_engine_journal j WHERE j.run_id=s.run_id AND j.step_key=s.step_key)
 WHERE q.kind='signal' GROUP BY q.run_id,s.step_key
 UNION ALL
 SELECT q.position,q.run_id,q.kind,w.step_key,NULL FROM subjects q
 LEFT JOIN tome_engine_waiters w ON w.waiter_run_id=q.run_id
 WHERE q.kind='children' GROUP BY q.run_id,w.step_key
 UNION ALL
 SELECT q.position,q.run_id,q.kind,a.step_key,a.next_retry_at FROM subjects q
 JOIN tome_engine_step_attempts a ON a.run_id=q.run_id
 WHERE q.kind='retry' AND typeof(a.next_retry_at)='integer' AND a.next_retry_at BETWEEN 0 AND 8640000000000000
 AND NOT EXISTS(SELECT 1 FROM tome_engine_journal j WHERE j.run_id=a.run_id AND j.step_key=a.step_key)
), reasons AS (
 SELECT * FROM steps
 UNION ALL
 SELECT q.position,q.run_id,q.kind,NULL,q.at FROM subjects q
 WHERE q.kind NOT IN ('signal','retry','children') AND (q.kind!='timer' OR NOT EXISTS(
 SELECT 1 FROM steps s WHERE s.run_id=q.run_id AND s.at=q.at))
), ranked AS (
 SELECT *,ROW_NUMBER() OVER (PARTITION BY run_id ORDER BY position,step_key) n FROM reasons
)
SELECT run_id,kind,step_key,at FROM ranked WHERE n> +? AND n<= +? ORDER BY run_id,n`,
				JSON.stringify(subjects),
				from,
				from + limit + 1,
			)
		: [];
	for (const { run_id, kind, step_key, at } of waits) {
		const page: Page = pages.get(run_id) ?? { waits: [] };
		if (page.waits.length === limit) page.nextWait = String(from + limit);
		else
			page.waits.push({
				kind,
				...(step_key != null && { step: timingKey(step_key) }),
				...(at !== null && validTime(at) && { at }),
			});
		pages.set(run_id, page);
	}
	if (!from) for (const [id, wait] of fallback) if (!pages.has(id)) pages.set(id, { waits: [wait] });
	return pages;
}
