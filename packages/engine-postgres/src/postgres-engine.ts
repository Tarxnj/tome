import { cloneJson } from "@tome/spine/json";
import {
	LeaseLostError,
	EngineShutdownError,
	type ApplicationTransactionScope,
	type RunTerminalParticipant,
	decodeCandidateOutcome,
	decodeRunOutcome,
	registerWorkflowDefinitions,
	selectWorkflowVersion,
	resolveDefaultStepTimeout,
	defineEngineFactory,
	type ActivityMap,
	type CreateScheduleOptions,
	type DurableEngine,
	type EngineJsonValue,
	type ListSchedulesOptions,
	type MigrateRunOptions,
	type RunId,
	type RunOutcome,
	type RunRecord,
	type ScheduleRecord,
	type ScheduleTriggerResult,
	type SendSignalOptions,
	type StartRunOptions,
	type UpdateScheduleOptions,
	type WorkflowDefinition,
} from "@tome/core/engine";
import { closeOnce, notifyObserver } from "@tome/spine/observer";
import { claimNextRun, type ClaimedRun } from "./run-claim.ts";
import { childLoans } from "./child-runs.ts";
import type { ActiveExecution, PostgresEngineHost } from "./run-host.ts";
import { executeRun } from "./execute-run.ts";
import { PostgresScheduleStore } from "./schedule-store.ts";

import { createAsyncScope, raceWithAbort, randomUUID, scheduleDeadline } from "@tome/spine/platform";
import {
	applyPostgresMigrations,
	toNullableNumber,
	toNumber,
	validatePostgresChannel,
	validatePostgresSchemaPrefix,
	type PostgresDatabase,
} from "./database.ts";
import { postgresEngineMigrations } from "./store-schema.ts";
import type { PgRunRow, PostgresJournalEntry, PostgresRunRecord, ListPostgresRunsOptions } from "./engine-records.ts";
import {
	admitRunTx,
	migrateRun,
	startRunInTransaction,
	startRunForOwnerInTransaction,
	canOwnConversation,
	startRunForOwner,
	startRun,
	sendSignal,
	requeueFailedRun,
} from "./run-admission.ts";
import {
	assertLeaseTx,
	assertNoWaitCycleTx,
	cascadeCancelTx,
	commitTerminalTx,
	cancelRun,
	recover,
} from "./run-settlement.ts";
import { taskGraphSource, taskTreeSource } from "./task-views.ts";
import { getRun, getRunRecord, listRunRecords, listRuns, getRunHistory } from "./run-queries.ts";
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

export type PostgresEngineOptions = {
	readonly terminalParticipants?: readonly RunTerminalParticipant[];
	readonly prefix?: string;
	readonly workerId?: string;
	readonly worker?: boolean;
	readonly concurrency?: number;
	readonly leaseMs?: number;
	readonly pollIntervalMs?: number;
	/** Default step timeout in milliseconds when StepOptions.timeoutMs is omitted. Defaults to 300000ms (5m); pass 0 to disable. */
	readonly defaultStepTimeoutMs?: number;
	/**
	 * Behavior when a pending run requires workflow/activity code that is not registered on this worker:
	 * - `"fail"`: fail missing activities on claimed runs.
	 * - `"wait"` (default): suspend runs waiting until a worker or hot-reload registers the missing activity/workflow.
	 */
	readonly missingCodePolicy?: "fail" | "wait";
	readonly maxReclaims?: number;
	readonly notifyChannel?: string | false;
	readonly ownsDb?: boolean;
	readonly now?: () => number;
	readonly uuid?: () => string;
	readonly onError?: (error: unknown) => void;
};

type LocalWaiter = {
	readonly resolve: (outcome: RunOutcome) => void;
	readonly reject: (error: unknown) => void;
};

export class PostgresDurableEngine implements DurableEngine {
	readonly buffersSignals = true;
	readonly validatesSignals = true;
	readonly supervisedChildren = true;
	readonly supportsSchedules = true;
	readonly durableStartIds?: true;

	readonly #db: PostgresDatabase;
	readonly #p: string;
	readonly #workerId: string;
	readonly #worker: boolean;
	readonly #concurrency: number;
	readonly #leaseMs: number;
	readonly #pollIntervalMs: number;
	readonly #missingCodePolicy: "fail" | "wait";
	readonly #notifyChannel: string | undefined;
	readonly #ownsDb: boolean;
	readonly #now: () => number;
	readonly #onError: ((error: unknown) => void) | undefined;

	readonly #workflows = new Map<string, Map<number, WorkflowDefinition>>();
	readonly #active = new Map<string, ActiveExecution>();
	readonly #waiters = new Map<string, Set<LocalWaiter>>();
	readonly #cleanupScope = createAsyncScope<boolean>();

	#unlisten: (() => Promise<void>) | undefined;
	#pumpScheduled = false;
	#pumping = false;
	#pumpAgain = false;
	#pumpPromise: Promise<void> | undefined;
	#sweep: { readonly dueAt: number; readonly ref: boolean; readonly cancel: () => void } | undefined;
	readonly #shutdown = new AbortController();
	get #closing(): boolean {
		return this.#shutdown.signal.aborted;
	}

	readonly #runHost: PostgresEngineHost;
	private constructor(db: PostgresDatabase, prefix: string, options: PostgresEngineOptions) {
		this.#db = db;
		if (db.persistent === true) this.durableStartIds = true;
		this.#p = prefix;
		this.#workerId = options.workerId ?? `pg-worker:${randomUUID()}`;
		this.#worker = options.worker ?? true;
		for (const key of ["leaseMs", "pollIntervalMs", "concurrency"] as const) {
			if (options[key] !== undefined && !Number.isFinite(options[key]))
				throw new RangeError(`Engine ${key} must be a finite number`);
		}
		this.#concurrency = Math.max(1, options.concurrency ?? 16);
		this.#leaseMs = Math.max(500, Math.trunc(options.leaseMs ?? 30_000));
		this.#pollIntervalMs = Math.max(10, options.pollIntervalMs ?? 150);
		this.#missingCodePolicy = options.missingCodePolicy ?? "wait";
		this.#notifyChannel =
			options.notifyChannel === false
				? undefined
				: validatePostgresChannel(options.notifyChannel ?? `${prefix}wakeup`);
		this.#ownsDb = options.ownsDb ?? false;
		this.#now = options.now ?? (() => Date.now());
		this.#onError = options.onError;
		this.#runHost = {
			participants: options.terminalParticipants ?? [],
			schedules: new PostgresScheduleStore(db, prefix, this.#now),
			worker: this.#worker,
			workflows: this.#workflows,
			isClosing: () => this.#closing,
			active: this.#active,
			activities: Object.create(null),
			admitRunTx: (...args) => admitRunTx(this.#runHost, ...args),
			assertLeaseTx: (...args) => assertLeaseTx(this.#runHost, ...args),
			assertNoWaitCycleTx: (...args) => assertNoWaitCycleTx(this.#runHost, ...args),
			cascadeCancelTx: (...args) => cascadeCancelTx(this.#runHost, ...args),
			cleanupScope: this.#cleanupScope,
			commitTerminalTx: (...args) => commitTerminalTx(this.#runHost, ...args),
			db: this.#db,
			defaultStepTimeoutMs: resolveDefaultStepTimeout(options.defaultStepTimeoutMs),
			maxReclaims:
				options.maxReclaims === undefined
					? 5
					: Number.isFinite(options.maxReclaims)
						? Math.max(0, Math.floor(options.maxReclaims))
						: Number.POSITIVE_INFINITY,
			missingCodePolicy: this.#missingCodePolicy,
			reportError: this.#reportError.bind(this),
			notifyChannelPeers: this.#notifyChannelPeers.bind(this),
			notifySettled: this.#notifySettled.bind(this),
			now: this.#now,
			prefix: this.#p,
			poke: this.#poke.bind(this),
			resolveWorkflow: this.#resolveWorkflow.bind(this),
			uuid: options.uuid ?? (() => randomUUID()),
			workerId: this.#workerId,
			cancelRun: (...args) => cancelRun(this.#runHost, ...args),
			waitForRun: this.waitForRun.bind(this),
		};
	}

	static async open(db: PostgresDatabase, options: PostgresEngineOptions = {}): Promise<PostgresDurableEngine> {
		const prefix = validatePostgresSchemaPrefix(options.prefix ?? "tome_engine_");
		await applyPostgresMigrations(db, `${prefix}schema`, postgresEngineMigrations(prefix));
		const engine = new PostgresDurableEngine(db, prefix, options);
		if (engine.#notifyChannel && db.listen) {
			try {
				engine.#unlisten = await db.listen(engine.#notifyChannel, () => {
					engine.#poke();
				});
			} catch (error) {
				engine.#reportError(error);
			}
		}
		return engine;
	}

	#reportError(error: unknown): void {
		notifyObserver(() => this.#onError?.(error));
	}

	async #notifyChannelPeers(payload = "wake"): Promise<void> {
		if (!this.#notifyChannel || !this.#db.notify || this.#closing) return;
		try {
			await this.#db.notify(this.#notifyChannel, payload);
		} catch (error) {
			this.#reportError(error);
		}
	}

	#resolveWorkflow(name: string, version?: number): WorkflowDefinition | undefined {
		return selectWorkflowVersion(this.#workflows.get(name), version);
	}

	register(definitions: {
		readonly workflows: readonly WorkflowDefinition[];
		readonly activities: ActivityMap;
	}): void {
		if (this.#closing) throw new Error("Engine is closed");
		const handlers = registerWorkflowDefinitions(this.#workflows, definitions.workflows, definitions.activities);
		Object.assign(this.#runHost.activities, handlers);
		if (this.#worker) this.#poke();
	}

	migrateRun(runId: string, options: MigrateRunOptions): Promise<boolean> {
		return migrateRun(this.#runHost, runId, options);
	}

	startRunInTransaction<I extends EngineJsonValue>(
		transaction: { readonly scope: ApplicationTransactionScope },
		options: StartRunOptions<I>,
	) {
		return startRunInTransaction<I>(this.#runHost, transaction, options);
	}

	startRunForOwnerInTransaction<I extends EngineJsonValue>(
		scope: ApplicationTransactionScope,
		ownerRunId: string,
		options: StartRunOptions<I>,
	) {
		return startRunForOwnerInTransaction<I>(this.#runHost, scope, ownerRunId, options);
	}

	canOwnConversation(runId: string, scope?: ApplicationTransactionScope): Promise<boolean | undefined> {
		return canOwnConversation(this.#runHost, runId, scope);
	}

	startRunForOwner<I extends EngineJsonValue>(ownerRunId: string, options: StartRunOptions<I>) {
		return startRunForOwner<I>(this.#runHost, ownerRunId, options);
	}

	startRun<I extends EngineJsonValue>(
		options: StartRunOptions<I>,
	): Promise<{ readonly runId: string; readonly created: boolean }> {
		return startRun<I>(this.#runHost, options);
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

	getRunRecord(runId: string): Promise<PostgresRunRecord | undefined> {
		return getRunRecord(this.#runHost, runId);
	}

	taskTreeSource(rootRunId: string) {
		return taskTreeSource(this.#runHost, rootRunId);
	}

	taskGraphSource() {
		return taskGraphSource(this.#runHost);
	}
	listRunRecords(): Promise<readonly RunRecord[]> {
		return listRunRecords(this.#runHost);
	}

	listRuns(options: ListPostgresRunsOptions = {}): Promise<readonly PostgresRunRecord[]> {
		return listRuns(this.#runHost, options);
	}

	getRunHistory(runId: string): Promise<readonly PostgresJournalEntry[]> {
		return getRunHistory(this.#runHost, runId);
	}

	async waitForRun<R extends EngineJsonValue = EngineJsonValue>(
		runId: RunId<R>,
		signal?: AbortSignal,
	): Promise<RunOutcome<R>> {
		const waiting = signal ? AbortSignal.any([signal, this.#shutdown.signal]) : this.#shutdown.signal;
		waiting.throwIfAborted();
		const initial = await raceWithAbort(this.getRun<R>(runId), waiting);
		waiting.throwIfAborted();
		if (!initial) throw new Error(`Unknown run: ${runId}`);
		if (initial.status !== "running") return initial;

		return new Promise<RunOutcome<R>>((resolve, reject) => {
			let set = this.#waiters.get(runId);
			if (!set) {
				set = new Set();
				this.#waiters.set(runId, set);
			}
			const cleanup = () => {
				set?.delete(waiter);
				if (set && set.size === 0) this.#waiters.delete(runId);
				waiting.removeEventListener("abort", onAbort);
			};
			const onAbort = () => {
				cleanup();
				reject(waiting.reason ?? new Error("Aborted"));
			};
			const waiter: LocalWaiter = {
				resolve(outcome) {
					cleanup();
					resolve(cloneJson(outcome) as RunOutcome<R>);
				},
				reject(error) {
					cleanup();
					reject(error);
				},
			};
			set.add(waiter);
			waiting.addEventListener("abort", onAbort, { once: true });
			void this.getRun<R>(runId).then(
				(state) => {
					if (!set?.has(waiter)) return;
					if (!state) waiter.reject(new Error(`Unknown run: ${runId}`));
					else if (state.status !== "running") waiter.resolve(state);
				},
				(err) => {
					if (set?.has(waiter)) waiter.reject(err);
				},
			);
			this.#ensureSweepTimer();
		});
	}

	cancelRun(runId: string, reason?: string): Promise<"cancelled" | "settled" | "not_found"> {
		return cancelRun(this.#runHost, runId, reason);
	}

	recover(options?: { readonly forceReclaimAll?: boolean }): Promise<number> {
		return recover(this.#runHost, options);
	}

	requeueFailedRun(runId: string, options?: { readonly resetJournal?: boolean }): Promise<boolean> {
		return requeueFailedRun(this.#runHost, runId, options);
	}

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

	#poke(): void {
		if (this.#closing) return;
		if (this.#pumping) {
			this.#pumpAgain = true;
			return;
		}
		if (this.#pumpScheduled) return;
		this.#pumpScheduled = true;
		this.#cleanupScope.exit(() => {
			queueMicrotask(() => {
				this.#pumpScheduled = false;
				if (this.#closing) return;
				void this.#pump();
			});
		});
	}

	#ensureSweepTimer(delayMs?: number, idle = false): void {
		if (this.#closing) return;
		const delay = Math.max(5, Math.min(2_147_483_647, this.#pollIntervalMs, delayMs ?? this.#pollIntervalMs));
		const next = Date.now() + delay;
		const ref = !idle || this.#waiters.size > 0;
		// A waiter arriving after the host went idle must keep the process alive.
		if (this.#sweep && this.#sweep.dueAt <= next && (this.#sweep.ref || !ref)) return;
		const dueAt = Math.min(next, this.#sweep?.dueAt ?? next);
		this.#sweep?.cancel();
		const cancel = scheduleDeadline(
			dueAt,
			() => {
				this.#sweep = undefined;
				if (idle) this.#cleanupScope.exit(() => void this.#pump(true));
				else this.#poke();
			},
			{ ref },
		);
		this.#sweep = { dueAt, ref, cancel };
	}

	#notifySettled(runId: string, outcome: RunOutcome): void {
		const set = this.#waiters.get(runId);
		if (!set) return;
		for (const waiter of [...set]) waiter.resolve(outcome);
	}

	async #notifyExternalWaiters(): Promise<void> {
		if (this.#waiters.size === 0) return;
		for (const runId of [...this.#waiters.keys()]) {
			const row = (await this.#db.query<PgRunRow>(`SELECT * FROM ${this.#p}runs WHERE run_id = $1`, [runId]))
				.rows[0];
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

	/** Run a single scheduling pass (wakes, lease reclaims, due schedules, and queued work). */
	async drive(): Promise<void> {
		if (this.#closing) return;
		if (this.#pumpPromise) {
			this.#pumpAgain = true;
			await this.#pumpPromise;
			return;
		}
		await this.#pump();
	}

	async #pump(idle = false): Promise<void> {
		if (this.#closing || this.#pumping) return;
		this.#pumping = true;
		const work = (async () => {
			try {
				do {
					this.#pumpAgain = false;
					await this.#notifyExternalWaiters();
					await this.#propagateRemoteCancellations();
					if (!this.#closing && this.#worker && this.#workflows.size > 0) {
						// A peer can commit without a notification. Check once before opening idle transactions.
						if (idle) {
							idle = false;
							if ((await this.#timeToNextWork()) === undefined) {
								this.#ensureSweepTimer(undefined, true);
								continue;
							}
						}
						await this.#wakeDueSuspendedRuns();
						await this.#reclaimExpiredLeases();
						await fireDueSchedules(this.#runHost);
						await this.#drainCompletingRuns();
						while (!this.#closing) {
							const loans = this.#active.size >= this.#concurrency ? childLoans(this.#active) : undefined;
							if (loans?.length === 0) break;
							const claimed = await claimNextRun(this.#runHost, this.#leaseMs, loans);
							if (!claimed) break;
							if (this.#closing) {
								await this.#db
									.query(
										`UPDATE ${this.#p}runs SET status = 'queued', lease_owner = NULL, lease_expires_at = NULL, updated_at = $1
										 WHERE run_id = $2 AND status = 'running' AND lease_owner = $3 AND lease_epoch = $4`,
										[this.#now(), claimed.run_id, this.#workerId, toNumber(claimed.lease_epoch)],
									)
									.catch((error) => this.#reportError(error));
								break;
							}
							this.#launchRun(claimed);
						}
					}
					if (!this.#closing) await this.#scheduleNextSweep();
				} while (this.#pumpAgain && !this.#closing);
			} catch (error) {
				if (!this.#closing) {
					this.#reportError(error);
					this.#ensureSweepTimer();
				}
			} finally {
				this.#pumping = false;
				this.#pumpPromise = undefined;
			}
		})();
		this.#pumpPromise = work;
		await work;
	}

	async #propagateRemoteCancellations(): Promise<void> {
		if (this.#active.size === 0) return;
		const ids = [...this.#active.keys()];
		const placeholders = ids.map((_, idx) => `$${idx + 1}`).join(", ");
		const rows = (
			await this.#db.query<{ run_id: string; cancel_reason: string | null }>(
				`SELECT run_id, cancel_reason FROM ${this.#p}runs
				 WHERE run_id IN (${placeholders}) AND cancel_requested = 1`,
				ids,
			)
		).rows;
		for (const row of rows) {
			const exec = this.#active.get(row.run_id);
			if (exec && !exec.controller.signal.aborted) {
				exec.controller.abort(new Error(row.cancel_reason ?? `Run ${row.run_id} cancelled`));
			}
		}
	}

	async #wakeDueSuspendedRuns(): Promise<void> {
		const now = this.#now();
		await this.#db.query(
			`UPDATE ${this.#p}runs
			 SET status = 'queued', wake_at = NULL, waiting_signals_json = NULL, updated_at = $1
			 WHERE status = 'suspended' AND wake_at IS NOT NULL AND wake_at <= $1`,
			[now],
		);
	}

	async #reclaimExpiredLeases(): Promise<void> {
		const now = this.#now();
		const expired = (
			await this.#db.query<{ run_id: string }>(
				`SELECT run_id FROM ${this.#p}runs
				 WHERE status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at <= $1
				 LIMIT 1`,
				[now],
			)
		).rows;
		if (expired.length > 0) await this.recover();
	}

	async #drainCompletingRuns(): Promise<void> {
		const now = this.#now();
		const ready = `FROM ${this.#p}runs r
			WHERE r.status = 'completing'
			  AND NOT EXISTS (
			    SELECT 1 FROM ${this.#p}runs c
			    WHERE r.supervision = 'drain' AND c.parent_run_id = r.run_id AND c.parent_close_policy = 'cancel'
			      AND c.status NOT IN ('completed', 'failed', 'cancelled')
			  )`;
		const candidates = await this.#db.query<{ run_id: string }>(`SELECT r.run_id ${ready}`);
		for (const { run_id: runId } of candidates.rows) {
			try {
				const outcome = await this.#db.transaction(async (tx) => {
					const row = (
						await tx.query<PgRunRow>(`SELECT r.* ${ready} AND r.run_id = $1 FOR UPDATE SKIP LOCKED`, [runId])
					).rows[0];
					if (!row) return;
					if (row.completion_json === null) throw new Error(`Completing run ${runId} has no saved outcome`);
					const result: RunOutcome =
						toNumber(row.cancel_requested) === 1
							? { status: "cancelled", ...(row.cancel_reason === null ? {} : { reason: row.cancel_reason }) }
							: decodeCandidateOutcome(row.completion_json);
					await commitTerminalTx(this.#runHost, tx, runId, result, now);
					return result;
				});
				if (outcome) {
					this.#notifySettled(runId, outcome);
					this.#poke();
				}
			} catch (error) {
				this.#reportError(error);
			}
		}
	}

	async #scheduleNextSweep(): Promise<void> {
		if (this.#closing) return;
		if (!this.#worker || !this.#workflows.size) {
			if (this.#waiters.size > 0) this.#ensureSweepTimer();
			return;
		}
		const delay = await this.#timeToNextWork();
		this.#ensureSweepTimer(delay, delay === undefined);
	}

	async #timeToNextWork(): Promise<number | undefined> {
		const now = this.#now();
		const wakeRow = (
			await this.#db.query<{
				next_wake: number | string | null;
				next_lease: number | string | null;
				next_sched: number | string | null;
				has_queued: boolean;
			}>(
				`SELECT
				   (SELECT MIN(wake_at) FROM ${this.#p}runs WHERE status = 'suspended' AND wake_at IS NOT NULL) AS next_wake,
				   (SELECT MIN(lease_expires_at) FROM ${this.#p}runs WHERE status = 'running' AND lease_expires_at IS NOT NULL) AS next_lease,
				   (SELECT MIN(next_run_at) FROM ${this.#p}schedules WHERE paused = 0 AND next_run_at IS NOT NULL) AS next_sched,
				   EXISTS (SELECT 1 FROM ${this.#p}runs WHERE status IN ('queued', 'completing')) AS has_queued`,
			)
		).rows[0];
		let soonest: number | undefined;
		if (wakeRow?.has_queued) soonest = 10;
		for (const raw of [wakeRow?.next_wake, wakeRow?.next_lease, wakeRow?.next_sched]) {
			const ts = toNullableNumber(raw);
			if (ts !== null) {
				const delta = Math.max(0, ts - now);
				soonest = soonest === undefined ? delta : Math.min(soonest, delta);
			}
		}
		return soonest;
	}

	#launchRun(row: ClaimedRun): void {
		const runId = row.run_id;
		const leaseEpoch = toNumber(row.lease_epoch);
		const controller = new AbortController();
		const infraController = new AbortController();
		if (toNumber(row.cancel_requested) === 1) {
			controller.abort(new Error(row.cancel_reason ?? `Run ${runId} cancelled`));
		}
		const doneDeferred = Promise.withResolvers<void>();
		const exec: ActiveExecution = {
			waiting: new Set(),
			borrowedFrom: row.borrowed_from,
			runId,
			leaseEpoch,
			controller,
			infraController,
			done: doneDeferred.promise,
			shutdownAborted: false,
			leaseLost: false,
		};
		this.#active.set(runId, exec);

		const renewIntervalMs = Math.min(2_147_483_647, Math.max(100, Math.floor(this.#leaseMs / 3)));
		const renewTimer = setInterval(() => {
			if (exec.shutdownAborted || exec.leaseLost || this.#closing) return;
			void this.#db
				.query<{ cancel_requested: number | string; cancel_reason: string | null }>(
					`UPDATE ${this.#p}runs SET lease_expires_at = $1, updated_at = $2
					 WHERE run_id = $3 AND status = 'running' AND lease_owner = $4 AND lease_epoch = $5
					 RETURNING cancel_requested, cancel_reason`,
					[this.#now() + this.#leaseMs, this.#now(), runId, this.#workerId, leaseEpoch],
				)
				.then((res) => {
					const updated = res.rows[0];
					if (!updated && !exec.shutdownAborted) {
						exec.leaseLost = true;
						infraController.abort(new LeaseLostError(runId));
						return;
					}
					if (updated && toNumber(updated.cancel_requested) === 1 && !exec.controller.signal.aborted) {
						exec.controller.abort(new Error(updated.cancel_reason ?? `Run ${runId} cancelled`));
					}
				})
				.catch((error) => this.#reportError(error));
		}, renewIntervalMs);
		if (typeof renewTimer === "object" && "unref" in renewTimer) renewTimer.unref();

		void this.#cleanupScope
			.exit(() => executeRun(this.#runHost, row, exec))
			.catch((error) => {
				if (!this.#closing) this.#reportError(error);
			})
			.finally(() => {
				clearInterval(renewTimer);
				this.#active.delete(runId);
				doneDeferred.resolve();
				if (!this.#closing) this.#poke();
			});
	}

	close(): Promise<void> {
		return this.#close();
	}

	readonly #close = closeOnce(async () => {
		this.#shutdown.abort(new Error("Engine closed"));
		this.#sweep?.cancel();
		this.#sweep = undefined;
		if (this.#pumpPromise) await this.#pumpPromise.catch((error) => this.#reportError(error));
		while (this.#active.size > 0) {
			const snapshot = [...this.#active.values()];
			for (const exec of snapshot) {
				exec.shutdownAborted = true;
				exec.infraController.abort(new EngineShutdownError());
			}
			await Promise.allSettled(snapshot.map((e) => e.done));
		}
		if (this.#unlisten) {
			await this.#unlisten().catch((error) => this.#reportError(error));
			this.#unlisten = undefined;
		}
		if (this.#ownsDb) await this.#db.close();
	});
}

export const postgresEngineFactory = defineEngineFactory<
	PostgresEngineOptions & { readonly db: PostgresDatabase },
	PostgresDurableEngine
>({
	name: "postgres",
	async create(options) {
		const { db, ...rest } = options;
		return PostgresDurableEngine.open(db, rest);
	},
});

export type { ListPostgresRunsOptions } from "./engine-records.ts";
