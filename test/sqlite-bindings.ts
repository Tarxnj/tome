import type { SqliteDatabase } from "@tome/kit/sqlite";
import { expect } from "vitest";

export async function checkQueuedBindings(db: SqliteDatabase): Promise<void> {
	try {
		await db.exec("CREATE TABLE queued_bytes (id INTEGER PRIMARY KEY, content BLOB)");
		const bytes = new Uint8Array([0, 1, 2, 3]);
		const range = bytes.subarray(1, 3);
		const pending = db.transaction(async () => {});
		const first = db.run("INSERT INTO queued_bytes VALUES (?, ?)", 1, range);
		range.fill(3);
		const second = db.runCounted("INSERT INTO queued_bytes VALUES (?, ?)", 2, range);
		range.fill(4);
		const row = db.get("SELECT hex(?) AS value", range);
		range.fill(5);
		const rows = db.all("SELECT hex(?) AS value", range);
		range.fill(6);
		const [, , count, one, many] = await Promise.all([pending, first, second, row, rows]);
		expect({
			count,
			one,
			many,
			contents: await db.all("SELECT hex(content) AS value FROM queued_bytes ORDER BY id"),
		}).toEqual({
			count: 1,
			one: { value: "0404" },
			many: [{ value: "0505" }],
			contents: [{ value: "0102" }, { value: "0303" }],
		});
	} finally {
		await db.close();
	}
}
