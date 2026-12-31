import {
	assertRunId,
	checkpointWarning,
	checkpointWarningWindow,
	decodeJournalEntry,
	type CheckpointWarning,
} from "@tome/core/engine";
import { validateSqliteSchemaPrefix, type SqliteExecutor } from "@tome/kit/sqlite";
import type { JournalRow } from "./engine-records.ts";

const maxResultBytes = 64 * 1024;

/** Inspect the latest commits of a running checkpoint task in the caller's read transaction. */
export async function readCheckpointWarning(
	sql: SqliteExecutor,
	runId: string,
	prefix = "tome_engine_",
): Promise<CheckpointWarning | undefined> {
	validateSqliteSchemaPrefix(prefix);
	assertRunId(runId);
	const rows = await sql.all<JournalRow>(
		`SELECT j.* FROM ${prefix}journal j JOIN ${prefix}runs r ON r.run_id = j.run_id
		 WHERE j.rowid IN (SELECT rowid FROM ${prefix}journal WHERE run_id = ? ORDER BY rowid DESC LIMIT ?)
		 AND r.status = 'running' AND r.cancel_requested = 0 AND j.kind = 'step' AND j.status = 'ok'
		 AND j.activity IN (r.workflow || '.__phase', r.workflow || '.__phase@' || r.version)
		 AND length(CAST(j.value_json AS BLOB)) <= ?`,
		runId,
		checkpointWarningWindow,
		maxResultBytes,
	);
	if (rows.length !== checkpointWarningWindow) return;
	try {
		return checkpointWarning(rows.map(decodeJournalEntry));
	} catch (error) {
		if (error instanceof SyntaxError || error instanceof TypeError) return;
		throw error;
	}
}
