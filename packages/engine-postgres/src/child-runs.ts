import { writeOne } from "./database.ts";
import { parseJson } from "@tome/spine/json";
import {
	recordStepKey,
	snapshotRunOptions,
	readTrace,
	type ChildRunOptions,
	type EngineJsonValue,
	createActivityChildren,
} from "@tome/core/engine";
import type { ExecutionHost, ActiveExecution } from "./run-host.ts";
import type { PgRunRow, PgJournalRow } from "./engine-records.ts";

class ChildAdmissionError extends Error {}

export function childLauncher(
	host: ExecutionHost,
	exec: ActiveExecution,
	row: PgRunRow,
	journal: ReadonlyMap<string, PgJournalRow>,
	seen: Set<string>,
) {
	const { runId, leaseEpoch } = exec;
	return async (key: string, kind: "child" | "activity_child", request: ChildRunOptions, signal: AbortSignal) => {
		recordStepKey(seen, runId, key);
		const hit = journal.get(key);
		if (hit) return parseJson(hit.value_json, "string");
		signal.throwIfAborted();
		exec.infraController.signal.throwIfAborted();
		const options = snapshotRunOptions(request);
		const child = host.resolveWorkflow(options.workflow, options.version);
		if (!child)
			throw new Error(
				`Unknown workflow: ${options.workflow}${options.version === undefined ? "" : ` v${options.version}`}`,
			);
		const policy = options.parentClosePolicy ?? "cancel";
		const childId = options.runId;
		const now = host.now();
		await host.db
			.transaction(async (tx) => {
				await host.assertLeaseTx(tx, runId, leaseEpoch);
				const created = await host.admitRunTx(tx, {
					...(row.trace_json ? { trace: readTrace(parseJson(row.trace_json)) } : {}),
					...options,
					parentRunId: runId,
					parentClosePolicy: policy,
					...(row.supervision === "drain" ? { inheritedSupervision: "drain" } : {}),
				});
				if (!created) {
					const ancestor = await tx.query(
						`WITH RECURSIVE ancestors(run_id) AS (
      SELECT $1::text UNION SELECT r.parent_run_id FROM ${host.prefix}runs r
      JOIN ancestors a ON a.run_id=r.run_id WHERE r.parent_run_id IS NOT NULL
     ) SELECT run_id FROM ancestors WHERE run_id=$2`,
						[runId, childId],
					);
					if (ancestor.rows.length)
						throw new ChildAdmissionError("A run cannot start itself or an ancestor as its child");
					const existing = (
						await tx.query<PgRunRow>(`SELECT * FROM ${host.prefix}runs WHERE run_id=$1`, [childId])
					).rows[0];
					if (
						!existing ||
						((kind === "activity_child" ||
							row.supervision === "drain" ||
							child.supervision === "drain" ||
							existing.supervision === "drain") &&
							(existing.parent_run_id !== runId || existing.parent_close_policy !== policy))
					)
						throw new ChildAdmissionError(`Run ${childId} already has different ownership`);
				}
				await writeOne(
					tx,
					"child history",
					`INSERT INTO ${host.prefix}journal (run_id,step_key,kind,status,value_json,created_at)
     VALUES ($1,$2,$3,'ok',$4,$5)`,
					[runId, key, kind, JSON.stringify(childId), now],
				);
				signal.throwIfAborted();
				exec.infraController.signal.throwIfAborted();
			})
			.catch((error: unknown) => {
				if (error instanceof ChildAdmissionError || signal.aborted) throw error;
				exec.infraController.abort(error);
				throw error;
			});
		host.poke();
		await host.notifyChannelPeers("child");
		return childId;
	};
}

// A result or cancellation can wait for the only available worker slot.
export async function waitForChild<R extends EngineJsonValue>(
	host: ExecutionHost,
	exec: ActiveExecution,
	runId: string,
	signal?: AbortSignal,
) {
	const dependency = { runId };
	exec.waiting.add(dependency);
	host.poke();
	try {
		return await host.waitForRun<R>(runId, signal);
	} finally {
		exec.waiting.delete(dependency);
	}
}

export function activityChildren(
	host: ExecutionHost,
	exec: ActiveExecution,
	signal: AbortSignal,
	stepKey: string,
	launch: ReturnType<typeof childLauncher>,
	previous: ReadonlyMap<string, string> | undefined,
) {
	return createActivityChildren(
		stepKey,
		{
			signal,
			interrupted: () => exec.infraController.signal.aborted,
			start: (key, request) => launch(`child:${key}`, "activity_child", request, signal),
			wait<R extends EngineJsonValue>(_key: string, runId: string, waitSignal: AbortSignal) {
				return waitForChild<R>(host, exec, runId, waitSignal);
			},
			cancel: (id, reason) => host.cancelRun(id, reason, exec),
		},
		previous,
	);
}

export function childLoans(active: ReadonlyMap<string, ActiveExecution>) {
	const used = new Set<string>();
	for (const run of active.values()) if (run.borrowedFrom !== null) used.add(run.borrowedFrom);
	const loans: { waiter: string; target: string }[] = [];
	for (const parent of active.values()) {
		if (!parent.waiting.size || used.has(parent.runId)) continue;
		for (const child of parent.waiting) loans.push({ waiter: parent.runId, target: child.runId });
	}
	return loans;
}
