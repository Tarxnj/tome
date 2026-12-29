import type { ExecutionHost, SqliteEngineHost } from "./run-host.ts";
import { deliverSignal } from "./signal-delivery.ts";
import { isSettledStatus, type RunRow } from "./engine-records.ts";
import { applyRunMigration } from "./run-migration.ts";
import { cancelsOwnedChildren } from "./run-settlement.ts";
import {
	type ApplicationTransactionScope,
	encodeSignalSchemas,
	useApplicationTransactionScope,
	assertRunId,
	prepareRunMigration,
	snapshotRunOptions,
	snapshotSignalOptions,
	decodeCandidateOutcome,
	workflowRevision,
	type EngineJsonValue,
	type SendSignalOptions,
	type StartRunOptions,
	type WorkflowDefinition,
} from "@tome/core/engine";
import { type SqliteExecutor, sqliteDatabaseIdentity } from "@tome/kit/sqlite";
import type { MigrateRunOptions } from "./engine-api.ts";

export async function migrateRun(host: SqliteEngineHost, runId: string, options: MigrateRunOptions): Promise<boolean> {
	host.ensureWritable();
	if (host.isClosing()) throw new Error("Engine is closed");
	const { toVersion, migrate, applies } = prepareRunMigration(runId, options);
	const migrated = await host.db.transaction(async (tx) => {
		const row = await tx.get<RunRow>(`SELECT * FROM ${host.prefix}runs WHERE run_id = ?`, runId);
		if (!row || !applies(row, host.workflows.get(row.workflow))) return false;
		await applyRunMigration(tx, row, {
			toVersion,
			migrate,
			prefix: host.prefix,
			now: host.now(),
			targetDefinition: () => host.resolveWorkflow(row.workflow, toVersion),
		});
		return true;
	});
	if (migrated) host.poke();
	return migrated;
}

export async function canOwnConversation(
	host: SqliteEngineHost,
	runId: string,
	token?: ApplicationTransactionScope,
): Promise<boolean | undefined> {
	assertRunId(runId);
	const scope = token && useApplicationTransactionScope(token);
	if (
		scope &&
		(scope.kind !== "sqlite" || sqliteDatabaseIdentity(scope.owner) !== sqliteDatabaseIdentity(host.transactionOwner))
	)
		return undefined;
	return (
		(await (scope?.sql ?? host.db).get(
			`SELECT 1 FROM ${host.prefix}runs WHERE run_id = ? AND status IN ('queued','running','suspended') AND cancel_requested = 0 AND completion_json IS NULL`,
			runId,
		)) !== undefined
	);
}

export async function startRunForOwner<I extends EngineJsonValue>(
	host: SqliteEngineHost,
	ownerRunId: string,
	request: StartRunOptions<I>,
) {
	host.ensureWritable();
	const options = snapshotRunOptions(request);
	const created = await host.db.transaction((sql) => admitForOwner(host, sql, ownerRunId, options));
	if (created) host.poke();
	return { runId: options.runId, created };
}

async function admitForOwner<I extends EngineJsonValue>(
	host: SqliteEngineHost,
	sql: SqliteExecutor,
	ownerRunId: string,
	options: StartRunOptions<I>,
): Promise<boolean> {
	assertRunId(ownerRunId);
	const owner = await sql.get<RunRow>(`SELECT * FROM ${host.prefix}runs WHERE run_id = ?`, ownerRunId);
	return admitRun(host, sql, options, owner && !isSettledStatus(owner.status) ? owner : undefined);
}

export async function startRunForOwnerInTransaction<I extends EngineJsonValue>(
	host: SqliteEngineHost,
	token: ApplicationTransactionScope,
	ownerRunId: string,
	options: StartRunOptions<I>,
): Promise<boolean> {
	return (await stage(host, token, options, ownerRunId)) !== undefined;
}

export async function startRun<I extends EngineJsonValue>(
	host: SqliteEngineHost,
	request: StartRunOptions<I>,
): Promise<{ readonly runId: string; readonly created: boolean }> {
	host.ensureWritable();
	if (host.isClosing()) throw new Error("Engine is closed");
	const options = snapshotRunOptions(request);
	const created = await host.db.transaction((sql) => admitRun(host, sql, options));
	if (created) host.poke();
	return { runId: options.runId, created };
}

export async function startRunInTransaction<I extends EngineJsonValue>(
	host: SqliteEngineHost,
	transaction: { readonly scope: ApplicationTransactionScope },
	options: StartRunOptions<I>,
): Promise<{ readonly runId: string; readonly created: boolean }> {
	const result = await stage(host, transaction.scope, options);
	if (!result) throw new Error("Workflow admission requires a transaction from the same SQLite database");
	return result;
}

async function stage<I extends EngineJsonValue>(
	host: SqliteEngineHost,
	token: ApplicationTransactionScope,
	request: StartRunOptions<I>,
	ownerRunId?: string,
) {
	const scope = useApplicationTransactionScope(token);
	if (scope.kind !== "sqlite" || sqliteDatabaseIdentity(scope.owner) !== sqliteDatabaseIdentity(host.transactionOwner))
		return undefined;
	try {
		host.ensureWritable();
		const options = snapshotRunOptions(request);
		const created =
			ownerRunId === undefined
				? await admitRun(host, scope.sql, options)
				: await admitForOwner(host, scope.sql, ownerRunId, options);
		scope.assertActive();
		if (created) scope.afterCommit(() => host.poke());
		return { runId: options.runId, created };
	} catch (error) {
		scope.fail(error);
		throw error;
	}
}

export async function admitRun<I extends EngineJsonValue>(
	host: SqliteEngineHost,
	sql: SqliteExecutor,
	options: StartRunOptions<I>,
	owner?: RunRow,
	sessionName?: string,
): Promise<boolean> {
	if (host.isClosing()) throw new Error("Engine is closed");
	if (await sql.get(`SELECT 1 FROM ${host.prefix}runs WHERE run_id = ?`, options.runId)) return false;
	const def = host.resolveWorkflow(options.workflow, options.version);
	if (!def) {
		throw new Error(
			options.version === undefined
				? `Unknown workflow: ${options.workflow}`
				: `Unknown workflow: ${options.workflow} v${options.version}`,
		);
	}
	const now = host.now();
	const cancelling =
		owner &&
		(owner.cancel_requested === 1 ||
			(owner.completion_json !== null &&
				cancelsOwnedChildren(owner, decodeCandidateOutcome(owner.completion_json))));
	const reason = cancelling ? (owner.cancel_reason ?? "Owner run ended") : null;
	return insertRun(
		host,
		sql,
		options,
		def,
		now,
		owner ? { row: owner, policy: "cancel", reason } : undefined,
		sessionName,
	);
}

export async function insertRun(
	host: ExecutionHost,
	sql: SqliteExecutor,
	options: StartRunOptions<EngineJsonValue>,
	def: WorkflowDefinition,
	now: number,
	parent?: { row: RunRow; policy: "cancel" | "abandon"; reason?: string | null },
	sessionName?: string,
) {
	const reason = parent?.reason ?? null;
	const cancelling = reason !== null;
	const changes = await sql.runCounted(
		`INSERT OR IGNORE INTO ${host.prefix}runs (
				run_id, workflow, version, concurrency_key, status, input_json, trace_json, supervision,
				signal_schemas_json, definition_revision, cancel_requested, created_at, updated_at, parent_run_id, parent_close_policy, cancel_reason, completion_json, session_name
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		options.runId,
		options.workflow,
		def.version ?? 1,
		options.concurrencyKey ?? null,
		cancelling ? "completing" : "queued",
		JSON.stringify(options.input),
		options.trace === undefined ? null : JSON.stringify(options.trace),
		def.supervision ?? (parent ? parent.row.supervision : "drain"),
		encodeSignalSchemas(def),
		await workflowRevision(def),
		cancelling ? 1 : 0,
		now,
		now,
		parent?.row.run_id ?? null,
		parent?.policy ?? null,
		reason,
		cancelling ? JSON.stringify({ status: "cancelled", reason }) : null,
		sessionName ?? null,
	);
	if (changes === 0) {
		if (await sql.get(`SELECT 1 FROM ${host.prefix}runs WHERE run_id = ?`, options.runId)) return false;
		throw new Error(`Could not admit run ${options.runId}`);
	}
	await host.beforeStartTx(sql, options.runId, options.workflow, parent?.row.run_id);
	return true;
}

export async function sendSignal<T extends EngineJsonValue>(
	host: SqliteEngineHost,
	request: SendSignalOptions<T>,
): Promise<"delivered" | "duplicate" | "not_found" | "closed"> {
	host.ensureWritable();
	if (host.isClosing()) return "closed";
	const options = snapshotSignalOptions(request);
	const outcome = await host.db.transaction((tx) =>
		deliverSignal(tx, host.prefix, options, host.now(), host.workflows),
	);
	if (outcome === "delivered") host.poke();
	return outcome;
}

export async function requeueFailedRun(
	host: SqliteEngineHost,
	runId: string,
	options?: { readonly resetJournal?: boolean },
): Promise<boolean> {
	assertRunId(runId);
	host.ensureWritable();
	if (host.isClosing()) throw new Error("Engine is closed");
	const resetJournal = options?.resetJournal;
	const now = host.now();
	const updated = await host.db.transaction(async (tx) => {
		const row = await tx.get<RunRow>(`SELECT * FROM ${host.prefix}runs WHERE run_id = ?`, runId);
		if (!row || (row.status !== "failed" && row.status !== "cancelled")) return false;
		if (resetJournal) {
			await tx.run(`DELETE FROM ${host.prefix}journal WHERE run_id = ?`, runId);
			await tx.run(`DELETE FROM ${host.prefix}signal_waits WHERE run_id = ?`, runId);
			await tx.run(`UPDATE ${host.prefix}signals SET consumed = 0, consumed_by = NULL WHERE run_id = ?`, runId);
		} else {
			await tx.run(
				`DELETE FROM ${host.prefix}journal WHERE run_id = ? AND (status = 'err' OR kind IN ('wait_child', 'wait_any_child'))`,
				runId,
			);
			await tx.run(
				`DELETE FROM ${host.prefix}signal_waits WHERE run_id = ? AND step_key NOT IN (SELECT step_key FROM ${host.prefix}journal WHERE run_id = ?)`,
				runId,
				runId,
			);
		}
		await tx.run(`DELETE FROM ${host.prefix}step_attempts WHERE run_id = ?`, runId);
		const requeued = await tx.runCounted(
			`UPDATE ${host.prefix}runs
				 SET status = 'queued', output_json = NULL, error_json = NULL, completion_json = NULL, session_name = NULL,
				     reclaim_count = 0, concurrency_acquired = 0,
				     cancel_requested = 0, cancel_reason = NULL,
				     lease_owner = NULL, lease_expires_at = NULL,
				     wake_at = NULL, waiting_signals_json = NULL,
				     settled_at = NULL, updated_at = ?
				 WHERE run_id = ?`,
			now,
			runId,
		);
		if (!requeued) throw new Error("Could not requeue run");
		await host.beforeStartTx(tx, runId, row.workflow, row.parent_run_id ?? undefined, true);
		return true;
	});
	if (updated) host.poke();
	return updated;
}
