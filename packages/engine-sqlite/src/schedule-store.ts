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
import type { SqliteDatabase, SqliteValue, SqliteExecutor } from "@tome/spine/sqlite";

export async function updateScheduleRow(
	sql: SqliteExecutor,
	statement: string,
	...params: SqliteValue[]
): Promise<void> {
	if ((await sql.runCounted(statement, ...params)) !== 1) throw new Error("Could not update schedule");
}

export class SqliteScheduleStore {
	readonly #db: SqliteDatabase;
	readonly #prefix: string;
	readonly #now: () => number;

	constructor(db: SqliteDatabase, prefix: string, now: () => number) {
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
			const existing = await tx.get<ScheduleRow>(
				`SELECT * FROM ${this.#prefix}schedules WHERE schedule_id = ?`,
				scheduleId,
			);
			if (existing) return { record: decodeScheduleRecord(existing), created: false };
			await tx.run(
				`INSERT INTO ${this.#prefix}schedules (
					schedule_id, spec_json, workflow, version, input_json, concurrency_key,
					overlap, misfire, paused, next_run_at, last_run_at, last_run_id,
					run_count, max_runs, metadata_json, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 0, ?, ?, ?, ?)`,
				scheduleId,
				...scheduleWriteValues(record),
				now,
				now,
			);
			const inserted = await tx.get<ScheduleRow>(
				`SELECT * FROM ${this.#prefix}schedules WHERE schedule_id = ?`,
				scheduleId,
			);
			if (!inserted) throw new Error(`Missing schedule after insert: ${scheduleId}`);
			return { record: decodeScheduleRecord(inserted), created: true };
		});
	}

	async get(scheduleId: string): Promise<ScheduleRecord | undefined> {
		const row = await this.#db.get<ScheduleRow>(
			`SELECT * FROM ${this.#prefix}schedules WHERE schedule_id = ?`,
			scheduleId,
		);
		return row ? decodeScheduleRecord(row) : undefined;
	}

	async list(options?: ListSchedulesOptions): Promise<readonly ScheduleRecord[]> {
		const clauses: string[] = [];
		const params: SqliteValue[] = [];
		if (options?.paused !== undefined) {
			clauses.push("paused = ?");
			params.push(options.paused ? 1 : 0);
		}
		if (options?.workflow !== undefined) {
			clauses.push("workflow = ?");
			params.push(options.workflow);
		}
		const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
		const rows = await this.#db.all<ScheduleRow>(
			`SELECT * FROM ${this.#prefix}schedules ${where} ORDER BY created_at ASC, schedule_id ASC`,
			...params,
		);
		return rows.map(decodeScheduleRecord);
	}

	async update<I extends EngineJsonValue>(
		scheduleId: string,
		request: UpdateScheduleOptions<I>,
	): Promise<ScheduleRecord | undefined> {
		const patch = snapshotScheduleOptions(request);
		const now = this.#now();
		return this.#db.transaction(async (tx) => {
			const row = await tx.get<ScheduleRow>(
				`SELECT * FROM ${this.#prefix}schedules WHERE schedule_id = ?`,
				scheduleId,
			);
			if (!row) return undefined;
			const record = updateScheduleRecord(decodeScheduleRecord(row), patch, now);
			await updateScheduleRow(
				tx,
				`UPDATE ${this.#prefix}schedules
				 SET spec_json = ?, workflow = ?, version = ?, input_json = ?, concurrency_key = ?,
				     overlap = ?, misfire = ?, paused = ?, next_run_at = ?, max_runs = ?,
				     metadata_json = ?, updated_at = ?
				 WHERE schedule_id = ?`,
				...scheduleWriteValues(record),
				now,
				scheduleId,
			);
			const fresh = await tx.get<ScheduleRow>(
				`SELECT * FROM ${this.#prefix}schedules WHERE schedule_id = ?`,
				scheduleId,
			);
			return fresh ? decodeScheduleRecord(fresh) : undefined;
		});
	}

	async pause(scheduleId: string): Promise<boolean> {
		const now = this.#now();
		const changed = await this.#db.runCounted(
			`UPDATE ${this.#prefix}schedules SET paused = 1, next_run_at = NULL, updated_at = ? WHERE schedule_id = ? AND paused = 0`,
			now,
			scheduleId,
		);
		return changed > 0;
	}

	async resume(scheduleId: string): Promise<boolean> {
		const now = this.#now();
		return this.#db.transaction(async (tx) => {
			const row = await tx.get<ScheduleRow>(
				`SELECT * FROM ${this.#prefix}schedules WHERE schedule_id = ?`,
				scheduleId,
			);
			if (!row || row.paused === 0) return false;
			if (row.max_runs !== null && row.run_count >= row.max_runs) return false;
			const spec = decodeScheduleSpec(row.spec_json);
			const nextRunAt = nextScheduleRun(spec, now);
			await updateScheduleRow(
				tx,
				`UPDATE ${this.#prefix}schedules SET paused = 0, next_run_at = ?, updated_at = ? WHERE schedule_id = ?`,
				nextRunAt,
				now,
				scheduleId,
			);
			return true;
		});
	}

	async delete(scheduleId: string): Promise<boolean> {
		const changes = await this.#db.runCounted(
			`DELETE FROM ${this.#prefix}schedules WHERE schedule_id = ?`,
			scheduleId,
		);
		return changes > 0;
	}
}
