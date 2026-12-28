import { mkdtempSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { openNodeJsonlDatabase } from "../src/sqlite/jsonl/node.ts";

vi.mock("node:fs", async (original) => {
	const fs = await original<typeof import("node:fs")>();
	return { ...fs, openSync: vi.fn(fs.openSync), writeSync: vi.fn(fs.writeSync) };
});
afterEach(() => vi.restoreAllMocks());

it.each(["append", "rollback", "session", "zero", "commit"])(
	"requires a fresh connection after a failed journal %s",
	async (failure) => {
		const dir = mkdtempSync(join(tmpdir(), "tome-jsonl-reopen-"));
		const path = join(dir, "history.jsonl");
		const disk = new Error("disk unavailable"),
			rejected = new Error("cancel write");
		let db = await openNodeJsonlDatabase(path);
		try {
			await db.exec("CREATE TABLE notes(id INTEGER PRIMARY KEY)");
			await db.run("INSERT INTO notes VALUES (1)");
			if (failure === "zero") {
				vi.mocked(writeSync).mockReturnValueOnce(0);
				await expect(db.run("INSERT INTO notes VALUES(2)")).rejects.toThrow("no progress");
			} else if (failure === "commit") {
				const exec = DatabaseSync.prototype.exec;
				vi.spyOn(DatabaseSync.prototype, "exec").mockImplementation(function (this: DatabaseSync, sql: string) {
					exec.call(this, sql);
					if (sql === "COMMIT") throw disk;
				});
				try {
					await expect(db.run("INSERT INTO notes VALUES (2)")).rejects.toBe(disk);
				} finally {
					vi.restoreAllMocks();
				}
			} else if (failure === "append") {
				vi.mocked(writeSync).mockImplementationOnce(() => {
					throw disk;
				});
				await expect(db.run("INSERT INTO notes VALUES (2)")).rejects.toBe(disk);
			} else {
				if (failure === "session") {
					const create = DatabaseSync.prototype.createSession;
					vi.spyOn(DatabaseSync.prototype, "createSession").mockImplementationOnce(function (this: DatabaseSync) {
						const session = create.call(this);
						const close = session.close.bind(session);
						vi.spyOn(session, "close").mockImplementationOnce(() => {
							close();
							throw disk;
						});
						return session;
					});
				}
				await expect(
					db.transaction(async (tx) => {
						await tx.run("INSERT INTO notes VALUES (2)");
						if (failure === "rollback")
							vi.spyOn(DatabaseSync.prototype, "exec").mockImplementationOnce(() => {
								throw disk;
							});
						throw rejected;
					}),
				).rejects.toMatchObject({ errors: [rejected, disk] });
			}
			await expect(db.all("SELECT id FROM notes")).rejects.toMatchObject({
				cause:
					failure === "zero" ? expect.objectContaining({ message: expect.stringContaining("no progress") }) : disk,
				message: expect.stringContaining("reopen"),
			});
			await db.close();
			db = await openNodeJsonlDatabase(path);
			expect(await db.all("SELECT id FROM notes")).toEqual([{ id: 1 }]);
			await db.run("INSERT INTO notes VALUES (3)");
			expect(await db.all("SELECT id FROM notes ORDER BY id")).toEqual([{ id: 1 }, { id: 3 }]);
		} finally {
			await db.close();
			rmSync(dir, { recursive: true, force: true });
		}
	},
);

it("releases ownership after the journal itself fails to open and supports file-only flush on Windows", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tome-jsonl-files-"));
	const path = join(dir, "db.jsonl");
	try {
		vi.mocked(openSync).mockImplementationOnce(() => {
			throw Error("journal unavailable");
		});
		await expect(openNodeJsonlDatabase(path)).rejects.toThrow("journal unavailable");
		vi.stubGlobal("process", Object.create(process, { platform: { value: "win32" } }));
		try {
			const db = await openNodeJsonlDatabase(path);
			await db.close();
		} finally {
			vi.unstubAllGlobals();
		}
		expect(readFileSync(path)).toHaveLength(0);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

it("prevents a swallowed session restart failure from appending an incomplete transaction", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tome-no-session-"));
	const file = join(dir, "db.jsonl");
	const db = await openNodeJsonlDatabase(file);
	try {
		await expect(
			db.transaction(async (tx) => {
				vi.spyOn(DatabaseSync.prototype, "createSession").mockImplementationOnce(() => {
					throw Error("no memory");
				});
				await expect(tx.exec("CREATE TABLE x(id INTEGER PRIMARY KEY)")).rejects.toThrow("no memory");
			}),
		).rejects.toThrow("session is closed");
		expect(await db.all("SELECT name FROM sqlite_schema")).toEqual([]);
		expect(readFileSync(file)).toHaveLength(0);
	} finally {
		await db.close();
		rmSync(dir, { recursive: true, force: true });
	}
});
