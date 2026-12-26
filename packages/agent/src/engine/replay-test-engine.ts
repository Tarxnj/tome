import { memoryObservations, trackSignalWait } from "./memory-observations.ts";
import { MemoryRunQueue } from "./memory-run-queue.ts";
import {
	cancelMemoryRun,
	readMemoryRun,
	waitForMemoryRun,
	closeMemoryRuns,
	assertNoWaitCycle,
	memoryWait,
	sleepUntil,
	readChildResult,
	settleMemoryRun,
} from "./memory-runs.ts";
import { startMemoryRun, createMemoryRun, startMemoryChild, type MemoryParent } from "./memory-admission.ts";
import { closeOnce } from "@tome/spine/observer";
import {
	type ApplicationTransactionScope,
	extractErrorMeta,
	resolveActivity,
	JournaledStepError,
	registerWorkflowDefinitions,
	assertStepMatches,
	recordStepKey,
	workflowVersionGate,
	prepareSignal,
	snapshotSignalOptions,
	readChildOutcome,
	readChildSelection,
	readSignalWake,
	resolveWakeAt,
	snapshotSignalWait,
	type TaskGraph,
	type TaskBlockedReason,
	type TaskTree,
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
	type StepOptions,
	type WorkflowContext,
	type WorkflowDefinition,
} from "@tome/core/engine";
import { createAsyncScope, randomUUID, runCleanup, scheduleDeadline } from "@tome/spine/platform";
import { copyJson } from "@tome/spine/json";
import type { SnapshotSource } from "@tome/spine/state";
import { crashPoint, performReplayActivity, ReplayYield, type ReplayRun } from "./replay-activity.ts";

async function waitForChildren<T>(
	signal: AbortSignal,
	replay: AbortSignal,
	wait: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
	const pending = new AbortController();
	try {
		return await wait(AbortSignal.any([signal, replay, pending.signal]));
	} finally {
		pending.abort();
	}
}

/** Configure how the test engine executes and replays recorded steps. */
export type ReplayTestEngineOptions = {
	readonly now?: () => number;
	readonly uuid?: () => string;
	readonly replayOnEveryStep?: boolean;
	readonly terminalParticipants?: readonly RunTerminalParticipant[];
	readonly onError?: (error: unknown) => void;
};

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
		changed: () => this.#observations.changed(),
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
	readonly #observations = memoryObservations(this.#runs, {
		closed: () => this.#closed,
		onError: (error) => this.#onError?.(error),
	});
	#closed = false;

	constructor(options: ReplayTestEngineOptions = {}) {
		this.#now = options.now ?? Date.now;
		this.#uuid = options.uuid ?? randomUUID;
		this.#replayOnEveryStep = options.replayOnEveryStep ?? true;
		this.#terminalParticipants = options.terminalParticipants ?? [];
		this.#onError = options.onError;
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

	#wait<T>(run: ReplayRun, key: string, reason: TaskBlockedReason, work: () => Promise<T>): Promise<T> {
		return memoryWait(this.#runs, run, () => this.#observations.changed(), key, reason, work);
	}

	async listRunRecords(): Promise<readonly RunRecord[]> {
		const records = await Promise.all([...this.#runs.keys()].map((id) => this.getRunRecord(id)));
		return records.filter((record): record is RunRecord => record !== undefined);
	}

	/** Simulate a worker crash AFTER the named activity runs and BEFORE the engine journals its output. */
	injectCrashAfterActivityOnce(runId: string, stepKey: string): void {
		this.#crashAfterActivity.add(crashPoint(runId, stepKey));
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
		const handlers = registerWorkflowDefinitions(this.#workflows, definitions.workflows, definitions.activities);
		Object.assign(this.#activities, handlers);
	}

	async canOwnConversation(runId: string, scope?: ApplicationTransactionScope): Promise<boolean | undefined> {
		if (scope) return undefined;
		const owner = this.#runs.get(runId);
		return !!owner && !owner.outcome && !owner.candidateOutcome && !owner.controller.signal.aborted;
	}

	async startRunForOwner<I extends EngineJsonValue>(ownerRunId: string, options: StartRunOptions<I>) {
		return this.#startRunInternal(options, { kind: "conversation", id: ownerRunId });
	}

	async startRun<I extends EngineJsonValue>(
		options: StartRunOptions<I>,
	): Promise<{ readonly runId: string; readonly created: boolean }> {
		return this.#startRunInternal(options);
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
				create: (request, definition, parent, policy): ReplayRun => ({
					...createMemoryRun(request, definition, parent, policy),
					journal: new Map(),
					waiters: new Set(),
					replays: 0,
				}),
				enqueue: (run) => this.#queue.enqueue(run),
			},
			options,
			link,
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
		const activityChildren = new Map<string, ReadonlyMap<string, string>>();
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

			const recordKey = (key: string) => recordStepKey(seenThisReplay, run.runId, key);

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
						if (cached?.kind === "ok" && typeof cached.value === "number") return cached.value;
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
						if (cached?.kind === "ok" && typeof cached.value === "string") return cached.value;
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
							assertStepMatches({ ...cached, runId: run.runId, kind: "step" }, stepKey, activityName, options);
							if (cached.kind === "err") {
								throw new JournaledStepError(cached.message, cached.code, cached.name ?? "Error");
							}
							return copyJson(cached.value, { omitUndefinedProperties: true });
						}
						const sig = currentSignal();
						sig.throwIfAborted();
						const handler = resolveActivity(engine.#activities, activityName);
						if (!handler) throw new Error(`Unknown activity: ${activityName}`);

						return track(
							performReplayActivity(
								{
									engine,
									activity: activityName,
									activityChildren,
									run,
									runs: engine.#runs,
									changed: () => engine.#observations.changed(),
									closeSignal: engine.#closeController.signal,
									replaySignal: replayAbort.signal,
									replayOnEveryStep: engine.#replayOnEveryStep,
									crashAfterActivity: engine.#crashAfterActivity,
									onError: engine.#onError,
									ctx,
									triggerYield,
									seenThisReplay,
								},
								stepKey,
								jk,
								input,
								handler,
								options,
								sig,
							),
						);
					},
					async sleepUntil(stepKey: string, timestampMs: number): Promise<void> {
						checkYielded();
						const wakeAt = resolveWakeAt(stepKey, timestampMs);
						const jk = `sleep:${stepKey}`;
						recordKey(jk);
						if (run.journal.has(jk)) return;
						const sig = currentSignal();
						sig.throwIfAborted();
						const delay = Math.max(0, wakeAt - engine.#now());
						const work = (async () => {
							if (delay > 0) await sleepUntil(wakeAt, AbortSignal.any([sig, replayAbort.signal]), engine.#now);
							run.journal.set(jk, { kind: "ok", value: true });
							if (engine.#replayOnEveryStep && !run.controller.signal.aborted) triggerYield();
						})();
						return track(delay > 0 ? engine.#wait(run, jk, { kind: "sleep", until: wakeAt }, () => work) : work);
					},
					async waitForSignal<T extends EngineJsonValue = EngineJsonValue>(
						stepKey: string,
						targets: readonly SignalSubscription[],
						options?: { readonly deadlineMs?: number },
					): Promise<SignalWake<T>> {
						checkYielded();
						const { subscriptions, deadlineMs } = snapshotSignalWait(stepKey, targets, options);
						const jk = `signal:${stepKey}`;
						recordKey(jk);
						const cached = run.journal.get(jk);
						if (cached?.kind === "ok") return readSignalWake<T>(copyJson(cached.value), subscriptions);
						const sig = AbortSignal.any([currentSignal(), replayAbort.signal]);
						sig.throwIfAborted();

						const work = (async (): Promise<SignalWake<T>> => {
							for (;;) {
								if (run.outcome !== undefined) throw new Error(`Run ${run.runId} settled`);
								sig.throwIfAborted();

								const wake = run.signals.read<T>(jk, subscriptions, deadlineMs, engine.#now());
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
									const stopWaiting = trackSignalWait(run, subscriptions, deadlineMs);
									let settledWait = false;
									const cleanup = () => {
										if (settledWait) return;
										settledWait = true;
										run.waiters.delete(doneWait);
										stopWaiting();
										engine.#observations.changed();
										cancelTimer?.();
										sig.removeEventListener("abort", onAbort);
									};
									const doneWait = () => {
										cleanup();
										resolve();
									};
									const onAbort = () => {
										cleanup();
										reject(sig.reason ?? new Error("Aborted"));
									};
									run.waiters.add(doneWait);
									sig.addEventListener("abort", onAbort, { once: true });

									if (sig.aborted) {
										onAbort();
										return;
									}
									if (deadlineMs !== undefined) {
										cancelTimer = scheduleDeadline(deadlineMs, doneWait, { now: engine.#now });
										if (settledWait) cancelTimer();
									}
									engine.#observations.changed();
								});
							}
						})();
						return track(work);
					},
					withCleanup: (fn) => runCleanup(engine.#closeController.signal, makeContext, fn),
					async nonCancellable<T>(fn: () => Promise<T>): Promise<T> {
						checkYielded();
						return runCleanup(
							engine.#closeController.signal,
							(signal) => signal,
							(signal) => engine.#signalScope.run({ run, signal }, fn),
						);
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

								const childId = await startMemoryChild(
									engine.#runs,
									run,
									options,
									currentSignal(),
									(id) => engine.#isAncestor(id, run.runId),
									engine.#startRunInternal.bind(engine),
								);
								run.journal.set(jk, { kind: "ok", value: childId });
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
										() => engine.#observations.changed(),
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
						const gate = workflowVersionGate(run.definition.name, changeId, minSupported, maxSupported);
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
				const value = await run.definition.run(ctx, copyJson(run.input, { omitUndefinedProperties: true }));
				replayAbort.abort(new ReplayYield());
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
				replayAbort.abort(new ReplayYield());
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
					outcome = { status: "failed", error: extractErrorMeta(error) };
				}
			}
		}

		await this.#complete(run, outcome);
	}

	#complete(run: ReplayRun, outcome: RunOutcome): Promise<void> {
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

	#publishTerminal(run: ReplayRun, outcome: RunOutcome): void {
		for (const wake of [...run.waiters]) wake();
		run.waiters.clear();
		run.blocked.clear();
		run.done.resolve(outcome);
		this.#observations.changed();
		this.#queue.release(run);
	}

	async sendSignal<T extends EngineJsonValue>(
		request: SendSignalOptions<T>,
	): Promise<"delivered" | "duplicate" | "not_found" | "closed"> {
		if (this.#closed) return "closed";
		const options = snapshotSignalOptions(request);
		const run = this.#runs.get(options.runId);
		if (!run) return "not_found";
		if (run.outcome !== undefined || run.candidateOutcome !== undefined) return "closed";
		const { payload } = prepareSignal(options, run.definition.signals, null, (value) =>
			copyJson(value, { omitUndefinedProperties: true }),
		);
		const result = run.signals.deliver({ ...options, payload }, this.#now());
		for (const wake of [...run.waiters]) wake();
		return result;
	}

	async getRun<R extends EngineJsonValue = EngineJsonValue>(
		runId: string,
	): Promise<{ readonly status: "running" } | RunOutcome<R> | undefined> {
		return readMemoryRun<R>(this.#runs.get(runId));
	}

	waitForRun<R extends EngineJsonValue = EngineJsonValue>(
		runId: string,
		signal?: AbortSignal,
	): Promise<RunOutcome<R>> {
		return waitForMemoryRun<R>(this.#runs, runId, signal);
	}

	cancelRun(runId: string, reason?: string): Promise<"cancelled" | "settled" | "not_found"> {
		return cancelMemoryRun(this.#runs, runId, reason, () => this.#observations.changed(), this.#complete.bind(this));
	}

	close(): Promise<void> {
		return this.#close();
	}

	readonly #close = closeOnce(async () => {
		this.#closed = true;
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
