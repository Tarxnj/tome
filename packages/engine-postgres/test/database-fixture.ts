import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { PGlite } from "@electric-sql/pglite";
import { fromPgPool, fromPglite, type PgLikePool, type PostgresExecutor } from "../src/index.ts";

export async function suppressWrite(db: PostgresExecutor, table: string, operation: "INSERT" | "UPDATE" = "INSERT") {
	await db.exec(`CREATE OR REPLACE FUNCTION ignore_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$;
CREATE TRIGGER refuse BEFORE ${operation} ON ${table} FOR EACH ROW EXECUTE FUNCTION ignore_write()`);
	return () => db.exec(`DROP TRIGGER refuse ON ${table}`);
}

export async function withDatabase<T>(fn: (db: ReturnType<typeof fromPglite>) => Promise<T>): Promise<T> {
	if (process.env.TOME_TEST_POSTGRES === "1") {
		if (!process.env.PGDATABASE) throw new Error("Specify a test database in PGDATABASE.");
		const { Pool }: { Pool: new (options: { options: string }) => PgLikePool } = createRequire(import.meta.url)("pg");
		const schema = `test_${randomUUID().replaceAll("-", "")}`;
		const pool = new Pool({ options: `-c search_path=${schema}` });
		const db = fromPgPool(pool, { ownsPool: true });
		try {
			await db.exec(`CREATE SCHEMA ${schema}`);
			try {
				return await fn(db);
			} finally {
				await db.exec(`DROP SCHEMA ${schema} CASCADE`);
			}
		} finally {
			await db.close();
		}
	}
	const pg = new PGlite();
	const db = fromPglite(pg, { persistent: true, ownsClient: true });
	try {
		return await fn(db);
	} finally {
		await db.close();
	}
}
