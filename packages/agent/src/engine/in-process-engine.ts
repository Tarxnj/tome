import { MemoryRunQueue } from "./memory-run-queue.ts";
import { cancelMemoryRun, closeMemoryRuns, settleMemoryRun } from "./memory-runs.ts";
import { snapshotScheduleOptions } from "@tome/core";
import { requireWorkflow, snapshotStart, startMemoryRun } from "./memory-admission.ts";
import { notifyObserver } from "@tome/core/watch";
import { cloneJson, type InProcessHost, type LiveRun, createInProcessContext } from "./in-process-context.ts";
import {
	runStateOf,
	drainsOwnedChildren,
	registerWorkflowDefinitions,
	selectWorkflowVersion,
	resolveDefaultStepTimeout,
	createScheduleRecord,
	updateScheduleRecord,
	nextScheduleRun,
	prepareMemoryStart,
	prepareSignal,
	useApplicationTransactionScope,
	taskTree,
	type TaskTree,
	type ActivityMap,
	type ApplicationTransactionScope,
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
import { WorkflowSignals } from "./signal-queue.ts";
import { createAsyncScope, raceWithAbort, randomUUID, scheduleDeadline } from "@tome/core/host";
import { copyJson } from "@tome/core/json";
import type { SnapshotSource } from "@tome/core/observation";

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

function pauseSchedule({ nextRunAt: _next, ...schedule }: ScheduleRecord, updatedAt: number): ScheduleRecord {
	return { ...schedule, paused: true, updatedAt };
}

function cloneOutcome<R extends EngineJsonValue>(outcome: RunOutcome): RunOutcome<R> {
	return cloneJson(outcome) as RunOutcome<R>;
}

/** Run workflows inside the current process. Use a persistent engine if unfinished work must survive a restart. */
export class InProcessEngine implements DurableEngine {
	readonly supervisedChildren = true;
	readonly buffersSignals = true;
	readonly validatesSignals = true;
	readonly supportsSchedules = true;
	readonly #workflows = new Map<string, Map<number, WorkflowDefinition>>();
	readonly #activities: ActivityMap = Object.create(null);
	readonly #schedules = new Map<string, { record: ScheduleRecord; cancelTimer?: () => void }>();
	readonly #runs = new Map<string, LiveRun>();
	readonly #startingRuns = new Map<string, Promise<void>>();
	readonly #transactionStarts = new WeakMap<ApplicationTransactionScope, Map<string, Promise<void>>>();
	readonly #queue = new MemoryRunQueue<LiveRun>({
		related: (a, b) => a.ancestorRunIds.has(b.runId) || b.ancestorRunIds.has(a.runId),
		changed: () => this.#changed(),
		execute: (run) => this.#execute(run, run.definition),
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
	readonly #listeners = new Set<() => void>();
	readonly #observationSource = globalThis.crypto.randomUUID();
	#observationRevision = 0;
	#closed = false;
	#closePromise: Promise<void> | undefined;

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
			changed: () => this.#changed(),
			startChild: (options, parentRunId, policy) => this.#startRunInternal(options, parentRunId, policy),
			waitForRun: this.waitForRun.bind(this),
			cancelRun: this.cancelRun.bind(this),
		};
	}

	subscribeChanges(listener: () => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	#changed(): void {
		this.#observationRevision++;
		for (const listener of this.#listeners) {
			notifyObserver(listener, this.#onError);
		}
	}

	#record(live: LiveRun): RunRecord {
		return cloneJson({
			runId: live.runId,
			workflow: live.workflow,
			...runStateOf(
				live.outcome ??
					(live.queued ? "queued" : live.supervision && live.candidateOutcome ? "completing" : "running"),
			),
			...(live.parentRunId === undefined
				? {}
				: { parentRunId: live.parentRunId, parentClosePolicy: live.parentClosePolicy }),
			...(live.supervision ? { supervision: "drain" } : {}),
			...(live.candidateOutcome === undefined ? {} : { candidateOutcome: live.candidateOutcome }),
		});
	}
	async getRunRecord(runId: string): Promise<RunRecord | undefined> {
		const live = this.#runs.get(runId);
		return live === undefined ? undefined : this.#record(live);
	}

	taskTreeSource(rootRunId: string): SnapshotSource<TaskTree> {
		return {
			subscribe: (listener) => this.subscribeChanges(listener),
			read: async (context) => {
				context.abortSignal?.throwIfAborted();
				if (this.#closed) throw new Error("Engine is closed");
				const cursor = { source: this.#observationSource, revision: this.#observationRevision };
				const nodes = [...this.#runs.values()].map((live) => {
					const record = this.#record(live);
					const blocked = [...live.blocked.values()];
					if (live.waiters.size > 0)
						blocked.push({
							kind: "signal",
							subscriptions: [...live.waiters].flatMap((waiter) => [...waiter.subscriptions]),
						});
					if (record.status === "completing") {
						const runIds = [...live.ownedChildren].filter((id) => this.#runs.get(id)?.outcome === undefined);
						blocked.push(runIds.length > 0 ? { kind: "children", runIds } : { kind: "unknown" });
					}
					if (record.status === "queued" && live.concurrencyKey !== undefined)
						blocked.push({ kind: "concurrency", key: live.concurrencyKey });
					return { ...record, input: cloneJson(live.input), blocked };
				});
				return { cursor, retainedFrom: 0, value: taskTree(nodes, rootRunId) };
			},
		};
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
		registerWorkflowDefinitions(this.#workflows, definitions.workflows);
		Object.assign(this.#activities, definitions.activities);
	}

	async startRunForOwner<I extends EngineJsonValue>(ownerRunId: string, options: StartRunOptions<I>) {
		return this.#startRunInternal(options, ownerRunId, "cancel", true);
	}

	async canOwnConversation(runId: string, token?: ApplicationTransactionScope): Promise<boolean | undefined> {
		const scope = token && useApplicationTransactionScope(token);
		if (scope && scope.kind !== "memory") return undefined;
		const prepared = token && this.#transactionStarts.get(token)?.get(runId);
		if (prepared) await prepared;
		const live = () => {
			const run = this.#runs.get(runId);
			return run ? !run.outcome && !run.candidateOutcome && !run.controller.signal.aborted : prepared !== undefined;
		};
		scope?.assertActive();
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
		const { runId } = request;
		if (scope.kind !== "memory") throw new Error("In-process admission requires a memory transaction");
		let starts = this.#transactionStarts.get(token);
		if (!starts) {
			starts = new Map();
			this.#transactionStarts.set(token, starts);
		}
		const existing = starts.get(runId);
		if (existing) {
			await existing;
			scope.assertActive();
			return { runId, created: false };
		}
		const prepared = Promise.withResolvers<void>();
		prepared.promise.catch(() => {});
		starts.set(runId, prepared.promise);
		try {
			if (this.#closed) throw new Error("Engine is closed");
			if (this.#runs.has(runId)) {
				prepared.resolve();
				return { runId, created: false };
			}
			const definition = requireWorkflow(this.#workflows.get(request.workflow), request);
			const options = snapshotStart(request);
			const candidate = ownerRunId === undefined ? undefined : this.#runs.get(ownerRunId);
			const owner = candidate?.outcome === undefined ? candidate : undefined;
			const applyStart = await prepareMemoryStart(
				this.#terminalParticipants,
				{
					runId,
					workflow: options.workflow,
					...(owner === undefined ? {} : { parentRunId: owner.runId }),
				},
				token,
			);
			scope.assertActive();
			const live = this.#createLiveRun(options, definition, owner?.runId, owner ? "cancel" : undefined);
			scope.validate(() => {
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
				applyStart();
				this.#runs.set(live.runId, live);
				owner?.ownedChildren.add(live.runId);
				if (
					owner &&
					(owner.controller.signal.aborted ||
						(owner.candidateOutcome && owner.candidateOutcome.status !== "completed"))
				) {
					live.cancelReason = owner.cancelReason ?? "Owner run ended";
					live.controller.abort(new Error(live.cancelReason));
				}
			});
			scope.afterCommit(() => {
				this.#queue.enqueue(live);
			});
			prepared.resolve();
			return { runId: live.runId, created: true };
		} catch (error) {
			prepared.reject(error);
			scope.fail(error);
			throw error;
		}
	}

	async #startRunInternal<I extends EngineJsonValue>(
		options: StartRunOptions<I>,
		parentRunId?: string,
		parentClosePolicy?: "cancel" | "abandon",
		conversationOwner = false,
	): Promise<{ readonly runId: string; readonly created: boolean }> {
		return startMemoryRun(
			{
				runs: this.#runs,
				starting: this.#startingRuns,
				participants: this.#terminalParticipants,
				workflows: this.#workflows,
				closed: () => this.#closed,
				create: (request, definition, parent, policy) =>
					this.#createLiveRun(request, definition, parent?.runId, policy),
				enqueue: (run) => this.#queue.enqueue(run),
			},
			options,
			parentRunId,
			parentClosePolicy,
			conversationOwner,
		);
	}

	#createLiveRun(
		options: StartRunOptions,
		definition: WorkflowDefinition,
		parentRunId?: string,
		parentClosePolicy?: "cancel" | "abandon",
	): LiveRun {
		const parent = parentRunId === undefined ? undefined : this.#runs.get(parentRunId);
		const done = Promise.withResolvers<RunOutcome>();
		done.promise.catch(() => {});
		return {
			runId: options.runId,
			workflow: definition.name,
			definition,
			input: options.input,
			versions: new Map(),
			blocked: new Map(),
			pendingReaders: 0,
			...(parentRunId === undefined ? {} : { parentRunId }),
			...(parentClosePolicy === undefined ? {} : { parentClosePolicy }),
			supervision: drainsOwnedChildren(definition.supervision, parent?.supervision),
			ancestorRunIds: new Set(
				parentRunId === undefined ? [] : [parentRunId, ...(this.#runs.get(parentRunId)?.ancestorRunIds ?? [])],
			),
			...(options.concurrencyKey === undefined ? {} : { concurrencyKey: options.concurrencyKey }),
			controller: new AbortController(),
			settledController: new AbortController(),
			done,
			signals: new WorkflowSignals(),
			waiters: new Set(),
			ownedChildren: new Set(),
			...(options.trace ? { trace: options.trace } : {}),
			queued: false,
		};
	}

	async #execute(live: LiveRun, definition: WorkflowDefinition): Promise<void> {
		let outcome: RunOutcome;
		try {
			const ctx = createInProcessContext(this.#host, live);
			const value = await definition.run(ctx, cloneJson(live.input));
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
				const message = error instanceof Error ? error.message : String(error);
				const code =
					error !== null && typeof error === "object" && "code" in error && typeof error.code === "string"
						? error.code
						: undefined;
				outcome = { status: "failed", error: { message, ...(code === undefined ? {} : { code }) } };
			}
		}

		await this.#complete(live, outcome);
	}

	#complete(run: LiveRun, outcome: RunOutcome): Promise<void> {
		return settleMemoryRun(run, outcome, {
			workflow: run.workflow,
			runs: this.#runs,
			participants: this.#terminalParticipants,
			changed: () => this.#changed(),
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
		this.#changed();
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
		options: SendSignalOptions<T>,
	): Promise<"delivered" | "duplicate" | "not_found" | "closed"> {
		if (this.#closed) return "closed";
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
		const live = this.#runs.get(runId);
		if (!live) return undefined;
		if (live.outcome === undefined) return { status: "running" };
		return cloneOutcome<R>(live.outcome);
	}

	async waitForRun<R extends EngineJsonValue = EngineJsonValue>(
		runId: RunId<R>,
		signal?: AbortSignal,
	): Promise<RunOutcome<R>> {
		const live = this.#runs.get(runId);
		if (!live) throw new Error(`Unknown run: ${runId}`);
		return cloneOutcome<R>(await raceWithAbort(live.done.promise, signal));
	}

	cancelRun(runId: string, reason?: string): Promise<"cancelled" | "settled" | "not_found"> {
		return cancelMemoryRun(
			this.#runs,

			runId,
			reason,
			() => this.#changed(),
			this.#complete.bind(this),
		);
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
				void this.#fireInProcessSchedule(scheduleId, dueAt);
			},
			{ now: this.#now },
		);
	}

	async #fireInProcessSchedule(scheduleId: string, scheduledFor: number): Promise<void> {
		if (this.#closed) return;
		const entry = this.#schedules.get(scheduleId);
		if (!entry || entry.record.paused || entry.record.nextRunAt !== scheduledFor) return;
		const record = entry.record;
		const now = this.#now();
		if (record.maxRuns !== undefined && record.runCount >= record.maxRuns) {
			entry.record = pauseSchedule(record, now);
			return;
		}
		const following = nextScheduleRun(record.spec, Math.max(now, scheduledFor));
		if (record.misfire === "skip" && nextScheduleRun(record.spec, scheduledFor) <= now) {
			entry.record = { ...record, nextRunAt: following, updatedAt: now };
			this.#armSchedule(scheduleId);
			return;
		}
		if (record.lastRunId !== undefined && record.overlap !== "allow") {
			const prev = this.#runs.get(record.lastRunId);
			if (prev && prev.outcome === undefined) {
				if (record.overlap === "skip") {
					entry.record = { ...record, nextRunAt: following, updatedAt: now };
					this.#armSchedule(scheduleId);
					return;
				}
				void this.cancelRun(record.lastRunId, `Superseded by schedule ${scheduleId}`).catch(() => {});
			}
		}
		if (!selectWorkflowVersion(this.#workflows.get(record.workflow), record.version)) {
			entry.record = { ...record, nextRunAt: following, updatedAt: now };
			this.#armSchedule(scheduleId);
			return;
		}
		const runId = `sched:${scheduleId}:${scheduledFor}`;
		const started = await this.startRun({
			runId,
			workflow: record.workflow,
			...(record.version === undefined ? {} : { version: record.version }),
			...(record.concurrencyKey === undefined ? {} : { concurrencyKey: record.concurrencyKey }),
			input: copyJson(record.input),
		});
		const nextCount = record.runCount + (started.created ? 1 : 0);
		const reachedCap = record.maxRuns !== undefined && nextCount >= record.maxRuns;
		entry.record = {
			...(reachedCap ? pauseSchedule(record, now) : { ...record, nextRunAt: following, updatedAt: now }),
			lastRunAt: scheduledFor,
			lastRunId: runId,
			runCount: nextCount,
		};
		if (!reachedCap) this.#armSchedule(scheduleId);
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
		const entry = this.#schedules.get(scheduleId);
		return entry ? structuredClone(entry.record) : undefined;
	}

	async listSchedules(options?: ListSchedulesOptions): Promise<readonly ScheduleRecord[]> {
		const out: ScheduleRecord[] = [];
		for (const { record } of this.#schedules.values()) {
			if (options?.paused !== undefined && record.paused !== options.paused) continue;
			if (options?.workflow !== undefined && record.workflow !== options.workflow) continue;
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
		const patch = snapshotScheduleOptions(request);
		const entry = this.#schedules.get(scheduleId);
		if (!entry) return undefined;
		entry.record = updateScheduleRecord(entry.record, patch, this.#now());
		this.#armSchedule(scheduleId);
		return structuredClone(entry.record);
	}

	async pauseSchedule(scheduleId: string): Promise<boolean> {
		if (this.#closed) throw new Error("Engine is closed");
		const entry = this.#schedules.get(scheduleId);
		if (!entry || entry.record.paused) return false;
		entry.cancelTimer?.();
		delete entry.cancelTimer;
		entry.record = pauseSchedule(entry.record, this.#now());
		return true;
	}

	async resumeSchedule(scheduleId: string): Promise<boolean> {
		if (this.#closed) throw new Error("Engine is closed");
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
		const entry = this.#schedules.get(scheduleId);
		if (!entry) return false;
		entry.cancelTimer?.();
		this.#schedules.delete(scheduleId);
		return true;
	}

	async triggerSchedule(scheduleId: string): Promise<ScheduleTriggerResult> {
		if (this.#closed) throw new Error("Engine is closed");
		const entry = this.#schedules.get(scheduleId);
		if (!entry) throw new Error(`Unknown schedule: ${scheduleId}`);
		const record = entry.record;
		const now = this.#now();
		if (record.maxRuns !== undefined && record.runCount >= record.maxRuns) {
			entry.cancelTimer?.();
			entry.record = pauseSchedule(record, now);
			return { scheduleId, scheduledFor: now, action: "completed_cap" };
		}
		if (record.lastRunId !== undefined && record.overlap !== "allow") {
			const prev = this.#runs.get(record.lastRunId);
			if (prev && prev.outcome === undefined) {
				if (record.overlap === "skip") {
					return { scheduleId, scheduledFor: now, action: "skipped_overlap" };
				}
				void this.cancelRun(record.lastRunId, `Superseded by schedule ${scheduleId}`).catch(() => {});
			}
		}
		const runId = `sched:${scheduleId}:manual:${now}:${randomUUID()}`;
		await this.startRun({
			runId,
			workflow: record.workflow,
			...(record.version === undefined ? {} : { version: record.version }),
			...(record.concurrencyKey === undefined ? {} : { concurrencyKey: record.concurrencyKey }),
			input: copyJson(record.input),
		});
		const nextCount = record.runCount + 1;
		const reachedCap = record.maxRuns !== undefined && nextCount >= record.maxRuns;
		if (reachedCap) entry.cancelTimer?.();
		entry.record = {
			...(reachedCap ? pauseSchedule(record, now) : { ...record, updatedAt: now }),
			lastRunAt: now,
			lastRunId: runId,
			runCount: nextCount,
		};
		return { scheduleId, scheduledFor: now, action: "started", runId };
	}

	async close(): Promise<void> {
		if (this.#closePromise) return this.#closePromise;
		this.#closed = true;
		for (const entry of this.#schedules.values()) {
			entry.cancelTimer?.();
			delete entry.cancelTimer;
		}
		this.#closePromise = (async () => {
			this.#changed();
			this.#closeController.abort(new Error("Engine closed"));
			this.#queue.clear();
			await closeMemoryRuns(this.#runs, this.#complete.bind(this));
		})();
		return this.#closePromise;
	}
}
