import {
	decodeSignalSubscriptions,
	useApplicationTransactionScope,
	type ApplicationTransactionScope,
	type RunTerminalParticipant,
	decodeCandidateOutcome,
	decodeRunOutcome,
	decodeRunSummary,
	type RunSummaryRow,
	drainsOwnedChildren,
	registerWorkflowDefinitions,
	selectWorkflowVersion,
	workflowRevision,
	resolveDefaultStepTimeout,
	encodeSignalSchemas,
	defineEngineFactory,
	decodeScheduleRecord,
	type ScheduleRow,
	nextScheduleRun,
	prepareSignal,
	WaitCycleError,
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
import { notifyObserver } from "@tome/core/watch";
import { type ActiveExecution, type ExecutionHost, cloneJson } from "./run-host.ts";
import { executeRun } from "./execute-run.ts";
import { PostgresScheduleStore } from "./schedule-store.ts";
import { applyRunMigration } from "./run-migration.ts";
import { LeaseLostError, EngineShutdownError } from "./execution-errors.ts";
import { createAsyncScope, raceWithAbort, randomUUID, scheduleDeadline } from "@tome/core/host";
import {
	applyPostgresMigrations,
	toNullableNumber,
	toNumber,
	validatePostgresChannel,
	validatePostgresSchemaPrefix,
	type PostgresDatabase,
	type PostgresExecutor,
	type PostgresValue,
} from "./database.ts";
import { postgresEngineMigrations } from "./store-schema.ts";
import {
	decodePgJournalEntry,
	decodePgRunRecord,
	type PgJournalRow,
	type PgRunRow,
	type PostgresJournalEntry,
	type PostgresRunRecord,
	type PostgresRunStatus,
} from "./engine-records.ts";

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

export type ListPostgresRunsOptions = {
	readonly status?: PostgresRunStatus | readonly PostgresRunStatus[];
	readonly workflow?: string;
	readonly concurrencyKey?: string;
	readonly parentRunId?: string;
	readonly limit?: number;
};

type LocalWaiter = {
	readonly resolve: (outcome: RunOutcome) => void;
	readonly reject: (error: unknown) => void;
};

function isSettledStatus(status: string): boolean {
	return status === "completed" || status === "failed" || status === "cancelled";
}

function stableAdvisoryLockKey(namespace: string, key: string): number {
	const text = `${namespace}:${key}`;
	let hash = 2166136261;
	for (let i = 0; i < text.length; i++) {
		hash ^= text.charCodeAt(i);
		hash = Math.imul(hash, 16777619);
	}
	return hash | 0;
}

export class PostgresDurableEngine implements DurableEngine {
	readonly buffersSignals = true;
	readonly validatesSignals = true;
	readonly supervisedChildren = true;
	readonly supportsSchedules = true;
	readonly durableStartIds?: true;

	readonly #db: PostgresDatabase;
	readonly #schedules: PostgresScheduleStore;
	readonly #p: string;
	readonly #workerId: string;
	readonly #worker: boolean;
	readonly #concurrency: number;
	readonly #leaseMs: number;
	readonly #pollIntervalMs: number;
	readonly #defaultStepTimeoutMs: number;
	readonly #missingCodePolicy: "fail" | "wait";
	readonly #maxReclaims: number;
	readonly #notifyChannel: string | undefined;
	readonly #ownsDb: boolean;
	readonly #now: () => number;
	readonly #uuid: () => string;
	readonly #onError: ((error: unknown) => void) | undefined;

	readonly #workflows = new Map<string, Map<number, WorkflowDefinition>>();
	readonly #activities: ActivityMap = Object.create(null);
	readonly #active = new Map<string, ActiveExecution>();
	readonly #waiters = new Map<string, Set<LocalWaiter>>();
	readonly #cleanupScope = createAsyncScope<boolean>();

	#unlisten: (() => Promise<void>) | undefined;
	#pumpScheduled = false;
	#pumping = false;
	#pumpAgain = false;
	#pumpPromise: Promise<void> | undefined;
	#sweepTimer: (() => void) | undefined;
	#sweepDueAt: number | undefined;
	readonly #shutdown = new AbortController();
	get #closing(): boolean {
		return this.#shutdown.signal.aborted;
	}
	#closePromise: Promise<void> | undefined;

	readonly #runHost: ExecutionHost;
	readonly #participants: readonly RunTerminalParticipant[];
	private constructor(db: PostgresDatabase, prefix: string, options: PostgresEngineOptions) {
		this.#db = db;
		this.#participants = options.terminalParticipants ?? [];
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
		this.#defaultStepTimeoutMs = resolveDefaultStepTimeout(options.defaultStepTimeoutMs);
		this.#missingCodePolicy = options.missingCodePolicy ?? "wait";
		this.#maxReclaims =
			options.maxReclaims === undefined
				? 5
				: Number.isFinite(options.maxReclaims)
					? Math.max(0, Math.floor(options.maxReclaims))
					: Number.POSITIVE_INFINITY;
		this.#notifyChannel =
			options.notifyChannel === false
				? undefined
				: validatePostgresChannel(options.notifyChannel ?? `${prefix}wakeup`);
		this.#ownsDb = options.ownsDb ?? false;
		this.#now = options.now ?? (() => Date.now());
		this.#schedules = new PostgresScheduleStore(db, prefix, this.#now);
		this.#uuid = options.uuid ?? (() => randomUUID());
		this.#onError = options.onError;
		this.#runHost = {
			active: this.#active,
			activities: this.#activities,
			admitRunTx: this.#admitRunTx.bind(this),
			assertLeaseTx: this.#assertLeaseTx.bind(this),
			assertNoWaitCycleTx: this.#assertNoWaitCycleTx.bind(this),
			cascadeCancelTx: this.#cascadeCancelTx.bind(this),
			cleanupScope: this.#cleanupScope,
			commitTerminalTx: this.#commitTerminalTx.bind(this),
			db: this.#db,
			defaultStepTimeoutMs: this.#defaultStepTimeoutMs,
			maxReclaims: this.#maxReclaims,
			missingCodePolicy: this.#missingCodePolicy,
			reportError: this.#reportError.bind(this),
			notifyChannelPeers: this.#notifyChannelPeers.bind(this),
			notifySettled: this.#notifySettled.bind(this),
			now: this.#now,
			prefix: this.#p,
			poke: this.#poke.bind(this),
			resolveWorkflow: this.#resolveWorkflow.bind(this),
			uuid: this.#uuid,
			workerId: this.#workerId,
			cancelRun: this.cancelRun.bind(this),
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
		registerWorkflowDefinitions(this.#workflows, definitions.workflows);
		Object.assign(this.#activities, definitions.activities);
		if (this.#worker) this.#poke();
	}

	async migrateRun(runId: string, options: MigrateRunOptions): Promise<boolean> {
		if (this.#closing) throw new Error("Engine is closed");
		if (!Number.isInteger(options.toVersion) || options.toVersion < 1) {
			throw new Error("Target workflow version must be a positive integer");
		}
		const migrated = await this.#db.transaction(async (tx) => {
			const row = (await tx.query<PgRunRow>(`SELECT * FROM ${this.#p}runs WHERE run_id = $1 FOR UPDATE`, [runId]))
				.rows[0];
			if (!row) return false;
			if (row.status !== "queued" && row.status !== "suspended") {
				throw new Error(
					`Cannot migrate run ${runId} in status "${row.status}"; only queued or suspended runs can be migrated`,
				);
			}
			if (toNumber(row.version) === options.toVersion) return false;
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
		if (migrated) {
			this.#poke();
			await this.#notifyChannelPeers("migrate");
		}
		return migrated;
	}

	async #admitRunTx<I extends EngineJsonValue>(
		tx: PostgresExecutor,
		options: StartRunOptions<I> & {
			readonly parentRunId?: string;
			readonly parentClosePolicy?: "cancel" | "abandon";
			readonly inheritedSupervision?: "drain";
			readonly cancelReason?: string;
		},
	): Promise<boolean> {
		const def = this.#resolveWorkflow(options.workflow, options.version);
		if (!def) {
			throw new Error(
				options.version === undefined
					? `Unknown workflow: ${options.workflow}`
					: `Unknown workflow: ${options.workflow} v${options.version}`,
			);
		}
		const now = this.#now();
		const supervision = drainsOwnedChildren(
			def.supervision,
			options.parentRunId === undefined || options.inheritedSupervision === "drain",
		)
			? "drain"
			: null;
		const res = await tx.query<{ run_id: string }>(
			`INSERT INTO ${this.#p}runs (
				run_id, workflow, version, concurrency_key, concurrency_acquired, status, input_json,
				trace_json, parent_run_id, parent_close_policy, supervision, signal_schemas_json,
				definition_revision, cancel_requested, created_at, updated_at, cancel_reason
			) VALUES ($1, $2, $3, $4, 0, 'queued', $5, $6, $7, $8, $9, $10, $12, $13, $11, $11, $14)
			ON CONFLICT (run_id) DO NOTHING
			RETURNING run_id`,
			[
				options.runId,
				options.workflow,
				def.version ?? 1,
				options.concurrencyKey ?? null,
				JSON.stringify(cloneJson(options.input)),
				options.trace === undefined ? null : JSON.stringify(options.trace),
				options.parentRunId ?? null,
				options.parentClosePolicy ?? null,
				supervision,
				encodeSignalSchemas(def),
				now,
				await workflowRevision(def),
				options.cancelReason === undefined ? 0 : 1,
				options.cancelReason ?? null,
			],
		);
		if (res.rows.length) await this.#prepareStart(tx, options);
		return res.rows.length > 0;
	}

	async #prepareStart(
		sql: PostgresExecutor,
		run: { runId: string; workflow: string; parentRunId?: string; restart?: true },
	) {
		for (const participant of this.#participants)
			await participant.beforeStart?.(
				{
					runId: run.runId,
					workflow: run.workflow,
					...(run.parentRunId === undefined ? {} : { parentRunId: run.parentRunId }),
					...(run.restart ? { restart: true } : {}),
				},
				{ kind: "postgres", owner: this.#db, sql },
			);
	}

	async #admitForOwnerTx<I extends EngineJsonValue>(
		tx: PostgresExecutor,
		ownerRunId: string,
		options: StartRunOptions<I>,
	) {
		const owner = (
			await tx.query<PgRunRow>(`SELECT * FROM ${this.#p}runs WHERE run_id = $1 FOR UPDATE`, [ownerRunId])
		).rows[0];
		if (!owner || isSettledStatus(owner.status)) return this.#admitRunTx(tx, options);
		const cancelling =
			toNumber(owner.cancel_requested) === 1 ||
			(owner.completion_json !== null && decodeCandidateOutcome(owner.completion_json).status !== "completed");
		return this.#admitRunTx(tx, {
			...options,
			parentRunId: ownerRunId,
			parentClosePolicy: "cancel",
			...(owner.supervision === "drain" ? { inheritedSupervision: "drain" } : {}),
			...(cancelling ? { cancelReason: owner.cancel_reason ?? "Owner run ended" } : {}),
		});
	}

	async startRunInTransaction<I extends EngineJsonValue>(
		transaction: { readonly scope: ApplicationTransactionScope },
		options: StartRunOptions<I>,
	) {
		const created = await this.#stage(transaction.scope, options);
		if (created === undefined) throw new Error("Run admission requires the same PostgreSQL adapter");
		return { runId: options.runId, created };
	}

	async startRunForOwnerInTransaction<I extends EngineJsonValue>(
		scope: ApplicationTransactionScope,
		ownerRunId: string,
		options: StartRunOptions<I>,
	) {
		return (await this.#stage(scope, options, ownerRunId)) !== undefined;
	}

	async #stage<I extends EngineJsonValue>(
		scope: ApplicationTransactionScope,
		options: StartRunOptions<I>,
		owner?: string,
	) {
		const active = useApplicationTransactionScope(scope);
		if (active.kind !== "postgres" || active.owner !== this.#db) return undefined;
		try {
			if (this.#closing) throw new Error("Engine is closed");
			const created =
				owner === undefined
					? await this.#admitRunTx(active.sql, options)
					: await this.#admitForOwnerTx(active.sql, owner, options);
			if (created)
				active.afterCommit(() => {
					this.#poke();
					void this.#notifyChannelPeers("start");
				});
			return created;
		} catch (error) {
			active.fail(error);
			throw error;
		}
	}

	async canOwnConversation(
		runId: string,
		scope?: import("@tome/core/engine").ApplicationTransactionScope,
	): Promise<boolean | undefined> {
		const active = scope && useApplicationTransactionScope(scope);
		if (active && (active.kind !== "postgres" || active.owner !== this.#db)) return undefined;
		const tx = active?.sql ?? this.#db;
		return (
			(
				await tx.query(
					`SELECT 1 FROM ${this.#p}runs WHERE run_id = $1 AND status IN ('queued','running','suspended') AND cancel_requested = 0 AND completion_json IS NULL${scope ? " FOR UPDATE" : ""}`,
					[runId],
				)
			).rows.length > 0
		);
	}

	async startRunForOwner<I extends EngineJsonValue>(ownerRunId: string, options: StartRunOptions<I>) {
		if (this.#closing) throw new Error("Engine is closed");
		const created = await this.#db.transaction((tx) => this.#admitForOwnerTx(tx, ownerRunId, options));
		if (created) {
			this.#poke();
			await this.#notifyChannelPeers("start");
		}
		return { runId: options.runId, created };
	}

	async startRun<I extends EngineJsonValue>(
		options: StartRunOptions<I>,
	): Promise<{ readonly runId: string; readonly created: boolean }> {
		if (this.#closing) throw new Error("Engine is closed");
		const created = await this.#db.transaction((tx) => this.#admitRunTx(tx, options));
		if (created) {
			this.#poke();
			await this.#notifyChannelPeers("start");
		}
		return { runId: options.runId, created };
	}

	async sendSignal<T extends EngineJsonValue>(
		options: SendSignalOptions<T>,
	): Promise<"delivered" | "duplicate" | "not_found" | "closed"> {
		if (this.#closing) return "closed";
		const outcome = await this.#db.transaction(async (tx) => {
			const now = this.#now();
			const row = (
				await tx.query<PgRunRow>(`SELECT * FROM ${this.#p}runs WHERE run_id = $1 FOR UPDATE`, [options.runId])
			).rows[0];
			if (!row) return "not_found" as const;
			if (isSettledStatus(row.status) || row.status === "completing") return "closed" as const;

			const def = this.#resolveWorkflow(row.workflow, toNumber(row.version));
			const { payload, validated } = prepareSignal(options, def?.signals, row.signal_schemas_json, cloneJson);
			const waits = (
				await tx.query<{ deadline_ms: number | string | null }>(
					`SELECT deadline_ms FROM ${this.#p}signal_waits WHERE run_id = $1 AND signal = $2 AND key = $3`,
					[options.runId, options.signal, options.key],
				)
			).rows;
			if (waits.length > 0 && waits.every((w) => w.deadline_ms !== null && toNumber(w.deadline_ms) <= now)) {
				return "closed" as const;
			}

			const inserted = await tx.query<{ run_id: string }>(
				`INSERT INTO ${this.#p}signals (run_id, signal, key, payload_json, validated, consumed, created_at)
				 VALUES ($1, $2, $3, $4, $5, 0, $6)
				 ON CONFLICT (run_id, signal, key) DO NOTHING
				 RETURNING run_id`,
				[options.runId, options.signal, options.key, JSON.stringify(payload), validated, now],
			);
			if (inserted.rows.length === 0) return "duplicate" as const;

			if (row.status === "suspended") {
				const waiting = row.waiting_signals_json ? decodeSignalSubscriptions(row.waiting_signals_json) : [];
				if (waiting.some((w) => w.signal === options.signal && w.key === options.key)) {
					await tx.query(
						`UPDATE ${this.#p}runs
						 SET status = 'queued', wake_at = NULL, waiting_signals_json = NULL, updated_at = $1
						 WHERE run_id = $2 AND status = 'suspended'`,
						[now, options.runId],
					);
				}
			}
			return "delivered" as const;
		});
		if (outcome === "delivered") {
			this.#poke();
			await this.#notifyChannelPeers("signal");
		}
		return outcome;
	}

	async getRun<R extends EngineJsonValue = EngineJsonValue>(
		runId: RunId<R>,
	): Promise<{ readonly status: "running" } | RunOutcome<R> | undefined> {
		const row = (await this.#db.query<PgRunRow>(`SELECT * FROM ${this.#p}runs WHERE run_id = $1`, [runId])).rows[0];
		if (!row) return undefined;
		const outcome = decodeRunOutcome<R>(row);
		return outcome ?? { status: "running" };
	}

	async getRunRecord(runId: string): Promise<PostgresRunRecord | undefined> {
		const row = (await this.#db.query<PgRunRow>(`SELECT * FROM ${this.#p}runs WHERE run_id = $1`, [runId])).rows[0];
		return row ? decodePgRunRecord(row) : undefined;
	}

	async listRunRecords(): Promise<readonly RunRecord[]> {
		const { rows } = await this.#db.query<RunSummaryRow>(
			`SELECT run_id, workflow, status, parent_run_id, parent_close_policy, supervision,
			        completion_json, output_json, error_json, cancel_reason
			   FROM ${this.#p}runs ORDER BY created_at ASC, run_id ASC`,
		);
		return rows.map(decodeRunSummary);
	}

	async listRuns(options: ListPostgresRunsOptions = {}): Promise<readonly PostgresRunRecord[]> {
		const clauses: string[] = [];
		const params: PostgresValue[] = [];
		if (options.status !== undefined) {
			const statuses = Array.isArray(options.status) ? options.status : [options.status];
			if (statuses.length === 0) return [];
			const placeholders = statuses.map((s) => {
				params.push(s);
				return `$${params.length}`;
			});
			clauses.push(`status IN (${placeholders.join(", ")})`);
		}
		if (options.workflow !== undefined) {
			params.push(options.workflow);
			clauses.push(`workflow = $${params.length}`);
		}
		if (options.concurrencyKey !== undefined) {
			params.push(options.concurrencyKey);
			clauses.push(`concurrency_key = $${params.length}`);
		}
		if (options.parentRunId !== undefined) {
			params.push(options.parentRunId);
			clauses.push(`parent_run_id = $${params.length}`);
		}
		const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
		const limitClause =
			options.limit !== undefined && Number.isFinite(options.limit)
				? `LIMIT ${Math.max(1, Math.trunc(options.limit))}`
				: "";
		const rows = (
			await this.#db.query<PgRunRow>(
				`SELECT * FROM ${this.#p}runs ${where} ORDER BY created_at ASC, run_id ASC ${limitClause}`,
				params,
			)
		).rows;
		return rows.map(decodePgRunRecord);
	}

	async getRunHistory(runId: string): Promise<readonly PostgresJournalEntry[]> {
		const rows = (
			await this.#db.query<PgJournalRow>(
				`SELECT * FROM ${this.#p}journal WHERE run_id = $1 ORDER BY created_at ASC, step_key ASC`,
				[runId],
			)
		).rows;
		return rows.map(decodePgJournalEntry);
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

	async #cascadeCancelTx(
		tx: PostgresExecutor,
		rootRunId: string,
		reason: string,
		now: number,
	): Promise<{
		settledImmediately: { readonly runId: string; readonly reason: string }[];
		needsExecution: { readonly runId: string }[];
	}> {
		const settledImmediately: { readonly runId: string; readonly reason: string }[] = [];
		const needsExecution: { readonly runId: string }[] = [];
		const queue = [rootRunId];
		const visited = new Set<string>();
		for (const currentId of queue) {
			if (visited.has(currentId)) continue;
			visited.add(currentId);
			const row = (
				await tx.query<PgRunRow>(`SELECT * FROM ${this.#p}runs WHERE run_id = $1 FOR UPDATE`, [currentId])
			).rows[0];
			if (!row || isSettledStatus(row.status)) continue;

			const children = (
				await tx.query<{ run_id: string }>(
					`SELECT run_id FROM ${this.#p}runs
					 WHERE parent_run_id = $1 AND parent_close_policy = 'cancel'
					   AND status NOT IN ('completed', 'failed', 'cancelled')`,
					[currentId],
				)
			).rows;
			for (const child of children) queue.push(child.run_id);

			// A first signal wait can suspend without writing a journal entry. Only an unclaimed run has no cleanup.
			if (row.status === "queued" && toNumber(row.lease_epoch) === 0 && children.length === 0) {
				await tx.query(
					`UPDATE ${this.#p}runs
					 SET status = 'cancelled', cancel_requested = 1, cancel_reason = $1,
					     concurrency_acquired = 0, wake_at = NULL, waiting_signals_json = NULL,
					     lease_owner = NULL, lease_expires_at = NULL, updated_at = $2, settled_at = $2
					 WHERE run_id = $3`,
					[reason, now, currentId],
				);
				await this.#wakeWaitersTx(tx, currentId, now);
				settledImmediately.push({ runId: currentId, reason });
			} else {
				const nextStatus = row.status === "suspended" ? "queued" : row.status;
				await tx.query(
					`UPDATE ${this.#p}runs
					 SET cancel_requested = 1, cancel_reason = COALESCE(cancel_reason, $1),
					     status = $2, wake_at = CASE WHEN status = 'suspended' THEN NULL ELSE wake_at END,
					     waiting_signals_json = CASE WHEN status = 'suspended' THEN NULL ELSE waiting_signals_json END,
					     updated_at = $3
					 WHERE run_id = $4`,
					[reason, nextStatus, now, currentId],
				);
				needsExecution.push({ runId: currentId });
			}
		}
		return { settledImmediately, needsExecution };
	}

	async cancelRun(runId: string, reason?: string): Promise<"cancelled" | "settled" | "not_found"> {
		if (this.#closing) throw new Error("Engine is closed");
		const now = this.#now();
		const res = await this.#db.transaction(async (tx) => {
			const row = (await tx.query<PgRunRow>(`SELECT * FROM ${this.#p}runs WHERE run_id = $1 FOR UPDATE`, [runId]))
				.rows[0];
			if (!row) return { status: "not_found" as const, settledImmediately: [], needsExecution: [] };
			if (isSettledStatus(row.status))
				return { status: "settled" as const, settledImmediately: [], needsExecution: [] };
			const cascaded = await this.#cascadeCancelTx(tx, runId, reason ?? `Run ${runId} cancelled`, now);
			return { status: "cancelled" as const, ...cascaded };
		});
		if (res.status !== "cancelled") return res.status;
		for (const item of res.settledImmediately) {
			this.#notifySettled(item.runId, { status: "cancelled", reason: item.reason });
		}
		for (const item of res.needsExecution.toReversed()) {
			const live = this.#active.get(item.runId);
			if (live && !live.controller.signal.aborted) {
				live.controller.abort(new Error(reason ?? `Run ${item.runId} cancelled`));
			}
		}
		this.#poke();
		await this.#notifyChannelPeers("cancel");
		if (this.#worker) {
			const settledTarget = res.needsExecution.map((i) => i.runId);
			if (settledTarget.length > 0) {
				await Promise.allSettled(settledTarget.map((id) => this.waitForRun(id)));
			}
		}
		return "cancelled";
	}

	async recover(options?: { readonly forceReclaimAll?: boolean }): Promise<number> {
		if (this.#closing) return 0;
		const now = this.#now();
		const cancelEffects: {
			settledImmediately: { readonly runId: string; readonly reason: string }[];
			needsExecution: { readonly runId: string }[];
		} = { settledImmediately: [], needsExecution: [] };
		const reclaimed = await this.#db.transaction(async (tx) => {
			const rows = options?.forceReclaimAll
				? (await tx.query<PgRunRow>(`SELECT * FROM ${this.#p}runs WHERE status = 'running' FOR UPDATE SKIP LOCKED`))
						.rows
				: (
						await tx.query<PgRunRow>(
							`SELECT * FROM ${this.#p}runs
							 WHERE status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at <= $1
							 FOR UPDATE SKIP LOCKED`,
							[now],
						)
					).rows;
			let count = 0;
			for (const row of rows) {
				if (this.#active.has(row.run_id) && !options?.forceReclaimAll) continue;
				const nextReclaims = toNumber(row.reclaim_count) + 1;
				if (Number.isFinite(this.#maxReclaims) && nextReclaims > this.#maxReclaims) {
					const ownedChildren = (
						await tx.query<{ run_id: string }>(
							`SELECT run_id FROM ${this.#p}runs
							 WHERE parent_run_id = $1 AND parent_close_policy = 'cancel'
							   AND status NOT IN ('completed', 'failed', 'cancelled')`,
							[row.run_id],
						)
					).rows;
					for (const child of ownedChildren) {
						const cascaded = await this.#cascadeCancelTx(
							tx,
							child.run_id,
							`Parent run ${row.run_id} exceeded restart limit`,
							now,
						);
						cancelEffects.settledImmediately.push(...cascaded.settledImmediately);
						cancelEffects.needsExecution.push(...cascaded.needsExecution);
					}
					const outcome = {
						status: "failed",
						error: {
							message: `Run exceeded maximum lease reclaims (${this.#maxReclaims})`,
							code: "RESTART_LIMIT",
						},
					} as const;
					await tx.query(`UPDATE ${this.#p}runs SET reclaim_count=$1 WHERE run_id=$2`, [nextReclaims, row.run_id]);
					if (row.supervision === "drain" && ownedChildren.length) {
						await tx.query(
							`UPDATE ${this.#p}runs SET status='completing', completion_json=$1, lease_owner=NULL, lease_expires_at=NULL,
							wake_at=NULL, waiting_signals_json=NULL, updated_at=$2 WHERE run_id=$3`,
							[JSON.stringify(outcome), now, row.run_id],
						);
					} else {
						await this.#commitTerminalTx(tx, row.run_id, outcome, now);
					}
				} else {
					await tx.query(
						`UPDATE ${this.#p}runs
						 SET status = 'queued', lease_owner = NULL, lease_expires_at = NULL,
						     reclaim_count = $1, updated_at = $2
						 WHERE run_id = $3`,
						[nextReclaims, now, row.run_id],
					);
				}
				count++;
			}
			return count;
		});
		for (const item of cancelEffects.settledImmediately) {
			this.#notifySettled(item.runId, { status: "cancelled", reason: item.reason });
		}
		for (const item of cancelEffects.needsExecution) {
			const live = this.#active.get(item.runId);
			if (live && !live.controller.signal.aborted) {
				live.controller.abort(new Error("Parent run exceeded restart limit"));
			}
		}
		if (reclaimed > 0) this.#poke();
		return reclaimed;
	}

	async requeueFailedRun(runId: string, options?: { readonly resetJournal?: boolean }): Promise<boolean> {
		if (this.#closing) throw new Error("Engine is closed");
		const now = this.#now();
		const ok = await this.#db.transaction(async (tx) => {
			const row = (await tx.query<PgRunRow>(`SELECT * FROM ${this.#p}runs WHERE run_id = $1 FOR UPDATE`, [runId]))
				.rows[0];
			if (!row || (row.status !== "failed" && row.status !== "cancelled")) return false;
			await this.#prepareStart(tx, {
				runId,
				workflow: row.workflow,
				...(row.parent_run_id === null ? {} : { parentRunId: row.parent_run_id }),
				restart: true,
			});
			if (options?.resetJournal) {
				await tx.query(`DELETE FROM ${this.#p}journal WHERE run_id = $1`, [runId]);
				await tx.query(`UPDATE ${this.#p}signals SET consumed = 0, consumed_by = NULL WHERE run_id = $1`, [runId]);
			} else {
				await tx.query(
					`DELETE FROM ${this.#p}journal WHERE run_id = $1 AND (status = 'err' OR kind IN ('wait_child', 'wait_any_child'))`,
					[runId],
				);
			}
			await tx.query(`DELETE FROM ${this.#p}step_attempts WHERE run_id = $1`, [runId]);
			await tx.query(`DELETE FROM ${this.#p}signal_waits WHERE run_id = $1`, [runId]);
			await tx.query(
				`UPDATE ${this.#p}runs
				 SET status = 'queued', output_json = NULL, error_json = NULL, completion_json = NULL,
				     cancel_requested = 0, cancel_reason = NULL, reclaim_count = 0,
				     lease_owner = NULL, lease_expires_at = NULL, wake_at = NULL,
				     waiting_signals_json = NULL, settled_at = NULL, updated_at = $1
				 WHERE run_id = $2`,
				[now, runId],
			);
			return true;
		});
		if (ok) {
			this.#poke();
			await this.#notifyChannelPeers("requeue");
		}
		return ok;
	}

	async createSchedule<I extends EngineJsonValue>(options: CreateScheduleOptions<I>): Promise<ScheduleRecord> {
		if (this.#closing) throw new Error("Engine is closed");
		const result = await this.#schedules.create(options);
		if (result.created && !result.record.paused) {
			this.#poke();
			await this.#notifyChannelPeers("schedule");
		}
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
		if (this.#closing) throw new Error("Engine is closed");
		const updated = await this.#schedules.update(scheduleId, patch);
		if (updated && !updated.paused) this.#poke();
		return updated;
	}

	async pauseSchedule(scheduleId: string): Promise<boolean> {
		if (this.#closing) throw new Error("Engine is closed");
		return this.#schedules.pause(scheduleId);
	}

	async resumeSchedule(scheduleId: string): Promise<boolean> {
		if (this.#closing) throw new Error("Engine is closed");
		const resumed = await this.#schedules.resume(scheduleId);
		if (resumed) this.#poke();
		return resumed;
	}

	async deleteSchedule(scheduleId: string): Promise<boolean> {
		if (this.#closing) throw new Error("Engine is closed");
		return this.#schedules.delete(scheduleId);
	}

	async triggerSchedule(scheduleId: string): Promise<ScheduleTriggerResult> {
		if (this.#closing) throw new Error("Engine is closed");
		const now = this.#now();
		const cancelEffects: {
			settledImmediately: { readonly runId: string; readonly reason: string }[];
			needsExecution: { readonly runId: string }[];
		} = { settledImmediately: [], needsExecution: [] };

		const result = await this.#db.transaction(async (tx): Promise<ScheduleTriggerResult> => {
			const row = (
				await tx.query<ScheduleRow<string | number>>(
					`SELECT * FROM ${this.#p}schedules WHERE schedule_id = $1 FOR UPDATE`,
					[scheduleId],
				)
			).rows[0];
			if (!row) throw new Error(`Unknown schedule: ${scheduleId}`);
			const record = decodeScheduleRecord(row);
			if (record.maxRuns !== undefined && record.runCount >= record.maxRuns) {
				await tx.query(
					`UPDATE ${this.#p}schedules SET paused = 1, next_run_at = NULL, updated_at = $1 WHERE schedule_id = $2`,
					[now, scheduleId],
				);
				return { scheduleId, scheduledFor: now, action: "completed_cap" };
			}
			if (record.lastRunId !== undefined && record.overlap !== "allow") {
				const prev = (
					await tx.query<{ status: string }>(`SELECT status FROM ${this.#p}runs WHERE run_id = $1`, [
						record.lastRunId,
					])
				).rows[0];
				if (prev && !isSettledStatus(prev.status)) {
					if (record.overlap === "skip") return { scheduleId, scheduledFor: now, action: "skipped_overlap" };
					const cascaded = await this.#cascadeCancelTx(
						tx,
						record.lastRunId,
						`Superseded by schedule ${scheduleId}`,
						now,
					);
					cancelEffects.settledImmediately.push(...cascaded.settledImmediately);
					cancelEffects.needsExecution.push(...cascaded.needsExecution);
				}
			}
			const runId = `sched:${scheduleId}:manual:${now}:${this.#uuid()}`;
			await this.#admitRunTx(tx, {
				runId,
				workflow: record.workflow,
				...(record.version === undefined ? {} : { version: record.version }),
				...(record.concurrencyKey === undefined ? {} : { concurrencyKey: record.concurrencyKey }),
				input: record.input,
			});
			const nextCount = record.runCount + 1;
			const reachedCap = record.maxRuns !== undefined && nextCount >= record.maxRuns;
			await tx.query(
				`UPDATE ${this.#p}schedules
				 SET last_run_at = $1, last_run_id = $2, run_count = $3, paused = $4, next_run_at = $5, updated_at = $1
				 WHERE schedule_id = $6`,
				[
					now,
					runId,
					nextCount,
					reachedCap ? 1 : toNumber(row.paused),
					reachedCap ? null : toNullableNumber(row.next_run_at),
					scheduleId,
				],
			);
			return { scheduleId, scheduledFor: now, action: "started", runId };
		});

		for (const item of cancelEffects.settledImmediately) {
			this.#notifySettled(item.runId, { status: "cancelled", reason: item.reason });
		}
		for (const item of cancelEffects.needsExecution) {
			const live = this.#active.get(item.runId);
			if (live && !live.controller.signal.aborted) {
				live.controller.abort(new Error(`Superseded by schedule ${scheduleId}`));
			}
		}
		if (result.action === "started") {
			this.#poke();
			await this.#notifyChannelPeers("schedule");
		}
		return result;
	}

	async #fireDueSchedules(): Promise<void> {
		if (!this.#worker || this.#closing || this.#workflows.size === 0) return;
		const now = this.#now();
		const cancelEffects: {
			settledImmediately: { readonly runId: string; readonly reason: string }[];
			needsExecution: { readonly runId: string }[];
		} = { settledImmediately: [], needsExecution: [] };

		await this.#db.transaction(async (tx) => {
			const dueRows = (
				await tx.query<ScheduleRow<string | number>>(
					`SELECT * FROM ${this.#p}schedules
					 WHERE paused = 0 AND next_run_at IS NOT NULL AND next_run_at <= $1
					 ORDER BY next_run_at ASC, schedule_id ASC
					 FOR UPDATE SKIP LOCKED`,
					[now],
				)
			).rows;
			for (const row of dueRows) {
				const record = decodeScheduleRecord(row);
				if (!this.#resolveWorkflow(record.workflow, record.version)) continue;
				const scheduledFor = record.nextRunAt;
				if (scheduledFor === undefined) throw new Error("Due schedule has no next run time");
				if (record.maxRuns !== undefined && record.runCount >= record.maxRuns) {
					await tx.query(
						`UPDATE ${this.#p}schedules SET paused = 1, next_run_at = NULL, updated_at = $1 WHERE schedule_id = $2`,
						[now, record.scheduleId],
					);
					continue;
				}
				const following = nextScheduleRun(record.spec, Math.max(now, scheduledFor));
				if (record.misfire === "skip" && nextScheduleRun(record.spec, scheduledFor) <= now) {
					await tx.query(
						`UPDATE ${this.#p}schedules SET next_run_at = $1, updated_at = $2 WHERE schedule_id = $3`,
						[following, now, record.scheduleId],
					);
					continue;
				}
				if (record.lastRunId !== undefined && record.overlap !== "allow") {
					const prev = (
						await tx.query<{ status: string }>(`SELECT status FROM ${this.#p}runs WHERE run_id = $1`, [
							record.lastRunId,
						])
					).rows[0];
					if (prev && !isSettledStatus(prev.status)) {
						if (record.overlap === "skip") {
							await tx.query(
								`UPDATE ${this.#p}schedules SET next_run_at = $1, updated_at = $2 WHERE schedule_id = $3`,
								[following, now, record.scheduleId],
							);
							continue;
						}
						const cascaded = await this.#cascadeCancelTx(
							tx,
							record.lastRunId,
							`Superseded by schedule ${record.scheduleId}`,
							now,
						);
						cancelEffects.settledImmediately.push(...cascaded.settledImmediately);
						cancelEffects.needsExecution.push(...cascaded.needsExecution);
					}
				}
				const runId = `sched:${record.scheduleId}:${scheduledFor}`;
				const created = await this.#admitRunTx(tx, {
					runId,
					workflow: record.workflow,
					...(record.version === undefined ? {} : { version: record.version }),
					...(record.concurrencyKey === undefined ? {} : { concurrencyKey: record.concurrencyKey }),
					input: record.input,
				});
				const nextCount = record.runCount + (created ? 1 : 0);
				const reachedCap = record.maxRuns !== undefined && nextCount >= record.maxRuns;
				await tx.query(
					`UPDATE ${this.#p}schedules
					 SET last_run_at = $1, last_run_id = $2, run_count = $3, paused = $4, next_run_at = $5, updated_at = $6
					 WHERE schedule_id = $7`,
					[
						scheduledFor,
						runId,
						nextCount,
						reachedCap ? 1 : 0,
						reachedCap ? null : following,
						now,
						record.scheduleId,
					],
				);
			}
		});

		for (const item of cancelEffects.settledImmediately) {
			this.#notifySettled(item.runId, { status: "cancelled", reason: item.reason });
		}
		for (const item of cancelEffects.needsExecution) {
			const live = this.#active.get(item.runId);
			if (live && !live.controller.signal.aborted) {
				live.controller.abort(new Error("Superseded by schedule"));
			}
		}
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

	#ensureSweepTimer(delayMs?: number): void {
		if (this.#closing) return;
		const delay = Math.max(5, Math.min(2_147_483_647, this.#pollIntervalMs, delayMs ?? this.#pollIntervalMs));
		const dueAt = Date.now() + delay;
		if (this.#sweepTimer !== undefined && this.#sweepDueAt !== undefined && this.#sweepDueAt <= dueAt) return;
		this.#sweepTimer?.();
		this.#sweepDueAt = dueAt;
		this.#sweepTimer = scheduleDeadline(dueAt, () => {
			this.#sweepTimer = undefined;
			this.#sweepDueAt = undefined;
			this.#poke();
		});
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

	async #pump(): Promise<void> {
		if (this.#closing || this.#pumping) return;
		this.#pumping = true;
		const work = (async () => {
			try {
				do {
					this.#pumpAgain = false;
					await this.#notifyExternalWaiters();
					await this.#propagateRemoteCancellations();
					if (!this.#closing && this.#worker && this.#workflows.size > 0) {
						await this.#wakeDueSuspendedRuns();
						await this.#reclaimExpiredLeases();
						await this.#fireDueSchedules();
						await this.#drainCompletingRuns();
						while (!this.#closing && this.#active.size < this.#concurrency) {
							const claimed = await this.#claimNextRun();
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
		const settled: { readonly runId: string; readonly outcome: RunOutcome }[] = [];
		await this.#db.transaction(async (tx) => {
			const candidates = (
				await tx.query<PgRunRow>(
					`SELECT r.* FROM ${this.#p}runs r
					 WHERE r.status = 'completing'
					   AND NOT EXISTS (
					     SELECT 1 FROM ${this.#p}runs c
					     WHERE c.parent_run_id = r.run_id
					       AND c.parent_close_policy = 'cancel'
					       AND c.status NOT IN ('completed', 'failed', 'cancelled')
					   )
					 FOR UPDATE SKIP LOCKED`,
				)
			).rows;
			for (const row of candidates) {
				if (row.completion_json === null) throw new Error(`Completing run ${row.run_id} has no saved outcome`);
				const outcome: RunOutcome =
					toNumber(row.cancel_requested) === 1
						? { status: "cancelled", ...(row.cancel_reason === null ? {} : { reason: row.cancel_reason }) }
						: decodeCandidateOutcome(row.completion_json);
				await this.#commitTerminalTx(tx, row.run_id, outcome, now);
				settled.push({ runId: row.run_id, outcome });
			}
		});
		for (const item of settled) {
			this.#notifySettled(item.runId, item.outcome);
		}
		if (settled.length > 0) this.#poke();
	}

	async #claimNextRun(): Promise<PgRunRow | undefined> {
		const now = this.#now();
		const leaseExpiresAt = now + this.#leaseMs;
		const registeredPairs: [string, number][] = [];
		const migratableBounds: [string, number][] = [];
		for (const [name, versions] of this.#workflows) {
			let latest: WorkflowDefinition | undefined;
			let maxVer = -1;
			for (const [ver, wf] of versions) {
				registeredPairs.push([name, ver]);
				if (ver > maxVer) {
					maxVer = ver;
					latest = wf;
				}
			}
			if (latest?.migrate !== undefined || this.#missingCodePolicy === "fail") migratableBounds.push([name, maxVer]);
		}
		if (registeredPairs.length === 0) return undefined;

		return this.#db.transaction(async (tx) => {
			const params: PostgresValue[] = [];
			const pairClauses = [
				...registeredPairs.map(([wf, ver]) => {
					params.push(wf, ver);
					return `(r.workflow = $${params.length - 1} AND r.version = $${params.length})`;
				}),
				...migratableBounds.map(([wf, maxVer]) => {
					params.push(wf, maxVer);
					return `(r.workflow = $${params.length - 1} AND r.version < $${params.length})`;
				}),
			];
			params.push(JSON.stringify(Object.keys(this.#activities)));
			const rows = (
				await tx.query<PgRunRow>(
					`SELECT r.* FROM ${this.#p}runs r
					 WHERE (r.status = 'queued' OR (r.status = 'suspended' AND r.waiting_activities_json::jsonb ?| ARRAY(SELECT jsonb_array_elements_text($${params.length}::jsonb))))
					   AND (${pairClauses.join(" OR ")})
					 ORDER BY r.created_at ASC, r.run_id ASC
					 LIMIT 64
					 FOR UPDATE SKIP LOCKED`,
					params,
				)
			).rows;

			for (const candidate of rows) {
				if (candidate.concurrency_key !== null && toNumber(candidate.concurrency_acquired) === 0) {
					const available = await this.#concurrencyKeyAvailableTx(tx, candidate);
					if (!available) continue;
				}
				const nextEpoch = toNumber(candidate.lease_epoch) + 1;
				const updated = (
					await tx.query<PgRunRow>(
						`UPDATE ${this.#p}runs
						 SET status = 'running', waiting_activities_json = NULL, concurrency_acquired = CASE WHEN concurrency_key IS NOT NULL THEN 1 ELSE 0 END,
						     lease_owner = $1, lease_expires_at = $2, lease_epoch = $3, updated_at = $4
						 WHERE run_id = $5 AND status = $6
						 RETURNING *`,
						[this.#workerId, leaseExpiresAt, nextEpoch, now, candidate.run_id, candidate.status],
					)
				).rows[0];
				if (updated) {
					await this.#prepareStart(tx, {
						runId: updated.run_id,
						workflow: updated.workflow,
						...(updated.parent_run_id === null ? {} : { parentRunId: updated.parent_run_id }),
					});
					return updated;
				}
			}
			return undefined;
		});
	}

	async #ancestorRunIdsTx(tx: PostgresExecutor, runId: string, parentRunId: string | null): Promise<Set<string>> {
		const ancestors = new Set<string>([runId]);
		let parentId = parentRunId;
		while (parentId !== null && !ancestors.has(parentId)) {
			ancestors.add(parentId);
			const parentRow = (
				await tx.query<{ parent_run_id: string | null }>(
					`SELECT parent_run_id FROM ${this.#p}runs WHERE run_id = $1`,
					[parentId],
				)
			).rows[0];
			parentId = parentRow?.parent_run_id ?? null;
		}
		return ancestors;
	}

	async #concurrencyKeyAvailableTx(tx: PostgresExecutor, candidate: PgRunRow): Promise<boolean> {
		if (candidate.concurrency_key === null) return true;
		await tx.query("SELECT pg_advisory_xact_lock($1)", [
			stableAdvisoryLockKey(`${this.#p}ck`, candidate.concurrency_key),
		]);
		const ancestors = await this.#ancestorRunIdsTx(tx, candidate.run_id, candidate.parent_run_id);
		const holders = (
			await tx.query<{ run_id: string }>(
				`SELECT run_id FROM ${this.#p}runs
				 WHERE concurrency_key = $1 AND concurrency_acquired = 1 AND status NOT IN ('completed', 'failed', 'cancelled')`,
				[candidate.concurrency_key],
			)
		).rows;
		for (const holder of holders) {
			if (!ancestors.has(holder.run_id)) return false;
		}
		return true;
	}

	async #scheduleNextSweep(): Promise<void> {
		if (this.#closing) return;
		if (!this.#worker) {
			if (this.#waiters.size > 0) this.#ensureSweepTimer();
			return;
		}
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
		if (soonest !== undefined || this.#waiters.size > 0) {
			this.#ensureSweepTimer(soonest);
		}
	}

	async #wakeWaitersTx(tx: PostgresExecutor, targetRunId: string, now: number): Promise<void> {
		await tx.query(
			`WITH cleared_signals AS (
				DELETE FROM ${this.#p}signal_waits WHERE run_id = $1
			), released AS (
				DELETE FROM ${this.#p}waiters WHERE target_run_id = $1 OR waiter_run_id = $1
				RETURNING waiter_run_id
			)
			UPDATE ${this.#p}runs
			SET status = 'queued', wake_at = NULL, waiting_signals_json = NULL, updated_at = $2
			WHERE status = 'suspended' AND run_id <> $1 AND run_id IN (SELECT waiter_run_id FROM released)`,
			[targetRunId, now],
		);
	}

	async #commitTerminalTx(tx: PostgresExecutor, runId: string, outcome: RunOutcome, now: number): Promise<void> {
		if (outcome.status === "completed") {
			await tx.query(
				`UPDATE ${this.#p}runs
				 SET status = 'completed', output_json = $1, error_json = NULL, completion_json = NULL,
				     concurrency_acquired = 0, lease_owner = NULL, lease_expires_at = NULL,
				     wake_at = NULL, waiting_signals_json = NULL, updated_at = $2, settled_at = $2
				 WHERE run_id = $3`,
				[JSON.stringify(cloneJson(outcome.value)), now, runId],
			);
		} else if (outcome.status === "failed") {
			await tx.query(
				`UPDATE ${this.#p}runs
				 SET status = 'failed', error_json = $1, completion_json = NULL,
				     concurrency_acquired = 0, lease_owner = NULL, lease_expires_at = NULL,
				     wake_at = NULL, waiting_signals_json = NULL, updated_at = $2, settled_at = $2
				 WHERE run_id = $3`,
				[JSON.stringify(outcome.error), now, runId],
			);
		} else {
			await tx.query(
				`UPDATE ${this.#p}runs
				 SET status = 'cancelled', cancel_requested = 1, cancel_reason = COALESCE(cancel_reason, $1),
				     completion_json = NULL, concurrency_acquired = 0, lease_owner = NULL, lease_expires_at = NULL,
				     wake_at = NULL, waiting_signals_json = NULL, updated_at = $2, settled_at = $2
				 WHERE run_id = $3`,
				[outcome.reason ?? null, now, runId],
			);
		}

		if (this.#participants.length) {
			const row = (
				await tx.query<Pick<PgRunRow, "workflow" | "parent_run_id">>(
					`SELECT workflow,parent_run_id FROM ${this.#p}runs WHERE run_id=$1`,
					[runId],
				)
			).rows[0];
			if (!row) throw new Error(`Missing run during settlement: ${runId}`);
			for (const participant of this.#participants)
				await participant.beforeTerminal(
					{
						runId,
						outcome,
						workflow: row.workflow,
						...(row.parent_run_id === null ? {} : { parentRunId: row.parent_run_id }),
					},
					{ kind: "postgres", owner: this.#db, sql: tx },
				);
		}
		await this.#wakeWaitersTx(tx, runId, now);
	}

	async #assertNoWaitCycleTx(
		tx: PostgresExecutor,
		waiterRunId: string,
		targetRunIds: readonly string[],
	): Promise<void> {
		await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${this.#p}waiters`]);
		for (const targetRunId of targetRunIds) {
			if (targetRunId === waiterRunId) throw new WaitCycleError(waiterRunId, targetRunId);
			const cycle = (
				await tx.query<{ cycle: number }>(
					`WITH RECURSIVE dependents(id) AS (
						SELECT $1::text
						UNION
						SELECT edge.id FROM dependents d CROSS JOIN LATERAL (
							SELECT w.waiter_run_id FROM ${this.#p}waiters w WHERE w.target_run_id=d.id
							UNION ALL
							SELECT p.run_id FROM ${this.#p}runs c JOIN ${this.#p}runs p ON p.run_id=c.parent_run_id
							WHERE c.run_id=d.id AND c.parent_close_policy='cancel' AND p.supervision='drain'
							  AND c.status NOT IN ('completed','cancelled','failed')
							  AND p.status NOT IN ('completed','cancelled','failed')
						) AS edge(id)
					) SELECT 1 AS cycle FROM dependents WHERE id=$2 LIMIT 1`,
					[waiterRunId, targetRunId],
				)
			).rows[0];
			if (cycle) throw new WaitCycleError(waiterRunId, targetRunId);
		}
	}

	async #assertLeaseTx(tx: PostgresExecutor, runId: string, epoch: number): Promise<void> {
		const row = (
			await tx.query<{ ok: number }>(
				`SELECT 1 AS ok FROM ${this.#p}runs
				 WHERE run_id = $1 AND status = 'running' AND lease_owner = $2 AND lease_epoch = $3
				 FOR UPDATE`,
				[runId, this.#workerId, epoch],
			)
		).rows[0];
		if (!row) throw new LeaseLostError(runId);
	}

	#launchRun(row: PgRunRow): void {
		const runId = row.run_id;
		const leaseEpoch = toNumber(row.lease_epoch);
		const controller = new AbortController();
		const infraController = new AbortController();
		if (toNumber(row.cancel_requested) === 1) {
			controller.abort(new Error(row.cancel_reason ?? `Run ${runId} cancelled`));
		}
		const doneDeferred = Promise.withResolvers<void>();
		const exec: ActiveExecution = {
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

	async close(): Promise<void> {
		if (this.#closePromise) return this.#closePromise;
		this.#shutdown.abort(new Error("Engine closed"));
		this.#closePromise = (async () => {
			this.#sweepTimer?.();
			this.#sweepTimer = undefined;
			this.#sweepDueAt = undefined;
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
		})();
		return this.#closePromise;
	}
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
