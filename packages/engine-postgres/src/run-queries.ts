import {
	assertRunId,
	decodeWorkerRun,
	decodeRunOutcome,
	decodeRunSummary,
	type RunSummaryRow,
	type EngineJsonValue,
	type RunId,
	type RunOutcome,
	type RunRecord,
} from "@tome/core/engine";
import type { PostgresValue } from "./database.ts";
import {
	decodePgJournalEntry,
	type PgJournalRow,
	type PgRunRow,
	type PostgresJournalEntry,
	type PostgresRunRecord,
	type ListPostgresRunsOptions,
} from "./engine-records.ts";
import type { PostgresEngineHost } from "./run-host.ts";

async function readRun(host: PostgresEngineHost, runId: string) {
	assertRunId(runId);
	return (await host.db.query<PgRunRow>(`SELECT * FROM ${host.prefix}runs WHERE run_id = $1`, [runId])).rows[0];
}

export async function getRun<R extends EngineJsonValue = EngineJsonValue>(
	host: PostgresEngineHost,
	runId: RunId<R>,
): Promise<{ readonly status: "running" } | RunOutcome<R> | undefined> {
	const row = await readRun(host, runId);
	if (!row) return undefined;
	const outcome = decodeRunOutcome<R>(row);
	return outcome ?? { status: "running" };
}

export async function getRunRecord(host: PostgresEngineHost, runId: string): Promise<PostgresRunRecord | undefined> {
	const row = await readRun(host, runId);
	return row ? decodeWorkerRun(row, host) : undefined;
}

export async function listRunRecords(host: PostgresEngineHost): Promise<readonly RunRecord[]> {
	const { rows } = await host.db.query<RunSummaryRow>(
		`SELECT run_id, workflow, status, parent_run_id, parent_close_policy, supervision, session_name,
			        completion_json, output_json, error_json, cancel_reason
			   FROM ${host.prefix}runs ORDER BY created_at ASC, run_id ASC`,
	);
	return rows.map(decodeRunSummary);
}

export async function listRuns(
	host: PostgresEngineHost,
	options: ListPostgresRunsOptions = {},
): Promise<readonly PostgresRunRecord[]> {
	const clauses: string[] = [];
	const params: PostgresValue[] = [];
	if (options.status !== undefined) {
		const statuses = Array.isArray(options.status) ? options.status : [options.status];
		if (statuses.length === 0) return [];
		const placeholders = statuses.map((s) => {
			params.push(s);
			return `$${params.length}`;
		});
		clauses.push(`status IN (${placeholders.join(", ")})`);
	}
	if (options.workflow !== undefined) {
		params.push(options.workflow);
		clauses.push(`workflow = $${params.length}`);
	}
	if (options.concurrencyKey !== undefined) {
		params.push(options.concurrencyKey);
		clauses.push(`concurrency_key = $${params.length}`);
	}
	if (options.parentRunId !== undefined) {
		assertRunId(options.parentRunId);
		params.push(options.parentRunId);
		clauses.push(`parent_run_id = $${params.length}`);
	}
	const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
	const limitClause =
		options.limit !== undefined && Number.isFinite(options.limit)
			? `LIMIT ${Math.max(1, Math.trunc(options.limit))}`
			: "";
	const rows = (
		await host.db.query<PgRunRow>(
			`SELECT * FROM ${host.prefix}runs ${where} ORDER BY created_at ASC, run_id ASC ${limitClause}`,
			params,
		)
	).rows;
	return rows.map((row) => decodeWorkerRun(row, host));
}

export async function getRunHistory(host: PostgresEngineHost, runId: string): Promise<readonly PostgresJournalEntry[]> {
	assertRunId(runId);
	const rows = (
		await host.db.query<PgJournalRow>(
			`SELECT * FROM ${host.prefix}journal WHERE run_id = $1 ORDER BY created_at ASC, step_key ASC`,
			[runId],
		)
	).rows;
	return rows.map(decodePgJournalEntry);
}
