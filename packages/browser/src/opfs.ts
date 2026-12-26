import { delay } from "@tome/spine/platform";
import type { SqliteDatabase } from "@tome/spine/sqlite";
import type { Database, Sqlite3Static } from "@sqlite.org/sqlite-wasm";
import { acquireDatabase, queuedDatabase, type BrowserSqliteOptions } from "./sqlite-connection.ts";

function isTransientHandleContention(error: unknown): boolean {
	if (error === null || typeof error !== "object") return false;
	const name = "name" in error && typeof error.name === "string" ? error.name : "";
	const message = "message" in error && typeof error.message === "string" ? error.message : String(error);
	return (
		name === "NoModificationAllowedError" ||
		message.includes("NoModificationAllowedError") ||
		message.includes("createSyncAccessHandle")
	);
}

/** Open in a dedicated worker. The Web Lock is held until close or worker death. */
export async function openOpfsSqlite(sqlite: Sqlite3Static, options: BrowserSqliteOptions): Promise<SqliteDatabase> {
	const { name, signal, release } = await acquireDatabase("opfs", options);
	let releaseAllowed = true;
	try {
		signal?.throwIfAborted();
		const installOptions = {
			name: `tome-${name}`,
			preserveOnInitFailure: true,
			forceReinitIfPreviouslyFailed: true,
		};
		let pool: Awaited<ReturnType<Sqlite3Static["installOpfsSAHPoolVfs"]>>;
		for (let attempt = 0; ; attempt++) {
			try {
				pool = await sqlite.installOpfsSAHPoolVfs(installOptions);
				await pool.unpauseVfs();
				break;
			} catch (error) {
				if (!isTransientHandleContention(error) || attempt >= 6) throw error;
				await delay(25 * 2 ** attempt, undefined, signal ? { signal } : {});
			}
		}
		let handle: Database;
		try {
			signal?.throwIfAborted();
			handle = new pool.OpfsSAHPoolDb("/application.sqlite3");
		} catch (error) {
			try {
				pool.pauseVfs();
			} catch (pause) {
				releaseAllowed = false;
				throw new AggregateError([error, pause], "SQLite open and VFS pause failed");
			}
			throw error;
		}

		return queuedDatabase(sqlite, handle, () => pool.pauseVfs(), release);
	} catch (error) {
		if (releaseAllowed) await release();
		throw error;
	}
}
