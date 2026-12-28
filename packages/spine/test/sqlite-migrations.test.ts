import { DatabaseSync } from "node:sqlite";
import { expect, test, vi } from "vitest";
import { applySqliteMigrations, type SqliteMigration } from "../src/sqlite/index.ts";
import { openNodeSqliteDatabase } from "../src/sqlite/node.ts";

test("migration histories advance independently and repeated application retains existing rows", async () => {
	const database = await openNodeSqliteDatabase(":memory:");
	const first: SqliteMigration = {
		version: 1,
		statements: ["CREATE TABLE notes (body TEXT)", "INSERT INTO notes VALUES ('saved')"],
	};
	try {
		await applySqliteMigrations(database, [], { table: "empty_history" });
		await applySqliteMigrations(database, [first], { table: "note_history" });
		await applySqliteMigrations(database, [first], { table: "note_history" });
		await applySqliteMigrations(
			database,
			[
				first,
				{
					version: 2,
					statements: ["ALTER TABLE notes ADD COLUMN title TEXT"],
				},
			],
			{ table: "note_history" },
		);
		expect(await database.all("SELECT * FROM notes")).toEqual([{ body: "saved", title: null }]);
		expect(await database.get("SELECT version FROM note_history")).toEqual({ version: 2 });
		expect(await database.get("SELECT version FROM empty_history")).toEqual({ version: 0 });
		await expect(applySqliteMigrations(database, [first], { table: "note_history" })).rejects.toThrow("newer");
	} finally {
		await database.close();
	}
});

test("migration identifiers are validated before SQL can create metadata", async () => {
	const database = await openNodeSqliteDatabase(":memory:");
	try {
		for (const table of ["", "5history", "two histories", "SQLITE_internal", "history; DROP TABLE notes"])
			await expect(applySqliteMigrations(database, [], { table })).rejects.toThrow();
		expect(await database.all("SELECT name FROM sqlite_schema")).toEqual([]);
	} finally {
		await database.close();
	}
});

test("an invalid pending migration rolls back earlier migrations and their metadata", async () => {
	const database = await openNodeSqliteDatabase(":memory:");
	const first: SqliteMigration = { version: 1, statements: ["CREATE TABLE saved (value INTEGER)"] };
	try {
		await expect(
			applySqliteMigrations(
				database,
				[
					first,
					{
						version: 2,
						statements: ["INSERT INTO saved VALUES (3)", "INVALID SQL"],
					},
				],
				{ table: "history" },
			),
		).rejects.toThrow();
		expect(await database.all("SELECT name FROM sqlite_schema")).toEqual([]);
		await applySqliteMigrations(
			database,
			[
				first,
				{
					version: 2,
					statements: ["INSERT INTO saved VALUES (4)"],
				},
			],
			{ table: "history" },
		);
		expect(await database.all("SELECT value FROM saved")).toEqual([{ value: 4 }]);
		expect(await database.get("SELECT version FROM history")).toEqual({ version: 2 });
	} finally {
		await database.close();
	}
});

test("failed rollback reports an uncertain transaction outcome rather than the callback error", async () => {
	const database = await openNodeSqliteDatabase(":memory:");
	const failure = new Error("callback failed after committing");
	try {
		await database.exec("CREATE TABLE saved (value INTEGER)");
		const outcome = database.transaction(async (transaction) => {
			await transaction.run("INSERT INTO saved VALUES (1)");
			await transaction.exec("COMMIT");
			throw failure;
		});
		await expect(outcome).rejects.toMatchObject({ errors: [failure, expect.any(Error)] });
		await expect(outcome).rejects.toBeInstanceOf(AggregateError);
		expect(await database.all("SELECT value FROM saved")).toEqual([{ value: 1 }]);
	} finally {
		await database.close();
	}
});

test("a queued transaction starts after an earlier transaction rolls back", async () => {
	const database = await openNodeSqliteDatabase(":memory:");
	const entered = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const failure = new Error("first transaction refused");
	await database.exec("CREATE TABLE saved (value INTEGER)");
	const first = database.transaction(async (transaction) => {
		await transaction.run("INSERT INTO saved VALUES (1)");
		entered.resolve();
		await release.promise;
		throw failure;
	});
	const rejected = expect(first).rejects.toBe(failure);
	try {
		await entered.promise;
		let started = false;
		const second = database.transaction(async (transaction) => {
			started = true;
			await transaction.run("INSERT INTO saved VALUES (2)");
			return transaction.all("SELECT value FROM saved");
		});
		expect(started).toBe(false);
		release.resolve();
		await rejected;
		expect(await second).toEqual([{ value: 2 }]);
		expect(await database.all("SELECT value FROM saved")).toEqual([{ value: 2 }]);
	} finally {
		release.resolve();
		await rejected;
		await database.close();
	}
});

test.each([false, true])(
	"configuration failure closes the native connection even when cleanup fails: %s",
	async (cleanupFails) => {
		const failure = new Error("configuration refused");
		const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
		const execute = DatabaseSync.prototype.exec;
		const close = DatabaseSync.prototype.close;
		let opened: DatabaseSync | undefined;
		let closed = false;
		const execution = vi.spyOn(DatabaseSync.prototype, "exec").mockImplementation(function (this: DatabaseSync, sql) {
			opened = this;
			if (sql === "PRAGMA synchronous = NORMAL") throw failure;
			return execute.call(this, sql);
		});
		const closing = vi.spyOn(DatabaseSync.prototype, "close").mockImplementation(function (this: DatabaseSync) {
			close.call(this);
			closed = true;
			if (cleanupFails) throw new Error("cleanup failed");
		});
		try {
			await expect(openNodeSqliteDatabase(":memory:")).rejects.toBe(failure);
			expect(closed).toBe(true);
			expect(warning).toHaveBeenCalledTimes(cleanupFails ? 1 : 0);
			expect(() => opened?.prepare("SELECT 1")).toThrow();
		} finally {
			warning.mockRestore();
			execution.mockRestore();
			closing.mockRestore();
		}
	},
);

test("a disappearing schema row refuses migrations atomically and permits a later valid attempt", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		await db.exec(
			"CREATE TABLE app_schema(singleton INTEGER PRIMARY KEY, version INTEGER); CREATE TRIGGER remove_metadata AFTER INSERT ON app_schema BEGIN DELETE FROM app_schema WHERE singleton=NEW.singleton; END;",
		);
		const migrations = [
			{ version: 1, statements: ["CREATE TABLE saved(body TEXT)", "INSERT INTO saved VALUES('retained')"] },
		];
		await expect(applySqliteMigrations(db, migrations, { table: "app_schema" })).rejects.toThrow(
			"metadata is missing",
		);
		expect(await db.all("SELECT name FROM sqlite_schema WHERE name='saved'")).toEqual([]);
		expect(await db.all("SELECT * FROM app_schema")).toEqual([]);
		await db.exec("DROP TRIGGER remove_metadata");
		await applySqliteMigrations(db, migrations, { table: "app_schema" });
		expect(await db.all("SELECT body FROM saved")).toEqual([{ body: "retained" }]);
		expect(await db.get("SELECT version FROM app_schema")).toEqual({ version: 1 });
	} finally {
		await db.close();
	}
});

test("commits the migration plan validated before a caller can reuse its arrays", async () => {
	const database = await openNodeSqliteDatabase(":memory:");
	const step = { version: 1, statements: ["CREATE TABLE notes (body TEXT)"] };
	const plan = [step];
	try {
		const pending = applySqliteMigrations(database, plan, { table: "history" });
		step.version = 3;
		step.statements[0] = "CREATE TABLE other (body TEXT)";
		plan.push({ version: 4, statements: ["CREATE TABLE extra (body TEXT)"] });
		await pending;
		expect(await database.get("SELECT version FROM history")).toEqual({ version: 1 });
		expect(await database.all("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name")).toEqual([
			{ name: "history" },
			{ name: "notes" },
		]);
	} finally {
		await database.close();
	}
});

test.each([
	"BEFORE UPDATE ON versions BEGIN SELECT RAISE(IGNORE); END",
	"AFTER UPDATE ON versions BEGIN DELETE FROM versions; END",
	"AFTER UPDATE ON versions BEGIN UPDATE versions SET version = 0 WHERE singleton = 1; END",
])("a migration must persist the version it applied: %s", async (fault) => {
	const database = await openNodeSqliteDatabase(":memory:");
	const table = "versions";
	const initial = { version: 1, statements: ["CREATE TABLE saved (value TEXT)"] };
	const patch = { version: 2, statements: ["INSERT INTO saved VALUES ('new')"] };
	try {
		await applySqliteMigrations(database, [initial], { table });
		await database.exec(`CREATE TRIGGER fault ${fault}`);
		await expect(applySqliteMigrations(database, [initial, patch], { table })).rejects.toThrow("schema version");
		expect(await database.get("SELECT version FROM versions")).toEqual({ version: 1 });
		expect(await database.all("SELECT * FROM saved")).toEqual([]);
		await database.exec("DROP TRIGGER fault");
		await applySqliteMigrations(database, [initial, patch], { table });
		await applySqliteMigrations(database, [initial, patch], { table });
		expect(await database.all("SELECT * FROM saved")).toEqual([{ value: "new" }]);
	} finally {
		await database.close();
	}
});

test.each([-1, 0.5, null, "bad"])("invalid stored version %j never authorizes a migration", async (version) => {
	const database = await openNodeSqliteDatabase(":memory:");
	try {
		await database.exec("CREATE TABLE versions(singleton INTEGER PRIMARY KEY, version)");
		await database.run("INSERT INTO versions VALUES (1, ?)", version);
		await expect(
			applySqliteMigrations(database, [{ version: 1, statements: ["CREATE TABLE b(x)"] }], { table: "versions" }),
		).rejects.toThrow("schema version");
		expect(await database.get("SELECT version FROM versions")).toEqual({ version });
		expect(await database.get("SELECT name FROM sqlite_schema WHERE name='b'")).toBeUndefined();
	} finally {
		await database.close();
	}
});
