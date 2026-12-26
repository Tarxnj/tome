import type { PersistedJournalRow, PersistedRunRow, RunRecord } from "@tome/core/engine";
export {
	decodePersistedRun as decodePgRunRecord,
	decodeJournalEntry as decodePgJournalEntry,
	type PersistedRunRecord as PostgresRunRecord,
	type EngineJournalEntry as PostgresJournalEntry,
} from "@tome/core/engine";
export type PostgresRunStatus = RunRecord["status"];
export type PgRunRow = PersistedRunRow<number | string>;
export type PgJournalRow = PersistedJournalRow<number | string>;

export type ListPostgresRunsOptions = {
	readonly status?: PostgresRunStatus | readonly PostgresRunStatus[];
	readonly workflow?: string;
	readonly concurrencyKey?: string;
	readonly parentRunId?: string;
	readonly limit?: number;
};
export function isSettledStatus(status: string): boolean {
	return status === "completed" || status === "failed" || status === "cancelled";
}
