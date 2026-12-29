import { randomUUID } from "@tome/kit/platform";
import { createRunSession, type RunSessionKey } from "@tome/core/engine";
import { writeOne, type PostgresExecutor } from "./database.ts";
import { admitRunTx } from "./run-admission.ts";
import { cancellationTransaction, type PostgresEngineHost } from "./run-host.ts";
import { cascadeCancelTx } from "./run-settlement.ts";

export function openRunSession(host: PostgresEngineHost, name: string) {
	const p = host.prefix;
	async function owns(tx: PostgresExecutor, key: RunSessionKey) {
		const { rows } = await tx.query(`SELECT 1 FROM ${p}run_sessions WHERE name=$1 AND token=$2 FOR UPDATE`, [
			key.name,
			key.token,
		]);
		return rows.length === 1;
	}
	return createRunSession(
		{ name, token: randomUUID() },
		{
			async change(key, action, reason) {
				if (host.isClosing()) throw new Error("Engine is closed");
				const { result: count } = await cancellationTransaction(host, async (tx, effects) => {
					if (action === "close" && !(await owns(tx, key))) return 0;
					await writeOne(
						tx,
						"run session",
						action === "close"
							? `DELETE FROM ${p}run_sessions WHERE name=$1 AND token=$2`
							: `INSERT INTO ${p}run_sessions (name,token) VALUES ($1,$2) ON CONFLICT(name) DO UPDATE SET token=excluded.token`,
						[key.name, key.token],
					);
					const { rows } = await tx.query<{ run_id: string }>(
						`SELECT run_id FROM ${p}runs WHERE session_name=$1
					AND status IN ('queued','running','suspended','completing') ORDER BY run_id`,
						[key.name],
					);
					const now = host.now();
					for (const root of rows) await cascadeCancelTx(host, tx, root.run_id, reason, now, effects);
					return rows.length;
				});
				if (count) {
					host.poke();
					await host.notifyChannelPeers("cancel");
				}
			},
			async admit(key, options) {
				if (host.isClosing()) throw new Error("Engine is closed");
				const created = await host.db.transaction(async (tx) => {
					if (!(await owns(tx, key))) throw new Error("Run session has ended");
					return admitRunTx(host, tx, options, key.name);
				});
				if (created) {
					host.poke();
					await host.notifyChannelPeers("start");
				}
				return created;
			},
		},
	);
}
