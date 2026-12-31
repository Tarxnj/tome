import { Type } from "typebox";
import { expect, it } from "vitest";
import { defineHistory, DocumentConflict, RevisionUnavailable } from "@tome/kit/sqlite";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";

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

it("bounds large edit histories and restores across pruning, rollback and old snapshots", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		const bounded = defineHistory("large_edits", title, { retain: 11, compact: true });
		const plain = defineHistory("large_edits", title, { retain: 11 });
		const value = (i: number) => `${"a".repeat(16384)}${i % 2 ? "😀" : "🚀"}${i}"\n${"🌊".repeat(1000)}`;
		await db.exec(plain.schema);
		await db.transaction((tx) => plain.append(tx, "a", 0, value(1)));
		await db.transaction(async (tx) => {
			for (let revision = 2; revision <= 29; revision++)
				await bounded.append(tx, "a", revision - 1, value(revision));
			await expect(bounded.append(tx, "a", 4, "stale")).rejects.toBeInstanceOf(DocumentConflict);
		});
		const bytes = await db.get<{ amount: number }>("SELECT SUM(length(cast(body as BLOB))) amount FROM large_edits");
		expect(bytes?.amount).toBeLessThan((11 * value(1).length) / 2);
		await expect(
			db.transaction(async (tx) => {
				await bounded.append(tx, "a", 29, value(30));
				throw Error("cancel");
			}),
		).rejects.toThrow("cancel");
		for (let revision = 19; revision <= 29; revision++)
			expect((await plain.read(db, "a", revision))?.value).toBe(value(revision));
		expect((await db.get<{ body: string }>("SELECT body FROM large_edits WHERE revision=29"))?.body).toBe(
			JSON.stringify(value(29)),
		);
		expect(await db.transaction((tx) => bounded.restore(tx, "a", 29, 19))).toBe(30);
		expect(await bounded.read(db, "a")).toMatchObject({ value: value(19), restored: 19 });
		expect(await bounded.read(db, "a", 19)).toBeUndefined();
		await db.run("DELETE FROM large_edits WHERE revision=24");
		await expect(bounded.read(db, "a", 23)).rejects.toThrow();
	} finally {
		await db.close();
	}
});

it("keeps full revisions when a replacement or its escaped text exceeds the edit budget", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		const drafts = defineHistory("drafts", title, { retain: 5, compact: true });
		await db.exec(drafts.schema);
		const frame = (text: string) => "a".repeat(2048) + text + "b".repeat(2048);
		const last = frame("y".repeat(6000));
		const edited = `${last}!`;
		const values = [frame('"'.repeat(1900)), frame("x".repeat(6000)), last, edited, edited];
		await db.transaction(async (sql) => {
			for (const [index, value] of values.entries()) await drafts.append(sql, "note", index, value);
		});
		const stored = await db.all<{ body: string }>("SELECT body FROM drafts ORDER BY revision");
		expect(stored).toHaveLength(values.length);
		for (const [index, { body }] of stored.entries()) {
			const value = values[index];
			if (index < 2 || index === 4) expect(body).toBe(JSON.stringify(value));
			else expect(body.length).toBeLessThan(JSON.stringify(value).length / 2);
			expect((await drafts.read(db, "note", index + 1))?.value).toBe(value);
		}
	} finally {
		await db.close();
	}
});

it("keeps large replacements readable and refuses to reconstruct from a broken edit chain", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		const edits = defineHistory("drafts", title, { retain: 10, compact: true });
		await db.exec(edits.schema);
		const values = ["start", "a".repeat(8192), ...Array.from({ length: 7 }, (_, i) => "b".repeat(8192) + i)];
		await db.transaction(async (sql) => {
			for (const [index, value] of values.entries()) await edits.append(sql, "story", index, value);
		});
		for (const [index, value] of values.entries())
			expect((await edits.read(db, "story", index + 1))?.value).toBe(value);
		await db.run("UPDATE drafts SET body=? WHERE revision=8", '![["set",[],null]]');
		await expect(edits.read(db, "story", 8)).rejects.toThrow(RevisionUnavailable);
		await db.run("UPDATE drafts SET body='![]' WHERE revision<9");
		await expect(edits.restore(db, "story", 9, 1)).rejects.toThrow(RevisionUnavailable);
		expect(await edits.read(db, "story")).toMatchObject({ revision: 9, value: values.at(-1) });
	} finally {
		await db.close();
	}
});
