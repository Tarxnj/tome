import type { PersistedJournalRow, PersistedRunRow } from "@tome/core/engine";
export { decodePersistedRun as decodeRunRecord, decodeJournalEntry } from "@tome/core/engine";
export type RunRow = PersistedRunRow<number>;
export type JournalRow = PersistedJournalRow<number>;

export function isSettledStatus(status: string): boolean {
	return status === "completed" || status === "failed" || status === "cancelled";
}
