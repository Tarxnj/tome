import { notifyObserver } from "@tome/core/watch";
import { claimNextRun, reclaimRowsTx, type Claims, type ClaimedRun } from "./run-claims.ts";
import {
	type ActiveExecution,
	type ScopedSignal,
	type CancelRequestResult,
	type ExecutionHost,
	cloneJsonValue,
} from "./run-host.ts";
import { executeRun } from "./execute-run.ts";
import { suspendRun } from "./suspend-run.ts";
import { SqliteRunSettlement, type RunSettlement, type CancellationEffects } from "./run-settlement.ts";
import { SqliteRunLease } from "./run-lease.ts";
import { readTaskTree } from "./task-tree.ts";
import { deliverSignal } from "./signal-delivery.ts";
import {
	isSettledStatus,
	decodeJournalEntry,
	decodeRunRecord,
	type JournalRow,
	type RunRow,
} from "./engine-records.ts";
import { SqliteScheduleStore } from "./schedule-store.ts";
import { claimableWorkflows, claimableSuspensions, workerPartition } from "./run-eligibility.ts";
import { workerCapacitySql, type BorrowedSlot } from "./worker-capacity.ts";
import { applyRunMigration } from "./run-migration.ts";
import { raceWithAbort, createAsyncScope, randomUUID, scheduleDeadline } from "@tome/core/host";
import {
	type ApplicationTransactionScope,
	resolveDefaultStepTimeout,
	encodeSignalSchemas,
	decodeScheduleRecord,
	type ScheduleRow,
	nextScheduleRun,
	useApplicationTransactionScope,
	decodeCandidateOutcome,
	decodeRunOutcome,
	drainsOwnedChildren,
	registerWorkflowDefinitions,
	selectWorkflowVersion,
	workflowRevision,
	type ActivityMap,
	type CreateScheduleOptions,
	type DurableEngine,
	type EngineJsonValue,
	type ListSchedulesOptions,
	type RunId,
	type RunOutcome,
	type RunTerminalParticipant,
	type ScheduleRecord,
	type ScheduleTriggerResult,
	type SendSignalOptions,
	type StartRunOptions,
	type UpdateScheduleOptions,
	type WorkflowDefinition,
	type TaskTree,
} from "@tome/core/engine";
import type { SnapshotSource } from "@tome/core/observation";
import {
	applySqliteMigrations,
	type ObservedSqliteDatabase,
	openObservedSqliteDatabase,
	BOUND_LIMIT,
	type SqliteDatabase,
	type SqliteExecutor,
	type SqliteValue,
	sqliteDatabaseIdentity,
	validateSqliteSchemaPrefix,
} from "@tome/core/sqlite";
import { engineMigrations } from "./engine-schema.ts";
import { EngineShutdownError, isDatabaseClosedError, LeaseLostError, type SuspendReason } from "./suspension-reason.ts";
import type {
	EngineJournalEntry,
	EngineRunRecord,
	EngineWakeSchedule,
	ListRunsOptions,
	MigrateRunOptions,
	PurgeRunsOptions,
	SqliteEngineOptions,
} from "./engine-api.ts";

type LocalWaiter = {
	readonly resolve: (outcome: RunOutcome) => void;
	readonly reject: (error: unknown) => void;
};

export class SqliteDurableEngine implements DurableEngine {
	readonly buffersSignals = true;
	readonly validatesSignals = true;
	readonly supervisedChildren = true;
	readonly supportsSchedules = true;
	readonly durableStartIds?: true;
	readonly #db: ObservedSqliteDatabase;
	readonly #leases: SqliteRunLease;
	readonly #settlement: SqliteRunSettlement;
	readonly #schedules: SqliteScheduleStore;
	readonly #transactionOwner: object;
	readonly #p: string;
	readonly #workerId: string;
	readonly #worker: boolean;
	readonly #partition: ReturnType<typeof workerPartition>;
	readonly #concurrency: number;
	readonly #leaseMs: number;
	readonly #pollIntervalMs: number;
	readonly #heartbeatThrottleMs: number;
	readonly #defaultStepTimeoutMs: number;
	readonly #missingCodePolicy: "fail" | "wait";
	readonly #maxReclaims: number;
	readonly #ownsDb: boolean;
	readonly #hostTimers: boolean;
	readonly #onWake?: (wake: EngineWakeSchedule) => void | Promise<void>;
	readonly #now: () => number;
	readonly #uuid: () => string;
	readonly #onError?: (error: unknown) => void;
	readonly #terminalParticipants: readonly RunTerminalParticipant[];

	readonly #workflows = new Map<string, Map<number, WorkflowDefinition>>();
	readonly #activities: ActivityMap = Object.create(null);
	readonly #active = new Map<string, ActiveExecution>();
	readonly #claims: Claims;
	readonly #activityChildWaits = new Map<string, Set<string>>();
	readonly #borrowedSlots = new Map<string, BorrowedSlot>();
	readonly #waiters = new Map<string, Set<LocalWaiter>>();
	readonly #signalScope = createAsyncScope<ScopedSignal>();

	#pumpScheduled = false;
	#pumping = false;
	#pumpAgain = false;
	#drivingCount = 0;
	#wakeGeneration = 0;
	#wakeNotifyScheduled = false;
	#wakeNotifyTail: Promise<void> = Promise.resolve();
	#lastNotifiedWake: string | undefined;
	#pumpPromise: Promise<void> | undefined;
	#closePromise: Promise<void> | undefined;
	#sweepTimer: (() => void) | undefined;
	#sweepDueAt: number | undefined;
	#closing = false;
	#closed = false;

	readonly #runHost: ExecutionHost;
	private constructor(db: ObservedSqliteDatabase, prefix: string, options: SqliteEngineOptions) {
		this.#db = db;
		this.#transactionOwner = sqliteDatabaseIdentity(db);
		if (db.persistent === true) this.durableStartIds = true;
		this.#p = prefix;
		this.#workerId = options.workerId ?? `worker:${randomUUID()}`;
		this.#partition = workerPartition(options.workerPartition);
		this.#worker = this.#db.readOnly ? false : (options.worker ?? true);
		for (const key of ["leaseMs", "pollIntervalMs", "concurrency", "heartbeatThrottleMs"] as const) {
			if (options[key] !== undefined && !Number.isFinite(options[key]))
				throw new RangeError(`Engine ${key} must be a finite number`);
		}
		this.#concurrency = Math.max(1, options.concurrency ?? 16);
		this.#leaseMs = Math.max(500, Math.trunc(options.leaseMs ?? 30_000));
		this.#pollIntervalMs = Math.max(10, options.pollIntervalMs ?? 200);
		this.#heartbeatThrottleMs = Math.max(
			0,
			options.heartbeatThrottleMs ?? Math.min(1_000, Math.max(50, Math.floor(this.#leaseMs / 6))),
		);
		this.#defaultStepTimeoutMs = resolveDefaultStepTimeout(options.defaultStepTimeoutMs);
		this.#missingCodePolicy = options.missingCodePolicy ?? "wait";
		this.#maxReclaims =
			options.maxReclaims === undefined
				? 5
				: Number.isFinite(options.maxReclaims)
					? Math.max(0, Math.floor(options.maxReclaims))
					: Number.POSITIVE_INFINITY;
		this.#ownsDb = options.ownsDb ?? false;
		this.#hostTimers = options.hostTimers ?? true;
		if (options.onWake) this.#onWake = options.onWake;
		this.#now = options.now ?? Date.now;
		this.#leases = new SqliteRunLease(db, prefix, this.#workerId, this.#leaseMs);
		this.#schedules = new SqliteScheduleStore(db, prefix, this.#now);
		this.#uuid = options.uuid ?? randomUUID;
		this.#terminalParticipants = options.terminalParticipants ?? [];
		this.#settlement = new SqliteRunSettlement(prefix, this.#terminalParticipants, this.#transactionOwner);
		this.#claims = {
			db,
			prefix,
			workerId: this.#workerId,
			maxReclaims: this.#maxReclaims,
			settlement: this.#settlement,
			justClaimed: new Set(),
		};
		if (options.onError) this.#onError = options.onError;
		this.#runHost = {
			activities: this.#activities,
			activityChildWaits: this.#activityChildWaits,
			beforeStartTx: this.#beforeStartTx.bind(this),
			cancelRunInternal: this.#cancelRunInternal.bind(this),
			isClosing: () => this.#closing,
			db: this.#db,
			defaultStepTimeoutMs: this.#defaultStepTimeoutMs,
			heartbeatThrottleMs: this.#heartbeatThrottleMs,
			maxReclaims: this.#maxReclaims,
			missingCodePolicy: this.#missingCodePolicy,
			now: this.#now,
			prefix: this.#p,
			poke: this.#poke.bind(this),
			releaseLease: this.#releaseLease.bind(this),
			renewLease: this.#renewLease.bind(this),
			reportError: this.#reportError.bind(this),
			requestCancelRun: this.#requestCancelRun.bind(this),
			resolveWorkflow: this.#resolveWorkflow.bind(this),
			settleRun: this.#settleRun.bind(this),
			signalScope: this.#signalScope,
			suspendRun: this.#suspendRun.bind(this),
			transactionOwner: this.#transactionOwner,
			uuid: this.#uuid,
			workerId: this.#workerId,
			workflows: this.#workflows,
			waitForRun: this.waitForRun.bind(this),
		};
	}

	static async open(db: SqliteDatabase, options: SqliteEngineOptions = {}): Promise<SqliteDurableEngine> {
		const prefix = options.prefix ?? "tome_engine_";
		validateSqliteSchemaPrefix(prefix);
		const observed = await openObservedSqliteDatabase(
			db,
			options.readOnly === undefined ? {} : { readOnly: options.readOnly },
		);
		if (observed.readOnly) {
			const hasSchema = await observed.get<{ found: number }>(
				`SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?`,
				`${prefix}schema_version`,
			);
			if (!hasSchema) throw new Error("Engine schema requires a writer upgrade before observation");
			const row = await observed.get<{ version: number }>(
				`SELECT version FROM ${prefix}schema_version WHERE singleton = 1`,
			);
			if (!row || row.version !== engineMigrations(prefix).length)
				throw new Error("Engine schema requires a writer upgrade before observation");
		} else await applySqliteMigrations(observed, engineMigrations(prefix), { table: `${prefix}schema_version` });
		const engine = new SqliteDurableEngine(observed, prefix, options);
		if (
			!observed.readOnly &&
			engine.#terminalParticipants.some((participant) => participant.beforeStart !== undefined)
		) {
			await observed.transaction(async (sql) => {
				const live = await sql.all<RunRow>(
					`SELECT * FROM ${prefix}runs WHERE status NOT IN ('completed', 'failed', 'cancelled')`,
				);
				for (const row of live)
					await engine.#beforeStartTx(sql, row.run_id, row.workflow, row.parent_run_id ?? undefined);
			});
		}
		if (!observed.readOnly && options.reclaimOwnLeasesOnOpen) {
			await engine.recover({ reclaimOwnLeases: true });
		}
		return engine;
	}

	get workerId(): string {
		return this.#workerId;
	}
	#ensureWritable(): void {
		if (this.#db.readOnly) throw new Error("Cannot mutate a read-only engine");
	}

	async #beforeStartTx(
		sql: SqliteExecutor,
		runId: string,
		workflow: string,
		parentRunId?: string,
		restart?: true,
	): Promise<void> {
		for (const participant of this.#terminalParticipants) {
			await participant.beforeStart?.(
				{ runId, workflow, ...(parentRunId === undefined ? {} : { parentRunId }), ...(restart ? { restart } : {}) },
				{ kind: "sqlite", sql, owner: this.#transactionOwner },
			);
		}
	}

	#reportError(error: unknown): void {
		notifyObserver(() => this.#onError?.(error));
	}

	#resolveWorkflow(name: string, version?: number): WorkflowDefinition | undefined {
		return selectWorkflowVersion(this.#workflows.get(name), version);
	}

	register(definitions: {
		readonly workflows: readonly WorkflowDefinition[];
		readonly activities: ActivityMap;
	}): void {
		this.#ensureWritable();
		if (this.#closing || this.#closed) throw new Error("Engine is closed");
		registerWorkflowDefinitions(this.#workflows, definitions.workflows);
		Object.assign(this.#activities, definitions.activities);
		this.#poke();
	}

	async migrateRun(runId: string, options: MigrateRunOptions): Promise<boolean> {
		this.#ensureWritable();
		if (this.#closing || this.#closed) throw new Error("Engine is closed");
		if (!Number.isInteger(options.toVersion) || options.toVersion < 1) {
			throw new Error("Target workflow version must be a positive integer");
		}
		const migrated = await this.#db.transaction(async (tx) => {
			const row = await tx.get<RunRow>(`SELECT * FROM ${this.#p}runs WHERE run_id = ?`, runId);
			if (!row) return false;
			if (row.status !== "queued" && row.status !== "suspended") {
				throw new Error(
					`Cannot migrate run ${runId} in status "${row.status}"; only queued or suspended runs can be migrated`,
				);
			}
			if (row.version === options.toVersion) return false;
			const registered = this.#workflows.get(row.workflow);
			if (registered !== undefined && !registered.has(options.toVersion)) {
				throw new Error(`Target workflow version ${options.toVersion} is not registered for "${row.workflow}"`);
			}
			await applyRunMigration(tx, row, {
				...options,
				prefix: this.#p,
				now: this.#now(),
				targetDefinition: () => this.#resolveWorkflow(row.workflow, options.toVersion),
			});
			return true;
		});
		if (migrated) this.#poke();
		return migrated;
	}

	async canOwnConversation(runId: string, token?: ApplicationTransactionScope): Promise<boolean | undefined> {
		const scope = token && useApplicationTransactionScope(token);
		if (
			scope &&
			(scope.kind !== "sqlite" ||
				sqliteDatabaseIdentity(scope.owner) !== sqliteDatabaseIdentity(this.#transactionOwner))
		)
			return undefined;
		return (
			(await (scope?.sql ?? this.#db).get(
				`SELECT 1 FROM ${this.#p}runs WHERE run_id = ? AND status IN ('queued','running','suspended') AND cancel_requested = 0 AND completion_json IS NULL`,
				runId,
			)) !== undefined
		);
	}

	async startRunForOwner<I extends EngineJsonValue>(ownerRunId: string, options: StartRunOptions<I>) {
		this.#ensureWritable();
		const created = await this.#db.transaction((sql) => this.#admitForOwner(sql, ownerRunId, options));
		if (created) this.#poke();
		return { runId: options.runId, created };
	}

	async #admitForOwner<I extends EngineJsonValue>(
		sql: SqliteExecutor,
		ownerRunId: string,
		options: StartRunOptions<I>,
	): Promise<boolean> {
		const owner = await sql.get<RunRow>(`SELECT * FROM ${this.#p}runs WHERE run_id = ?`, ownerRunId);
		return this.#admitRun(sql, options, owner && !isSettledStatus(owner.status) ? owner : undefined);
	}

	async startRunForOwnerInTransaction<I extends EngineJsonValue>(
		token: ApplicationTransactionScope,
		ownerRunId: string,
		options: StartRunOptions<I>,
	): Promise<boolean> {
		const scope = useApplicationTransactionScope(token);
		if (
			scope.kind !== "sqlite" ||
			sqliteDatabaseIdentity(scope.owner) !== sqliteDatabaseIdentity(this.#transactionOwner)
		)
			return false;
		this.#ensureWritable();
		if (await this.#admitForOwner(scope.sql, ownerRunId, options)) scope.afterCommit(() => this.#poke());
		return true;
	}

	async startRun<I extends EngineJsonValue>(
		options: StartRunOptions<I>,
	): Promise<{ readonly runId: string; readonly created: boolean }> {
		this.#ensureWritable();
		if (this.#closing || this.#closed) throw new Error("Engine is closed");
		const created = await this.#db.transaction((sql) => this.#admitRun(sql, options));
		if (created) this.#poke();
		return { runId: options.runId, created };
	}

	/** Admit a registered workflow together with the owning store's host and document writes. */
	async startRunInTransaction<I extends EngineJsonValue>(
		transaction: { readonly scope: ApplicationTransactionScope },
		options: StartRunOptions<I>,
	): Promise<{ readonly runId: string; readonly created: boolean }> {
		const scope = useApplicationTransactionScope(transaction.scope);
		if (
			scope.kind !== "sqlite" ||
			sqliteDatabaseIdentity(scope.owner) !== sqliteDatabaseIdentity(this.#transactionOwner)
		)
			throw new Error("Workflow admission requires a transaction from the same SQLite database");
		try {
			this.#ensureWritable();
			const created = await this.#admitRun(scope.sql, options);
			scope.assertActive();
			if (created) scope.afterCommit(() => this.#poke());
			return { runId: options.runId, created };
		} catch (error) {
			scope.fail(error);
			throw error;
		}
	}

	async #admitRun<I extends EngineJsonValue>(
		sql: SqliteExecutor,
		options: StartRunOptions<I>,
		owner?: RunRow,
	): Promise<boolean> {
		if (this.#closing || this.#closed) throw new Error("Engine is closed");
		const existing = await sql.get<{ run_id: string }>(
			`SELECT run_id FROM ${this.#p}runs WHERE run_id = ?`,
			options.runId,
		);
		if (existing) return false;
		const def = this.#resolveWorkflow(options.workflow, options.version);
		if (!def) {
			throw new Error(
				options.version === undefined
					? `Unknown workflow: ${options.workflow}`
					: `Unknown workflow: ${options.workflow} v${options.version}`,
			);
		}
		const now = this.#now();
		const cancelling =
			owner &&
			(owner.cancel_requested === 1 ||
				(owner.completion_json !== null && decodeCandidateOutcome(owner.completion_json).status !== "completed"));
		const changes = await sql.runCounted(
			`INSERT OR IGNORE INTO ${this.#p}runs (
				run_id, workflow, version, concurrency_key, status, input_json, trace_json, supervision,
				signal_schemas_json, definition_revision, cancel_requested, created_at, updated_at, parent_run_id, parent_close_policy, cancel_reason
			) VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			options.runId,
			options.workflow,
			def.version ?? 1,
			options.concurrencyKey ?? null,
			JSON.stringify(cloneJsonValue(options.input)),
			options.trace === undefined ? null : JSON.stringify(options.trace),
			drainsOwnedChildren(def.supervision, !owner || owner.supervision === "drain") ? "drain" : null,
			encodeSignalSchemas(def),
			await workflowRevision(def),
			cancelling ? 1 : 0,
			now,
			now,
			owner?.run_id ?? null,
			owner ? "cancel" : null,
			cancelling ? (owner.cancel_reason ?? "Owner run ended") : null,
		);
		if (changes > 0) await this.#beforeStartTx(sql, options.runId, options.workflow, owner?.run_id);
		return changes > 0;
	}

	async sendSignal<T extends EngineJsonValue>(
		options: SendSignalOptions<T>,
	): Promise<"delivered" | "duplicate" | "not_found" | "closed"> {
		this.#ensureWritable();
		if (this.#closing || this.#closed) return "closed";
		const outcome = await this.#db.transaction((tx) =>
			deliverSignal(tx, this.#p, options, this.#now(), this.#workflows),
		);
		if (outcome === "delivered") this.#poke();
		return outcome;
	}

	async getRun<R extends EngineJsonValue = EngineJsonValue>(
		runId: RunId<R>,
	): Promise<{ readonly status: "running" } | RunOutcome<R> | undefined> {
		const row = await this.#db.get<RunRow>(`SELECT * FROM ${this.#p}runs WHERE run_id = ?`, runId);
		if (!row) return undefined;
		const settled = decodeRunOutcome<R>(row);
		if (settled) return settled;
		return { status: "running" };
	}

	async getRunRecord(runId: string): Promise<EngineRunRecord | undefined> {
		const row = await this.#db.get<RunRow>(`SELECT * FROM ${this.#p}runs WHERE run_id = ?`, runId);
		return row ? decodeRunRecord(row) : undefined;
	}

	async listRunRecords(): Promise<readonly EngineRunRecord[]> {
		const rows = await this.#db.all<RunRow>(`SELECT * FROM ${this.#p}runs ORDER BY run_id`);
		return rows.map(decodeRunRecord);
	}

	taskTreeSource(rootRunId: string): SnapshotSource<TaskTree> {
		const db = this.#db;
		const source = db.source(async (sql) => {
			if (this.#closed || this.#closing) throw new Error("Engine is closed");
			return readTaskTree(sql, this.#p, rootRunId);
		});
		return {
			...source,
			position: (context) => {
				if (this.#closed || this.#closing) throw new Error("Engine is closed");
				return db.position(context);
			},
		};
	}

	async getRunHistory(runId: string): Promise<readonly EngineJournalEntry[]> {
		const rows = await this.#db.all<JournalRow>(
			`SELECT * FROM ${this.#p}journal WHERE run_id = ? ORDER BY created_at ASC, step_key ASC`,
			runId,
		);
		return rows.map(decodeJournalEntry);
	}

	async listRuns(
		options: ListRunsOptions = {},
	): Promise<{ readonly items: readonly EngineRunRecord[]; readonly next?: string }> {
		const limit =
			options.limit !== undefined && Number.isFinite(options.limit) ? Math.max(1, Math.floor(options.limit)) : 100;
		const clauses: string[] = [];
		const params: SqliteValue[] = [];
		if (options.status !== undefined) {
			const statuses = Array.isArray(options.status) ? options.status : [options.status];
			if (statuses.length === 0) return { items: [] };
			clauses.push(`status IN (${statuses.map(() => "?").join(", ")})`);
			params.push(...statuses);
		}
		if (options.workflow !== undefined) {
			clauses.push("workflow = ?");
			params.push(options.workflow);
		}
		if (options.concurrencyKey !== undefined) {
			clauses.push("concurrency_key = ?");
			params.push(options.concurrencyKey);
		}
		if (options.parentRunId !== undefined) {
			clauses.push("parent_run_id = ?");
			params.push(options.parentRunId);
		}
		if (options.cursor !== undefined) {
			clauses.push("run_id > ?");
			params.push(options.cursor);
		}
		const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
		const rows = await this.#db.all<RunRow>(
			`SELECT * FROM ${this.#p}runs ${where} ORDER BY run_id ASC ${BOUND_LIMIT}`,
			...params,
			limit + 1,
		);
		const hasMore = rows.length > limit;
		const slice = hasMore ? rows.slice(0, limit) : rows;
		const last = slice.at(-1);
		return {
			items: slice.map(decodeRunRecord),
			...(hasMore && last ? { next: last.run_id } : {}),
		};
	}

	async recover(options?: {
		readonly forceReclaimAll?: boolean;
		readonly reclaimOwnLeases?: boolean;
	}): Promise<number> {
		this.#ensureWritable();
		if (this.#closing || this.#closed) throw new Error("Engine is closed");
		const now = this.#now();
		const reclaimed = await this.#db.transaction(async (tx) => {
			const activeIds = [...new Set([...this.#active.keys(), ...this.#claims.justClaimed])];
			const excludeClause =
				activeIds.length > 0 ? ` AND run_id NOT IN (${activeIds.map(() => "?").join(", ")})` : "";
			if (options?.forceReclaimAll) {
				return reclaimRowsTx(this.#claims, tx, `status = 'running'${excludeClause}`, [...activeIds], now);
			}
			if (options?.reclaimOwnLeases) {
				return reclaimRowsTx(
					this.#claims,
					tx,
					`status = 'running' AND lease_owner = ?${excludeClause}`,
					[this.#workerId, ...activeIds],
					now,
				);
			}
			return reclaimRowsTx(
				this.#claims,
				tx,
				`status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?${excludeClause}`,
				[now, ...activeIds],
				now,
			);
		});
		this.#notifyReclaimFailures(reclaimed);
		this.#poke();
		return reclaimed.count;
	}

	async requeueFailedRun(runId: string, options?: { readonly resetJournal?: boolean }): Promise<boolean> {
		this.#ensureWritable();
		if (this.#closing || this.#closed) throw new Error("Engine is closed");
		const now = this.#now();
		const updated = await this.#db.transaction(async (tx) => {
			const row = await tx.get<RunRow>(`SELECT * FROM ${this.#p}runs WHERE run_id = ?`, runId);
			if (!row || (row.status !== "failed" && row.status !== "cancelled")) return false;
			if (options?.resetJournal) {
				await tx.run(`DELETE FROM ${this.#p}journal WHERE run_id = ?`, runId);
				await tx.run(`DELETE FROM ${this.#p}signal_waits WHERE run_id = ?`, runId);
				await tx.run(`UPDATE ${this.#p}signals SET consumed = 0, consumed_by = NULL WHERE run_id = ?`, runId);
			} else {
				await tx.run(
					`DELETE FROM ${this.#p}journal WHERE run_id = ? AND (status = 'err' OR kind IN ('wait_child', 'wait_any_child'))`,
					runId,
				);
				await tx.run(
					`DELETE FROM ${this.#p}signal_waits WHERE run_id = ? AND step_key NOT IN (SELECT step_key FROM ${this.#p}journal WHERE run_id = ?)`,
					runId,
					runId,
				);
			}
			await tx.run(`DELETE FROM ${this.#p}step_attempts WHERE run_id = ?`, runId);
			await tx.run(
				`UPDATE ${this.#p}runs
				 SET status = 'queued', output_json = NULL, error_json = NULL, completion_json = NULL,
				     reclaim_count = 0, concurrency_acquired = 0,
				     cancel_requested = 0, cancel_reason = NULL,
				     lease_owner = NULL, lease_expires_at = NULL,
				     wake_at = NULL, waiting_signals_json = NULL,
				     settled_at = NULL, updated_at = ?
				 WHERE run_id = ?`,
				now,
				runId,
			);
			await this.#beforeStartTx(tx, runId, row.workflow, row.parent_run_id ?? undefined, true);
			return true;
		});
		if (updated) this.#poke();
		return updated;
	}

	async purgeSettledRuns(options: PurgeRunsOptions = {}): Promise<number> {
		this.#ensureWritable();
		if (this.#closing || this.#closed) throw new Error("Engine is closed");
		const statuses = options.statuses ?? ["completed", "failed", "cancelled"];
		if (statuses.length === 0) return 0;
		const cutoff = options.olderThanMs === undefined ? undefined : this.#now() - options.olderThanMs;
		return this.#db.transaction(async (tx) => {
			const params: SqliteValue[] = [...statuses];
			let sql = `WITH RECURSIVE live_ancestors(run_id) AS (
			   SELECT parent_run_id FROM ${this.#p}runs
				   WHERE status IN ('queued', 'running', 'suspended', 'completing') AND parent_run_id IS NOT NULL
			   UNION SELECT p.parent_run_id FROM ${this.#p}runs p
			   JOIN live_ancestors a ON p.run_id = a.run_id WHERE p.parent_run_id IS NOT NULL
			 ) SELECT r.run_id FROM ${this.#p}runs r
			 WHERE r.status IN (${statuses.map(() => "?").join(", ")})
			   AND NOT EXISTS (SELECT 1 FROM live_ancestors a WHERE a.run_id = r.run_id)
			   AND NOT EXISTS (SELECT 1 FROM ${this.#p}waiters w WHERE w.target_run_id = r.run_id)
			   AND (r.parent_run_id IS NULL OR NOT EXISTS (
			     SELECT 1 FROM ${this.#p}runs p
			     WHERE p.run_id = r.parent_run_id
				       AND p.status IN ('queued', 'running', 'suspended', 'completing')
			   ))`;
			if (cutoff !== undefined) {
				sql += " AND r.settled_at IS NOT NULL AND r.settled_at <= ?";
				params.push(cutoff);
			}
			const rows = await tx.all<{ run_id: string }>(sql, ...params);
			for (const { run_id } of rows) {
				await tx.run(`DELETE FROM ${this.#p}journal WHERE run_id = ?`, run_id);
				await tx.run(`DELETE FROM ${this.#p}signals WHERE run_id = ?`, run_id);
				await tx.run(`DELETE FROM ${this.#p}signal_waits WHERE run_id = ?`, run_id);
				await tx.run(`DELETE FROM ${this.#p}waiters WHERE target_run_id = ? OR waiter_run_id = ?`, run_id, run_id);
				await tx.run(`DELETE FROM ${this.#p}step_attempts WHERE run_id = ?`, run_id);
				await tx.run(`DELETE FROM ${this.#p}runs WHERE run_id = ?`, run_id);
			}
			return rows.length;
		});
	}

	async waitForRun<R extends EngineJsonValue = EngineJsonValue>(
		runId: RunId<R>,
		signal?: AbortSignal,
	): Promise<RunOutcome<R>> {
		if (signal?.aborted) throw signal.reason ?? new Error("Aborted");
		const initialQuery = this.#db.get<RunRow>(`SELECT * FROM ${this.#p}runs WHERE run_id = ?`, runId);
		const existing = await (signal ? raceWithAbort(initialQuery, signal) : initialQuery);
		if (signal?.aborted) throw signal.reason ?? new Error("Aborted");
		if (!existing) throw new Error(`Unknown run: ${runId}`);
		const settled = decodeRunOutcome<R>(existing);
		if (settled) return settled;
		if (this.#closing || this.#closed) throw new Error("Engine is closed");

		return new Promise<RunOutcome<R>>((resolve, reject) => {
			let set = this.#waiters.get(runId);
			if (!set) {
				set = new Set();
				this.#waiters.set(runId, set);
			}
			let settledWaiter = false;
			const cleanup = () => {
				set?.delete(waiter);
				if (set && set.size === 0) this.#waiters.delete(runId);
				signal?.removeEventListener("abort", onAbort);
			};
			const onAbort = () => {
				if (settledWaiter) return;
				settledWaiter = true;
				cleanup();
				reject(signal?.reason ?? new Error("Aborted"));
			};
			const waiter: LocalWaiter = {
				resolve(outcome) {
					if (settledWaiter) return;
					settledWaiter = true;
					cleanup();
					resolve(cloneJsonValue(outcome) as RunOutcome<R>);
				},
				reject(error) {
					if (settledWaiter) return;
					settledWaiter = true;
					cleanup();
					reject(error);
				},
			};
			set.add(waiter);
			signal?.addEventListener("abort", onAbort, { once: true });
			this.#ensureSweepTimer();
			void this.#db
				.get<RunRow>(`SELECT * FROM ${this.#p}runs WHERE run_id = ?`, runId)
				.then((recheck) => {
					if (settledWaiter) return;
					if (!recheck) {
						waiter.reject(new Error(`Unknown run: ${runId}`));
						return;
					}
					const done = decodeRunOutcome(recheck);
					if (done && set?.has(waiter)) waiter.resolve(done);
				})
				.catch((error) => {
					if (!settledWaiter) this.#reportError(error);
				});
		});
	}

	async #requestCancelRun(
		runId: string,
		reason?: string,
		expectedLease?: { readonly runId: string; readonly owner: string; readonly epoch: number },
	): Promise<CancelRequestResult> {
		const now = this.#now();
		const res = await this.#db.transaction(async (tx) => {
			if (expectedLease !== undefined) {
				const lease = await tx.get<{ ok: number }>(
					`SELECT 1 AS ok FROM ${this.#p}runs
					 WHERE run_id = ? AND status = 'running' AND lease_owner = ? AND lease_epoch = ?`,
					expectedLease.runId,
					expectedLease.owner,
					expectedLease.epoch,
				);
				if (!lease) throw new LeaseLostError(expectedLease.runId);
			}
			const row = await tx.get<RunRow>(`SELECT * FROM ${this.#p}runs WHERE run_id = ?`, runId);
			if (!row) {
				return {
					status: "not_found" as const,
					settledImmediately: [],
					needsExecution: [],
				};
			}
			if (isSettledStatus(row.status)) {
				return {
					status: "settled" as const,
					settledImmediately: [],
					needsExecution: [],
				};
			}
			const cascaded = await this.#settlement.cancelTree(tx, runId, reason ?? `Run ${runId} cancelled`, now, true);
			return {
				status: "cancelled" as const,
				settledImmediately: cascaded.settledImmediately,
				needsExecution: cascaded.needsExecution,
			};
		});
		if (res.status !== "cancelled") return res;

		this.#applyCancellations(res, reason);
		this.#poke();
		return res;
	}

	async cancelRun(runId: string, reason?: string): Promise<"cancelled" | "settled" | "not_found"> {
		this.#ensureWritable();
		if (this.#closing || this.#closed) throw new Error("Engine is closed");
		return this.#cancelRunInternal(runId, reason);
	}

	async #cancelRunInternal(
		runId: string,
		reason?: string,
		expectedLease?: { readonly runId: string; readonly owner: string; readonly epoch: number },
	): Promise<"cancelled" | "settled" | "not_found"> {
		const res = await this.#requestCancelRun(runId, reason, expectedLease);
		if (res.status !== "cancelled") return res.status;

		if (res.needsExecution.length && this.#worker && (this.#hostTimers || this.#drivingCount > 0)) {
			const claimable = this.#forWorker(
				claimableWorkflows(this.#workflows, this.#missingCodePolicy),
				this.#partition,
			);
			const local = await this.#db.all<{ run_id: string }>(
				`SELECT r.run_id FROM ${this.#p}runs r
				 WHERE r.run_id IN (SELECT value FROM json_each(?)) AND ${claimable.sql}`,
				JSON.stringify(res.needsExecution),
				...claimable.params,
			);
			await Promise.allSettled(local.map((row) => this.waitForRun(row.run_id)));
		}
		return "cancelled";
	}

	close(): Promise<void> {
		if (this.#closePromise) return this.#closePromise;
		this.#closePromise = this.#closeInternal();
		return this.#closePromise;
	}

	async #closeInternal(): Promise<void> {
		if (this.#closed) return;
		this.#closing = true;
		this.#wakeGeneration++;
		if (this.#sweepTimer !== undefined) {
			this.#sweepTimer();
			this.#sweepTimer = undefined;
			this.#sweepDueAt = undefined;
		}
		for (const live of this.#active.values()) {
			live.shutdownAborted = true;
			const shutdownErr = new EngineShutdownError();
			if (!live.infraController.signal.aborted) {
				live.infraController.abort(shutdownErr);
			}
			if (!live.controller.signal.aborted) {
				live.controller.abort(shutdownErr);
			}
		}
		if (this.#pumpPromise) {
			await this.#pumpPromise;
		}
		for (const live of this.#active.values()) {
			live.shutdownAborted = true;
			const shutdownErr = new EngineShutdownError();
			if (!live.infraController.signal.aborted) {
				live.infraController.abort(shutdownErr);
			}
			if (!live.controller.signal.aborted) {
				live.controller.abort(shutdownErr);
			}
		}
		await Promise.allSettled([...this.#active.values()].map((a) => a.done));
		await this.#wakeNotifyTail;

		try {
			if (!this.#db.readOnly)
				await this.#db.run(
					`UPDATE ${this.#p}runs
				 SET status = 'queued', lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
				 WHERE status = 'running' AND lease_owner = ?`,
					this.#now(),
					this.#workerId,
				);
		} catch (error) {
			if (!isDatabaseClosedError(error)) this.#reportError(error);
		}

		for (const set of this.#waiters.values()) {
			for (const waiter of [...set]) {
				waiter.reject(new Error("Engine closed"));
			}
		}
		this.#waiters.clear();
		this.#closed = true;
		if (this.#ownsDb) {
			await this.#db.close();
		}
	}

	async createSchedule<I extends EngineJsonValue>(options: CreateScheduleOptions<I>): Promise<ScheduleRecord> {
		this.#ensureWritable();
		if (this.#closing || this.#closed) throw new Error("Engine is closed");
		const result = await this.#schedules.create(options);
		if (result.created && !result.record.paused) this.#poke();
		return result.record;
	}

	async getSchedule(scheduleId: string): Promise<ScheduleRecord | undefined> {
		return this.#schedules.get(scheduleId);
	}

	async listSchedules(options?: ListSchedulesOptions): Promise<readonly ScheduleRecord[]> {
		return this.#schedules.list(options);
	}

	async updateSchedule<I extends EngineJsonValue>(
		scheduleId: string,
		patch: UpdateScheduleOptions<I>,
	): Promise<ScheduleRecord | undefined> {
		this.#ensureWritable();
		if (this.#closing || this.#closed) throw new Error("Engine is closed");
		const updated = await this.#schedules.update(scheduleId, patch);
		if (updated && !updated.paused) this.#poke();
		return updated;
	}

	async pauseSchedule(scheduleId: string): Promise<boolean> {
		this.#ensureWritable();
		if (this.#closing || this.#closed) throw new Error("Engine is closed");
		return this.#schedules.pause(scheduleId);
	}

	async resumeSchedule(scheduleId: string): Promise<boolean> {
		this.#ensureWritable();
		if (this.#closing || this.#closed) throw new Error("Engine is closed");
		const resumed = await this.#schedules.resume(scheduleId);
		if (resumed) this.#poke();
		return resumed;
	}

	async deleteSchedule(scheduleId: string): Promise<boolean> {
		this.#ensureWritable();
		if (this.#closing || this.#closed) throw new Error("Engine is closed");
		return this.#schedules.delete(scheduleId);
	}

	async triggerSchedule(scheduleId: string): Promise<ScheduleTriggerResult> {
		this.#ensureWritable();
		if (this.#closing || this.#closed) throw new Error("Engine is closed");
		const now = this.#now();
		const cancelSideEffects: CancellationEffects = { settledImmediately: [], needsExecution: [] };

		const result = await this.#db.transaction(async (tx): Promise<ScheduleTriggerResult> => {
			const row = await tx.get<ScheduleRow>(`SELECT * FROM ${this.#p}schedules WHERE schedule_id = ?`, scheduleId);
			if (!row) throw new Error(`Unknown schedule: ${scheduleId}`);
			if (row.max_runs !== null && row.run_count >= row.max_runs) {
				await tx.run(
					`UPDATE ${this.#p}schedules SET paused = 1, next_run_at = NULL, updated_at = ? WHERE schedule_id = ?`,
					now,
					scheduleId,
				);
				return { scheduleId, scheduledFor: now, action: "completed_cap" };
			}
			const record = decodeScheduleRecord(row);
			if (record.lastRunId !== undefined && record.overlap !== "allow") {
				const prev = await tx.get<{ status: string }>(
					`SELECT status FROM ${this.#p}runs WHERE run_id = ?`,
					record.lastRunId,
				);
				if (prev && !isSettledStatus(prev.status)) {
					if (record.overlap === "skip") {
						return { scheduleId, scheduledFor: now, action: "skipped_overlap" };
					}
					const cascaded = await this.#settlement.cancelTree(
						tx,
						record.lastRunId,
						`Superseded by schedule ${scheduleId}`,
						now,
						true,
					);
					cancelSideEffects.settledImmediately.push(...cascaded.settledImmediately);
					cancelSideEffects.needsExecution.push(...cascaded.needsExecution);
				}
			}
			const runId = `sched:${scheduleId}:manual:${now}:${this.#uuid()}`;
			await this.#admitRun(tx, {
				runId,
				workflow: record.workflow,
				...(record.version === undefined ? {} : { version: record.version }),
				...(record.concurrencyKey === undefined ? {} : { concurrencyKey: record.concurrencyKey }),
				input: record.input,
			});
			const nextCount = record.runCount + 1;
			const reachedCap = record.maxRuns !== undefined && nextCount >= record.maxRuns;
			await tx.run(
				`UPDATE ${this.#p}schedules
				 SET last_run_at = ?, last_run_id = ?, run_count = ?, paused = ?, next_run_at = ?, updated_at = ?
				 WHERE schedule_id = ?`,
				now,
				runId,
				nextCount,
				reachedCap ? 1 : row.paused,
				reachedCap ? null : row.next_run_at,
				now,
				scheduleId,
			);
			return { scheduleId, scheduledFor: now, action: "started", runId };
		});

		this.#applyCancellations(cancelSideEffects, `Superseded by schedule ${scheduleId}`);
		if (result.action === "started") this.#poke();
		return result;
	}

	async #fireDueSchedules(): Promise<boolean> {
		if (!this.#worker || this.#closing || this.#closed || this.#workflows.size === 0) return false;
		const now = this.#now();
		const cancelSideEffects: CancellationEffects = { settledImmediately: [], needsExecution: [] };

		const startedAny = await this.#db.transaction(async (tx) => {
			const dueRows = await tx.all<ScheduleRow>(
				`SELECT * FROM ${this.#p}schedules
				 WHERE paused = 0 AND next_run_at IS NOT NULL AND next_run_at <= ?
				 ORDER BY next_run_at ASC, schedule_id ASC`,
				now,
			);
			if (dueRows.length === 0) return false;
			let started = false;
			for (const row of dueRows) {
				const record = decodeScheduleRecord(row);
				if (!this.#resolveWorkflow(record.workflow, record.version)) continue;
				const scheduledFor = record.nextRunAt;
				if (scheduledFor === undefined) throw new Error("Due schedule has no next run time");
				if (record.maxRuns !== undefined && record.runCount >= record.maxRuns) {
					await tx.run(
						`UPDATE ${this.#p}schedules SET paused = 1, next_run_at = NULL, updated_at = ? WHERE schedule_id = ?`,
						now,
						record.scheduleId,
					);
					continue;
				}
				const following = nextScheduleRun(record.spec, Math.max(now, scheduledFor));
				if (record.misfire === "skip" && nextScheduleRun(record.spec, scheduledFor) <= now) {
					await tx.run(
						`UPDATE ${this.#p}schedules SET next_run_at = ?, updated_at = ? WHERE schedule_id = ?`,
						following,
						now,
						record.scheduleId,
					);
					continue;
				}
				if (record.lastRunId !== undefined && record.overlap !== "allow") {
					const prev = await tx.get<{ status: string }>(
						`SELECT status FROM ${this.#p}runs WHERE run_id = ?`,
						record.lastRunId,
					);
					if (prev && !isSettledStatus(prev.status)) {
						if (record.overlap === "skip") {
							await tx.run(
								`UPDATE ${this.#p}schedules SET next_run_at = ?, updated_at = ? WHERE schedule_id = ?`,
								following,
								now,
								record.scheduleId,
							);
							continue;
						}
						const cascaded = await this.#settlement.cancelTree(
							tx,
							record.lastRunId,
							`Superseded by schedule ${record.scheduleId}`,
							now,
							true,
						);
						cancelSideEffects.settledImmediately.push(...cascaded.settledImmediately);
						cancelSideEffects.needsExecution.push(...cascaded.needsExecution);
					}
				}
				const runId = `sched:${record.scheduleId}:${scheduledFor}`;
				const created = await this.#admitRun(tx, {
					runId,
					workflow: record.workflow,
					...(record.version === undefined ? {} : { version: record.version }),
					...(record.concurrencyKey === undefined ? {} : { concurrencyKey: record.concurrencyKey }),
					input: record.input,
				});
				const nextCount = record.runCount + (created ? 1 : 0);
				const reachedCap = record.maxRuns !== undefined && nextCount >= record.maxRuns;
				await tx.run(
					`UPDATE ${this.#p}schedules
					 SET last_run_at = ?, last_run_id = ?, run_count = ?, paused = ?, next_run_at = ?, updated_at = ?
					 WHERE schedule_id = ?`,
					scheduledFor,
					runId,
					nextCount,
					reachedCap ? 1 : 0,
					reachedCap ? null : following,
					now,
					record.scheduleId,
				);
				if (created) started = true;
			}
			return started;
		});

		this.#applyCancellations(cancelSideEffects, `Superseded by schedule`);
		return startedAny;
	}

	#eligibleRuns(partition: ReturnType<typeof workerPartition> | null = this.#partition) {
		const claimable = claimableWorkflows(this.#workflows, this.#missingCodePolicy);
		const suspended = claimableSuspensions(this.#workflows, this.#activities, claimable);
		const sql = `((r.status = 'queued' AND ${claimable.sql}) OR (${suspended.sql}))`;
		const params = [...claimable.params, ...suspended.params];
		return this.#forWorker({ sql, params }, partition);
	}

	#forWorker(
		{ sql, params }: ReturnType<typeof claimableWorkflows>,
		partition: ReturnType<typeof workerPartition> | null,
	) {
		return partition
			? { sql: `${sql} AND ${partition.column} IS ?`, params: [...params, partition.value] }
			: { sql, params };
	}

	/** Discover active and ready partitions, including due timers, without loading run payloads. */
	async listRunnablePartitions(): Promise<number[]> {
		if (!this.#partition) throw new Error("Configure workerPartition to discover partitions");
		const eligible = this.#eligibleRuns(null);
		const rows = await this.#db.all<{ id: number | null }>(
			`SELECT DISTINCT ${this.#partition.column} AS id FROM ${this.#p}runs r
			 WHERE r.status='running' OR (r.status='suspended' AND r.wake_at <= ?) OR (${eligible.sql})`,
			this.#now(),
			...eligible.params,
		);
		return rows.flatMap((row) => (row.id === null ? [] : [row.id]));
	}

	async nextWake(): Promise<EngineWakeSchedule> {
		if (this.#closing || this.#closed) return { active: false };
		const now = this.#now();
		let row:
			| {
					readonly active: number;
					readonly runnable: number;
					readonly next_wake_at: number | null;
					readonly next_lease_at: number | null;
					readonly next_schedule_at: number | null;
			  }
			| undefined;
		if (this.#worker) {
			const eligible = this.#eligibleRuns();
			const scheduling = workerCapacitySql({
				prefix: this.#p,
				workerId: this.#workerId,
				active: this.#active,
				borrowedSlots: this.#borrowedSlots,
				childWaits: this.#activityChildWaits,
			});
			row = await this.#db.get<{
				readonly active: number;
				readonly runnable: number;
				readonly next_wake_at: number | null;
				readonly next_lease_at: number | null;
				readonly next_schedule_at: number | null;
			}>(
				`${scheduling.cte}
				 SELECT
				   EXISTS (SELECT 1 FROM ${this.#p}runs WHERE status IN ('queued', 'running', 'completing')) AS active,
				   (
				     EXISTS (
				       SELECT 1 FROM ${this.#p}runs r
				       WHERE ${eligible.sql}
				         AND (${scheduling.keyAvailableSql})
				         AND (${scheduling.childAvailableSql})
				     )
				     OR EXISTS (
				       SELECT 1 FROM ${this.#p}runs p
				       WHERE p.status = 'completing'
				         AND NOT EXISTS (
				           SELECT 1 FROM ${this.#p}runs c
				           WHERE c.parent_run_id = p.run_id
				             AND c.parent_close_policy = 'cancel'
				             AND c.status NOT IN ('completed', 'failed', 'cancelled')
				         )
				     )
				   ) AS runnable,
				   (SELECT MIN(wake_at) FROM ${this.#p}runs WHERE status = 'suspended' AND wake_at IS NOT NULL) AS next_wake_at,
				   (SELECT MIN(lease_expires_at) FROM ${this.#p}runs WHERE status = 'running' AND lease_expires_at IS NOT NULL) AS next_lease_at,
				   (SELECT MIN(next_run_at) FROM ${this.#p}schedules WHERE paused = 0 AND next_run_at IS NOT NULL) AS next_schedule_at`,
				...scheduling.params,
				...eligible.params,
			);
		} else {
			row = await this.#db.get<{
				readonly active: number;
				readonly runnable: number;
				readonly next_wake_at: number | null;
				readonly next_lease_at: number | null;
				readonly next_schedule_at: number | null;
			}>(
				`SELECT
				   EXISTS (SELECT 1 FROM ${this.#p}runs WHERE status IN ('queued', 'running', 'completing')) AS active,
				   0 AS runnable,
				   (SELECT MIN(wake_at) FROM ${this.#p}runs WHERE status = 'suspended' AND wake_at IS NOT NULL) AS next_wake_at,
				   (SELECT MIN(lease_expires_at) FROM ${this.#p}runs WHERE status = 'running' AND lease_expires_at IS NOT NULL) AS next_lease_at,
				   (SELECT MIN(next_run_at) FROM ${this.#p}schedules WHERE paused = 0 AND next_run_at IS NOT NULL) AS next_schedule_at`,
			);
		}
		let at: number | undefined;
		if (row?.runnable === 1) at = now;
		if (row?.next_wake_at !== null && row?.next_wake_at !== undefined) {
			at = at === undefined ? row.next_wake_at : Math.min(at, row.next_wake_at);
		}
		if (row?.next_lease_at !== null && row?.next_lease_at !== undefined) {
			at = at === undefined ? row.next_lease_at : Math.min(at, row.next_lease_at);
		}
		if (row?.next_schedule_at !== null && row?.next_schedule_at !== undefined) {
			at = at === undefined ? row.next_schedule_at : Math.min(at, row.next_schedule_at);
		}
		return {
			active: row?.active === 1 || this.#active.size > 0,
			...(at === undefined ? {} : { at }),
		};
	}

	#enqueueWakeNotification(force = false): Promise<EngineWakeSchedule | undefined> {
		if (!this.#onWake) return Promise.resolve(undefined);
		const onWake = this.#onWake;
		const generation = ++this.#wakeGeneration;
		const task = this.#wakeNotifyTail.then(async (): Promise<EngineWakeSchedule | undefined> => {
			if (this.#closing || this.#closed) return undefined;
			if (!force && (this.#drivingCount > 0 || generation !== this.#wakeGeneration)) return undefined;
			const wake = await this.nextWake();
			if (this.#closing || this.#closed) return wake;
			if (!force && (this.#drivingCount > 0 || generation !== this.#wakeGeneration)) return wake;
			const key = `${wake.active ? 1 : 0}:${wake.at ?? ""}`;
			if (!force && key === this.#lastNotifiedWake) return wake;
			try {
				await onWake(wake);
				this.#lastNotifiedWake = key;
			} catch (error) {
				this.#lastNotifiedWake = undefined;
				if (force) throw error;
				this.#reportError(error);
			}
			return wake;
		});
		this.#wakeNotifyTail = task.then(
			() => undefined,
			() => undefined,
		);
		return task;
	}

	#scheduleWakeNotification(): void {
		if (!this.#onWake || this.#closing || this.#closed || this.#wakeNotifyScheduled) return;
		this.#wakeNotifyScheduled = true;
		this.#signalScope.exit(() => {
			queueMicrotask(() => {
				this.#wakeNotifyScheduled = false;
				if (this.#closing || this.#closed || this.#drivingCount > 0) return;
				void this.#enqueueWakeNotification(false);
			});
		});
	}

	async drive(options?: { readonly signal?: AbortSignal }): Promise<EngineWakeSchedule> {
		this.#ensureWritable();
		if (this.#closing || this.#closed) throw new Error("Engine is closed");
		options?.signal?.throwIfAborted();
		this.#drivingCount++;
		this.#wakeGeneration++;
		this.#lastNotifiedWake = undefined;
		let drivingReleased = false;
		let notifiedWake = false;
		try {
			while (!this.#closing && !this.#closed) {
				options?.signal?.throwIfAborted();
				if (this.#pumping && this.#pumpPromise) {
					await (options?.signal ? raceWithAbort(this.#pumpPromise, options.signal) : this.#pumpPromise);
				}
				await (options?.signal ? raceWithAbort(this.#pump(), options.signal) : this.#pump());
				if (this.#active.size > 0) {
					const activeDone = Promise.allSettled([...this.#active.values()].map((entry) => entry.done));
					await (options?.signal ? raceWithAbort(activeDone, options.signal) : activeDone);
					continue;
				}
				if (this.#pumping || this.#pumpAgain || this.#pumpScheduled) {
					if (this.#pumpScheduled && !this.#pumping) {
						await Promise.resolve();
					}
					continue;
				}
				break;
			}
			this.#drivingCount--;
			drivingReleased = true;
			if (this.#closing || this.#closed) return { active: false };
			if (this.#onWake) {
				const wake = await this.#enqueueWakeNotification(true);
				notifiedWake = true;
				if (this.#closing || this.#closed) return wake ?? { active: false };
				return wake ?? (await this.nextWake());
			}
			return await this.nextWake();
		} finally {
			if (!drivingReleased) {
				this.#drivingCount--;
			}
			if (
				this.#drivingCount === 0 &&
				!notifiedWake &&
				!this.#hostTimers &&
				this.#onWake &&
				!this.#closing &&
				!this.#closed
			) {
				this.#scheduleWakeNotification();
			}
		}
	}

	#poke(): void {
		if (this.#closing || this.#closed) return;
		if (!this.#hostTimers && this.#drivingCount === 0) {
			if (this.#onWake) this.#scheduleWakeNotification();
			return;
		}
		if (this.#pumping) {
			this.#pumpAgain = true;
			return;
		}
		if (this.#pumpScheduled) return;
		this.#pumpScheduled = true;
		this.#signalScope.exit(() => {
			queueMicrotask(() => {
				this.#pumpScheduled = false;
				if (this.#closing || this.#closed) return;
				if (!this.#hostTimers && this.#drivingCount === 0) {
					if (this.#onWake) this.#scheduleWakeNotification();
					return;
				}
				void this.#pump();
			});
		});
	}

	#ensureSweepTimer(delayMs?: number): void {
		if (this.#closing || this.#closed || !this.#hostTimers) return;
		const delay = Math.max(5, Math.min(2_147_483_647, this.#pollIntervalMs, delayMs ?? this.#pollIntervalMs));
		const dueAt = Date.now() + delay;
		if (this.#sweepTimer !== undefined && this.#sweepDueAt !== undefined && this.#sweepDueAt <= dueAt) {
			return;
		}
		if (this.#sweepTimer !== undefined) {
			this.#sweepTimer();
		}
		this.#sweepDueAt = dueAt;
		this.#signalScope.exit(() => {
			this.#sweepTimer = scheduleDeadline(dueAt, () => {
				this.#sweepTimer = undefined;
				this.#sweepDueAt = undefined;
				this.#poke();
			});
		});
	}

	async #pump(): Promise<void> {
		if (this.#closing || this.#closed || this.#pumping) return;
		this.#pumping = true;
		const run = (async () => {
			try {
				do {
					this.#pumpAgain = false;
					await this.#notifyExternalWaiters();
					if (!this.#closing && this.#worker && this.#workflows.size > 0) {
						await this.#fireDueSchedules();
					}
					while (!this.#closing && this.#worker && this.#workflows.size > 0) {
						const borrow = this.#active.size - this.#borrowedSlots.size >= this.#concurrency;
						const claimed = await this.#claimNextRun(borrow);
						if (!claimed) break;
						try {
							if (this.#closing) {
								await this.#releaseLease(claimed.run_id, claimed.lease_epoch, true);
								break;
							}
							if (borrow && claimed.borrowed_from !== null && this.#active.has(claimed.borrowed_from)) {
								this.#borrowedSlots.set(claimed.run_id, {
									parentRunId: claimed.borrowed_from,
									owned: claimed.parent_run_id === claimed.borrowed_from,
								});
							}
							this.#launchRun(claimed);
						} finally {
							this.#claims.justClaimed.delete(claimed.run_id);
						}
					}
					if (!this.#closing) {
						if (this.#worker) await this.#drainCompletingRuns();
						await this.#scheduleNextSweep();
					}
				} while (this.#pumpAgain && !this.#closing);
			} catch (error) {
				if (!this.#closing && !this.#closed) {
					if (!isDatabaseClosedError(error)) this.#reportError(error);
					this.#ensureSweepTimer();
				}
			} finally {
				this.#pumping = false;
				this.#pumpPromise = undefined;
			}
		})();
		this.#pumpPromise = run;
		await run;
	}

	async #notifyExternalWaiters(): Promise<void> {
		if (this.#waiters.size === 0) return;
		const ids = [...this.#waiters.keys()];
		for (const runId of ids) {
			const row = await this.#db.get<RunRow>(`SELECT * FROM ${this.#p}runs WHERE run_id = ?`, runId);
			if (!row) {
				const set = this.#waiters.get(runId);
				if (set) {
					const err = new Error(`Unknown run: ${runId}`);
					for (const waiter of [...set]) waiter.reject(err);
				}
				continue;
			}
			const outcome = decodeRunOutcome(row);
			if (outcome) this.#notifySettled(runId, outcome);
		}
	}

	#notifySettled(runId: string, outcome: RunOutcome): void {
		const set = this.#waiters.get(runId);
		if (!set) return;
		for (const waiter of [...set]) {
			waiter.resolve(outcome);
		}
	}

	async #scheduleNextSweep(): Promise<void> {
		if (this.#closing || this.#closed) return;
		if (!this.#worker) {
			if (this.#waiters.size > 0) this.#ensureSweepTimer();
			return;
		}
		if (this.#workflows.size === 0 && this.#waiters.size === 0) return;
		if (this.#onWake && this.#drivingCount === 0) {
			await this.#enqueueWakeNotification(false);
		}
		if (!this.#hostTimers) return;
		const now = this.#now();
		const nextWake = await this.#db.get<{ next_at: number | null }>(
			`SELECT MIN(wake_at) AS next_at FROM ${this.#p}runs WHERE status = 'suspended' AND wake_at IS NOT NULL`,
		);
		const nextLease = await this.#db.get<{ next_at: number | null }>(
			`SELECT MIN(lease_expires_at) AS next_at FROM ${this.#p}runs WHERE status = 'running' AND lease_expires_at IS NOT NULL`,
		);
		const nextSchedule = await this.#db.get<{ next_at: number | null }>(
			`SELECT MIN(next_run_at) AS next_at FROM ${this.#p}schedules WHERE paused = 0 AND next_run_at IS NOT NULL`,
		);
		let soonest: number | undefined;
		if (nextWake?.next_at !== null && nextWake?.next_at !== undefined) {
			soonest = Math.max(0, nextWake.next_at - now);
		}
		if (nextLease?.next_at !== null && nextLease?.next_at !== undefined) {
			const delta = Math.max(0, nextLease.next_at - now);
			soonest = soonest === undefined ? delta : Math.min(soonest, delta);
		}
		if (nextSchedule?.next_at !== null && nextSchedule?.next_at !== undefined) {
			const delta = Math.max(0, nextSchedule.next_at - now);
			soonest = soonest === undefined ? delta : Math.min(soonest, delta);
		}
		this.#ensureSweepTimer(soonest);
	}

	async #claimNextRun(borrowOnly = false): Promise<ClaimedRun | undefined> {
		if (this.#workflows.size === 0) return undefined;
		const now = this.#now();
		const leaseExpiresAt = now + this.#leaseMs;
		const eligible = this.#eligibleRuns();
		const activeIds = [...this.#active.keys()];
		const scheduling = workerCapacitySql({
			prefix: this.#p,
			workerId: this.#workerId,
			active: this.#active,
			borrowedSlots: this.#borrowedSlots,
			childWaits: this.#activityChildWaits,
		});
		const claimed = await claimNextRun(this.#claims, {
			now,
			leaseExpiresAt,
			eligible,
			activeIds,
			scheduling,
			borrowOnly,
		});
		if (!claimed) return;
		this.#notifyReclaimFailures(claimed.reclaimed);
		return claimed.run;
	}

	#notifyReclaimFailures(reclaimed: {
		readonly failedRuns: readonly { readonly runId: string; readonly outcome: RunOutcome }[];
		readonly settledChildren: readonly { readonly runId: string; readonly reason: string }[];
		readonly abortLocal: readonly string[];
	}): void {
		for (const item of reclaimed.settledChildren) {
			this.#notifySettled(item.runId, { status: "cancelled", reason: item.reason });
		}
		for (const runId of reclaimed.abortLocal) {
			const live = this.#active.get(runId);
			if (live && !live.controller.signal.aborted) {
				live.controller.abort(new Error("Parent run failed"));
			}
		}
		for (const item of reclaimed.failedRuns) {
			this.#notifySettled(item.runId, item.outcome);
		}
	}

	#launchRun(row: RunRow): void {
		const controller = new AbortController();
		if (row.cancel_requested === 1) {
			controller.abort(new Error(row.cancel_reason ?? `Run ${row.run_id} cancelled`));
		}
		const exec: ActiveExecution = {
			runId: row.run_id,
			leaseEpoch: row.lease_epoch,
			controller,
			infraController: new AbortController(),
			shutdownAborted: false,
			leaseLost: false,
			done: Promise.resolve(),
		};
		const heartbeatIntervalMs = Math.min(2_147_483_647, Math.max(50, Math.floor(this.#leaseMs / 3)));
		const heartbeatTimer = this.#signalScope.exit(() =>
			setInterval(() => {
				if (this.#closing || exec.leaseLost) return;
				void this.#renewLease(row.run_id, exec);
			}, heartbeatIntervalMs),
		);
		const done = executeRun(this.#runHost, row, exec)
			.catch((error) => {
				if (!this.#closing && !this.#closed) {
					this.#reportError(error);
				}
			})
			.finally(() => {
				clearInterval(heartbeatTimer);
				if (this.#active.get(row.run_id) === exec) {
					this.#active.delete(row.run_id);
					this.#activityChildWaits.delete(row.run_id);
					this.#borrowedSlots.delete(row.run_id);
					for (const [childId, slot] of this.#borrowedSlots) {
						if (slot.parentRunId === row.run_id) this.#borrowedSlots.delete(childId);
					}
				}
				if (!this.#closing) this.#poke();
			});
		exec.done = done;
		this.#active.set(row.run_id, exec);
	}

	async #renewLease(runId: string, exec: ActiveExecution, heartbeat?: EngineJsonValue): Promise<void> {
		if (this.#closing || this.#closed || exec.leaseLost) return;
		const now = this.#now();
		try {
			const row = await this.#leases.renew(runId, exec.leaseEpoch, now, heartbeat);
			if (!row) {
				exec.leaseLost = true;
				const err = new LeaseLostError(runId);
				if (!exec.infraController.signal.aborted) {
					exec.infraController.abort(err);
				}
				if (!exec.controller.signal.aborted) {
					exec.controller.abort(err);
				}
				return;
			}
			if (row.cancel_requested === 1 && !exec.controller.signal.aborted) {
				exec.controller.abort(new Error(row.cancel_reason ?? `Run ${runId} cancelled`));
			}
		} catch (error) {
			if (!this.#closing && !this.#closed && !isDatabaseClosedError(error)) {
				this.#reportError(error);
			}
		}
	}

	async #releaseLease(runId: string, leaseEpoch: number, duringShutdown: boolean): Promise<void> {
		try {
			await this.#leases.release(runId, leaseEpoch, this.#now());
		} catch (error) {
			if ((duringShutdown || this.#closing || this.#closed) && isDatabaseClosedError(error)) {
				return;
			}
			if (duringShutdown || this.#closing || this.#closed) {
				this.#reportError(error);
				return;
			}
			throw error;
		}
	}

	async #suspendRun(runId: string, leaseEpoch: number, reasons: readonly SuspendReason[]): Promise<void> {
		const result = await suspendRun(this.#runHost, this.#settlement, runId, leaseEpoch, reasons);
		if (result === "ready") this.#poke();
		else if (result) this.#afterSettlement(runId, result);
	}

	async #settleRun(runId: string, leaseEpoch: number, outcome: RunOutcome): Promise<void> {
		const now = this.#now();
		const result = await this.#db.transaction(async (tx) => {
			const row = await tx.get<RunRow>(`SELECT * FROM ${this.#p}runs WHERE run_id = ?`, runId);
			if (row?.status !== "running" || row.lease_owner !== this.#workerId || row.lease_epoch !== leaseEpoch) return;
			return this.#settlement.settle(tx, row, outcome, now);
		});
		if (result) this.#afterSettlement(runId, result);
	}

	#applyCancellations(effects: CancellationEffects, reason?: string) {
		for (const item of effects.settledImmediately) {
			this.#notifySettled(item.runId, { status: "cancelled", reason: item.reason });
		}
		for (const runId of effects.needsExecution.toReversed()) {
			const live = this.#active.get(runId);
			if (live && !live.controller.signal.aborted) {
				live.controller.abort(new Error(reason ?? `Run ${runId} cancelled`));
			}
		}
	}
	#afterSettlement(runId: string, result: RunSettlement) {
		this.#applyCancellations(result, "Parent run ended");
		if (!result.completing) this.#notifySettled(runId, result.effectiveOutcome);
		this.#poke();
	}

	async #drainCompletingRuns(): Promise<void> {
		const attempted = new Set<string>();
		let drainedAny = false;
		for (;;) {
			const ready = await this.#db.all<{ run_id: string }>(
				`SELECT p.run_id FROM ${this.#p}runs p WHERE p.status = 'completing'
				 AND NOT EXISTS (SELECT 1 FROM ${this.#p}runs c WHERE c.parent_run_id = p.run_id
				 AND c.parent_close_policy = 'cancel' AND c.status NOT IN ('completed', 'failed', 'cancelled'))`,
			);
			const pending = ready.filter((row) => !attempted.has(row.run_id));
			if (pending.length === 0) {
				if (drainedAny) this.#poke();
				return;
			}
			for (const target of pending) {
				attempted.add(target.run_id);
				try {
					const outcome = await this.#db.transaction((tx) => this.#settlement.drain(tx, target.run_id, this.#now));
					if (outcome) {
						drainedAny = true;
						this.#notifySettled(target.run_id, outcome);
					}
				} catch (error) {
					this.#reportError(error);
				}
			}
		}
	}
}
