import { mkdtempSync, rmSync, writeSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { openNodeJsonlDatabase } from "../src/sqlite/jsonl/node.ts";

vi.mock("node:fs", async (original) => {
	const fs = await original<typeof import("node:fs")>();
	return { ...fs, writeSync: vi.fn(fs.writeSync) };
});
afterEach(() => vi.restoreAllMocks());

it.each(["append", "rollback", "session"])("requires a fresh connection after a failed journal %s", async (failure) => {
	const dir = mkdtempSync(join(tmpdir(), "tome-jsonl-reopen-"));
	const path = join(dir, "history.jsonl");
	const disk = new Error("disk unavailable"),
		rejected = new Error("cancel write");
	let db = await openNodeJsonlDatabase(path);
	try {
		await db.exec("CREATE TABLE notes(id INTEGER PRIMARY KEY)");
		await db.run("INSERT INTO notes VALUES (1)");
		if (failure === "append") {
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
			cause: disk,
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
});
