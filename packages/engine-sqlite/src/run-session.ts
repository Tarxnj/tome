import { randomUUID } from "@tome/kit/platform";
import { createRunSession, type RunSessionKey } from "@tome/core/engine";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import { applyCancellations } from "./finish-run.ts";
import { admitRun } from "./run-admission.ts";
import type { SqliteEngineHost } from "./run-host.ts";

export function openRunSession(host: SqliteEngineHost, name: string) {
	const p = host.prefix;
	function writable() {
		host.ensureWritable();
		if (host.isClosing()) throw new Error("Engine is closed");
	}
	const owns = (sql: SqliteExecutor, key: RunSessionKey) =>
		sql.get(`SELECT 1 FROM ${p}run_sessions WHERE name=? AND token=?`, key.name, key.token);
	return createRunSession(
		{ name, token: randomUUID() },
		{
			async change(key, action, reason) {
				writable();
				const batches = await host.db.transaction(async (sql) => {
					if (action === "close" && !(await owns(sql, key))) return [];
					const changed = await sql.runCounted(
						action === "close"
							? `DELETE FROM ${p}run_sessions WHERE name=? AND token=?`
							: `INSERT INTO ${p}run_sessions (name,token) VALUES (?,?) ON CONFLICT(name) DO UPDATE SET token=excluded.token`,
						key.name,
						key.token,
					);
					if (changed !== 1) throw new Error("Could not change run session");
					const roots = await sql.all<{ run_id: string }>(
						`SELECT run_id FROM ${p}runs WHERE session_name=?
					AND status IN ('queued','running','suspended','completing') ORDER BY run_id`,
						key.name,
					);
					const effects = [];
					const now = host.now();
					for (const root of roots)
						effects.push(await host.settlement.cancelTree(sql, root.run_id, reason, now, true));
					return effects;
				});
				for (const batch of batches) applyCancellations(host, batch, reason);
				if (batches.length) host.poke();
			},
			async admit(key, options) {
				writable();
				const created = await host.db.transaction(async (sql) => {
					if (!(await owns(sql, key))) throw new Error("Run session has ended");
					return admitRun(host, sql, options, undefined, key.name);
				});
				if (created) host.poke();
				return created;
			},
		},
	);
}
