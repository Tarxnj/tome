import { Type } from "typebox";
import { expect, it } from "vitest";
import { defineHistory, DocumentConflict, RevisionUnavailable } from "@tome/spine/sqlite";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";

const title = Type.String({ minLength: 1 });
const history = defineHistory("edits", title, { retain: 3 });

it("keeps separate histories, rejects stale changes and restores by appending", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		await db.exec(history.schema);
		expect(await history.read(db, "a")).toBeUndefined();
		await db.transaction(async (sql) => {
			for (const id of ["a", "b"]) await history.append(sql, id, 0, id);
			await history.append(sql, "a", 1, "two");
			await expect(history.append(sql, "a", 0, "x")).rejects.toBeInstanceOf(DocumentConflict);
			await expect(history.append(sql, "a", 1, "x")).rejects.toBeInstanceOf(DocumentConflict);
			expect(await history.restore(sql, "a", 2, 1)).toBe(3);
		});
		expect(await history.read(db, "a")).toMatchObject({ revision: 3, value: "a", restored: 1 });
		expect(await history.read(db, "a", 2)).toMatchObject({ revision: 2, value: "two", restored: null });
		await db.transaction((sql) => history.append(sql, "a", 3, "last"));
		expect(await history.read(db, "a", 1)).toBeUndefined();
		await expect(db.transaction((sql) => history.restore(sql, "a", 4, 1))).rejects.toBeInstanceOf(
			RevisionUnavailable,
		);
		expect((await history.list(db, "a")).map((r) => r.revision)).toEqual([4, 3, 2]);
		expect((await history.list(db, "a", { before: 4, limit: 1 })).map((r) => r.revision)).toEqual([3]);
		expect(await history.read(db, "b")).toMatchObject({ revision: 1, value: "b" });
		await expect(
			db.transaction(async (sql) => {
				await history.append(sql, "a", 4, "aborted");
				throw Error("another table failed");
			}),
		).rejects.toThrow("another table failed");
		expect(await history.read(db, "a", 2)).toBeDefined();
		expect(await history.read(db, "a")).toMatchObject({ revision: 4, value: "last" });
	} finally {
		await db.close();
	}
});

it("validates names, keys, retention, values and revision numbers before writing", async () => {
	expect(() => defineHistory("x; drop table edits", title, { retain: 2 })).toThrow();
	expect(() => defineHistory("x", title, { retain: 0 })).toThrow();
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		await db.exec(history.schema);
		for (const bad of ["", "a\0b", "\ud800"]) await expect(history.read(db, bad)).rejects.toThrow(TypeError);
		for (const bad of [-1, 0.2, Number.MAX_SAFE_INTEGER])
			await expect(history.append(db, "a", bad, "x")).rejects.toThrow(RangeError);
		await expect(history.append(db, "a", 0, "")).rejects.toThrow(TypeError);
		await expect(history.list(db, "a", { limit: 0 })).rejects.toThrow(RangeError);
		await expect(history.read(db, "a", 0)).rejects.toThrow(RangeError);
		await history.append(db, "a", 0, "stored");
		await expect(defineHistory("edits", Type.Number(), { retain: 4 }).read(db, "a")).rejects.toThrow(TypeError);
	} finally {
		await db.close();
	}
});
