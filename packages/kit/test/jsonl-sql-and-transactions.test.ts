import { chmodSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openNodeJsonlDatabase } from "../src/sqlite/jsonl/node.ts";

describe("jsonl sql and transactions", () => {
	it("opens NodeJsonlDatabase inside an execute-only ancestor directory on POSIX", async () => {
		if (process.platform === "win32" || process.getuid?.() === 0) return;
		const root = mkdtempSync(join(tmpdir(), "tome-jsonl-perm-"));
		const parent = join(root, "locked-parent");
		const leaf = join(parent, "app");
		mkdirSync(leaf, { recursive: true });
		chmodSync(parent, 0o111);
		try {
			const db = await openNodeJsonlDatabase(join(leaf, "state.jsonl"));
			try {
				await db.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)");
				await db.run("INSERT INTO notes VALUES (1, 'ok')");
				expect(await db.get("SELECT body FROM notes WHERE id = 1")).toEqual({ body: "ok" });
			} finally {
				await db.close();
			}
		} finally {
			chmodSync(parent, 0o755);
			rmSync(root, { recursive: true, force: true });
		}
	});

	it("allows deferred JSONL work scheduled inside a transaction after commit while still rejecting nested operations", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-jsonl-deferred-"));
		const db = await openNodeJsonlDatabase(join(dir, "state.jsonl"));
		try {
			await db.exec("CREATE TABLE kv (id INTEGER PRIMARY KEY, val TEXT)");
			const gate = Promise.withResolvers<void>();
			const deferred = Promise.withResolvers<{ val: string } | undefined>();
			await db.transaction(async (tx) => {
				await tx.run("INSERT INTO kv VALUES (1, 'committed')");
				await expect(db.get("SELECT val FROM kv WHERE id = 1")).rejects.toThrow("Nested JSONL SQLite");
				deferred.resolve(gate.promise.then(() => db.get<{ val: string }>("SELECT val FROM kv WHERE id = 1")));
			});
			gate.resolve();
			expect(await deferred.promise).toEqual({ val: "committed" });
		} finally {
			await db.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("does not treat ]] as an escape inside SQLite bracketed identifiers in JSONL SQLite", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-jsonl-bracket-"));
		const db = await openNodeJsonlDatabase(join(dir, "state.jsonl"));
		try {
			await expect(db.all("SELECT [a]]; DROP TABLE x -- [b]")).rejects.toThrow("semicolons");
		} finally {
			await db.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("accepts case-insensitive INTEGER PRIMARY KEY in NodeJsonlDatabase", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-jsonl-lower-pk-"));
		const db = await openNodeJsonlDatabase(join(dir, "state.jsonl"));
		try {
			await db.exec("CREATE TABLE items (id integer primary key, body text)");
			await db.run("INSERT INTO items VALUES (1, 'ok')");
			expect(await db.get("SELECT body FROM items WHERE id = 1")).toEqual({ body: "ok" });
		} finally {
			await db.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
