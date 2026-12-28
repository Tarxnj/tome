import {
	buildWorkflowMigration,
	extractErrorMeta,
	LeaseLostError,
	type MigrateRunOptions,
	type WorkflowDefinition,
} from "@tome/core/engine";
import { toNumber, type PostgresExecutor } from "./database.ts";
import type { PgJournalRow, PgRunRow } from "./engine-records.ts";

export class InvalidWorkflowMigration extends Error {}

export async function applyRunMigration(
	tx: PostgresExecutor,
	row: PgRunRow,
	options: MigrateRunOptions & {
		readonly prefix: string;
		readonly now: number;
		readonly targetDefinition: () => WorkflowDefinition | undefined;
		readonly lease?: { readonly owner: string; readonly epoch: number };
	},
): Promise<{
	readonly inputJson: string;
	readonly version: number;
	readonly signalSchemasJson: string | null;
	readonly supervision: string | null;
}> {
	const { prefix, now, toVersion, lease } = options;
	const journalRows = (
		await tx.query<PgJournalRow>(`SELECT * FROM ${prefix}journal WHERE run_id = $1 ORDER BY created_at ASC`, [
			row.run_id,
		])
	).rows;
	const signalRows = (
		await tx.query<{ signal: string; key: string; payload_json: string; created_at: number | string }>(
			`SELECT signal, key, payload_json, created_at FROM ${prefix}signals WHERE run_id = $1 AND consumed = 0 ORDER BY created_at ASC`,
			[row.run_id],
		)
	).rows;
	const { migrated, createdAtByKey, nextInputJson, nextSignalSchemasJson, revision, nextSupervision } =
		await buildWorkflowMigration(row, journalRows, signalRows, options).catch((error: unknown) => {
			if (!lease) throw error;
			throw new InvalidWorkflowMigration(extractErrorMeta(error).message, { cause: error });
		});
	if (lease) {
		const updated = await tx.query(
			`UPDATE ${prefix}runs SET version = $1, input_json = $2, signal_schemas_json = $3, updated_at = $4, definition_revision = $8, supervision = $9, waiting_activities_json = NULL
			 WHERE run_id = $5 AND status = 'running' AND lease_owner = $6 AND lease_epoch = $7 RETURNING 1`,
			[
				toVersion,
				nextInputJson,
				nextSignalSchemasJson,
				now,
				row.run_id,
				lease.owner,
				lease.epoch,
				revision,
				nextSupervision,
			],
		);
		if (!updated.rows.length) throw new LeaseLostError(row.run_id);
	} else {
		const updated = await tx.query(
			`UPDATE ${prefix}runs
			 SET version = $1, input_json = $2, signal_schemas_json = $3, definition_revision = $7, supervision = $8, waiting_activities_json = NULL,
			     status = 'queued', wake_at = NULL, waiting_signals_json = NULL, updated_at = $4
			 WHERE run_id = $5 AND status IN ('queued', 'suspended') AND version = $6 RETURNING 1`,
			[
				toVersion,
				nextInputJson,
				nextSignalSchemasJson,
				now,
				row.run_id,
				toNumber(row.version),
				revision,
				nextSupervision,
			],
		);
		if (!updated.rows.length) {
			throw new Error(`Run ${row.run_id} changed state before migration could apply`);
		}
	}
	await tx.query(`DELETE FROM ${prefix}signal_waits WHERE run_id = $1`, [row.run_id]);
	await tx.query(`DELETE FROM ${prefix}waiters WHERE waiter_run_id = $1`, [row.run_id]);
	if (migrated.signals !== undefined) {
		await tx.query(`DELETE FROM ${prefix}signals WHERE run_id = $1 AND consumed = 0`, [row.run_id]);
		for (const entry of migrated.signals) {
			await tx.query(
				`INSERT INTO ${prefix}signals (run_id, signal, key, payload_json, validated, consumed, created_at)
				 VALUES ($1, $2, $3, $4, 0, 0, $5)
				 ON CONFLICT (run_id, signal, key) DO UPDATE
				 SET payload_json = EXCLUDED.payload_json, created_at = EXCLUDED.created_at, validated = 0, consumed = 0, consumed_by = NULL`,
				[row.run_id, entry.signal, entry.key, JSON.stringify(entry.payload ?? null), entry.createdAt ?? now],
			);
		}
	} else {
		await tx.query(`UPDATE ${prefix}signals SET validated = 0 WHERE run_id = $1`, [row.run_id]);
	}
	if (migrated.journal !== undefined) {
		await tx.query(`DELETE FROM ${prefix}journal WHERE run_id = $1`, [row.run_id]);
		for (const entry of migrated.journal) {
			await tx.query(
				`INSERT INTO ${prefix}journal (run_id, step_key, kind, activity, status, value_json, created_at)
				 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
				[
					row.run_id,
					entry.stepKey,
					entry.kind,
					entry.activity ?? null,
					entry.status,
					JSON.stringify(entry.value ?? null),
					createdAtByKey.get(entry.stepKey) ?? now,
				],
			);
		}
		await tx.query(
			`DELETE FROM ${prefix}step_attempts AS attempt WHERE attempt.run_id = $1 AND NOT EXISTS (
				SELECT 1 FROM ${prefix}journal AS entry WHERE entry.run_id = attempt.run_id AND entry.step_key = attempt.step_key
			)`,
			[row.run_id],
		);
		await tx.query(
			`UPDATE ${prefix}signals AS signal SET consumed = 0, consumed_by = NULL, validated = 0
			 WHERE signal.run_id = $1 AND signal.consumed_by LIKE 'signal:%' AND NOT EXISTS (
				SELECT 1 FROM ${prefix}journal AS entry WHERE entry.run_id = signal.run_id AND entry.step_key = signal.consumed_by
			 )`,
			[row.run_id],
		);
	}
	return {
		inputJson: nextInputJson,
		version: toVersion,
		signalSchemasJson: nextSignalSchemasJson,
		supervision: nextSupervision,
	};
}
