import { checkQueuedBindings } from "../../../test/sqlite-bindings.ts";
import { expectPresent } from "../../../test/expect-present.ts";
import { createHash } from "node:crypto";
import { DatabaseSync, StatementSync } from "node:sqlite";
import { spawn, spawnSync } from "node:child_process";
import {
	appendFileSync,
	symlinkSync,
	linkSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openNodeJsonlDatabase } from "../src/sqlite/jsonl/node.ts";

const directories: string[] = [];
function path(): string {
	const directory = mkdtempSync(join(tmpdir(), "tome-jsonl-"));
	directories.push(directory);
	return join(directory, "data.jsonl");
}
afterEach(() => {
	for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function journalFor(raw: DatabaseSync, schema: string[], write: string) {
	const session = raw.createSession();
	try {
		raw.exec(write);
		const commit = {
			format: "tome-sqlite-jsonl-v1",
			sequence: 1,
			previous: "",
			operations: [
				...schema.map((sql) => ({ sql })),
				{ changeset: Buffer.from(session.changeset()).toString("base64") },
			],
		};
		const hash = createHash("sha256").update(JSON.stringify(commit)).digest("hex");
		return `${JSON.stringify({ ...commit, hash })}\n`;
	} finally {
		session.close();
		raw.close();
	}
}

function conflictingJournal(sql: string) {
	const raw = new DatabaseSync(":memory:");
	raw.exec("CREATE TABLE data(id INTEGER PRIMARY KEY, value TEXT)");
	raw.exec("CREATE TABLE missing(id INTEGER PRIMARY KEY)");
	raw.exec("CREATE TABLE bounded(id INTEGER PRIMARY KEY)");
	return journalFor(
		raw,
		[
			"CREATE TABLE data(id INTEGER PRIMARY KEY, value TEXT UNIQUE)",
			"CREATE TABLE bounded(id INTEGER PRIMARY KEY CHECK(id>1))",
		],
		sql,
	);
}

describe("authoritative Node JSONL database", () => {
	it.each([
		"id INTEGER PRIMARY KEY, value TEXT UNIQUE",
		"id INTEGER NOT NULL, bucket INTEGER NOT NULL DEFAULT 0, value TEXT UNIQUE, PRIMARY KEY (bucket,id)",
	])("reopens a unique value swap with %s", async (schema) => {
		const file = path();
		let db = await openNodeJsonlDatabase(file);
		try {
			await db.exec(`CREATE TABLE data(${schema})`);
			await db.run("INSERT INTO data(id,value) VALUES (1, 'a'), (2, 'b')");
			await db.transaction(async (tx) => {
				await tx.run("UPDATE data SET value = 'x' WHERE id = 1");
				await tx.run("UPDATE data SET value = 'a' WHERE id = 2");
				await tx.run("UPDATE data SET value = 'b' WHERE id = 1");
			});
			const expected = [
				{ id: 1, value: "b" },
				{ id: 2, value: "a" },
			];
			expect(await db.all("SELECT id,value FROM data ORDER BY id")).toEqual(expected);
			await db.close();
			db = await openNodeJsonlDatabase(file);
			expect(await db.all("SELECT id,value FROM data ORDER BY id")).toEqual(expected);
		} finally {
			await db.close();
		}
	});

	it("reopens a single replacement that exchanges unique values and cascades deletes", async () => {
		const file = path();
		let db = await openNodeJsonlDatabase(file);
		try {
			await db.exec("CREATE TABLE data(id INTEGER PRIMARY KEY, value TEXT UNIQUE)");
			await db.exec("CREATE TABLE child(id INTEGER PRIMARY KEY REFERENCES data(id) ON DELETE CASCADE)");
			await db.run("INSERT INTO data VALUES (1, 'a'), (2, 'b'), (3, 'c')");
			await db.run("INSERT INTO child VALUES (1), (2), (3)");
			await db.run("INSERT OR REPLACE INTO data VALUES (1, 'b'), (2, 'a')");
			await db.close();
			const journal = readFileSync(file);
			db = await openNodeJsonlDatabase(file);
			expect(await db.all("SELECT * FROM data ORDER BY id")).toEqual([
				{ id: 1, value: "b" },
				{ id: 2, value: "a" },
				{ id: 3, value: "c" },
			]);
			expect(await db.all("SELECT * FROM child")).toEqual([{ id: 3 }]);
			await expect(db.run("INSERT INTO data VALUES (4, 'b')")).rejects.toThrow(/UNIQUE/);
			expect(readFileSync(file)).toEqual(journal);
		} finally {
			await db.close();
		}
	});

	it.each([
		["duplicate unique values", "INSERT INTO data VALUES (1, 'a'), (2, 'a')"],
		["a missing table", "INSERT INTO missing VALUES (1)"],
		["an invalid check constraint", "INSERT INTO bounded VALUES(1)"],
		[
			"a failed check after a unique conflict",
			"INSERT INTO data VALUES(1,'a'),(2,'a'); INSERT INTO bounded VALUES(1)",
		],
		[
			"a missing table after a unique conflict",
			"INSERT INTO data VALUES(1,'a'),(2,'a'); INSERT INTO missing VALUES(1)",
		],
	])("rejects a changeset with %s and keeps the file intact", async (_reason, sql) => {
		const file = path();
		const journal = conflictingJournal(sql);
		writeFileSync(file, journal);
		await expect(openNodeJsonlDatabase(file)).rejects.toThrow(/changeset conflict/);
		expect(readFileSync(file, "utf8")).toBe(journal);
	});

	it("checks final uniqueness even when the composite key order differs from the column order", async () => {
		const file = path();
		const raw = new DatabaseSync(":memory:");
		const fields = "id INTEGER NOT NULL, bucket INTEGER NOT NULL, value TEXT";
		raw.exec(`CREATE TABLE data(${fields}, PRIMARY KEY(bucket, id))`);
		const journal = journalFor(
			raw,
			[`CREATE TABLE data(${fields} UNIQUE, PRIMARY KEY(bucket, id))`],
			"INSERT INTO data VALUES (1, 5, 'a'), (1, 7, 'a')",
		);
		writeFileSync(file, journal);
		await expect(openNodeJsonlDatabase(file)).rejects.toThrow(/changeset conflict/);
		expect(readFileSync(file, "utf8")).toBe(journal);
	});

	it("rejects a conflicting changeset without truncating the last complete transaction", async () => {
		const file = path();
		const db = await openNodeJsonlDatabase(file);
		await db.exec("CREATE TABLE data(id INTEGER PRIMARY KEY, value TEXT) STRICT");
		await db.run("INSERT INTO data VALUES(1,'it''s saved')");
		await db.close();
		const journal = readFileSync(file, "utf8");
		const previous = JSON.parse(expectPresent(journal.trim().split("\n").at(-1)));
		const duplicate = {
			format: previous.format,
			sequence: previous.sequence + 1,
			previous: previous.hash,
			operations: previous.operations,
		};
		const hash = createHash("sha256").update(JSON.stringify(duplicate)).digest("hex");
		const conflict = `${journal + JSON.stringify({ ...duplicate, hash })}\n`;
		writeFileSync(file, conflict);
		await expect(openNodeJsonlDatabase(file)).rejects.toThrow(/changeset conflict/);
		expect(readFileSync(file, "utf8")).toEqual(conflict);
		writeFileSync(file, journal);
		const restored = await openNodeJsonlDatabase(file);
		try {
			expect(await restored.all("SELECT * FROM data")).toEqual([{ id: 1, value: "it's saved" }]);
		} finally {
			await restored.close();
		}
	});

	it("rejects a complete journal whose actual row changes leave an invalid foreign key", async () => {
		const file = path();
		const raw = new DatabaseSync(":memory:", { enableForeignKeyConstraints: false });
		const parent = "CREATE TABLE parent(id INTEGER PRIMARY KEY) STRICT";
		const child =
			"CREATE TABLE child(id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES parent(id) DEFERRABLE INITIALLY DEFERRED) STRICT";
		raw.exec(parent);
		raw.exec(child);
		const journal = journalFor(raw, [parent, child], "INSERT INTO child VALUES(1,999)");
		writeFileSync(file, journal);
		await expect(openNodeJsonlDatabase(file)).rejects.toThrow("foreign key violation after replay");
		expect(readFileSync(file, "utf8")).toBe(journal);
	});

	it("rejects a deferred foreign-key COMMIT before changing the journal and remains usable", async () => {
		const file = path();
		let db = await openNodeJsonlDatabase(file);
		await db.transaction(async (tx) => {
			await tx.exec("CREATE TABLE parent(id INTEGER PRIMARY KEY) STRICT");
			await tx.exec(
				"CREATE TABLE child(id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES parent(id) DEFERRABLE INITIALLY DEFERRED) STRICT",
			);
			await tx.run("INSERT INTO parent VALUES(1)");
			await tx.run("INSERT INTO child VALUES(1, 1)");
		});
		const accepted = readFileSync(file);
		await expect(db.run("INSERT INTO child VALUES(2, 999)")).rejects.toThrow("FOREIGN KEY constraint");
		expect(readFileSync(file)).toEqual(accepted);
		expect(await db.all("SELECT * FROM child")).toEqual([{ id: 1, parent_id: 1 }]);
		await db.close();
		db = await openNodeJsonlDatabase(file);
		try {
			expect(readFileSync(file)).toEqual(accepted);
			expect(await db.all("SELECT * FROM child")).toEqual([{ id: 1, parent_id: 1 }]);
			await expect(db.run("INSERT INTO child VALUES(2, 999)")).rejects.toThrow("FOREIGN KEY constraint");
			expect(readFileSync(file)).toEqual(accepted);
		} finally {
			await db.close();
		}
	});

	it("replays deferred parent-child changes across schema boundaries and captured FK cascades", async () => {
		const file = path();
		let db = await openNodeJsonlDatabase(file);
		await db.transaction(async (tx) => {
			await tx.exec("CREATE TABLE parent(id INTEGER PRIMARY KEY) STRICT");
			await tx.exec(
				"CREATE TABLE child(id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES parent(id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED) STRICT",
			);
			await tx.run("INSERT INTO child VALUES(1, 10)");
			await tx.exec("CREATE INDEX child_parent ON child(parent_id)");
			await tx.run("INSERT INTO parent VALUES(10)");
			await tx.run("INSERT INTO parent VALUES(20)");
			await tx.run("INSERT INTO child VALUES(2, 20)");
		});
		await db.close();
		db = await openNodeJsonlDatabase(file);
		expect(await db.all("SELECT * FROM child ORDER BY id")).toEqual([
			{ id: 1, parent_id: 10 },
			{ id: 2, parent_id: 20 },
		]);
		await db.transaction(async (tx) => {
			await tx.run("UPDATE parent SET id = 11 WHERE id = 10");
			await tx.run("DELETE FROM parent WHERE id = 20");
		});
		const expected = await db.all("SELECT * FROM child ORDER BY id");
		expect(expected).toEqual([{ id: 1, parent_id: 11 }]);
		await db.close();
		db = await openNodeJsonlDatabase(file);
		try {
			expect(await db.all("SELECT * FROM child ORDER BY id")).toEqual(expected);
			expect(await db.all("SELECT * FROM parent ORDER BY id")).toEqual([{ id: 11 }]);
		} finally {
			await db.close();
		}
	});

	it("locks existing and dangling file symlinks, directory aliases, and rejects hard links", async () => {
		const file = path();
		const dir = dirname(file);
		const alias = join(dir, "alias.jsonl");
		symlinkSync("data.jsonl", alias);
		symlinkSync(".", join(dir, "directory"), "dir");
		const first = await openNodeJsonlDatabase(alias);
		try {
			for (const aliasPath of [
				file,
				alias,
				join(dir, "directory", "data.jsonl"),
				join(dir, "unused", "..", "data.jsonl"),
			]) {
				await expect(openNodeJsonlDatabase(aliasPath)).rejects.toThrow();
			}
			const source = new URL("../src/sqlite/jsonl/node.ts", import.meta.url).href;
			const attempt = spawnSync(
				process.execPath,
				[
					"--input-type=module",
					"-e",
					`
				import assert from "node:assert/strict";
				import { openNodeJsonlDatabase } from ${JSON.stringify(source)};
				await assert.rejects(openNodeJsonlDatabase(${JSON.stringify(file)}), (error) => error.errcode === 5);
			`,
				],
				{ encoding: "utf8", timeout: 10_000 },
			);
			expect(attempt.status, attempt.stderr).toBe(0);
			await first.exec("CREATE TABLE marker(id INTEGER PRIMARY KEY) STRICT");
		} finally {
			await first.close();
		}
		const second = await openNodeJsonlDatabase(file);
		await expect(openNodeJsonlDatabase(alias)).rejects.toThrow();
		await second.close();
		const hard = join(dir, "hard.jsonl");
		linkSync(file, hard);
		await expect(openNodeJsonlDatabase(file)).rejects.toThrow("hard links");
		await expect(openNodeJsonlDatabase(hard)).rejects.toThrow("hard links");
	});

	it("syncs before acceptance and rejects further operations after a failed partial journal write", () => {
		const fixture = fileURLToPath(new URL("./fixtures/jsonl-failure.mjs", import.meta.url));
		const run = spawnSync(process.execPath, [fixture, path()], { encoding: "utf8", timeout: 10_000 });
		expect(run.status, run.stderr).toBe(0);
		expect(JSON.parse(run.stdout)).toMatchObject({
			fsyncBeforeAccepted: true,
			partialWriteRejected: true,
			poisonedConnection: true,
			recoveredAcceptedOnly: true,
		});
	});

	it("persists actual row results, blobs and int64 across schema changes and does not append on reads", async () => {
		const file = path();
		let db = await openNodeJsonlDatabase(file);
		await db.transaction(async (tx) => {
			await tx.exec("CREATE TABLE data(id INTEGER PRIMARY KEY, value INTEGER, bytes BLOB) STRICT");
			await tx.run("INSERT INTO data VALUES(1, ?, ?)", 9223372036854775807n, Uint8Array.of(0, 255));
			await tx.exec("ALTER TABLE data ADD COLUMN extra TEXT");
			await tx.run("UPDATE data SET extra = hex(randomblob(12))");
		});
		const before = await db.get("SELECT id, CAST(value AS TEXT) AS value, bytes, extra FROM data");
		const bytes = statSync(file).size;
		for (let i = 0; i < 100; i++) await db.get("SELECT id FROM data");
		expect(statSync(file).size).toBe(bytes);
		await db.close();
		db = await openNodeJsonlDatabase(file);
		try {
			expect(await db.get("SELECT id, CAST(value AS TEXT) AS value, bytes, extra FROM data")).toEqual(before);
			expect(before).toMatchObject({ value: "9223372036854775807", bytes: Uint8Array.of(0, 255) });
		} finally {
			await db.close();
		}
	});

	it("rolls back callbacks, rejects nested and escaped executors, and serializes concurrent writes", async () => {
		const file = path();
		const db = await openNodeJsonlDatabase(file);
		try {
			await db.exec("CREATE TABLE data(id INTEGER PRIMARY KEY, n INTEGER NOT NULL) STRICT");
			await db.run("INSERT INTO data VALUES(1, 0)");
			const size = statSync(file).size;
			await expect(
				db.transaction(async (tx) => {
					await tx.run("UPDATE data SET n = 99");
					await db.transaction(async () => {});
				}),
			).rejects.toThrow("Nested");
			expect(statSync(file).size).toBe(size);
			const escaped = await db.transaction(async (tx) => tx);
			await expect(escaped.get("SELECT * FROM data")).rejects.toThrow("no longer active");
			await Promise.all(Array.from({ length: 20 }, () => db.run("UPDATE data SET n = n + 1")));
			expect(await db.get("SELECT n FROM data")).toEqual({ n: 20 });
		} finally {
			await db.close();
		}
	});

	it("rejects unsupported schemas and SQL before accepting an untracked write", async () => {
		const file = path();
		const db = await openNodeJsonlDatabase(file);
		try {
			for (const sql of [
				"CREATE TABLE missing(value TEXT)",
				"CREATE TABLE nullable(id TEXT PRIMARY KEY)",
				"CREATE TABLE auto(id INTEGER PRIMARY KEY AUTOINCREMENT)",
				"PRAGMA journal_mode = WAL",
				"SELECT 'unclosed",
				"SELECT 1 /* comment */",
				"SELECT 2 -- comment",
				"SELECT 1 / 0 /* comment */",
				"CREATE TABLE multi(id INTEGER PRIMARY KEY); INSERT INTO multi VALUES(1)",
				"CREATE TEMP TABLE temp(id INTEGER PRIMARY KEY)",
				"CREATE TABLE temp.hidden(id INTEGER PRIMARY KEY)",
			]) {
				const size = statSync(file).size;
				await expect(db.exec(sql)).rejects.toThrow();
				expect(statSync(file).size).toBe(size);
			}
			expect(await db.all("SELECT name FROM sqlite_schema WHERE type = 'table'")).toEqual([]);
			await expect(
				db.transaction(async (tx) => {
					await expect(tx.exec("CREATE TABLE missing(value TEXT)")).rejects.toThrow("primary key");
				}),
			).rejects.toThrow("primary key");
		} finally {
			await db.close();
		}
	});

	it("excludes a second writer, supports idempotent close and reacquisition", async () => {
		const file = path();
		const first = await openNodeJsonlDatabase(file);
		await expect(openNodeJsonlDatabase(file)).rejects.toThrow();
		await first.close();
		await first.close();
		await expect(first.get("SELECT 1")).rejects.toThrow("closed");
		const second = await openNodeJsonlDatabase(file);
		await second.close();
	});

	it("recovers only an unterminated final tail and fails closed on complete corruption", async () => {
		const file = path();
		let db = await openNodeJsonlDatabase(file);
		await db.exec("CREATE TABLE data(id INTEGER PRIMARY KEY) STRICT");
		await db.run("INSERT INTO data VALUES(1)");
		await db.close();
		const committed = readFileSync(file, "utf8");
		appendFileSync(file, '{"sequence":3');
		db = await openNodeJsonlDatabase(file);
		expect(await db.all("SELECT id FROM data")).toEqual([{ id: 1 }]);
		expect(readFileSync(file, "utf8")).toBe(committed);
		await db.run("INSERT INTO data VALUES(2)");
		await db.close();
		db = await openNodeJsonlDatabase(file);
		expect(await db.all("SELECT id FROM data ORDER BY id")).toEqual([{ id: 1 }, { id: 2 }]);
		await db.close();
		writeFileSync(file, committed.replace('"sequence":1', '"sequence":9'));
		await expect(openNodeJsonlDatabase(file)).rejects.toThrow("commit");
		writeFileSync(file, `${committed}{}\n`);
		await expect(openNodeJsonlDatabase(file)).rejects.toThrow("commit");
	});

	it("recovers after SIGKILL, retaining acknowledged intent and signal while excluding an unfinished transaction", async () => {
		const file = path();
		const fixture = fileURLToPath(new URL("./fixtures/jsonl-crash.mjs", import.meta.url));
		const child = spawn(process.execPath, [fixture, file], { stdio: ["ignore", "pipe", "pipe"] });
		let errors = "";
		child.stderr.on("data", (chunk) => {
			errors += chunk;
		});
		const closed = new Promise<void>((resolve, reject) => {
			child.once("error", reject);
			child.once("exit", (_code, signal) => (signal === "SIGKILL" ? resolve() : reject(new Error(errors))));
		});
		try {
			await new Promise<void>((resolve, reject) => {
				let output = "";
				child.stdout.on("data", (chunk) => {
					output += chunk;
					if (output.includes("IN_TRANSACTION")) resolve();
				});
				child.once("exit", () => reject(new Error(errors || "Fixture exited before kill")));
			});
			child.kill("SIGKILL");
			await closed;
			const db = await openNodeJsonlDatabase(file);
			try {
				expect(await db.all("SELECT * FROM accepted ORDER BY id")).toEqual([
					{ id: 1, intent: "accepted-intent", signal: "accepted-signal" },
				]);
			} finally {
				await db.close();
			}
		} finally {
			child.kill("SIGKILL");
		}
	});
});

it("reopens nested storage, counts affected rows and rejects corrupt commits without truncating them", async () => {
	const file = join(dirname(path()), "one", "two", "data.jsonl");
	const db = await openNodeJsonlDatabase(file);
	try {
		await db.exec("CREATE TABLE archive(id INTEGER PRIMARY KEY) STRICT");
		await db.transaction(async () => {
			await expect(db.close()).rejects.toThrow(/inside a transaction/);
		});
		expect(await db.runCounted("INSERT INTO archive VALUES(1),(2)")).toBe(2);
	} finally {
		await db.close();
	}
	const valid = readFileSync(file, "utf8");
	for (const [bad, expected] of [
		[valid.replace("CREATE TABLE", "SELECT"), /invalid operation/i],
		[valid.replace("archive", "archivE"), /checksum/i],
		[valid.replace(/"operations":\[/, '"operations":[null,'), /invalid operation/i],
	] as const) {
		writeFileSync(file, bad);
		await expect(openNodeJsonlDatabase(file)).rejects.toThrow(expected);
		expect(readFileSync(file, "utf8")).toEqual(bad);
	}
	writeFileSync(file, valid);
	const next = await openNodeJsonlDatabase(file);
	try {
		expect(await next.all("SELECT id FROM archive ORDER BY id")).toEqual([{ id: 1 }, { id: 2 }]);
	} finally {
		await next.close();
	}
});

it("distinguishes schema changes from row operations and quoted punctuation", async () => {
	const file = path();
	const db = await openNodeJsonlDatabase(file);
	try {
		const schema = "CREATE TABLE keys(id INTEGER PRIMARY KEY,label TEXT)";
		await expect(db.run(schema)).rejects.toThrow("Use exec");
		await db.exec(schema);
		await db.exec("INSERT INTO keys VALUES (6-4, 'a;--b')");
		expect(await db.get("SELECT id/2 AS n,label FROM keys")).toEqual({ n: 1, label: "a;--b" });
	} finally {
		await db.close();
	}
	const next = await openNodeJsonlDatabase(file);
	try {
		expect(await next.get("SELECT id FROM keys")).toEqual({ id: 2 });
	} finally {
		await next.close();
	}
});
it.skipIf(process.platform === "win32")("rejects cyclic journal aliases without opening a database", async () => {
	const file = path();
	symlinkSync(file, file);
	await expect(openNodeJsonlDatabase(file)).rejects.toThrow(/too many.*symlinks/i);
});

it.each(["table", "column"])("rejects a malformed %s name from the SQLite adapter", async (kind) => {
	const file = path();
	const journal = conflictingJournal("INSERT INTO data VALUES (1,'a'),(2,'a')");
	writeFileSync(file, journal);
	const all = StatementSync.prototype.all;
	const spy = vi.spyOn(StatementSync.prototype, "all").mockImplementation(function (this: StatementSync, ...args) {
		if (
			this.sourceSQL.startsWith(
				kind === "table" ? "SELECT name FROM sqlite_schema" : "SELECT name, pk FROM pragma_table_info",
			)
		)
			return [{ name: null, pk: 1 }];
		return Reflect.apply(all, this, args);
	});
	try {
		await expect(openNodeJsonlDatabase(file)).rejects.toThrow(
			kind === "table" ? "Invalid SQLite table name" : "Invalid SQLite identifier",
		);
	} finally {
		spy.mockRestore();
	}
	expect(readFileSync(file, "utf8")).toBe(journal);
});

it("captures queued byte bindings before the caller reuses a view", async () => {
	await checkQueuedBindings(await openNodeJsonlDatabase(path()));
});
