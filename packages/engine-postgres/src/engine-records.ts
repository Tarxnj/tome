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
