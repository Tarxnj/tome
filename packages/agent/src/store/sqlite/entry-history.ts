import { requireStored } from "../require-stored.ts";
import { readRecordCursor, recordPage, recordPageSize } from "../record-page.ts";
import { BOUND_LIMIT, type SqliteExecutor } from "@tome/spine/sqlite";
import { entryId as parseEntryId, type ConversationId, type EntryId } from "../../conversations/record-ids.ts";
import type { Cursor, EntryQuery, EntryRecord, Page } from "../../conversations/conversation-records.ts";
import { decodeEntry, type EntryRow } from "./conversation-schema.ts";
import type { StoreHost } from "./store-host.ts";
import { readForkHistory, type ForkLink, type HistorySegment } from "../fork-history.ts";

export function historySegments(
	host: Pick<StoreHost, "prefix">,
	tx: SqliteExecutor,
	conversationId: ConversationId,
): Promise<HistorySegment[]> {
	// Keep the indexed lookup prepared when a fork walk binds another parent ID.
	return readForkHistory(conversationId, (id) =>
		tx.get<ForkLink>(
			`SELECT c.parent_id AS parentId, c.fork_at_entry_id AS boundaryId, e.conversation_id AS ownerId, e.seq AS sequence
			 FROM ${host.prefix}conversations c LEFT JOIN ${host.prefix}entries e ON e.id=c.fork_at_entry_id WHERE c.id=+?`,
			id,
		),
	);
}

// Keep indexed equality bindings stable across page sizes, just like BOUND_LIMIT.
export function segmentWhere(segments: readonly HistorySegment[]): { sql: string; params: number[] } {
	const clauses: string[] = [];
	const params: number[] = [];
	for (const seg of segments) {
		if (seg.maxId === null) {
			clauses.push("(conversation_id = +?)");
			params.push(seg.id);
		} else {
			clauses.push("(conversation_id = +? AND id <= ?)");
			params.push(seg.id, seg.maxId);
		}
	}
	return { sql: `(${clauses.join(" OR ")})`, params };
}

export async function latestHeadTx(
	host: StoreHost,
	tx: SqliteExecutor,
	conversationId: ConversationId,
	atOrBeforeEntryId?: EntryId,
): Promise<(EntryRecord & { readonly head: EntryId }) | undefined> {
	const segments = await historySegments(host, tx, conversationId);
	const where = segmentWhere(segments);
	const params: number[] = [...where.params];
	let extra = "head IS NOT NULL";
	if (atOrBeforeEntryId !== undefined) {
		extra += " AND id <= ?";
		params.push(atOrBeforeEntryId);
	}
	const row = await tx.get<EntryRow>(
		`SELECT * FROM ${host.prefix}entries WHERE ${where.sql} AND ${extra} ORDER BY id DESC LIMIT 1`,
		...params,
	);
	if (!row) return;
	const entry = decodeEntry(row);
	return { ...entry, head: requireStored(entry.head, "context head") };
}

export async function getEntry(
	host: StoreHost,
	conversationId: ConversationId,
	entryId: EntryId,
): Promise<EntryRecord | undefined> {
	return host.db.readTransaction(async (tx) => {
		const segments = await historySegments(host, tx, conversationId);
		const where = segmentWhere(segments);
		const row = await tx.get<EntryRow>(
			`SELECT * FROM ${host.prefix}entries WHERE ${where.sql} AND id = ?`,
			...where.params,
			entryId,
		);
		return row ? decodeEntry(row) : undefined;
	});
}

export async function scanEntries(
	host: StoreHost,
	{ conversationId, minEntryId, maxEntryId, order }: EntryQuery,
	limit: number,
	cursor?: Cursor,
): Promise<Page<EntryRecord, Cursor>> {
	limit = recordPageSize(limit);
	if (!limit) {
		await host.db.readTransaction((tx) => host.requireConvRow(tx, conversationId));
		return { items: [] };
	}
	return host.db.readTransaction(async (tx) => {
		const segments = await historySegments(host, tx, conversationId);
		const where = segmentWhere(segments);
		const clauses = [where.sql];
		const params: number[] = [...where.params];
		if (minEntryId !== undefined) {
			clauses.push("id >= ?");
			params.push(minEntryId);
		}
		if (maxEntryId !== undefined) {
			clauses.push("id <= ?");
			params.push(maxEntryId);
		}
		const descending = order === "descending";
		if (cursor !== undefined) {
			clauses.push(descending ? "id < ?" : "id > ?");
			params.push(readRecordCursor(cursor));
		}
		const rows = await tx.all<EntryRow>(
			`SELECT * FROM ${host.prefix}entries WHERE ${clauses.join(" AND ")} ORDER BY id ${descending ? "DESC" : "ASC"} ${BOUND_LIMIT}`,
			...params,
			limit + 1,
		);
		return recordPage(rows, limit, decodeEntry);
	});
}

export async function latestEntryId(host: StoreHost, conversationId: ConversationId): Promise<EntryId | undefined> {
	return host.db.readTransaction(async (tx) => {
		const segments = await historySegments(host, tx, conversationId);
		const where = segmentWhere(segments);
		const row = await tx.get<{ id: number }>(
			`SELECT id FROM ${host.prefix}entries WHERE ${where.sql} ORDER BY id DESC LIMIT 1`,
			...where.params,
		);
		return row ? parseEntryId(row.id) : undefined;
	});
}

export async function findLatestHeadMarker(
	host: StoreHost,
	conversationId: ConversationId,
	atOrBeforeEntryId?: EntryId,
): Promise<(EntryRecord & { readonly head: EntryId }) | undefined> {
	return host.db.readTransaction((tx) => latestHeadTx(host, tx, conversationId, atOrBeforeEntryId));
}
