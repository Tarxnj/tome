import type { EngineJsonValue } from "@tome/core/engine";
import type { SqliteDatabase } from "@tome/spine/sqlite";

export class SqliteRunLease {
	readonly #db: SqliteDatabase;
	readonly #prefix: string;
	readonly #workerId: string;
	readonly #leaseMs: number;

	constructor(db: SqliteDatabase, prefix: string, workerId: string, leaseMs: number) {
		this.#db = db;
		this.#prefix = prefix;
		this.#workerId = workerId;
		this.#leaseMs = leaseMs;
	}

	async renew(runId: string, leaseEpoch: number, now: number, heartbeat?: EngineJsonValue) {
		return this.#db.transaction(async (tx) => {
			const current = await tx.get<{ cancel_requested: number; cancel_reason: string | null }>(
				`SELECT cancel_requested, cancel_reason FROM ${this.#prefix}runs
				 WHERE run_id = ? AND status = 'running' AND lease_owner = ? AND lease_epoch = ?`,
				runId,
				this.#workerId,
				leaseEpoch,
			);
			if (!current) return undefined;
			if (heartbeat !== undefined) {
				await tx.run(
					`UPDATE ${this.#prefix}runs
					 SET lease_expires_at = ?, heartbeat_json = ?, updated_at = ?
					 WHERE run_id = ? AND status = 'running' AND lease_owner = ? AND lease_epoch = ?`,
					now + this.#leaseMs,
					JSON.stringify(heartbeat),
					now,
					runId,
					this.#workerId,
					leaseEpoch,
				);
			} else {
				await tx.run(
					`UPDATE ${this.#prefix}runs
					 SET lease_expires_at = ?, updated_at = ?
					 WHERE run_id = ? AND status = 'running' AND lease_owner = ? AND lease_epoch = ?`,
					now + this.#leaseMs,
					now,
					runId,
					this.#workerId,
					leaseEpoch,
				);
			}
			return current;
		});
	}

	async release(runId: string, leaseEpoch: number, now: number): Promise<void> {
		await this.#db.run(
			`UPDATE ${this.#prefix}runs
			 SET status = 'queued', lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
			 WHERE run_id = ? AND status = 'running' AND lease_owner = ? AND lease_epoch = ?`,
			now,
			runId,
			this.#workerId,
			leaseEpoch,
		);
	}
}
