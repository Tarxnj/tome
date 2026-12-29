import { pathToFileURL } from "node:url";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { openNodeSqliteDatabase, type NodeSqliteDatabaseOptions } from "../src/sqlite/node.ts";
import { openObservedSqliteDatabase } from "../src/sqlite/observation.ts";

const contradictions: readonly NodeSqliteDatabaseOptions[] = [
	{ mode: "read-only", readOnly: false },
	{ mode: "read-write", readOnly: true },
];

test("JavaScript access options are validated before opening a file", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tome-invalid-access-"));
	try {
		for (const options of [{ mode: "readonly" }, { readOnly: "false" }]) {
			await expect(
				Reflect.apply(openNodeSqliteDatabase, undefined, [join(directory, "missing.sqlite"), options]),
			).rejects.toBeInstanceOf(TypeError);
		}
		expect(await readdir(directory)).toEqual([]);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test.each(contradictions)("rejects conflicting SQLite access before opening a file: %j", async (options) => {
	const directory = await mkdtemp(join(tmpdir(), "tome-conflicting-access-"));
	try {
		await expect(openNodeSqliteDatabase(join(directory, "missing.sqlite"), options)).rejects.toThrow("Conflicting");
		expect(await readdir(directory)).toEqual([]);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("readOnly alone opens a physical reader and does not create a missing database", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tome-native-reader-"));
	const path = join(directory, "saved.sqlite");
	try {
		await expect(openNodeSqliteDatabase(path, { readOnly: true })).rejects.toThrow();
		expect(await readdir(directory)).toEqual([]);
		const writer = await openObservedSqliteDatabase(await openNodeSqliteDatabase(path));
		await writer.exec("CREATE TABLE notes(id INTEGER PRIMARY KEY, value TEXT)");
		await writer.run("INSERT INTO notes VALUES(1, 'saved')");
		const cursor = (await writer.position()).cursor;
		await writer.close();
		const raw = await openNodeSqliteDatabase(path, { readOnly: true });
		expect(raw.readOnly).toBe(true);
		const reader = await openObservedSqliteDatabase(raw);
		try {
			expect(reader.readOnly).toBe(true);
			expect((await reader.position()).cursor).toEqual(cursor);
			expect(await reader.get("SELECT value FROM notes")).toEqual({ value: "saved" });
			expect(
				await reader.get("WITH cte(v) AS NOT MATERIALIZED (SELECT value FROM notes) SELECT v FROM cte"),
			).toEqual({
				v: "saved",
			});
			expect(await reader.get("WITH cte AS (SELECT 1) VALUES (42)")).toBeDefined();
			await expect(openObservedSqliteDatabase(raw, { readOnly: false })).rejects.toThrow("read-only");
			await expect(reader.run("UPDATE notes SET value='changed'")).rejects.toThrow("Cannot mutate");
			await expect(reader.get("WITH cte AS (SELECT 1) INSERT INTO notes VALUES(2, 'bad')")).rejects.toThrow(
				"Cannot mutate",
			);
			await expect(reader.get("WITH cte AS (SELECT 1)")).rejects.toThrow("Cannot mutate");
			await expect(reader.get("WITH ) SELECT 1")).rejects.toThrow("Cannot mutate");
		} finally {
			await reader.close();
		}
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("resolves SQLite URI directories and avoids creating files for named memory stores", async () => {
	const root = await mkdtemp(join(tmpdir(), "tome-uri-"));
	try {
		const file = join(root, "sub folder", "local.db");
		const uri = pathToFileURL(file).href;
		const memory = await openNodeSqliteDatabase(`${uri}?mode=memory`);
		try {
			expect(memory.persistent).toBe(false);
			expect(await readdir(root)).toEqual([]);
		} finally {
			await memory.close();
		}
		const disk = await openNodeSqliteDatabase(`${uri}?mode=rwc`);
		try {
			expect(disk.persistent).toBe(true);
			await disk.exec("CREATE TABLE items(id); INSERT INTO items VALUES (12)");
		} finally {
			await disk.close();
		}
		const reader = await openNodeSqliteDatabase(file, { readOnly: true });
		try {
			expect(await reader.get("SELECT id FROM items")).toEqual({ id: 12 });
		} finally {
			await reader.close();
		}
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
