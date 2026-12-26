import {
	buildWorkflowMigration,
	EngineShutdownError,
	extractErrorMeta,
	LeaseLostError,
	type MigrateRunOptions,
	type WorkflowDefinition,
} from "@tome/core/engine";
import type { SqliteExecutor } from "@tome/spine/sqlite";
import type { JournalRow, RunRow } from "./engine-records.ts";

export class InvalidWorkflowMigration extends Error {}

export async function applyRunMigration(
	tx: SqliteExecutor,
	row: RunRow,
	options: MigrateRunOptions & {
		readonly prefix: string;
		readonly now: number;
		readonly targetDefinition: () => WorkflowDefinition | undefined;
		readonly lease?: { readonly owner: string; readonly epoch: number };
	},
): Promise<{
	readonly inputJson: string;
	readonly version: number;
	readonly supervision: string | null;
	readonly signalSchemasJson: string | null;
}> {
	const { prefix, now, toVersion, lease } = options;
	const journalRows = await tx.all<JournalRow>(
		`SELECT * FROM ${prefix}journal WHERE run_id = ? ORDER BY rowid ASC`,
		row.run_id,
	);
	const signalRows = await tx.all<{ signal: string; key: string; payload_json: string; created_at: number }>(
		`SELECT signal, key, payload_json, created_at FROM ${prefix}signals WHERE run_id = ? AND consumed = 0 ORDER BY rowid ASC`,
		row.run_id,
	);
	const { migrated, seenKeys, createdAtByKey, nextInputJson, nextSignalSchemasJson, revision, nextSupervision } =
		await buildWorkflowMigration(row, journalRows, signalRows, options).catch((cause: unknown) => {
			if (!lease || cause instanceof EngineShutdownError || cause instanceof LeaseLostError) throw cause;
			throw new InvalidWorkflowMigration(extractErrorMeta(cause).message, { cause });
		});
	if (lease) {
		const updated = await tx.runCounted(
			`UPDATE ${prefix}runs SET version = ?, definition_revision = ?, waiting_activities_json = NULL, input_json = ?, signal_schemas_json = ?, supervision = ?, updated_at = ?
			 WHERE run_id = ? AND status = 'running' AND lease_owner = ? AND lease_epoch = ?`,
			toVersion,
			revision,
			nextInputJson,
			nextSignalSchemasJson,
			nextSupervision,
			now,
			row.run_id,
			lease.owner,
			lease.epoch,
		);
		if (updated === 0) throw new LeaseLostError(row.run_id);
	} else {
		const updated = await tx.runCounted(
			`UPDATE ${prefix}runs
			 SET version = ?, definition_revision = ?, waiting_activities_json = NULL, input_json = ?, signal_schemas_json = ?, supervision = ?,
			     status = 'queued', wake_at = NULL, waiting_signals_json = NULL, updated_at = ?
			 WHERE run_id = ? AND status IN ('queued', 'suspended') AND version = ?`,
			toVersion,
			revision,
			nextInputJson,
			nextSignalSchemasJson,
			nextSupervision,
			now,
			row.run_id,
			row.version,
		);
		if (updated === 0) {
			throw new Error(`Run ${row.run_id} changed state before migration could apply`);
		}
	}
	await tx.run(`DELETE FROM ${prefix}signal_waits WHERE run_id = ?`, row.run_id);
	await tx.run(`DELETE FROM ${prefix}waiters WHERE waiter_run_id = ?`, row.run_id);
	if (migrated.signals !== undefined) {
		await tx.run(`DELETE FROM ${prefix}signals WHERE run_id = ? AND consumed = 0`, row.run_id);
		for (const entry of migrated.signals) {
			await tx.run(
				`INSERT OR REPLACE INTO ${prefix}signals (run_id, signal, key, payload_json, consumed, validated, created_at)
				 VALUES (?, ?, ?, ?, 0, 0, ?)`,
				row.run_id,
				entry.signal,
				entry.key,
				JSON.stringify(entry.payload ?? null),
				entry.createdAt ?? now,
			);
		}
	} else {
		await tx.run(`UPDATE ${prefix}signals SET validated = 0 WHERE run_id = ?`, row.run_id);
	}
	if (migrated.journal !== undefined) {
		await tx.run(`DELETE FROM ${prefix}journal WHERE run_id = ?`, row.run_id);
		for (const entry of migrated.journal) {
			await tx.run(
				`INSERT INTO ${prefix}journal (run_id, step_key, kind, activity, status, value_json, created_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?)`,
				row.run_id,
				entry.stepKey,
				entry.kind,
				entry.activity ?? null,
				entry.status,
				JSON.stringify(entry.value ?? null),
				createdAtByKey.get(entry.stepKey) ?? now,
			);
		}
		const existingAttempts = await tx.all<{ step_key: string }>(
			`SELECT step_key FROM ${prefix}step_attempts WHERE run_id = ?`,
			row.run_id,
		);
		for (const attemptRow of existingAttempts) {
			if (!seenKeys.has(`step:${attemptRow.step_key}`)) {
				await tx.run(
					`DELETE FROM ${prefix}step_attempts WHERE run_id = ? AND step_key = ?`,
					row.run_id,
					attemptRow.step_key,
				);
			}
		}
		for (const removed of createdAtByKey.keys()) {
			if (!seenKeys.has(removed) && removed.startsWith("signal:")) {
				await tx.run(
					`UPDATE ${prefix}signals SET consumed = 0, consumed_by = NULL, validated = 0 WHERE run_id = ? AND consumed_by = ?`,
					row.run_id,
					removed,
				);
			}
		}
	}
	return {
		inputJson: nextInputJson,
		version: toVersion,
		supervision: nextSupervision,
		signalSchemasJson: nextSignalSchemasJson,
	};
}
