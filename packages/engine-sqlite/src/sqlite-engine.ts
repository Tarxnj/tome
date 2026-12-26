import { closeOnce, notifyObserver } from "@tome/spine/observer";
import type { Claims } from "./run-claims.ts";
import type { ActiveExecution, ScopedSignal, CancelRequestResult, SqliteEngineHost, LocalWaiter } from "./run-host.ts";
import { executeRun } from "./execute-run.ts";
import { SqliteRunSettlement } from "./run-settlement.ts";
import { SqliteRunLease } from "./run-lease.ts";
import { isSettledStatus, type RunRow } from "./engine-records.ts";
import { SqliteScheduleStore } from "./schedule-store.ts";
import { claimableWorkflows, workerPartition } from "./run-eligibility.ts";
import type { BorrowedSlot } from "./worker-capacity.ts";
import { delay, raceWithAbort, createAsyncScope, randomUUID, scheduleDeadline } from "@tome/spine/platform";
import {
	EngineShutdownError,
	assertRunId,
	LeaseLostError,
	type ApplicationTransactionScope,
	resolveDefaultStepTimeout,
	registerWorkflowDefinitions,
	selectWorkflowVersion,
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
	type TaskGraph,
	type TaskTree,
} from "@tome/core/engine";
import type { SnapshotSource } from "@tome/spine/state";
import {
	applySqliteMigrations,
	type ObservedSqliteDatabase,
	openObservedSqliteDatabase,
	type SqliteDatabase,
	type SqliteExecutor,
	sqliteDatabaseIdentity,
	validateSqliteSchemaPrefix,
} from "@tome/spine/sqlite";
import { engineMigrations } from "./engine-schema.ts";
import { isDatabaseClosedError } from "./suspension-reason.ts";
import type {
	EngineJournalEntry,
	EngineRunRecord,
	EngineWakeSchedule,
	ListRunsOptions,
	MigrateRunOptions,
	PurgeRunsOptions,
	SqliteEngineOptions,
} from "./engine-api.ts";
import { settleRun, suspendRun, applyCancellations, drainCompletingRuns } from "./finish-run.ts";
import {
	migrateRun,
	canOwnConversation,
	startRunForOwner,
	startRunForOwnerInTransaction,
	startRun,
	startRunInTransaction,
	sendSignal,
	requeueFailedRun,
} from "./run-admission.ts";
import {
	getRun,
	getRunRecord,
	listRunRecords,
	taskGraphSource,
	taskTreeSource,
	getRunHistory,
	listRuns,
	purgeSettledRuns,
	waitForRun,
	notifyExternalWaiters,
} from "./run-queries.ts";
import { recover, claimNextRun } from "./run-recovery.ts";
import { forWorker, listRunnablePartitions, nextWake } from "./worker-wake.ts";
import {
	createSchedule,
	getSchedule,
	listSchedules,
	updateSchedule,
	pauseSchedule,
	resumeSchedule,
	deleteSchedule,
	triggerSchedule,
	fireDueSchedules,
} from "./schedule-dispatch.ts";

export class SqliteDurableEngine implements DurableEngine {
	readonly buffersSignals = true;
	readonly validatesSignals = true;
	readonly supervisedChildren = true;
	readonly supportsSchedules = true;
	readonly durableStartIds?: true;
	readonly #db: ObservedSqliteDatabase;
	readonly #leases: SqliteRunLease;
	readonly #settlement: SqliteRunSettlement;
	readonly #transactionOwner: object;
	readonly #p: string;
	readonly #workerId: string;
	readonly #worker: boolean;
	readonly #partition: ReturnType<typeof workerPartition>;
	readonly #concurrency: number;
	readonly #leaseMs: number;
	readonly #pollIntervalMs: number;
	readonly #missingCodePolicy: "fail" | "wait";
	readonly #ownsDb: boolean;
	readonly #hostTimers: boolean;
	readonly #onWake?: (wake: EngineWakeSchedule) => void | Promise<void>;
	readonly #now: () => number;
	readonly #onError?: (error: unknown) => void;
	readonly #terminalParticipants: readonly RunTerminalParticipant[];

	readonly #workflows = new Map<string, Map<number, WorkflowDefinition>>();
	readonly #active = new Map<string, ActiveExecution>();
	readonly #claims: Claims;
	readonly #borrowedSlots = new Map<string, BorrowedSlot>();
	readonly #waiters = new Map<string, Set<LocalWaiter>>();
	readonly #signalScope = createAsyncScope<ScopedSignal>();

	#pumpAgain = false;
	#drivingCount = 0;
	#wakeGeneration = 0;
	#wakeNotifyScheduled = false;
	#wakeNotifyTail: Promise<void> = Promise.resolve();
	#lastNotifiedWake: string | undefined;
	#pumpPromise: Promise<void> | undefined;
	#sweepTimer: (() => void) | undefined;
	#sweepDueAt: number | undefined;
	readonly #shutdown = new AbortController();

	get #closing(): boolean {
		return this.#shutdown.signal.aborted;
	}

	readonly #runHost: SqliteEngineHost;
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
		this.#missingCodePolicy = options.missingCodePolicy ?? "wait";
		const maxReclaims =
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
		this.#terminalParticipants = options.terminalParticipants ?? [];
		this.#settlement = new SqliteRunSettlement(prefix, this.#terminalParticipants, this.#transactionOwner);
		this.#claims = {
			db,
			prefix,
			workerId: this.#workerId,
			maxReclaims,
			settlement: this.#settlement,
			justClaimed: new Set(),
		};
		if (options.onError) this.#onError = options.onError;
		this.#runHost = {
			settlement: this.#settlement,
			schedules: new SqliteScheduleStore(db, prefix, this.#now),
			worker: this.#worker,
			partition: this.#partition,
			active: this.#active,
			claims: this.#claims,
			borrowedSlots: this.#borrowedSlots,
			waiters: this.#waiters,
			leaseMs: this.#leaseMs,
			ensureWritable: () => this.#ensureWritable(),
			ensureSweepTimer: () => this.#ensureSweepTimer(),
			notifySettled: (id, result) => this.#notifySettled(id, result),
			activities: Object.create(null),
			activityChildWaits: new Map(),
			beforeStartTx: this.#beforeStartTx.bind(this),
			cancelRunInternal: this.#cancelRunInternal.bind(this),
			isClosing: () => this.#closing,
			db: this.#db,
			defaultStepTimeoutMs: resolveDefaultStepTimeout(options.defaultStepTimeoutMs),
			heartbeatThrottleMs: Math.max(
				0,
				options.heartbeatThrottleMs ?? Math.min(1_000, Math.max(50, Math.floor(this.#leaseMs / 6))),
			),
			maxReclaims,
			missingCodePolicy: this.#missingCodePolicy,
			now: this.#now,
			prefix: this.#p,
			poke: this.#poke.bind(this),
			releaseLease: this.#releaseLease.bind(this),
			renewLease: this.#renewLease.bind(this),
			reportError: this.#reportError.bind(this),
			requestCancelRun: this.#requestCancelRun.bind(this),
			resolveWorkflow: this.#resolveWorkflow.bind(this),
			settleRun: (...args) => settleRun(this.#runHost, ...args),
			signalScope: this.#signalScope,
			suspendRun: (...args) => suspendRun(this.#runHost, ...args),
			transactionOwner: this.#transactionOwner,
			uuid: options.uuid ?? randomUUID,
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
		if (this.#closing) throw new Error("Engine is closed");
		const handlers = registerWorkflowDefinitions(this.#workflows, definitions.workflows, definitions.activities);
		Object.assign(this.#runHost.activities, handlers);
		this.#poke();
	}

	migrateRun(runId: string, options: MigrateRunOptions): Promise<boolean> {
		return migrateRun(this.#runHost, runId, options);
	}

	canOwnConversation(runId: string, token?: ApplicationTransactionScope): Promise<boolean | undefined> {
		return canOwnConversation(this.#runHost, runId, token);
	}

	startRunForOwner<I extends EngineJsonValue>(ownerRunId: string, options: StartRunOptions<I>) {
		return startRunForOwner<I>(this.#runHost, ownerRunId, options);
	}

	startRunForOwnerInTransaction<I extends EngineJsonValue>(
		token: ApplicationTransactionScope,
		ownerRunId: string,
		options: StartRunOptions<I>,
	): Promise<boolean> {
		return startRunForOwnerInTransaction<I>(this.#runHost, token, ownerRunId, options);
	}

	startRun<I extends EngineJsonValue>(
		options: StartRunOptions<I>,
	): Promise<{ readonly runId: string; readonly created: boolean }> {
		return startRun<I>(this.#runHost, options);
	}

	/** Admit a registered workflow together with the owning store's host and document writes. */
	startRunInTransaction<I extends EngineJsonValue>(
		transaction: { readonly scope: ApplicationTransactionScope },
		options: StartRunOptions<I>,
	): Promise<{ readonly runId: string; readonly created: boolean }> {
		return startRunInTransaction<I>(this.#runHost, transaction, options);
	}

	sendSignal<T extends EngineJsonValue>(
		options: SendSignalOptions<T>,
	): Promise<"delivered" | "duplicate" | "not_found" | "closed"> {
		return sendSignal<T>(this.#runHost, options);
	}

	getRun<R extends EngineJsonValue = EngineJsonValue>(
		runId: RunId<R>,
	): Promise<{ readonly status: "running" } | RunOutcome<R> | undefined> {
		return getRun<R>(this.#runHost, runId);
	}

	getRunRecord(runId: string): Promise<EngineRunRecord | undefined> {
		return getRunRecord(this.#runHost, runId);
	}

	listRunRecords(): Promise<readonly EngineRunRecord[]> {
		return listRunRecords(this.#runHost);
	}

	taskGraphSource(): SnapshotSource<TaskGraph> {
		return taskGraphSource(this.#runHost);
	}
	taskTreeSource(rootRunId: string): SnapshotSource<TaskTree> {
		return taskTreeSource(this.#runHost, rootRunId);
	}

	getRunHistory(runId: string): Promise<readonly EngineJournalEntry[]> {
		return getRunHistory(this.#runHost, runId);
	}

	listRuns(
		options: ListRunsOptions = {},
	): Promise<{ readonly items: readonly EngineRunRecord[]; readonly next?: string }> {
		return listRuns(this.#runHost, options);
	}

	recover(options?: { readonly forceReclaimAll?: boolean; readonly reclaimOwnLeases?: boolean }): Promise<number> {
		return recover(this.#runHost, options);
	}

	requeueFailedRun(runId: string, options?: { readonly resetJournal?: boolean }): Promise<boolean> {
		return requeueFailedRun(this.#runHost, runId, options);
	}

	purgeSettledRuns(options: PurgeRunsOptions = {}): Promise<number> {
		return purgeSettledRuns(this.#runHost, options);
	}

	waitForRun<R extends EngineJsonValue = EngineJsonValue>(
		runId: RunId<R>,
		signal?: AbortSignal,
	): Promise<RunOutcome<R>> {
		const waiting = signal ? AbortSignal.any([signal, this.#shutdown.signal]) : this.#shutdown.signal;
		return waitForRun<R>(this.#runHost, runId, waiting);
	}

	async #requestCancelRun(
		runId: string,
		reason?: string,
		expectedLease?: { readonly runId: string; readonly owner: string; readonly epoch: number },
	): Promise<CancelRequestResult> {
		assertRunId(runId);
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

		applyCancellations(this.#runHost, res, reason);
		this.#poke();
		return res;
	}

	async cancelRun(runId: string, reason?: string): Promise<"cancelled" | "settled" | "not_found"> {
		this.#ensureWritable();
		if (this.#closing) throw new Error("Engine is closed");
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
			const claimable = forWorker(claimableWorkflows(this.#workflows, this.#missingCodePolicy), this.#partition);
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
		return this.#close();
	}

	readonly #close = closeOnce(async () => {
		this.#shutdown.abort(new Error("Engine closed"));
		this.#wakeGeneration++;
		if (this.#sweepTimer !== undefined) {
			this.#sweepTimer();
			this.#sweepTimer = undefined;
			this.#sweepDueAt = undefined;
		}
		for (const live of this.#active.values()) {
			live.shutdownAborted = true;
			const shutdownErr = new EngineShutdownError();
			live.infraController.abort(shutdownErr);
			live.controller.abort(shutdownErr);
		}
		// The pump releases claims that finish after #closing, before launching a run.
		if (this.#pumpPromise) await this.#pumpPromise;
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

		if (this.#ownsDb) {
			await this.#db.close();
		}
	});

	createSchedule<I extends EngineJsonValue>(options: CreateScheduleOptions<I>): Promise<ScheduleRecord> {
		return createSchedule<I>(this.#runHost, options);
	}

	getSchedule(scheduleId: string): Promise<ScheduleRecord | undefined> {
		return getSchedule(this.#runHost, scheduleId);
	}

	listSchedules(options?: ListSchedulesOptions): Promise<readonly ScheduleRecord[]> {
		return listSchedules(this.#runHost, options);
	}

	updateSchedule<I extends EngineJsonValue>(
		scheduleId: string,
		patch: UpdateScheduleOptions<I>,
	): Promise<ScheduleRecord | undefined> {
		return updateSchedule<I>(this.#runHost, scheduleId, patch);
	}

	pauseSchedule(scheduleId: string): Promise<boolean> {
		return pauseSchedule(this.#runHost, scheduleId);
	}

	resumeSchedule(scheduleId: string): Promise<boolean> {
		return resumeSchedule(this.#runHost, scheduleId);
	}

	deleteSchedule(scheduleId: string): Promise<boolean> {
		return deleteSchedule(this.#runHost, scheduleId);
	}

	triggerSchedule(scheduleId: string): Promise<ScheduleTriggerResult> {
		return triggerSchedule(this.#runHost, scheduleId);
	}

	/** Discover active and ready partitions, including due timers, without loading run payloads. */
	listRunnablePartitions(): Promise<number[]> {
		return listRunnablePartitions(this.#runHost);
	}

	nextWake(): Promise<EngineWakeSchedule> {
		return nextWake(this.#runHost);
	}

	#enqueueWakeNotification(force = false): Promise<EngineWakeSchedule | undefined> {
		if (!this.#onWake) return Promise.resolve(undefined);
		const onWake = this.#onWake;
		const generation = ++this.#wakeGeneration;
		const task = this.#wakeNotifyTail.then(async (): Promise<EngineWakeSchedule | undefined> => {
			if (this.#closing) return undefined;
			if (!force && (this.#drivingCount > 0 || generation !== this.#wakeGeneration)) return undefined;
			try {
				const wake = await this.nextWake();
				if (this.#closing) return wake;
				if (!force && (this.#drivingCount > 0 || generation !== this.#wakeGeneration)) return wake;
				const key = `${wake.active ? 1 : 0}:${wake.at ?? ""}`;
				if (!force && key === this.#lastNotifiedWake) return wake;
				await onWake(wake);
				this.#lastNotifiedWake = key;
				return wake;
			} catch (error) {
				this.#lastNotifiedWake = undefined;
				if (force) throw error;
				if (!this.#closing) this.#reportError(error);
				return undefined;
			}
		});
		this.#wakeNotifyTail = task.then(
			() => undefined,
			() => undefined,
		);
		return task;
	}

	#scheduleWakeNotification(): void {
		if (!this.#onWake || this.#closing || this.#wakeNotifyScheduled) return;
		this.#wakeNotifyScheduled = true;
		this.#signalScope.exit(() => {
			queueMicrotask(() => {
				this.#wakeNotifyScheduled = false;
				if (this.#closing || this.#drivingCount > 0) return;
				void this.#enqueueWakeNotification(false);
			});
		});
	}

	async drive(options?: { readonly signal?: AbortSignal }): Promise<EngineWakeSchedule> {
		this.#ensureWritable();
		if (this.#closing) throw new Error("Engine is closed");
		options?.signal?.throwIfAborted();
		this.#drivingCount++;
		this.#wakeGeneration++;
		this.#lastNotifiedWake = undefined;
		let drivingReleased = false;
		let notifiedWake = false;
		try {
			while (!this.#closing) {
				options?.signal?.throwIfAborted();
				const scan = this.#pump();
				await (options?.signal ? raceWithAbort(scan, options.signal) : scan);
				if (!this.#active.size && !this.#pumpPromise) break;
				if (this.#active.size > 0) {
					const activeDone = Promise.allSettled([...this.#active.values()].map((entry) => entry.done));
					await (options?.signal ? raceWithAbort(activeDone, options.signal) : activeDone);
				}
			}
			this.#drivingCount--;
			drivingReleased = true;
			if (this.#closing) return { active: false };
			if (this.#onWake) {
				const wake = await this.#enqueueWakeNotification(true);
				notifiedWake = true;
				if (this.#closing) return wake ?? { active: false };
				return wake ?? (await this.nextWake());
			}
			return await this.nextWake();
		} finally {
			if (!drivingReleased) {
				this.#drivingCount--;
			}
			if (this.#drivingCount === 0 && !notifiedWake && !this.#hostTimers && this.#onWake && !this.#closing) {
				this.#scheduleWakeNotification();
			}
		}
	}

	#poke(): void {
		if (this.#closing) return;
		if (!this.#hostTimers && !this.#drivingCount) this.#scheduleWakeNotification();
		else void this.#pump();
	}

	#ensureSweepTimer(delayMs?: number): void {
		if (this.#closing || !this.#hostTimers) return;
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

	#pump(): Promise<void> {
		if (this.#pumpPromise) {
			this.#pumpAgain = true;
			return this.#pumpPromise;
		}
		this.#pumpPromise = this.#signalScope.exit(() => Promise.resolve().then(() => this.#runScans()));
		return this.#pumpPromise;
	}

	async #runScans(): Promise<void> {
		try {
			if (this.#closing) return;
			if (!this.#hostTimers && this.#drivingCount === 0) return this.#scheduleWakeNotification();
			do {
				this.#pumpAgain = false;
				await notifyExternalWaiters(this.#runHost);
				if (!this.#closing && this.#worker && this.#workflows.size > 0) {
					await fireDueSchedules(this.#runHost);
				}
				while (!this.#closing && this.#worker && this.#workflows.size > 0) {
					const borrow = this.#active.size - this.#borrowedSlots.size >= this.#concurrency;
					const claimed = await claimNextRun(this.#runHost, borrow);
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
					if (this.#worker) await drainCompletingRuns(this.#runHost);
					await this.#scheduleNextSweep();
				}
			} while (this.#pumpAgain && !this.#closing);
		} catch (error) {
			if (!this.#closing) {
				if (!isDatabaseClosedError(error)) this.#reportError(error);
				this.#ensureSweepTimer();
			}
		} finally {
			this.#pumpPromise = undefined;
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
		if (this.#closing) return;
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
				if (!this.#closing) {
					this.#reportError(error);
				}
			})
			.finally(() => {
				clearInterval(heartbeatTimer);
				if (this.#active.get(row.run_id) === exec) {
					this.#active.delete(row.run_id);
					this.#runHost.activityChildWaits.delete(row.run_id);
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
		if (this.#closing || exec.leaseLost) return;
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
			if (!this.#closing && !isDatabaseClosedError(error)) {
				this.#reportError(error);
			}
		}
	}

	async #releaseLease(runId: string, leaseEpoch: number, duringShutdown: boolean): Promise<void> {
		try {
			await this.#leases.release(runId, leaseEpoch, this.#now());
			// A failed attempt can requeue itself indefinitely on a synchronous database.
			// Yield before this worker tries again. Bound the wait so close stays responsive.
			if (!duringShutdown && !this.#closing) await delay(Math.min(100, this.#pollIntervalMs));
		} catch (error) {
			if ((duringShutdown || this.#closing) && isDatabaseClosedError(error)) {
				return;
			}
			if (duringShutdown || this.#closing) {
				this.#reportError(error);
				return;
			}
			throw error;
		}
	}
}
