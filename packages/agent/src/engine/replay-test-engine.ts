import { MemoryRunQueue } from "./memory-run-queue.ts";
import {
	cancelMemoryRun,
	closeMemoryRuns,
	assertNoWaitCycle,
	memoryWait,
	readChildResult,
	settleMemoryRun,
	type MemoryRun,
} from "./memory-runs.ts";
import { startMemoryRun, startMemoryChild } from "./memory-admission.ts";
import { notifyObserver } from "@tome/core/watch";
import {
	resolveActivity,
	resolveStepOptions,
	runStateOf,
	drainsOwnedChildren,
	registerWorkflowDefinitions,
	createApplicationTransactionScope,
	workflowVersionGate,
	prepareSignal,
	readChildOutcome,
	readChildSelection,
	readSignalWake,
	taskTree,
	type TaskBlockedReason,
	type TaskTree,
	type ActivityContext,
	type ActivityMap,
	type ChildRunHandle,
	type ChildRunOptions,
	type ChildRunSelection,
	type DurableEngine,
	type EngineJsonValue,
	type RunOutcome,
	type RunRecord,
	type RunTerminalParticipant,
	type SendSignalOptions,
	type SignalSubscription,
	type SignalWake,
	type StartRunOptions,
	type StepCommitTransaction,
	type StepOptions,
	type WorkflowContext,
	type WorkflowDefinition,
} from "@tome/core/engine";
import { WorkflowSignals } from "./signal-queue.ts";
import { createAsyncScope, raceWithAbort, randomUUID, runCleanup, scheduleDeadline } from "@tome/core/host";
import { copyJson } from "@tome/core/json";
import type { SnapshotSource } from "@tome/core/observation";

class ReplayYield extends Error {
	constructor() {
		super("REPLAY_YIELD");
	}
}

async function waitForChildren<T>(
	signal: AbortSignal,
	replay: AbortSignal,
	wait: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
	if (replay.aborted) throw new ReplayYield();
	const pending = new AbortController();
	const interrupt = () => pending.abort(new ReplayYield());
	replay.addEventListener("abort", interrupt, { once: true });
	try {
		return await wait(AbortSignal.any([signal, pending.signal]));
	} finally {
		replay.removeEventListener("abort", interrupt);
		pending.abort();
	}
}

type JournalEntry =
	| { readonly kind: "ok"; readonly value: EngineJsonValue }
	| { readonly kind: "err"; readonly message: string; readonly code?: string };

type ReplayRun = MemoryRun & {
	readonly workflow: WorkflowDefinition;
	readonly input: EngineJsonValue;
	readonly journal: Map<string, JournalEntry>;
	readonly signals: WorkflowSignals;
	readonly waiters: Set<() => void>;
	replays: number;
};

/** Configure how the test engine executes and replays recorded steps. */
export type ReplayTestEngineOptions = {
	readonly now?: () => number;
	readonly uuid?: () => string;
	readonly replayOnEveryStep?: boolean;
	readonly terminalParticipants?: readonly RunTerminalParticipant[];
	readonly onError?: (error: unknown) => void;
};

class CodedStepError extends Error {
	readonly code?: string;
	constructor(message: string, code?: string) {
		super(message);
		if (code !== undefined) this.code = code;
	}
}

function cloneOutcome<R extends EngineJsonValue>(outcome: RunOutcome): RunOutcome<R> {
	return copyJson(outcome, { omitUndefinedProperties: true }) as RunOutcome<R>;
}

/** Exercise workflow replay in tests without a database. */
export class ReplayTestEngine implements DurableEngine {
	readonly supervisedChildren = true;
	readonly buffersSignals = true;
	readonly validatesSignals = true;
	readonly #workflows = new Map<string, Map<number, WorkflowDefinition>>();
	readonly #activities: ActivityMap = Object.create(null);
	readonly #runs = new Map<string, ReplayRun>();
	readonly #startingRuns = new Map<string, Promise<void>>();
	readonly #queue = new MemoryRunQueue<ReplayRun>({
		related: (a, b) => this.#isAncestor(b.runId, a.parentRunId) || this.#isAncestor(a.runId, b.parentRunId),
		changed: () => this.#changed(),
		execute: (run) => this.#drive(run),
		cancel: (run) =>
			this.#complete(run, {
				status: "cancelled",
				...(run.cancelReason === undefined ? {} : { reason: run.cancelReason }),
			}),
	});
	readonly #crashAfterActivity = new Set<string>();
	readonly #signalScope = createAsyncScope<{ readonly run: ReplayRun; readonly signal: AbortSignal }>();
	readonly #closeController = new AbortController();
	readonly #now: () => number;
	readonly #uuid: () => string;
	readonly #replayOnEveryStep: boolean;
	readonly #terminalParticipants: readonly RunTerminalParticipant[];
	readonly #onError: ((error: unknown) => void) | undefined;
	readonly #listeners = new Set<() => void>();
	readonly #observationSource = globalThis.crypto.randomUUID();
	#observationRevision = 0;
	#closed = false;
	#closePromise: Promise<void> | undefined;

	constructor(options: ReplayTestEngineOptions = {}) {
		this.#now = options.now ?? Date.now;
		this.#uuid = options.uuid ?? randomUUID;
		this.#replayOnEveryStep = options.replayOnEveryStep ?? true;
		this.#terminalParticipants = options.terminalParticipants ?? [];
		this.#onError = options.onError;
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

	#record(run: ReplayRun): RunRecord {
		const record: RunRecord = {
			runId: run.runId,
			workflow: run.workflow.name,
			...runStateOf(
				run.outcome ?? (run.queued ? "queued" : run.supervision && run.candidateOutcome ? "completing" : "running"),
			),
			...(run.parentRunId === undefined
				? {}
				: { parentRunId: run.parentRunId, parentClosePolicy: run.parentClosePolicy }),
			...(run.supervision ? { supervision: "drain" } : {}),
			...(run.candidateOutcome === undefined ? {} : { candidateOutcome: run.candidateOutcome }),
		};
		return structuredClone(record);
	}
	async getRunRecord(runId: string): Promise<RunRecord | undefined> {
		const run = this.#runs.get(runId);
		return run === undefined ? undefined : this.#record(run);
	}

	taskTreeSource(rootRunId: string): SnapshotSource<TaskTree> {
		return {
			subscribe: (listener) => this.subscribeChanges(listener),
			read: async (context) => {
				context.abortSignal?.throwIfAborted();
				if (this.#closed) throw new Error("Engine is closed");
				const cursor = { source: this.#observationSource, revision: this.#observationRevision };
				const nodes = [...this.#runs.values()].map((run) => {
					const record = this.#record(run);
					const blocked = [...run.blocked.values()];
					if (record.status === "completing") {
						const runIds = [...run.ownedChildren].filter((id) => this.#runs.get(id)?.outcome === undefined);
						blocked.push(runIds.length > 0 ? { kind: "children", runIds } : { kind: "unknown" });
					}
					if (record.status === "queued" && run.concurrencyKey !== undefined)
						blocked.push({ kind: "concurrency", key: run.concurrencyKey });
					return { ...record, input: structuredClone(run.input), blocked };
				});
				return { cursor, retainedFrom: 0, value: taskTree(nodes, rootRunId) };
			},
		};
	}

	#wait<T>(run: ReplayRun, key: string, reason: TaskBlockedReason, work: () => Promise<T>): Promise<T> {
		return memoryWait(this.#runs, run, () => this.#changed(), key, reason, work);
	}

	async listRunRecords(): Promise<readonly RunRecord[]> {
		const records = await Promise.all([...this.#runs.keys()].map((id) => this.getRunRecord(id)));
		return records.filter((record): record is RunRecord => record !== undefined);
	}

	/** Simulate a worker crash AFTER the named activity runs and BEFORE the engine journals its output. */
	injectCrashAfterActivityOnce(runId: string, stepKey: string): void {
		this.#crashAfterActivity.add(`${runId}:${stepKey}`);
	}

	replayCount(runId: string): number {
		return this.#runs.get(runId)?.replays ?? 0;
	}

	journalKeys(runId: string): readonly string[] {
		return [...(this.#runs.get(runId)?.journal.keys() ?? [])];
	}

	register(definitions: {
		readonly workflows: readonly WorkflowDefinition[];
		readonly activities: ActivityMap;
	}): void {
		if (this.#closed) throw new Error("Engine is closed");
		registerWorkflowDefinitions(this.#workflows, definitions.workflows);
		Object.assign(this.#activities, definitions.activities);
	}

	async canOwnConversation(
		runId: string,
		scope?: import("@tome/core/engine").ApplicationTransactionScope,
	): Promise<boolean | undefined> {
		if (scope) return undefined;
		const owner = this.#runs.get(runId);
		return !!owner && !owner.outcome && !owner.candidateOutcome && !owner.controller.signal.aborted;
	}

	async startRunForOwner<I extends EngineJsonValue>(ownerRunId: string, options: StartRunOptions<I>) {
		return this.#startRunInternal(options, ownerRunId, "cancel", true);
	}

	async startRun<I extends EngineJsonValue>(
		options: StartRunOptions<I>,
	): Promise<{ readonly runId: string; readonly created: boolean }> {
		return this.#startRunInternal(options);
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
				create: (request, workflow, parent, policy): ReplayRun => {
					const done = Promise.withResolvers<RunOutcome>();
					done.promise.catch(() => {});
					return {
						runId: request.runId,
						...(request.concurrencyKey === undefined ? {} : { concurrencyKey: request.concurrencyKey }),
						...(parent ? { parentRunId: parent.runId } : {}),
						...(policy ? { parentClosePolicy: policy } : {}),
						supervision: drainsOwnedChildren(workflow.supervision, parent?.supervision),
						workflow,
						input: request.input,
						controller: new AbortController(),
						done,
						journal: new Map(),
						signals: new WorkflowSignals(),
						ownedChildren: new Set(),
						waiters: new Set(),
						blocked: new Map(),
						...(request.trace ? { trace: request.trace } : {}),
						replays: 0,
						pendingReaders: 0,
						queued: false,
					};
				},
				enqueue: (run) => this.#queue.enqueue(run),
			},
			options,
			parentRunId,
			parentClosePolicy,
			conversationOwner,
		);
	}

	#isAncestor(ancestor: string, descendant: string | undefined): boolean {
		while (descendant !== undefined) {
			if (ancestor === descendant) return true;
			descendant = this.#runs.get(descendant)?.parentRunId;
		}
		return false;
	}

	async #drive(run: ReplayRun): Promise<void> {
		let outcome: RunOutcome | undefined;
		while (outcome === undefined) {
			run.replays++;
			const seenThisReplay = new Set<string>();
			const replayAbort = new AbortController();
			const inFlight = new Set<Promise<unknown>>();
			let yielded = false;
			const engine = this;
			const triggerYield = (): never => {
				yielded = true;
				throw new ReplayYield();
			};
			const checkYielded = (): void => {
				if (yielded) throw new ReplayYield();
			};

			const track = <T>(promise: Promise<T>): Promise<T> => {
				inFlight.add(promise);
				promise.then(
					() => inFlight.delete(promise),
					() => inFlight.delete(promise),
				);
				return promise;
			};

			const recordKey = (key: string): void => {
				if (seenThisReplay.has(key)) {
					throw new Error(`Duplicate stepKey "${key}" within single replay of run ${run.runId}`);
				}
				seenThisReplay.add(key);
			};

			const makeContext = (scopeSignal?: AbortSignal): WorkflowContext => {
				const currentSignal = (): AbortSignal => {
					if (scopeSignal) return scopeSignal;
					const scoped = engine.#signalScope.getStore();
					return scoped?.run === run ? scoped.signal : run.controller.signal;
				};
				const ctx: WorkflowContext = {
					runId: run.runId,
					get signal() {
						return currentSignal();
					},
					async now(stepKey: string): Promise<number> {
						checkYielded();
						const jk = `now:${stepKey}`;
						recordKey(jk);
						const cached = run.journal.get(jk);
						if (cached?.kind === "ok") return cached.value as number;
						currentSignal().throwIfAborted();
						const value = engine.#now();
						run.journal.set(jk, { kind: "ok", value });
						return value;
					},
					async uuid(stepKey: string): Promise<string> {
						checkYielded();
						const jk = `uuid:${stepKey}`;
						recordKey(jk);
						const cached = run.journal.get(jk);
						if (cached?.kind === "ok") return cached.value as string;
						currentSignal().throwIfAborted();
						const value = engine.#uuid();
						run.journal.set(jk, { kind: "ok", value });
						return value;
					},
					async step(stepKey: string, activityName: string, input: EngineJsonValue, options?: StepOptions) {
						checkYielded();
						const jk = `step:${stepKey}`;
						recordKey(jk);
						const cached = run.journal.get(jk);
						if (cached) {
							if (cached.kind === "err") {
								throw new CodedStepError(cached.message, cached.code);
							}
							return copyJson(cached.value, { omitUndefinedProperties: true });
						}
						const sig = currentSignal();
						sig.throwIfAborted();
						const handler = resolveActivity(engine.#activities, activityName);
						if (!handler) throw new Error(`Unknown activity: ${activityName}`);
						const policy = resolveStepOptions(stepKey, options);
						const exec = (async () => {
							let lastError: unknown;
							const stepActivityChildren = new Map<string, { childKey: string; settled: boolean }>();
							const cancelUnsettledActivityChildren = async () => {
								if (
									stepActivityChildren.size === 0 ||
									engine.#closeController.signal.aborted ||
									replayAbort.signal.aborted
								) {
									return;
								}
								for (const [childRunId, state] of stepActivityChildren) {
									if (!state.settled) {
										state.settled = true;
										await engine
											.cancelRun(childRunId, "Activity completed without awaiting child")
											.catch(() => {});
									}
								}
							};
							for (let attempt = 1; attempt <= policy.maxAttempts; attempt++) {
								sig.throwIfAborted();
								if (replayAbort.signal.aborted) throw new ReplayYield();
								const attemptActivityChildKeys = new Set<string>();
								const cancelledActivityChildKeys = new Set<string>();
								const controller = new AbortController();
								const hardController = new AbortController();
								const onAbort = () => controller.abort(sig.reason);
								const onClose = () => {
									controller.abort(engine.#closeController.signal.reason);
									hardController.abort(engine.#closeController.signal.reason);
								};
								const onReplayAbort = () => {
									const err = new ReplayYield();
									if (!controller.signal.aborted) controller.abort(err);
									if (!hardController.signal.aborted) hardController.abort(err);
								};
								sig.addEventListener("abort", onAbort, { once: true });
								if (engine.#closeController.signal.aborted) {
									onClose();
								} else {
									engine.#closeController.signal.addEventListener("abort", onClose, { once: true });
								}
								if (replayAbort.signal.aborted) {
									onReplayAbort();
								} else {
									replayAbort.signal.addEventListener("abort", onReplayAbort, { once: true });
								}
								let cancelHeartbeat: (() => void) | undefined;
								let cancelTimeout: (() => void) | undefined;
								let activityActive = true;
								const resetHeartbeat = () => {
									if (!activityActive || !options?.heartbeatTimeoutMs || options.heartbeatTimeoutMs <= 0)
										return;
									cancelHeartbeat?.();
									cancelHeartbeat = scheduleDeadline(Date.now() + options.heartbeatTimeoutMs, () => {
										const error = new Error(
											`Step ${stepKey} missed its heartbeat for ${options.heartbeatTimeoutMs}ms`,
										);
										controller.abort(error);
										hardController.abort(error);
									});
								};
								resetHeartbeat();
								if (options?.timeoutMs !== undefined && options.timeoutMs > 0)
									cancelTimeout = scheduleDeadline(Date.now() + options.timeoutMs, () => {
										const error = new Error(`Step ${stepKey} timed out after ${options.timeoutMs}ms`);
										controller.abort(error);
										hardController.abort(error);
									});
								let stepCommitted = false;
								let stepCommittedValue: EngineJsonValue = null;
								let commitInFlight = false;
								let activeCommitPromise: Promise<unknown> | undefined;
								const actCtx: ActivityContext = {
									runId: run.runId,
									stepKey,
									attempt,
									signal: controller.signal,
									...(run.trace === undefined ? {} : { trace: run.trace }),
									heartbeat() {
										resetHeartbeat();
									},
									async commit<T extends EngineJsonValue>(
										fn: (tx: StepCommitTransaction) => Promise<T>,
									): Promise<T> {
										if (!activityActive) throw new Error("Activity already completed");
										if (commitInFlight) throw new Error(`Step "${stepKey}" cannot nest commit() calls`);
										if (stepCommitted) throw new Error(`Step "${stepKey}" already committed`);
										controller.signal.throwIfAborted();
										commitInFlight = true;
										const control = createApplicationTransactionScope({ kind: "memory", owner: engine });
										const onAbortCommit = () => control.rollback();
										controller.signal.addEventListener("abort", onAbortCommit, { once: true });
										const commitPromise = (async (): Promise<T> => {
											let applied = false;
											try {
												const raw = await fn({ kind: "memory", scope: control.scope });
												control.validate();
												if (!activityActive) throw new Error("Activity already completed");
												controller.signal.throwIfAborted();
												const stored =
													raw === undefined ? null : copyJson(raw, { omitUndefinedProperties: true });
												controller.signal.removeEventListener("abort", onAbortCommit);
												control.apply();
												applied = true;
												run.journal.set(jk, { kind: "ok", value: stored });
												stepCommitted = true;
												stepCommittedValue = stored;
												control.commit();
												return copyJson(stored, { omitUndefinedProperties: true }) as T;
											} catch (error) {
												if (!applied) {
													stepCommitted = false;
													run.journal.delete(jk);
													control.rollback();
												}
												throw error;
											} finally {
												controller.signal.removeEventListener("abort", onAbortCommit);
												commitInFlight = false;
											}
										})();
										activeCommitPromise = commitPromise;
										return commitPromise;
									},
									async startChild<I extends EngineJsonValue, R extends EngineJsonValue>(
										key: string,
										childOptions: ChildRunOptions<I>,
									): Promise<ChildRunHandle<R>> {
										controller.signal.throwIfAborted();
										if (!activityActive) throw new Error("Activity already completed");
										if (childOptions.parentClosePolicy === "abandon")
											throw new Error("Activity children must be owned");
										const childStepKey = `activity:${JSON.stringify([stepKey, key])}`;
										attemptActivityChildKeys.add(childStepKey);
										const child = await ctx.startChild<I, R>(childStepKey, childOptions);
										const trackedChild = stepActivityChildren.get(child.runId) ?? {
											childKey: childStepKey,
											settled: false,
										};
										stepActivityChildren.set(child.runId, trackedChild);
										const cancelOnStepAbort = () => {
											if (
												engine.#closeController.signal.aborted ||
												controller.signal.reason instanceof ReplayYield
											)
												return;
											trackedChild.settled = true;
											cancelledActivityChildKeys.add(childStepKey);
											const rawReason = controller.signal.reason;
											const reason =
												rawReason instanceof Error
													? rawReason.message
													: String(rawReason ?? "Activity aborted");
											return engine.cancelRun(child.runId, reason);
										};
										if (controller.signal.aborted) {
											void cancelOnStepAbort()?.catch(() => {});
										} else {
											const childRun = engine.#runs.get(child.runId);
											const onStepAbort = () => {
												void cancelOnStepAbort()?.catch(() => {});
											};
											const detachStepAbort = () =>
												controller.signal.removeEventListener("abort", onStepAbort);
											controller.signal.addEventListener("abort", onStepAbort, { once: true });
											childRun?.done.promise.then(detachStepAbort, detachStepAbort);
										}
										let result: Promise<RunOutcome<R>> | undefined;
										const waiter = new AbortController();
										return {
											runId: child.runId,
											handoff() {
												trackedChild.settled = true;
												waiter.abort();
											},
											result() {
												if (!result) {
													result = (async () => {
														try {
															const outcome = await readChildResult(
																engine.#runs,
																run,
																() => engine.#changed(),
																child.runId,
																() =>
																	engine.waitForRun<R>(
																		child.runId,
																		AbortSignal.any([controller.signal, waiter.signal]),
																	),
															);
															trackedChild.settled = true;
															return outcome;
														} catch (error) {
															if (controller.signal.aborted) await cancelOnStepAbort();
															throw error;
														}
													})();
												}
												return result;
											},
											async cancel(reason?: string) {
												trackedChild.settled = true;
												cancelledActivityChildKeys.add(childStepKey);
												await child.cancel(reason);
											},
										};
									},
								};
								let succeeded = false;
								let out: unknown;
								let stepError: unknown;
								try {
									try {
										const invocation = Promise.resolve().then(() => {
											controller.signal.throwIfAborted();
											return handler(copyJson(input, { omitUndefinedProperties: true }), actCtx);
										});
										out = await raceWithAbort(invocation, hardController.signal);
										succeeded = true;
									} catch (error) {
										stepError = error;
									} finally {
										activityActive = false;
									}
									if (commitInFlight && !stepCommitted && !controller.signal.aborted) {
										controller.abort(new Error("Activity ended with an unawaited commit"));
									}
									if (activeCommitPromise !== undefined) {
										const pendingCommit = activeCommitPromise;
										pendingCommit.catch(() => {});
										const drainSignal = AbortSignal.any([hardController.signal, sig]);
										await new Promise<void>((resolve) => {
											if (drainSignal.aborted) {
												resolve();
												return;
											}
											const done = () => {
												drainSignal.removeEventListener("abort", done);
												resolve();
											};
											drainSignal.addEventListener("abort", done, { once: true });
											void pendingCommit.then(done, done);
										});
									}
								} finally {
									cancelHeartbeat?.();
									cancelTimeout?.();
									sig.removeEventListener("abort", onAbort);
									engine.#closeController.signal.removeEventListener("abort", onClose);
									replayAbort.signal.removeEventListener("abort", onReplayAbort);
								}
								if (stepError instanceof ReplayYield) throw stepError;
								if (stepCommitted) {
									if (engine.#closeController.signal.aborted)
										throw engine.#closeController.signal.reason ?? stepError;
									await cancelUnsettledActivityChildren();
									if (!succeeded) {
										notifyObserver(() => engine.#onError?.(stepError));
									}
									const crashKey = `${run.runId}:${stepKey}`;
									if (engine.#crashAfterActivity.delete(crashKey)) {
										triggerYield();
									}
									if (engine.#replayOnEveryStep && !run.controller.signal.aborted) {
										triggerYield();
									}
									return copyJson(stepCommittedValue, { omitUndefinedProperties: true });
								}
								if (succeeded) {
									await cancelUnsettledActivityChildren();
									const crashKey = `${run.runId}:${stepKey}`;
									if (engine.#crashAfterActivity.delete(crashKey)) {
										triggerYield();
									}
									const stored = copyJson(out ?? null, { omitUndefinedProperties: true });
									run.journal.set(jk, { kind: "ok", value: stored });
									if (engine.#replayOnEveryStep && !run.controller.signal.aborted) {
										triggerYield();
									}
									return copyJson(stored, { omitUndefinedProperties: true });
								}
								lastError = stepError;
								if (sig.aborted || attempt >= policy.maxAttempts) {
									await cancelUnsettledActivityChildren();
									const message = stepError instanceof Error ? stepError.message : String(stepError);
									const code =
										stepError !== null &&
										typeof stepError === "object" &&
										"code" in stepError &&
										typeof stepError.code === "string"
											? stepError.code
											: undefined;
									run.journal.set(jk, { kind: "err", message, ...(code === undefined ? {} : { code }) });
									throw stepError;
								}
								for (const childStepKey of attemptActivityChildKeys) {
									seenThisReplay.delete(`child:${childStepKey}`);
								}
								for (const childStepKey of cancelledActivityChildKeys) {
									run.journal.delete(`child:${childStepKey}`);
								}
							}
							throw lastError;
						})();
						return track(exec);
					},
					async sleepUntil(stepKey: string, timestampMs: number): Promise<void> {
						checkYielded();
						if (typeof timestampMs !== "number" || !Number.isFinite(timestampMs)) {
							throw new RangeError(`sleepUntil timestampMs must be a finite number for step "${stepKey}"`);
						}
						const jk = `sleep:${stepKey}`;
						recordKey(jk);
						if (run.journal.has(jk)) return;
						const sig = currentSignal();
						sig.throwIfAborted();
						const delay = Math.max(0, timestampMs - engine.#now());
						const work = (async () => {
							if (delay > 0) {
								await new Promise<void>((resolve, reject) => {
									const cleanup = () => {
										cancelTimer();
										sig.removeEventListener("abort", onAbort);
										replayAbort.signal.removeEventListener("abort", onReplay);
									};
									const onAbort = () => {
										cleanup();
										reject(sig.reason ?? new Error("Aborted"));
									};
									const onReplay = () => {
										cleanup();
										reject(new ReplayYield());
									};
									const cancelTimer = scheduleDeadline(
										timestampMs,
										() => {
											cleanup();
											resolve();
										},
										{ now: engine.#now },
									);
									sig.addEventListener("abort", onAbort, { once: true });
									replayAbort.signal.addEventListener("abort", onReplay, { once: true });
									if (replayAbort.signal.aborted) onReplay();
								});
							}
							run.journal.set(jk, { kind: "ok", value: true });
							if (engine.#replayOnEveryStep && !run.controller.signal.aborted) triggerYield();
						})();
						return track(
							delay > 0 ? engine.#wait(run, jk, { kind: "sleep", until: timestampMs }, () => work) : work,
						);
					},
					async waitForSignal<T extends EngineJsonValue = EngineJsonValue>(
						stepKey: string,
						subscriptions: readonly SignalSubscription[],
						options?: { readonly deadlineMs?: number },
					): Promise<SignalWake<T>> {
						checkYielded();
						if (
							options?.deadlineMs !== undefined &&
							(typeof options.deadlineMs !== "number" || !Number.isFinite(options.deadlineMs))
						) {
							throw new RangeError(`waitForSignal deadlineMs must be a finite number for step "${stepKey}"`);
						}
						const jk = `signal:${stepKey}`;
						recordKey(jk);
						const cached = run.journal.get(jk);
						if (cached?.kind === "ok") return readSignalWake<T>(copyJson(cached.value), subscriptions);
						const sig = currentSignal();
						sig.throwIfAborted();

						const work = (async (): Promise<SignalWake<T>> => {
							for (;;) {
								if (run.outcome !== undefined) throw new Error(`Run ${run.runId} settled`);
								sig.throwIfAborted();
								if (replayAbort.signal.aborted) throw new ReplayYield();
								const wake = run.signals.read<T>(jk, subscriptions, options?.deadlineMs, engine.#now());
								if (wake) {
									run.journal.set(jk, {
										kind: "ok",
										value: copyJson(wake, { omitUndefinedProperties: true }),
									});
									if (wake.kind === "signal" && engine.#replayOnEveryStep && !run.controller.signal.aborted)
										triggerYield();
									return wake;
								}
								await new Promise<void>((resolve, reject) => {
									let cancelTimer: (() => void) | undefined;
									let settledWait = false;
									const cleanup = () => {
										if (settledWait) return;
										settledWait = true;
										run.waiters.delete(doneWait);
										run.blocked.delete(jk);
										engine.#changed();
										cancelTimer?.();
										sig.removeEventListener("abort", onAbort);
										replayAbort.signal.removeEventListener("abort", onReplay);
									};
									const doneWait = () => {
										cleanup();
										resolve();
									};
									const onAbort = () => {
										cleanup();
										reject(sig.reason ?? new Error("Aborted"));
									};
									const onReplay = () => {
										cleanup();
										reject(new ReplayYield());
									};
									run.waiters.add(doneWait);
									run.blocked.set(jk, { kind: "signal", subscriptions });
									sig.addEventListener("abort", onAbort, { once: true });
									replayAbort.signal.addEventListener("abort", onReplay, { once: true });
									if (sig.aborted) {
										onAbort();
										return;
									}
									if (replayAbort.signal.aborted) {
										onReplay();
										return;
									}
									if (options?.deadlineMs !== undefined) {
										cancelTimer = scheduleDeadline(options.deadlineMs, doneWait, { now: engine.#now });
									}
									engine.#changed();
								});
							}
						})();
						return track(work);
					},
					withCleanup: (fn) => runCleanup(engine.#closeController.signal, makeContext, fn),
					async nonCancellable<T>(fn: () => Promise<T>): Promise<T> {
						checkYielded();
						const fresh = new AbortController();
						const onClose = () => {
							if (!fresh.signal.aborted) fresh.abort(engine.#closeController.signal.reason);
						};
						if (engine.#closeController.signal.aborted) {
							onClose();
						} else {
							engine.#closeController.signal.addEventListener("abort", onClose, { once: true });
						}
						try {
							return await engine.#signalScope.run({ run, signal: fresh.signal }, fn);
						} finally {
							engine.#closeController.signal.removeEventListener("abort", onClose);
						}
					},
					async startChild<I extends EngineJsonValue, R extends EngineJsonValue>(
						stepKey: string,
						options: ChildRunOptions<I>,
					): Promise<ChildRunHandle<R>> {
						checkYielded();
						const jk = `child:${stepKey}`;
						recordKey(jk);
						const work = (async (): Promise<ChildRunHandle<R>> => {
							if (!run.journal.has(jk)) {
								currentSignal().throwIfAborted();

								if (engine.#isAncestor(options.runId, run.runId)) {
									throw new Error("A run cannot start itself or an ancestor as its child");
								}
								await startMemoryChild(engine.#runs, run, options, engine.#startRunInternal.bind(engine));
								run.journal.set(jk, { kind: "ok", value: options.runId });
							}
							const entry = run.journal.get(jk);
							const recordedRunId =
								entry?.kind === "ok" && typeof entry.value === "string" ? entry.value : options.runId;
							return {
								runId: recordedRunId,
								result: () =>
									readChildResult(
										engine.#runs,
										run,
										() => engine.#changed(),
										recordedRunId,
										() => engine.waitForRun<R>(recordedRunId, currentSignal()),
									),
								cancel: async (reason?: string) => {
									await engine.cancelRun(recordedRunId, reason);
								},
							};
						})();
						return track(work);
					},
					async waitForChild<R extends EngineJsonValue = EngineJsonValue>(
						stepKey: string,
						runId: string,
					): Promise<RunOutcome<R>> {
						checkYielded();
						const jk = `wait-child:${stepKey}`;
						recordKey(jk);
						const cached = run.journal.get(jk);
						if (cached?.kind === "ok") return readChildOutcome<R>(copyJson(cached.value));
						const sig = currentSignal();
						sig.throwIfAborted();
						assertNoWaitCycle(engine.#runs, run.runId, [runId]);
						const work = (async (): Promise<RunOutcome<R>> => {
							const out = await waitForChildren(sig, replayAbort.signal, (waitSignal) =>
								engine.waitForRun<R>(runId, waitSignal),
							);
							run.journal.set(jk, {
								kind: "ok",
								value: copyJson(out, { omitUndefinedProperties: true }),
							});
							if (engine.#replayOnEveryStep && !run.controller.signal.aborted) triggerYield();
							return out;
						})();
						return track(engine.#wait(run, jk, { kind: "children", runIds: [runId] }, () => work));
					},
					async waitForAnyChild<R extends EngineJsonValue = EngineJsonValue>(
						stepKey: string,
						runIds: readonly string[],
					): Promise<ChildRunSelection<R>> {
						checkYielded();
						if (runIds.length === 0) throw new Error("waitForAnyChild requires at least one run");
						const jk = `wait-any-child:${stepKey}`;
						recordKey(jk);
						const cached = run.journal.get(jk);
						if (cached?.kind === "ok") return readChildSelection<R>(copyJson(cached.value), runIds);
						const sig = currentSignal();
						sig.throwIfAborted();
						assertNoWaitCycle(engine.#runs, run.runId, runIds);
						const work = (async () => {
							let selection: ChildRunSelection<R> | undefined;
							for (const [key, entry] of run.journal) {
								if (seenThisReplay.has(key)) continue;
								const selectedId = runIds.find((_, index) => key === `wait-child:${stepKey}:${index}`);
								if (selectedId !== undefined && entry.kind === "ok") {
									selection = {
										runId: selectedId,
										outcome: readChildOutcome<R>(copyJson(entry.value)),
									};
									break;
								}
							}
							selection ??= await waitForChildren(sig, replayAbort.signal, (waitSignal) =>
								Promise.race(
									runIds.map((runId) =>
										engine.waitForRun<R>(runId, waitSignal).then((outcome) => ({ runId, outcome })),
									),
								),
							);
							run.journal.set(jk, {
								kind: "ok",
								value: copyJson(selection, { omitUndefinedProperties: true }),
							});
							if (engine.#replayOnEveryStep && !run.controller.signal.aborted) triggerYield();
							return selection;
						})();
						return track(engine.#wait(run, jk, { kind: "children", runIds: [...runIds] }, () => work));
					},
					async version(changeId: string, minSupported: number, maxSupported: number): Promise<number> {
						checkYielded();
						const gate = workflowVersionGate(run.workflow.name, changeId, minSupported, maxSupported);
						seenThisReplay.add(gate.key);
						const cached = run.journal.get(gate.key);
						if (cached?.kind === "ok") return gate.read(cached.value);
						currentSignal().throwIfAborted();
						run.journal.set(gate.key, { kind: "ok", value: maxSupported });
						return maxSupported;
					},
				};
				return ctx;
			};
			const ctx = makeContext();

			try {
				const value = await run.workflow.run(ctx, copyJson(run.input, { omitUndefinedProperties: true }));
				replayAbort.abort();
				if (inFlight.size > 0) {
					await Promise.allSettled([...inFlight]);
				}
				if (yielded) continue;
				outcome = run.controller.signal.aborted
					? { status: "cancelled", ...(run.cancelReason === undefined ? {} : { reason: run.cancelReason }) }
					: {
							status: "completed",
							value: value === undefined ? null : copyJson(value, { omitUndefinedProperties: true }),
						};
			} catch (error) {
				replayAbort.abort();
				if (inFlight.size > 0) {
					await Promise.allSettled([...inFlight]);
				}
				if (yielded || error instanceof ReplayYield) {
					continue;
				}
				if (run.controller.signal.aborted) {
					outcome = {
						status: "cancelled",
						...(run.cancelReason === undefined ? {} : { reason: run.cancelReason }),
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
		}

		await this.#complete(run, outcome);
	}

	#complete(run: ReplayRun, outcome: RunOutcome): Promise<void> {
		return settleMemoryRun(run, outcome, {
			workflow: run.workflow.name,
			runs: this.#runs,
			participants: this.#terminalParticipants,
			changed: () => this.#changed(),
			closed: () => this.#closed,
			onError: this.#onError,
			cancel: (id, reason) => this.cancelRun(id, reason),
			publish: (result) => this.#publishTerminal(run, result),
		});
	}

	#publishTerminal(run: ReplayRun, outcome: RunOutcome): void {
		for (const wake of [...run.waiters]) wake();
		run.waiters.clear();
		run.blocked.clear();
		run.done.resolve(outcome);
		this.#changed();
		this.#queue.release(run);
	}

	async sendSignal<T extends EngineJsonValue>(
		options: SendSignalOptions<T>,
	): Promise<"delivered" | "duplicate" | "not_found" | "closed"> {
		if (this.#closed) return "closed";
		const run = this.#runs.get(options.runId);
		if (!run) return "not_found";
		if (run.outcome !== undefined || run.candidateOutcome !== undefined) return "closed";
		const { payload } = prepareSignal(options, run.workflow.signals, null, (value) =>
			copyJson(value, { omitUndefinedProperties: true }),
		);
		const result = run.signals.deliver({ ...options, payload }, this.#now());
		for (const wake of [...run.waiters]) wake();
		return result;
	}

	async getRun<R extends EngineJsonValue = EngineJsonValue>(
		runId: string,
	): Promise<{ readonly status: "running" } | RunOutcome<R> | undefined> {
		const run = this.#runs.get(runId);
		if (!run) return undefined;
		if (run.outcome === undefined) return { status: "running" };
		return cloneOutcome<R>(run.outcome);
	}

	async waitForRun<R extends EngineJsonValue = EngineJsonValue>(
		runId: string,
		signal?: AbortSignal,
	): Promise<RunOutcome<R>> {
		const run = this.#runs.get(runId);
		if (!run) throw new Error(`Unknown run: ${runId}`);
		return cloneOutcome<R>(await raceWithAbort(run.done.promise, signal));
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

	async close(): Promise<void> {
		if (this.#closePromise) return this.#closePromise;
		this.#closed = true;
		this.#closePromise = (async () => {
			this.#changed();
			this.#closeController.abort(new Error("Engine closed"));
			this.#queue.clear();
			await closeMemoryRuns(this.#runs, this.#complete.bind(this));
		})();
		return this.#closePromise;
	}
}
