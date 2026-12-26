import { cloneJson } from "@tome/spine/json";
import type { SqliteEngineHost, LocalWaiter } from "./run-host.ts";
import { readTaskTree, readTaskGraph } from "./task-tree.ts";
import {
	isSettledStatus,
	decodeJournalEntry,
	decodeRunRecord,
	type JournalRow,
	type RunRow,
} from "./engine-records.ts";
import { raceWithAbort } from "@tome/spine/platform";
import {
	assertRunId,
	decodeRunOutcome,
	type EngineJsonValue,
	type RunId,
	type RunOutcome,
	type TaskTree,
	type TaskGraph,
} from "@tome/core/engine";
import type { SnapshotSource } from "@tome/spine/state";
import { BOUND_LIMIT, type SqliteValue } from "@tome/spine/sqlite";
import type { EngineJournalEntry, EngineRunRecord, ListRunsOptions, PurgeRunsOptions } from "./engine-api.ts";

function readRun(host: SqliteEngineHost, runId: string) {
	assertRunId(runId);
	return host.db.get<RunRow>(`SELECT * FROM ${host.prefix}runs WHERE run_id = ?`, runId);
}

export async function getRun<R extends EngineJsonValue = EngineJsonValue>(
	host: SqliteEngineHost,
	runId: RunId<R>,
): Promise<{ readonly status: "running" } | RunOutcome<R> | undefined> {
	const row = await readRun(host, runId);
	if (!row) return undefined;
	const settled = decodeRunOutcome<R>(row);
	if (settled) return settled;
	return { status: "running" };
}

export async function getRunRecord(host: SqliteEngineHost, runId: string): Promise<EngineRunRecord | undefined> {
	const row = await readRun(host, runId);
	return row ? decodeRunRecord(row) : undefined;
}

export async function listRunRecords(host: SqliteEngineHost): Promise<readonly EngineRunRecord[]> {
	const rows = await host.db.all<RunRow>(`SELECT * FROM ${host.prefix}runs ORDER BY run_id`);
	return rows.map(decodeRunRecord);
}

export function taskTreeSource(host: SqliteEngineHost, rootRunId: string): SnapshotSource<TaskTree> {
	assertRunId(rootRunId);
	return taskSource(host, (sql) => readTaskTree(sql, host.prefix, rootRunId));
}
export function taskGraphSource(host: SqliteEngineHost): SnapshotSource<TaskGraph> {
	return taskSource(host, (sql) => readTaskGraph(sql, host.prefix));
}
function taskSource<T>(
	host: SqliteEngineHost,
	project: (sql: import("@tome/spine/sqlite").SqliteExecutor) => Promise<T>,
): SnapshotSource<T> {
	const db = host.db;
	const source = db.source(async (sql) => {
		if (host.isClosing()) throw new Error("Engine is closed");
		return project(sql);
	});
	return {
		...source,
		position: (context) => {
			if (host.isClosing()) throw new Error("Engine is closed");
			return db.position(context);
		},
	};
}

export async function getRunHistory(host: SqliteEngineHost, runId: string): Promise<readonly EngineJournalEntry[]> {
	assertRunId(runId);
	const rows = await host.db.all<JournalRow>(
		`SELECT * FROM ${host.prefix}journal WHERE run_id = ? ORDER BY created_at ASC, step_key ASC`,
		runId,
	);
	return rows.map(decodeJournalEntry);
}

export async function listRuns(
	host: SqliteEngineHost,
	options: ListRunsOptions = {},
): Promise<{ readonly items: readonly EngineRunRecord[]; readonly next?: string }> {
	const limit =
		options.limit !== undefined && Number.isFinite(options.limit) ? Math.max(1, Math.floor(options.limit)) : 100;
	const clauses: string[] = [];
	const params: SqliteValue[] = [];
	if (options.status !== undefined) {
		const statuses = Array.isArray(options.status) ? options.status : [options.status];
		if (statuses.length === 0) return { items: [] };
		clauses.push(`status IN (${statuses.map(() => "?").join(", ")})`);
		params.push(...statuses);
	}
	if (options.workflow !== undefined) {
		clauses.push("workflow = ?");
		params.push(options.workflow);
	}
	if (options.concurrencyKey !== undefined) {
		clauses.push("concurrency_key = ?");
		params.push(options.concurrencyKey);
	}
	if (options.parentRunId !== undefined) {
		assertRunId(options.parentRunId);
		clauses.push("parent_run_id = ?");
		params.push(options.parentRunId);
	}
	if (options.cursor !== undefined) {
		assertRunId(options.cursor);
		clauses.push("run_id > ?");
		params.push(options.cursor);
	}
	const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
	const rows = await host.db.all<RunRow>(
		`SELECT * FROM ${host.prefix}runs ${where} ORDER BY run_id ASC ${BOUND_LIMIT}`,
		...params,
		limit + 1,
	);
	const hasMore = rows.length > limit;
	const slice = hasMore ? rows.slice(0, limit) : rows;
	const last = slice.at(-1);
	return {
		items: slice.map(decodeRunRecord),
		...(hasMore && last ? { next: last.run_id } : {}),
	};
}

export async function purgeSettledRuns(host: SqliteEngineHost, options: PurgeRunsOptions = {}): Promise<number> {
	host.ensureWritable();
	if (host.isClosing()) throw new Error("Engine is closed");
	const statuses = options.statuses === undefined ? ["completed", "failed", "cancelled"] : [...options.statuses];
	if (!statuses.every(isSettledStatus)) throw new TypeError("Invalid status for purging settled runs");
	if (statuses.length === 0) return 0;
	const cutoff = options.olderThanMs === undefined ? undefined : host.now() - options.olderThanMs;
	return host.db.transaction(async (tx) => {
		const params: SqliteValue[] = [...statuses];
		let sql = `WITH RECURSIVE live_ancestors(run_id) AS (
			   SELECT parent_run_id FROM ${host.prefix}runs
				   WHERE status IN ('queued', 'running', 'suspended', 'completing') AND parent_run_id IS NOT NULL
			   UNION SELECT p.parent_run_id FROM ${host.prefix}runs p
			   JOIN live_ancestors a ON p.run_id = a.run_id WHERE p.parent_run_id IS NOT NULL
			 ) SELECT r.run_id FROM ${host.prefix}runs r
			 WHERE r.status IN (${statuses.map(() => "?").join(", ")})
			   AND NOT EXISTS (SELECT 1 FROM live_ancestors a WHERE a.run_id = r.run_id)
			   AND NOT EXISTS (SELECT 1 FROM ${host.prefix}waiters w WHERE w.target_run_id = r.run_id)
			   AND (r.parent_run_id IS NULL OR NOT EXISTS (
			     SELECT 1 FROM ${host.prefix}runs p
			     WHERE p.run_id = r.parent_run_id
				       AND p.status IN ('queued', 'running', 'suspended', 'completing')
			   ))`;
		if (cutoff !== undefined) {
			sql += " AND r.settled_at IS NOT NULL AND r.settled_at <= ?";
			params.push(cutoff);
		}
		const rows = await tx.all<{ run_id: string }>(sql, ...params);
		for (const { run_id } of rows) {
			await tx.run(`DELETE FROM ${host.prefix}journal WHERE run_id = ?`, run_id);
			await tx.run(`DELETE FROM ${host.prefix}signals WHERE run_id = ?`, run_id);
			await tx.run(`DELETE FROM ${host.prefix}signal_waits WHERE run_id = ?`, run_id);
			await tx.run(`DELETE FROM ${host.prefix}waiters WHERE target_run_id = ? OR waiter_run_id = ?`, run_id, run_id);
			await tx.run(`DELETE FROM ${host.prefix}step_attempts WHERE run_id = ?`, run_id);
			await tx.run(`DELETE FROM ${host.prefix}runs WHERE run_id = ?`, run_id);
		}
		return rows.length;
	});
}

export async function waitForRun<R extends EngineJsonValue = EngineJsonValue>(
	host: SqliteEngineHost,
	runId: RunId<R>,
	signal: AbortSignal,
): Promise<RunOutcome<R>> {
	signal.throwIfAborted();
	const existing = await raceWithAbort(readRun(host, runId), signal);
	signal.throwIfAborted();
	if (!existing) throw new Error(`Unknown run: ${runId}`);
	const settled = decodeRunOutcome<R>(existing);
	if (settled) return settled;

	return new Promise<RunOutcome<R>>((resolve, reject) => {
		let set = host.waiters.get(runId);
		if (!set) {
			set = new Set();
			host.waiters.set(runId, set);
		}
		let settledWaiter = false;
		const cleanup = () => {
			set?.delete(waiter);
			if (set && set.size === 0) host.waiters.delete(runId);
			signal.removeEventListener("abort", onAbort);
		};
		const onAbort = () => {
			if (settledWaiter) return;
			settledWaiter = true;
			cleanup();
			reject(signal.reason ?? new Error("Aborted"));
		};
		const waiter: LocalWaiter = {
			resolve(outcome) {
				if (settledWaiter) return;
				settledWaiter = true;
				cleanup();
				resolve(cloneJson(outcome) as RunOutcome<R>);
			},
			reject(error) {
				if (settledWaiter) return;
				settledWaiter = true;
				cleanup();
				reject(error);
			},
		};
		set.add(waiter);
		signal.addEventListener("abort", onAbort, { once: true });
		host.ensureSweepTimer();
		void host.db
			.get<RunRow>(`SELECT * FROM ${host.prefix}runs WHERE run_id = ?`, runId)
			.then((recheck) => {
				if (settledWaiter) return;
				if (!recheck) {
					waiter.reject(new Error(`Unknown run: ${runId}`));
					return;
				}
				const done = decodeRunOutcome(recheck);
				if (done && set?.has(waiter)) waiter.resolve(done);
			})
			.catch((error) => {
				if (settledWaiter) return;
				host.reportError(error);
				waiter.reject(error);
			});
	});
}

export async function notifyExternalWaiters(host: SqliteEngineHost): Promise<void> {
	if (host.waiters.size === 0) return;
	const ids = [...host.waiters.keys()];
	for (const runId of ids) {
		const row = await readRun(host, runId);
		if (!row) {
			const set = host.waiters.get(runId);
			if (set) {
				const err = new Error(`Unknown run: ${runId}`);
				for (const waiter of [...set]) waiter.reject(err);
			}
			continue;
		}
		const outcome = decodeRunOutcome(row);
		if (outcome) host.notifySettled(runId, outcome);
	}
}
