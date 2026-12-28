import type { ConversationId, EntryId } from "@tome/agent";
import { readForkHistory } from "@tome/agent/store/records";
import { decodeEntry, type PgEntryRow } from "./conversation-records.ts";
import { toNullableNumber, type PostgresExecutor } from "./database.ts";

export async function historyWhere(tx: PostgresExecutor, prefix: string, conversation: ConversationId) {
	const segments = await readForkHistory(conversation, async (id) => {
		const { rows } = await tx.query(
			`SELECT c.parent_id, c.fork_at_entry_id, e.conversation_id, e.seq
			 FROM ${prefix}conversations c LEFT JOIN ${prefix}entries e ON e.id=c.fork_at_entry_id WHERE c.id=$1`,
			[id],
		);
		const row = rows[0];
		return (
			row && {
				parentId: toNullableNumber(row.parent_id),
				boundaryId: toNullableNumber(row.fork_at_entry_id),
				ownerId: toNullableNumber(row.conversation_id),
				sequence: toNullableNumber(row.seq),
			}
		);
	});
	const params: number[] = [];
	const bind = (value: number) => `$${params.push(value)}`;
	const clauses = segments.map(({ id, maxId }) => {
		const owner = `conversation_id = ${bind(id)}`;
		return maxId === null ? owner : `(${owner} AND id <= ${bind(maxId)})`;
	});
	return { sql: `(${clauses.join(" OR ")})`, params, bind, segments };
}

export async function entryAt(tx: PostgresExecutor, prefix: string, conversation: ConversationId, id: EntryId) {
	const { sql, params, bind, segments } = await historyWhere(tx, prefix, conversation);
	const { rows } = await tx.query<PgEntryRow>(
		`SELECT * FROM ${prefix}entries WHERE id = ${bind(id)} AND ${sql}`,
		params,
	);
	const row = rows[0];
	return { entry: row && decodeEntry(row), segments };
}
