import { cloneJson } from "@tome/kit/json";
import {
	decodeSignalSubscriptions,
	useApplicationTransactionScope,
	assertRunId,
	prepareRunMigration,
	snapshotRunOptions,
	snapshotSignalOptions,
	type ApplicationTransactionScope,
	decodeCandidateOutcome,
	drainsOwnedChildren,
	workflowRevision,
	encodeSignalSchemas,
	prepareSignal,
	type EngineJsonValue,
	type MigrateRunOptions,
	type SendSignalOptions,
	type StartRunOptions,
} from "@tome/core/engine";
import type { PostgresEngineHost } from "./run-host.ts";
import { applyRunMigration } from "./run-migration.ts";
import { toNumber, writeOne, type PostgresExecutor } from "./database.ts";
import { type PgRunRow, isSettledStatus } from "./engine-records.ts";

export async function migrateRun(
	host: PostgresEngineHost,
	runId: string,
	options: MigrateRunOptions,
): Promise<boolean> {
	if (host.isClosing()) throw new Error("Engine is closed");
	const { toVersion, migrate, applies } = prepareRunMigration(runId, options);
	const migrated = await host.db.transaction(async (tx) => {
		const row = (await tx.query<PgRunRow>(`SELECT * FROM ${host.prefix}runs WHERE run_id = $1 FOR UPDATE`, [runId]))
			.rows[0];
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
	if (migrated) {
		host.poke();
		await host.notifyChannelPeers("migrate");
	}
	return migrated;
}

export async function admitRunTx<I extends EngineJsonValue>(
	host: PostgresEngineHost,
	tx: PostgresExecutor,
	options: StartRunOptions<I> & {
		readonly parentRunId?: string;
		readonly parentClosePolicy?: "cancel" | "abandon";
		readonly inheritedSupervision?: "drain";
		readonly cancelReason?: string;
	},
	sessionName?: string,
): Promise<boolean> {
	const def = host.resolveWorkflow(options.workflow, options.version);
	if (!def) {
		const accepted = await tx.query(`SELECT 1 FROM ${host.prefix}runs WHERE run_id = $1`, [options.runId]);
		if (accepted.rows.length) return false;
		throw new Error(
			options.version === undefined
				? `Unknown workflow: ${options.workflow}`
				: `Unknown workflow: ${options.workflow} v${options.version}`,
		);
	}
	const now = host.now();
	const supervision = drainsOwnedChildren(
		def.supervision,
		options.parentRunId === undefined || options.inheritedSupervision === "drain",
	)
		? "drain"
		: null;
	const reason = options.cancelReason;
	const res = await tx.query<{ run_id: string }>(
		`INSERT INTO ${host.prefix}runs (
				run_id, workflow, version, concurrency_key, concurrency_acquired, input_json,
				trace_json, parent_run_id, parent_close_policy, supervision, signal_schemas_json,
				definition_revision, cancel_requested, created_at, updated_at, cancel_reason, status, completion_json, session_name
			) VALUES ($1, $2, $3, $4, 0, $5, $6, $7, $8, $9, $10, $12, $13, $11, $11, $14, $15, $16, $17)
			ON CONFLICT (run_id) DO NOTHING
			RETURNING run_id`,
		[
			options.runId,
			options.workflow,
			def.version ?? 1,
			options.concurrencyKey ?? null,
			JSON.stringify(options.input),
			options.trace === undefined ? null : JSON.stringify(options.trace),
			options.parentRunId ?? null,
			options.parentClosePolicy ?? null,
			supervision,
			encodeSignalSchemas(def),
			now,
			await workflowRevision(def),
			reason === undefined ? 0 : 1,
			reason ?? null,
			reason === undefined ? "queued" : "completing",
			reason === undefined ? null : JSON.stringify({ status: "cancelled", reason }),
			sessionName ?? null,
		],
	);
	if (!res.rows.length) {
		const prior = await tx.query(`SELECT 1 FROM ${host.prefix}runs WHERE run_id=$1`, [options.runId]);
		if (!prior.rows.length) throw new Error("Could not create run");
		return false;
	}
	await prepareStart(host, tx, options);
	return true;
}

export async function prepareStart(
	host: PostgresEngineHost,
	sql: PostgresExecutor,
	run: { runId: string; workflow: string; parentRunId?: string; restart?: true },
) {
	for (const participant of host.participants)
		await participant.beforeStart?.(
			{
				runId: run.runId,
				workflow: run.workflow,
				...(run.parentRunId === undefined ? {} : { parentRunId: run.parentRunId }),
				...(run.restart ? { restart: true } : {}),
			},
			{ kind: "postgres", owner: host.db, sql },
		);
}

async function admitForOwnerTx<I extends EngineJsonValue>(
	host: PostgresEngineHost,
	tx: PostgresExecutor,
	ownerRunId: string,
	options: StartRunOptions<I>,
) {
	assertRunId(ownerRunId);
	const owner = (
		await tx.query<PgRunRow>(`SELECT * FROM ${host.prefix}runs WHERE run_id = $1 FOR UPDATE`, [ownerRunId])
	).rows[0];
	if (!owner || isSettledStatus(owner.status)) return admitRunTx(host, tx, options);
	const cancelling =
		toNumber(owner.cancel_requested) === 1 ||
		(owner.completion_json !== null &&
			(owner.supervision !== "drain" || decodeCandidateOutcome(owner.completion_json).status !== "completed"));
	return admitRunTx(host, tx, {
		...options,
		parentRunId: ownerRunId,
		parentClosePolicy: "cancel",
		...(owner.supervision === "drain" ? { inheritedSupervision: "drain" } : {}),
		...(cancelling ? { cancelReason: owner.cancel_reason ?? "Owner run ended" } : {}),
	});
}

export async function startRunInTransaction<I extends EngineJsonValue>(
	host: PostgresEngineHost,
	transaction: { readonly scope: ApplicationTransactionScope },
	options: StartRunOptions<I>,
) {
	const admission = await stage(host, transaction.scope, options);
	if (admission === undefined) throw new Error("Run admission requires the same PostgreSQL adapter");
	return admission;
}

export async function startRunForOwnerInTransaction<I extends EngineJsonValue>(
	host: PostgresEngineHost,
	scope: ApplicationTransactionScope,
	ownerRunId: string,
	options: StartRunOptions<I>,
) {
	return (await stage(host, scope, options, ownerRunId)) !== undefined;
}

async function stage<I extends EngineJsonValue>(
	host: PostgresEngineHost,
	scope: ApplicationTransactionScope,
	request: StartRunOptions<I>,
	owner?: string,
) {
	const active = useApplicationTransactionScope(scope);
	if (active.kind !== "postgres" || active.owner !== host.db) return undefined;
	try {
		if (host.isClosing()) throw new Error("Engine is closed");
		const options = snapshotRunOptions(request);
		const created =
			owner === undefined
				? await admitRunTx(host, active.sql, options)
				: await admitForOwnerTx(host, active.sql, owner, options);
		if (created)
			active.afterCommit(() => {
				host.poke();
				void host.notifyChannelPeers("start");
			});
		return { runId: options.runId, created };
	} catch (error) {
		active.fail(error);
		throw error;
	}
}

export async function canOwnConversation(
	host: PostgresEngineHost,
	runId: string,
	scope?: ApplicationTransactionScope,
): Promise<boolean | undefined> {
	assertRunId(runId);
	const active = scope && useApplicationTransactionScope(scope);
	if (active && (active.kind !== "postgres" || active.owner !== host.db)) return undefined;
	const tx = active?.sql ?? host.db;
	return (
		(
			await tx.query(
				`SELECT 1 FROM ${host.prefix}runs WHERE run_id = $1 AND status IN ('queued','running','suspended') AND cancel_requested = 0 AND completion_json IS NULL${scope ? " FOR UPDATE" : ""}`,
				[runId],
			)
		).rows.length > 0
	);
}

export async function startRunForOwner<I extends EngineJsonValue>(
	host: PostgresEngineHost,
	ownerRunId: string,
	request: StartRunOptions<I>,
) {
	if (host.isClosing()) throw new Error("Engine is closed");
	const options = snapshotRunOptions(request);
	const created = await host.db.transaction((tx) => admitForOwnerTx(host, tx, ownerRunId, options));
	if (created) {
		host.poke();
		await host.notifyChannelPeers("start");
	}
	return { runId: options.runId, created };
}

export async function startRun<I extends EngineJsonValue>(
	host: PostgresEngineHost,
	request: StartRunOptions<I>,
): Promise<{ readonly runId: string; readonly created: boolean }> {
	if (host.isClosing()) throw new Error("Engine is closed");
	const options = snapshotRunOptions(request);
	const created = await host.db.transaction((tx) => admitRunTx(host, tx, options));
	if (created) {
		host.poke();
		await host.notifyChannelPeers("start");
	}
	return { runId: options.runId, created };
}

export async function sendSignal<T extends EngineJsonValue>(
	host: PostgresEngineHost,
	request: SendSignalOptions<T>,
): Promise<"delivered" | "duplicate" | "not_found" | "closed"> {
	if (host.isClosing()) return "closed";
	const options = snapshotSignalOptions(request);
	const outcome = await host.db.transaction(async (tx) => {
		const now = host.now();
		const row = (
			await tx.query<PgRunRow>(`SELECT * FROM ${host.prefix}runs WHERE run_id = $1 FOR UPDATE`, [options.runId])
		).rows[0];
		if (!row) return "not_found" as const;
		if (isSettledStatus(row.status) || row.status === "completing") return "closed" as const;

		const def = host.resolveWorkflow(row.workflow, toNumber(row.version));
		const { payload, validated } = prepareSignal(options, def?.signals, row.signal_schemas_json, cloneJson);
		const address = [options.runId, options.signal, options.key];
		const waits = (
			await tx.query<{ deadline_ms: number | string | null }>(
				`SELECT deadline_ms FROM ${host.prefix}signal_waits WHERE run_id = $1 AND signal = $2 AND key = $3`,
				address,
			)
		).rows;
		if (waits.length > 0 && waits.every((w) => w.deadline_ms !== null && toNumber(w.deadline_ms) <= now)) {
			const accepted = await tx.query(
				`SELECT 1 FROM ${host.prefix}signals WHERE run_id = $1 AND signal = $2 AND key = $3`,
				address,
			);
			return accepted.rows.length ? ("duplicate" as const) : ("closed" as const);
		}

		const inserted = await tx.query<{ run_id: string }>(
			`INSERT INTO ${host.prefix}signals (run_id, signal, key, payload_json, validated, consumed, created_at)
				 VALUES ($1, $2, $3, $4, $5, 0, $6)
				 ON CONFLICT (run_id, signal, key) DO NOTHING
				 RETURNING run_id`,
			[options.runId, options.signal, options.key, JSON.stringify(payload), validated, now],
		);
		if (!inserted.rows.length) {
			const prior = await tx.query(
				`SELECT 1 FROM ${host.prefix}signals WHERE run_id=$1 AND signal=$2 AND key=$3`,
				address,
			);
			if (!prior.rows.length) throw new Error("Could not save signal");
			return "duplicate" as const;
		}

		if (row.status === "suspended") {
			const waiting = row.waiting_signals_json ? decodeSignalSubscriptions(row.waiting_signals_json) : [];
			if (waiting.some((w) => w.signal === options.signal && w.key === options.key)) {
				await writeOne(
					tx,
					"signal wake",
					`UPDATE ${host.prefix}runs
						 SET status = 'queued', wake_at = NULL, waiting_signals_json = NULL, updated_at = $1
						 WHERE run_id = $2 AND status = 'suspended'`,
					[now, options.runId],
				);
			}
		}
		return "delivered" as const;
	});
	if (outcome === "delivered") {
		host.poke();
		await host.notifyChannelPeers("signal");
	}
	return outcome;
}

export async function requeueFailedRun(
	host: PostgresEngineHost,
	runId: string,
	options?: { readonly resetJournal?: boolean },
): Promise<boolean> {
	assertRunId(runId);
	if (host.isClosing()) throw new Error("Engine is closed");
	const resetJournal = options?.resetJournal;
	const now = host.now();
	const ok = await host.db.transaction(async (tx) => {
		const row = (await tx.query<PgRunRow>(`SELECT * FROM ${host.prefix}runs WHERE run_id = $1 FOR UPDATE`, [runId]))
			.rows[0];
		if (!row || (row.status !== "failed" && row.status !== "cancelled")) return false;
		await prepareStart(host, tx, {
			runId,
			workflow: row.workflow,
			...(row.parent_run_id === null ? {} : { parentRunId: row.parent_run_id }),
			restart: true,
		});
		if (resetJournal) {
			await tx.query(`DELETE FROM ${host.prefix}journal WHERE run_id = $1`, [runId]);
			await tx.query(`DELETE FROM ${host.prefix}signal_waits WHERE run_id = $1`, [runId]);
			await tx.query(`UPDATE ${host.prefix}signals SET consumed = 0, consumed_by = NULL WHERE run_id = $1`, [runId]);
		} else {
			await tx.query(
				`DELETE FROM ${host.prefix}journal WHERE run_id = $1 AND (status = 'err' OR kind IN ('wait_child', 'wait_any_child'))`,
				[runId],
			);
		}
		await tx.query(`DELETE FROM ${host.prefix}step_attempts WHERE run_id = $1`, [runId]);
		await writeOne(
			tx,
			"requeued run",
			`UPDATE ${host.prefix}runs
				 SET status = 'queued', output_json = NULL, error_json = NULL, completion_json = NULL, session_name = NULL,
				     cancel_requested = 0, cancel_reason = NULL, reclaim_count = 0,
				     lease_owner = NULL, lease_expires_at = NULL, wake_at = NULL,
				     waiting_signals_json = NULL, settled_at = NULL, updated_at = $1
				 WHERE run_id = $2`,
			[now, runId],
		);
		return true;
	});
	if (ok) {
		host.poke();
		await host.notifyChannelPeers("requeue");
	}
	return ok;
}
