import type { SqliteExecutor, SqliteValue } from "@tome/spine/sqlite";

/** A skipped statement must roll back its transaction before the store can acknowledge the write. */
export async function writeOne(
	tx: SqliteExecutor,
	record: string,
	sql: string,
	...params: SqliteValue[]
): Promise<void> {
	if ((await tx.runCounted(sql, ...params)) !== 1) throw new Error(`Expected to write one ${record} row`);
}
