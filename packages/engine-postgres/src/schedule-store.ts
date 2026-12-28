import { snapshotScheduleOptions } from "@tome/core";
import {
	createScheduleRecord,
	updateScheduleRecord,
	scheduleWriteValues,
	decodeScheduleRecord,
	decodeScheduleSpec,
	type ScheduleRow,
	nextScheduleRun,
	type CreateScheduleOptions,
	type EngineJsonValue,
	type ListSchedulesOptions,
	type ScheduleRecord,
	type UpdateScheduleOptions,
} from "@tome/core/engine";
import { stableLockKey, writeOne, toNumber, type PostgresDatabase, type PostgresValue } from "./database.ts";

export class PostgresScheduleStore {
	readonly #db: PostgresDatabase;
	readonly #prefix: string;
	readonly #now: () => number;

	constructor(db: PostgresDatabase, prefix: string, now: () => number) {
		this.#db = db;
		this.#prefix = prefix;
		this.#now = now;
	}

	async create<I extends EngineJsonValue>(
		request: CreateScheduleOptions<I>,
	): Promise<{ record: ScheduleRecord; created: boolean }> {
		const options = snapshotScheduleOptions(request);
		const now = this.#now();
		const record = createScheduleRecord(options, now);
		const { scheduleId } = record;
		return this.#db.transaction(async (tx) => {
			// Serialize creators without retrying a suppressed INSERT indefinitely.
			await tx.query("SELECT pg_advisory_xact_lock($1)", [stableLockKey(`${this.#prefix}schedule:${scheduleId}`)]);
			const existing = (
				await tx.query<ScheduleRow<string | number>>(
					`SELECT * FROM ${this.#prefix}schedules WHERE schedule_id = $1`,
					[scheduleId],
				)
			).rows[0];
			if (existing) return { record: decodeScheduleRecord(existing), created: false };
			const inserted = (
				await tx.query<ScheduleRow<string | number>>(
					`INSERT INTO ${this.#prefix}schedules (
							schedule_id, spec_json, workflow, version, input_json, concurrency_key,
							overlap, misfire, paused, next_run_at, run_count, max_runs, metadata_json,
							created_at, updated_at
						) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 0, $11, $12, $13, $13)
						RETURNING *`,
					[scheduleId, ...scheduleWriteValues(record), now],
				)
			).rows[0];
			if (!inserted) throw new Error("Could not save schedule");
			return { record: decodeScheduleRecord(inserted), created: true };
		});
	}

	async get(scheduleId: string): Promise<ScheduleRecord | undefined> {
		const row = (
			await this.#db.query<ScheduleRow<string | number>>(
				`SELECT * FROM ${this.#prefix}schedules WHERE schedule_id = $1`,
				[scheduleId],
			)
		).rows[0];
		return row ? decodeScheduleRecord(row) : undefined;
	}

	async list(options?: ListSchedulesOptions): Promise<readonly ScheduleRecord[]> {
		const clauses: string[] = [];
		const params: PostgresValue[] = [];
		if (options?.paused !== undefined) {
			params.push(options.paused ? 1 : 0);
			clauses.push(`paused = $${params.length}`);
		}
		if (options?.workflow !== undefined) {
			params.push(options.workflow);
			clauses.push(`workflow = $${params.length}`);
		}
		const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
		const rows = (
			await this.#db.query<ScheduleRow<string | number>>(
				`SELECT * FROM ${this.#prefix}schedules ${where} ORDER BY created_at ASC, schedule_id ASC`,
				params,
			)
		).rows;
		return rows.map(decodeScheduleRecord);
	}

	async update<I extends EngineJsonValue>(
		scheduleId: string,
		request: UpdateScheduleOptions<I>,
	): Promise<ScheduleRecord | undefined> {
		const patch = snapshotScheduleOptions(request);
		const now = this.#now();
		return this.#db.transaction(async (tx) => {
			const row = (
				await tx.query<ScheduleRow<string | number>>(
					`SELECT * FROM ${this.#prefix}schedules WHERE schedule_id = $1 FOR UPDATE`,
					[scheduleId],
				)
			).rows[0];
			if (!row) return undefined;
			const record = updateScheduleRecord(decodeScheduleRecord(row), patch, now);
			const fresh = (
				await tx.query<ScheduleRow<string | number>>(
					`UPDATE ${this.#prefix}schedules
					 SET spec_json = $1, workflow = $2, version = $3, input_json = $4, concurrency_key = $5,
					     overlap = $6, misfire = $7, paused = $8, next_run_at = $9, max_runs = $10,
					     metadata_json = $11, updated_at = $12
					 WHERE schedule_id = $13
					 RETURNING *`,
					[...scheduleWriteValues(record), now, scheduleId],
				)
			).rows[0];
			if (!fresh) throw new Error("Could not update schedule");
			return decodeScheduleRecord(fresh);
		});
	}

	async pause(scheduleId: string): Promise<boolean> {
		const res = await this.#db.query(
			`UPDATE ${this.#prefix}schedules SET paused = 1, next_run_at = NULL, updated_at = $1 WHERE schedule_id = $2 AND paused = 0 RETURNING 1`,
			[this.#now(), scheduleId],
		);
		return res.rows.length > 0;
	}

	async resume(scheduleId: string): Promise<boolean> {
		const now = this.#now();
		return this.#db.transaction(async (tx) => {
			const row = (
				await tx.query<ScheduleRow<string | number>>(
					`SELECT * FROM ${this.#prefix}schedules WHERE schedule_id = $1 FOR UPDATE`,
					[scheduleId],
				)
			).rows[0];
			if (!row || toNumber(row.paused) === 0) return false;
			if (row.max_runs !== null && toNumber(row.run_count) >= toNumber(row.max_runs)) return false;
			const spec = decodeScheduleSpec(row.spec_json);
			await writeOne(
				tx,
				"schedule",
				`UPDATE ${this.#prefix}schedules SET paused = 0, next_run_at = $1, updated_at = $2 WHERE schedule_id = $3`,
				[nextScheduleRun(spec, now), now, scheduleId],
			);
			return true;
		});
	}

	async delete(scheduleId: string): Promise<boolean> {
		const res = await this.#db.query(`DELETE FROM ${this.#prefix}schedules WHERE schedule_id = $1 RETURNING 1`, [
			scheduleId,
		]);
		return res.rows.length > 0;
	}
}
