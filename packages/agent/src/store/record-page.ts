import type { Cursor, Page } from "../conversations/conversation-records.ts";

/** Whole records per page, leaving one safe integer for a continuation check. */
export function recordPageSize(limit: number): number {
	return limit > 0 ? Math.min(Math.trunc(limit), Number.MAX_SAFE_INTEGER - 1) : 0;
}

/** Decode a built-in store's numeric cursor. An invalid token must never restart a page. */
export function readRecordCursor(cursor: Cursor): number {
	const id = Number(cursor);
	if (typeof cursor !== "string" || !Number.isSafeInteger(id) || id < 0 || String(id) !== cursor) {
		throw new RangeError("Invalid record cursor");
	}
	return id;
}

/** Decode up to limit rows. Only a lookahead row authorizes a next cursor. */
export function recordPage<Row, Item extends { readonly id: number }>(
	rows: readonly Row[],
	limit: number,
	decode: (row: Row) => Item,
): Page<Item> {
	const size = recordPageSize(limit);
	const more = rows.length > size;
	const items = (more ? rows.slice(0, size) : rows).map(decode);
	const last = items.at(-1);
	return more && last ? { items, next: String(last.id) } : { items };
}
