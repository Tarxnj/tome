import type { SqliteDatabase } from "./database.ts";
import { validateSqliteSchemaPrefix } from "./schema-prefix.ts";

export type SqliteMigration = { readonly version: number; readonly statements: readonly string[] };

export async function applySqliteMigrations(
	database: SqliteDatabase,
	migrations: readonly SqliteMigration[],
	options: { readonly table: string },
): Promise<void> {
	const table = options.table;
	validateSqliteSchemaPrefix(table);
	const plan = Array.from(migrations, (migration, index) => {
		if (migration?.version !== index + 1)
			throw new Error("SQLite migrations must have contiguous versions starting at 1");
		return { version: index + 1, statements: [...migration.statements] };
	});
	await database.transaction(async (transaction) => {
		await transaction.exec(`CREATE TABLE IF NOT EXISTS "${table}" (
			singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
			version INTEGER NOT NULL CHECK (version >= 0)
		) STRICT`);
		await transaction.run(`INSERT OR IGNORE INTO "${table}" (singleton, version) VALUES (1, 0)`);
		const readVersion = () =>
			transaction.get<{ version: number }>(`SELECT version FROM "${table}" WHERE singleton = 1`);
		const stored = await readVersion();
		if (stored === undefined) throw new Error("SQLite schema metadata is missing");
		if (!Number.isSafeInteger(stored.version) || stored.version < 0) throw new Error("Invalid SQLite schema version");
		const supported = plan.length;
		if (stored.version > supported) {
			throw new Error(`SQLite schema version ${stored.version} is newer than supported version ${supported}`);
		}
		for (const migration of plan) {
			if (migration.version <= stored.version) continue;
			for (const sql of migration.statements) await transaction.exec(sql);
			await transaction.run(`UPDATE "${table}" SET version = ? WHERE singleton = 1`, migration.version);
			if ((await readVersion())?.version !== migration.version)
				throw new Error(`SQLite schema version ${migration.version} was not recorded`);
		}
	});
}
