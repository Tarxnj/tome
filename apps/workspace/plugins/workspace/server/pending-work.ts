import type { SqliteExecutor } from "@tome/kit/sqlite";
import { lstat } from "node:fs/promises";
import { readCheckpointWarning } from "@tome/engine-sqlite";
import type { TaskGraphView } from "@tome/agent";
import { PendingWorkSchema, readSchema, type PendingTask, type PendingWork, type TaskPage } from "@tome/shared";
import type { TomeDb } from "../../../src/storage/database.js";
import { stepActivity, timingKey } from "./step-timing.js";
import { taskIndex } from "./task-index.js";
import { taskWaits, validTime } from "./task-waits.js";

const edgeLimit = 20;
type Run = {
	run_id: string;
	status: PendingTask["status"];
	updated_at: number;
	pending: number;
	last_step: string | null;
	last_activity: string | null;
	steps: number;
	created_at: number;
	lease_expires_at: number | null;
	reclaim_count: number;
};
async function bytes(file: string) {
	try {
		const entry = await lstat(file);
		if (entry.isFile()) return entry.size;
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "ENOENT") return 0;
	}
	return undefined;
}

async function stepPage(sql: SqliteExecutor, run: string, before?: string) {
	const rows = await sql.all<{
		cursor: number;
		step_key: string;
		activity: string | null;
		failed: number;
		created_at: number;
	}>(
		`SELECT rowid AS cursor,step_key,activity,status='err' AS failed,created_at FROM tome_engine_journal
			WHERE run_id=? AND rowid<? ORDER BY rowid DESC LIMIT 21`,
		run,
		Number(before ?? Number.MAX_SAFE_INTEGER),
	);
	return {
		entries: rows.slice(0, 20).map((row) => ({
			id: timingKey(row.step_key),
			activity: stepActivity(row.activity),
			outcome: row.failed ? ("error" as const) : ("ok" as const),
			at: validTime(row.created_at) ? row.created_at : 0,
		})),
		...(rows.length > 20 && { nextBefore: String(rows[19]?.cursor) }),
	};
}

/** Return scheduler metadata and warning ranges only. Workflow names, keys, values and paths stay private. */
export async function pendingWork(
	db: Pick<TomeDb, "dbPath" | "sqlite">,
	graph: TaskGraphView,
	page: TaskPage = {},
): Promise<PendingWork> {
	const at = Date.now();
	const [databaseBytes, walBytes] = await Promise.all([bytes(db.dbPath), bytes(`${db.dbPath}-wal`)]);
	const read = db.sqlite.readTransaction?.bind(db.sqlite) ?? db.sqlite.transaction.bind(db.sqlite);
	return read(async (sql) => {
		const index = await taskIndex(sql, graph, page);
		const summary = {
			...index.counts,
			...(databaseBytes !== undefined && { databaseBytes }),
			...(walBytes !== undefined && { walBytes }),
		};
		let truncated = index.incomplete || !!index.nextAfter;
		const candidates = index.selected;
		if (!candidates.length) return { tasks: [], truncated, at, summary };
		const ids = JSON.stringify(candidates.map(({ node }) => node.runId));
		const runs = await sql.all<Run>(
			`SELECT r.run_id,r.status,r.updated_at,r.created_at,r.lease_expires_at,r.reclaim_count,
 (SELECT COUNT(*) FROM tome_engine_journal j WHERE j.run_id=r.run_id) AS steps,
 j.activity AS last_activity, j.step_key AS last_step,
 EXISTS(SELECT 1 FROM tome_app_approvals a WHERE a.run_id=r.run_id AND a.status='pending') AS pending
 FROM tome_engine_runs r LEFT JOIN tome_engine_journal j ON j.rowid=(
 SELECT rowid FROM tome_engine_journal WHERE run_id=r.run_id ORDER BY created_at DESC,rowid DESC LIMIT 1)
 WHERE r.run_id IN (SELECT value FROM json_each(?))
 AND r.status IN ('queued','running','suspended','completing')`,
			ids,
		);
		const runById = new Map(runs.map((run) => [run.run_id, run]));
		const waitPages = await taskWaits(sql, candidates, runById, Number(page.waitFrom ?? 0));
		const tasks: PendingTask[] = [];
		for (const entry of candidates) {
			const { node, owner } = entry;
			const run = runById.get(node.runId);
			if (!run) continue;
			const pageOfWaits = waitPages.get(node.runId);
			if (pageOfWaits?.nextWait) truncated = true;
			const checkpointWarning =
				run.status === "running" && !run.pending && !node.blocked.length && run.last_step?.startsWith("step:phase:")
					? await readCheckpointWarning(sql, node.runId)
					: undefined;
			const links = index.links(entry);
			const hasMoreLinks = links.children.length > edgeLimit || links.dependencies.length > edgeLimit;
			if (hasMoreLinks || links.missing) truncated = true;
			const parent = node.parentRunId && index.idOf(node.parentRunId);
			tasks.push({
				id: entry.id,
				channelId: owner.id,
				agentId: owner.agent_id,
				profileId: owner.profile_id,
				status: run.status,
				...(checkpointWarning && { checkpointWarning }),
				...(parent && { parent }),
				children: links.children.slice(0, edgeLimit),
				dependencies: links.dependencies.slice(0, edgeLimit),
				hasMoreLinks,
				steps: run.steps,
				...(page.focus && !page.waitFrom && { journal: await stepPage(sql, node.runId, page.stepBefore) }),
				reclaims: run.reclaim_count,
				...(run.last_activity && { lastActivity: stepActivity(run.last_activity) }),
				...(validTime(run.created_at) && { startedAt: run.created_at }),
				...(run.lease_expires_at != null &&
					validTime(run.lease_expires_at) && { leaseUntil: run.lease_expires_at }),
				...(pageOfWaits ?? { waits: [] }),
				...(run.last_step && { lastStep: timingKey(run.last_step) }),
				updatedAt: validTime(run.updated_at) ? run.updated_at : at,
			});
		}
		return readSchema(PendingWorkSchema, {
			tasks,
			truncated,
			at,
			summary,
			...(index.nextAfter && { nextAfter: index.nextAfter }),
		});
	});
}
