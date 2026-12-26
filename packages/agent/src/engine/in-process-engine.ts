import { memoryObservations } from "./memory-observations.ts";
import { MemoryRunQueue } from "./memory-run-queue.ts";
import { cancelMemoryRun, readMemoryRun, waitForMemoryRun, closeMemoryRuns, settleMemoryRun } from "./memory-runs.ts";
import { snapshotScheduleOptions } from "@tome/core";
import {
	requireWorkflow,
	startMemoryRun,
	createMemoryRun,
	attachOwnedRun,
	type MemoryParent,
} from "./memory-admission.ts";
import { closeOnce, notifyObserver } from "@tome/spine/observer";
import { type InProcessHost, type LiveRun, createInProcessContext } from "./in-process-context.ts";
import {
	extractErrorMeta,
	snapshotRunOptions,
	registerWorkflowDefinitions,
	selectWorkflowVersion,
	resolveDefaultStepTimeout,
	assertScheduleId,
	snapshotScheduleFilter,
	createScheduleRecord,
	updateScheduleRecord,
	nextScheduleRun,
	prepareMemoryStart,
	prepareSignal,
	snapshotSignalOptions,
	useApplicationTransactionScope,
	type TaskGraph,
	type TaskTree,
	type ActivityMap,
	type ApplicationTransactionScope,
	type ChildRunOptions,
	type CreateScheduleOptions,
	type DurableEngine,
	type EngineJsonValue,
	type ListSchedulesOptions,
	type RunId,
	type RunOutcome,
	type RunRecord,
	type RunTerminalParticipant,
	type ScheduleRecord,
	type ScheduleTriggerResult,
	type SendSignalOptions,
	type StartRunOptions,
	type UpdateScheduleOptions,
	type WorkflowDefinition,
} from "@tome/core/engine";
import { createAsyncScope, randomUUID, scheduleDeadline } from "@tome/spine/platform";
import { cloneJson, copyJson } from "@tome/spine/json";
import type { SnapshotSource } from "@tome/spine/state";

/** Configure local workflow execution and step deadlines. */
export type InProcessEngineOptions = {
	readonly now?: () => number;
	readonly uuid?: () => string;
	readonly maxSettledRuns?: number;
	/** Default step timeout in milliseconds when StepOptions.timeoutMs is omitted. Defaults to 300000ms (5m); pass 0 to disable. */
	readonly defaultStepTimeoutMs?: number;
	readonly terminalParticipants?: readonly RunTerminalParticipant[];
	readonly onError?: (error: unknown) => void;
};

type ScheduleEntry = {
	record: ScheduleRecord;
	cancelTimer?: () => void;
	admission?: Promise<void>;
};

function pauseSchedule({ nextRunAt: _next, ...schedule }: ScheduleRecord, updatedAt: number): ScheduleRecord {
	return { ...schedule, paused: true, updatedAt };
}

/** Run workflows inside the current process. Use a persistent engine if unfinished work must survive a restart. */
export class InProcessEngine implements DurableEngine {
	readonly supervisedChildren = true;
	readonly buffersSignals = true;
	readonly validatesSignals = true;
	readonly supportsSchedules = true;
	readonly #workflows = new Map<string, Map<number, WorkflowDefinition>>();
	readonly #activities: ActivityMap = Object.create(null);
	readonly #schedules = new Map<string, ScheduleEntry>();
	readonly #runs = new Map<string, LiveRun>();
	readonly #startingRuns = new Map<string, Promise<void>>();
	readonly #transactionStarts = new WeakMap<
		ReturnType<typeof useApplicationTransactionScope>,
		Map<string, { run: LiveRun; ready: Promise<void> }>
	>();
	readonly #queue = new MemoryRunQueue<LiveRun>({
		related: (a, b) => a.ancestorRunIds.has(b.runId) || b.ancestorRunIds.has(a.runId),
		changed: () => this.#observations.changed(),
		execute: (run) => this.#execute(run),
		cancel: (run) =>
			this.#complete(run, {
				status: "cancelled",
				...(run.cancelReason === undefined ? {} : { reason: run.cancelReason }),
			}),
	});
	readonly #settledOrder: string[] = [];
	#oldest = 0;
	readonly #host: InProcessHost;
	readonly #closeController = new AbortController();
	readonly #now: () => number;
	readonly #maxSettledRuns: number;
	readonly #terminalParticipants: readonly RunTerminalParticipant[];
	readonly #onError: ((error: unknown) => void) | undefined;
	readonly #observations = memoryObservations(this.#runs, {
		closed: () => this.#closed,
		onError: (error) => this.#onError?.(error),
	});
	#closed = false;

	constructor(options: InProcessEngineOptions = {}) {
		this.#now = options.now ?? Date.now;
		this.#maxSettledRuns = options.maxSettledRuns ?? 1_000;
		const defaultStepTimeoutMs = resolveDefaultStepTimeout(options.defaultStepTimeoutMs);
		this.#terminalParticipants = options.terminalParticipants ?? [];
		this.#onError = options.onError;
		this.#host = {
			activities: this.#activities,
			runs: this.#runs,
			closed: this.#closeController.signal,
			defaultStepTimeoutMs,
			transactionOwner: this,
			signalScope: createAsyncScope(),
			onError: (error) => this.#onError?.(error),
			now: this.#now,
			uuid: options.uuid ?? randomUUID,
			changed: () => this.#observations.changed(),
			startChild: (options, link) => this.#startRunInternal(options, link),
			waitForRun: this.waitForRun.bind(this),
			cancelRun: this.cancelRun.bind(this),
		};
	}

	subscribeChanges(listener: () => void): () => void {
		return this.#observations.subscribe(listener);
	}
	async getRunRecord(runId: string): Promise<RunRecord | undefined> {
		return this.#observations.get(runId);
	}
	taskGraphSource(): SnapshotSource<TaskGraph> {
		return this.#observations.graph();
	}
	taskTreeSource(rootRunId: string): SnapshotSource<TaskTree> {
		return this.#observations.tree(rootRunId);
	}

	async listRunRecords(): Promise<readonly RunRecord[]> {
		const records = await Promise.all([...this.#runs.keys()].map((id) => this.getRunRecord(id)));
		return records.filter((record): record is RunRecord => record !== undefined);
	}

	register(definitions: {
		readonly workflows: readonly WorkflowDefinition[];
		readonly activities: ActivityMap;
	}): void {
		if (this.#closed) throw new Error("Engine is closed");
		const handlers = registerWorkflowDefinitions(this.#workflows, definitions.workflows, definitions.activities);
		Object.assign(this.#activities, handlers);
	}

	async startRunForOwner<I extends EngineJsonValue>(ownerRunId: string, options: StartRunOptions<I>) {
		return this.#startRunInternal(options, { kind: "conversation", id: ownerRunId });
	}

	async canOwnConversation(runId: string, token?: ApplicationTransactionScope): Promise<boolean | undefined> {
		const scope = token && useApplicationTransactionScope(token);
		if (scope && scope.kind !== "memory") return undefined;
		const staged = scope && this.#transactionStarts.get(scope)?.get(runId);
		const run = staged?.run ?? this.#runs.get(runId);
		const live = () => run !== undefined && !run.outcome && !run.candidateOutcome && !run.controller.signal.aborted;
		if (!live()) return false;
		scope?.validate(() => {
			if (!live()) throw new Error("Conversation owner is no longer active");
		});
		return true;
	}

	async startRun<I extends EngineJsonValue>(
		options: StartRunOptions<I>,
	): Promise<{ readonly runId: string; readonly created: boolean }> {
		return this.#startRunInternal(options);
	}

	async startRunForOwnerInTransaction<I extends EngineJsonValue>(
		token: ApplicationTransactionScope,
		ownerRunId: string,
		options: StartRunOptions<I>,
	): Promise<boolean> {
		if (useApplicationTransactionScope(token).kind !== "memory") return false;
		await this.#stageRun(token, options, ownerRunId);
		return true;
	}

	/** Publish a registered workflow only if the owning application transaction commits. */
	async startRunInTransaction<I extends EngineJsonValue>(
		transaction: { readonly scope: ApplicationTransactionScope },
		options: StartRunOptions<I>,
	): Promise<{ readonly runId: string; readonly created: boolean }> {
		return this.#stageRun(transaction.scope, options);
	}

	async #stageRun<I extends EngineJsonValue>(
		token: ApplicationTransactionScope,
		request: StartRunOptions<I>,
		ownerRunId?: string,
	): Promise<{ readonly runId: string; readonly created: boolean }> {
		const scope = useApplicationTransactionScope(token);
		if (scope.kind !== "memory") throw new Error("In-process admission requires a memory transaction");
		let prepared: PromiseWithResolvers<void> | undefined;
		try {
			if (this.#closed) throw new Error("Engine is closed");
			const options = snapshotRunOptions(request);
			const { runId } = options;
			if (this.#runs.has(runId)) return { runId, created: false };
			let starts = this.#transactionStarts.get(scope);
			if (!starts) {
				starts = new Map();
				this.#transactionStarts.set(scope, starts);
			}
			const existing = starts.get(runId);
			if (existing) {
				await existing.ready;
				scope.assertActive();
				return { runId, created: false };
			}
			const definition = requireWorkflow(this.#workflows.get(options.workflow), options);
			const candidate =
				ownerRunId === undefined ? undefined : (starts.get(ownerRunId)?.run ?? this.#runs.get(ownerRunId));
			const owner = candidate?.outcome === undefined ? candidate : undefined;
			const live = this.#createLiveRun(options, definition, owner, owner ? "cancel" : undefined);
			prepared = Promise.withResolvers<void>();
			prepared.promise.catch(() => {});
			starts.set(runId, { run: live, ready: prepared.promise });
			let applyStart: (() => void) | undefined;
			scope.validate(() => {
				if (!applyStart) throw new Error(`Run ${runId} admission is still pending`);
				if (this.#closed) throw new Error("Engine is closed");
				if (owner?.outcome !== undefined)
					throw new Error("Conversation owner settled during admission; retry the transaction");
				if (this.#runs.has(live.runId))
					throw new Error(`Run ID ${live.runId} was claimed before transaction commit`);
			});
			scope.onRollback(() => {
				if (this.#runs.get(live.runId) === live) {
					this.#runs.delete(live.runId);
					owner?.ownedChildren.delete(live.runId);
				}
			});
			scope.stage(() => {
				applyStart?.();
				this.#runs.set(live.runId, live);
				if (owner) attachOwnedRun(owner, live);
			});
			scope.afterCommit(() => {
				this.#queue.enqueue(live);
			});
			applyStart = await prepareMemoryStart(
				this.#terminalParticipants,
				{
					runId,
					workflow: options.workflow,
					...(owner === undefined ? {} : { parentRunId: owner.runId }),
				},
				token,
			);
			scope.assertActive();
			prepared.resolve();
			return { runId, created: true };
		} catch (error) {
			prepared?.reject(error);
			scope.fail(error);
			throw error;
		}
	}

	async #startRunInternal<I extends EngineJsonValue>(
		options: ChildRunOptions<I>,
		link?: MemoryParent,
	): Promise<{ readonly runId: string; readonly created: boolean }> {
		return startMemoryRun(
			{
				runs: this.#runs,
				starting: this.#startingRuns,
				participants: this.#terminalParticipants,
				workflows: this.#workflows,
				closed: () => this.#closed,
				create: (request, definition, parent, policy) => this.#createLiveRun(request, definition, parent, policy),
				enqueue: (run) => this.#queue.enqueue(run),
			},
			options,
			link,
		);
	}

	#createLiveRun(
		options: StartRunOptions,
		definition: WorkflowDefinition,
		parent?: LiveRun,
		parentClosePolicy?: "cancel" | "abandon",
	): LiveRun {
		return {
			...createMemoryRun(options, definition, parent, parentClosePolicy),
			versions: new Map(),
			ancestorRunIds: new Set(parent ? [parent.runId, ...parent.ancestorRunIds] : []),
			settledController: new AbortController(),
			waiters: new Set(),
		};
	}

	async #execute(live: LiveRun): Promise<void> {
		let outcome: RunOutcome;
		try {
			const ctx = createInProcessContext(this.#host, live);
			const value = await live.definition.run(ctx, cloneJson(live.input));
			if (live.controller.signal.aborted) {
				outcome = {
					status: "cancelled",
					...(live.cancelReason === undefined ? {} : { reason: live.cancelReason }),
				};
			} else {
				outcome = {
					status: "completed",
					value: value === undefined ? null : cloneJson(value),
				};
			}
		} catch (error) {
			if (live.controller.signal.aborted) {
				outcome = {
					status: "cancelled",
					...(live.cancelReason === undefined ? {} : { reason: live.cancelReason }),
				};
			} else {
				outcome = { status: "failed", error: extractErrorMeta(error) };
			}
		}

		await this.#complete(live, outcome);
	}

	#complete(run: LiveRun, outcome: RunOutcome): Promise<void> {
		return settleMemoryRun(run, outcome, {
			runs: this.#runs,
			participants: this.#terminalParticipants,
			changed: () => this.#observations.changed(),
			closed: () => this.#closed,
			onError: this.#onError,
			cancel: (id, reason) => this.cancelRun(id, reason),
			publish: (result) => this.#publishTerminal(run, result),
		});
	}

	#publishTerminal(live: LiveRun, outcome: RunOutcome): void {
		if (!live.settledController.signal.aborted) {
			live.settledController.abort(new Error(`Run ${live.runId} settled`));
		}
		for (const waiter of [...live.waiters]) {
			waiter.reject(new Error(`Run ${live.runId} settled`));
		}
		live.waiters.clear();
		live.blocked.clear();
		live.done.resolve(outcome);
		this.#observations.changed();
		this.#queue.release(live);
		this.#settledOrder.push(live.runId);
		let remaining = this.#settledOrder.length - this.#oldest;
		while (this.#settledOrder.length - this.#oldest > this.#maxSettledRuns && remaining-- > 0) {
			const oldest = this.#settledOrder[this.#oldest++];
			if (oldest === undefined) break;
			const entry = this.#runs.get(oldest);
			if (!entry?.outcome) continue;
			if (entry.pendingReaders) this.#settledOrder.push(oldest);
			else this.#runs.delete(oldest);
		}
		if (this.#oldest * 2 >= this.#settledOrder.length) {
			this.#settledOrder.splice(0, this.#oldest);
			this.#oldest = 0;
		}
	}

	async sendSignal<T extends EngineJsonValue>(
		request: SendSignalOptions<T>,
	): Promise<"delivered" | "duplicate" | "not_found" | "closed"> {
		if (this.#closed) return "closed";
		const options = snapshotSignalOptions(request);
		const live = this.#runs.get(options.runId);
		if (!live) return "not_found";
		if (live.outcome !== undefined || live.candidateOutcome !== undefined) return "closed";
		const { payload } = prepareSignal(options, live.definition.signals, null, cloneJson);
		const result = live.signals.deliver({ ...options, payload }, this.#now());
		for (const waiter of [...live.waiters]) waiter.check();
		return result;
	}

	async getRun<R extends EngineJsonValue = EngineJsonValue>(
		runId: RunId<R>,
	): Promise<{ readonly status: "running" } | RunOutcome<R> | undefined> {
		return readMemoryRun<R>(this.#runs.get(runId));
	}

	waitForRun<R extends EngineJsonValue = EngineJsonValue>(
		runId: RunId<R>,
		signal?: AbortSignal,
	): Promise<RunOutcome<R>> {
		return waitForMemoryRun<R>(this.#runs, runId, signal);
	}

	cancelRun(runId: string, reason?: string): Promise<"cancelled" | "settled" | "not_found"> {
		return cancelMemoryRun(this.#runs, runId, reason, () => this.#observations.changed(), this.#complete.bind(this));
	}

	#armSchedule(scheduleId: string): void {
		const entry = this.#schedules.get(scheduleId);
		if (!entry) return;
		entry.cancelTimer?.();
		delete entry.cancelTimer;
		if (this.#closed || entry.record.paused || entry.record.nextRunAt === undefined) return;
		const dueAt = entry.record.nextRunAt;
		entry.cancelTimer = scheduleDeadline(
			dueAt,
			() => {
				delete entry.cancelTimer;
				void this.#fireSchedule(scheduleId, entry, dueAt).catch((error) =>
					notifyObserver(() => this.#onError?.(error)),
				);
			},
			{ now: this.#now },
		);
	}

	// Only one start can consume a schedule's remaining budget. Edits and unrelated
	// schedules stay available while a participant checks admission.
	async #fireSchedule(
		scheduleId: string,
		entry: ScheduleEntry,
		dueAt?: number,
	): Promise<ScheduleTriggerResult | undefined> {
		while (entry.admission) await entry.admission;
		if (this.#closed || this.#schedules.get(scheduleId) !== entry) return;
		const record = entry.record;
		if (dueAt !== undefined && (record.paused || record.nextRunAt !== dueAt)) return;
		const now = this.#now();
		const scheduledFor = dueAt ?? now;
		if (record.maxRuns !== undefined && record.runCount >= record.maxRuns) {
			entry.cancelTimer?.();
			entry.record = pauseSchedule(record, now);
			return { scheduleId, scheduledFor, action: "completed_cap" };
		}
		const pending = Promise.withResolvers<void>();
		entry.admission = pending.promise;
		try {
			if (dueAt !== undefined) {
				if (record.misfire === "skip" && nextScheduleRun(record.spec, dueAt) <= now) return;
				if (!selectWorkflowVersion(this.#workflows.get(record.workflow), record.version)) return;
			}
			if (record.lastRunId !== undefined && record.overlap !== "allow") {
				const prev = this.#runs.get(record.lastRunId);
				if (prev && prev.outcome === undefined) {
					if (record.overlap === "skip") return { scheduleId, scheduledFor, action: "skipped_overlap" };
					void this.cancelRun(record.lastRunId, `Superseded by schedule ${scheduleId}`).catch((error) =>
						notifyObserver(() => this.#onError?.(error)),
					);
				}
			}
			const runId =
				dueAt === undefined ? `sched:${scheduleId}:manual:${now}:${randomUUID()}` : `sched:${scheduleId}:${dueAt}`;
			const started = await this.startRun({
				runId,
				workflow: record.workflow,
				...(record.version === undefined ? {} : { version: record.version }),
				...(record.concurrencyKey === undefined ? {} : { concurrencyKey: record.concurrencyKey }),
				input: copyJson(record.input),
			});
			const current = entry.record;
			const runCount = current.runCount + Number(started.created);
			const reachedCap = current.maxRuns !== undefined && runCount >= current.maxRuns;
			if (reachedCap) entry.cancelTimer?.();
			entry.record = {
				...(reachedCap ? pauseSchedule(current, this.#now()) : { ...current, updatedAt: this.#now() }),
				lastRunAt: scheduledFor,
				lastRunId: runId,
				runCount,
			};
			return { scheduleId, scheduledFor, action: "started", runId };
		} finally {
			delete entry.admission;
			pending.resolve();
			const current = entry.record;
			if (dueAt !== undefined && current.nextRunAt === dueAt && this.#schedules.get(scheduleId) === entry) {
				const updatedAt = this.#now();
				entry.record = {
					...current,
					nextRunAt: nextScheduleRun(current.spec, Math.max(updatedAt, dueAt)),
					updatedAt,
				};
				this.#armSchedule(scheduleId);
			}
		}
	}

	async createSchedule<I extends EngineJsonValue>(request: CreateScheduleOptions<I>): Promise<ScheduleRecord> {
		if (this.#closed) throw new Error("Engine is closed");
		const options = snapshotScheduleOptions(request);
		const scheduleId = options.scheduleId.trim();
		const existing = this.#schedules.get(scheduleId);
		if (existing) return structuredClone(existing.record);
		const record = createScheduleRecord(options, this.#now());
		this.#schedules.set(scheduleId, { record });
		if (!record.paused) this.#armSchedule(scheduleId);
		return structuredClone(record);
	}

	async getSchedule(scheduleId: string): Promise<ScheduleRecord | undefined> {
		assertScheduleId(scheduleId);
		const entry = this.#schedules.get(scheduleId);
		return entry ? structuredClone(entry.record) : undefined;
	}

	async listSchedules(options?: ListSchedulesOptions): Promise<readonly ScheduleRecord[]> {
		const { workflow, paused } = snapshotScheduleFilter(options);
		const out: ScheduleRecord[] = [];
		for (const { record } of this.#schedules.values()) {
			if (paused !== undefined && record.paused !== paused) continue;
			if (workflow !== undefined && record.workflow !== workflow) continue;
			out.push(structuredClone(record));
		}
		out.sort(
			(a, b) =>
				a.createdAt - b.createdAt || (a.scheduleId < b.scheduleId ? -1 : a.scheduleId > b.scheduleId ? 1 : 0),
		);
		return out;
	}

	async updateSchedule<I extends EngineJsonValue>(
		scheduleId: string,
		request: UpdateScheduleOptions<I>,
	): Promise<ScheduleRecord | undefined> {
		if (this.#closed) throw new Error("Engine is closed");
		assertScheduleId(scheduleId);
		const patch = snapshotScheduleOptions(request);
		const entry = this.#schedules.get(scheduleId);
		if (!entry) return undefined;
		entry.record = updateScheduleRecord(entry.record, patch, this.#now());
		this.#armSchedule(scheduleId);
		return structuredClone(entry.record);
	}

	async pauseSchedule(scheduleId: string): Promise<boolean> {
		if (this.#closed) throw new Error("Engine is closed");
		assertScheduleId(scheduleId);
		const entry = this.#schedules.get(scheduleId);
		if (!entry || entry.record.paused) return false;
		entry.cancelTimer?.();
		delete entry.cancelTimer;
		entry.record = pauseSchedule(entry.record, this.#now());
		return true;
	}

	async resumeSchedule(scheduleId: string): Promise<boolean> {
		if (this.#closed) throw new Error("Engine is closed");
		assertScheduleId(scheduleId);
		const entry = this.#schedules.get(scheduleId);
		if (!entry?.record.paused) return false;
		if (entry.record.maxRuns !== undefined && entry.record.runCount >= entry.record.maxRuns) return false;
		const now = this.#now();
		entry.record = {
			...entry.record,
			paused: false,
			nextRunAt: nextScheduleRun(entry.record.spec, now),
			updatedAt: now,
		};
		this.#armSchedule(scheduleId);
		return true;
	}

	async deleteSchedule(scheduleId: string): Promise<boolean> {
		if (this.#closed) throw new Error("Engine is closed");
		assertScheduleId(scheduleId);
		const entry = this.#schedules.get(scheduleId);
		if (!entry) return false;
		entry.cancelTimer?.();
		this.#schedules.delete(scheduleId);
		return true;
	}

	async triggerSchedule(scheduleId: string): Promise<ScheduleTriggerResult> {
		if (this.#closed) throw new Error("Engine is closed");
		assertScheduleId(scheduleId);
		const entry = this.#schedules.get(scheduleId);
		if (!entry) throw new Error(`Unknown schedule: ${scheduleId}`);
		const result = await this.#fireSchedule(scheduleId, entry);
		if (!result) throw new Error(this.#closed ? "Engine is closed" : `Unknown schedule: ${scheduleId}`);
		return result;
	}

	close(): Promise<void> {
		return this.#close();
	}

	readonly #close = closeOnce(async () => {
		this.#closed = true;
		for (const entry of this.#schedules.values()) {
			entry.cancelTimer?.();
			delete entry.cancelTimer;
		}
		try {
			this.#observations.changed();
			this.#closeController.abort(new Error("Engine closed"));
			this.#queue.clear();
			await closeMemoryRuns(this.#runs, this.#complete.bind(this));
		} finally {
			this.#observations.clear();
		}
	});
}
