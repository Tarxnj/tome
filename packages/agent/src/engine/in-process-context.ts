import { startMemoryChild } from "./memory-admission.ts";
import { assertNoWaitCycle, memoryWait, readChildResult, type MemoryRun } from "./memory-runs.ts";
import { notifyObserver } from "@tome/core/watch";
import type { WorkflowSignals } from "./signal-queue.ts";
import { delay, runCleanup, scheduleDeadline, type AsyncScope } from "@tome/core/host";
import { copyJson } from "@tome/core/json";
import {
	workflowVersionGate,
	resolveActivity,
	resolveStepOptions,
	createApplicationTransactionScope,
	type TaskBlockedReason,
	type ActivityContext,
	type ActivityMap,
	type ChildRunHandle,
	type ChildRunOptions,
	type ChildRunSelection,
	type DurableEngine,
	type EngineJsonValue,
	type RunOutcome,
	type SignalSubscription,
	type SignalWake,
	type StartRunOptions,
	type StepCommitTransaction,
	type StepOptions,
	type WorkflowContext,
	type WorkflowDefinition,
} from "@tome/core/engine";

type SignalWaiter = {
	readonly subscriptions: readonly SignalSubscription[];
	check(): void;
	reject(error: unknown): void;
};

export type LiveRun = MemoryRun & {
	readonly workflow: string;
	readonly definition: WorkflowDefinition;
	readonly input: EngineJsonValue;
	readonly versions: Map<string, number>;
	readonly ancestorRunIds: ReadonlySet<string>;
	readonly settledController: AbortController;
	readonly signals: WorkflowSignals;
	readonly waiters: Set<SignalWaiter>;
};

export type InProcessHost = Pick<DurableEngine, "waitForRun" | "cancelRun"> & {
	readonly activities: ActivityMap;
	readonly runs: ReadonlyMap<string, LiveRun>;
	readonly closed: AbortSignal;
	readonly defaultStepTimeoutMs: number;
	readonly signalScope: AsyncScope<{ readonly run: LiveRun; readonly signal: AbortSignal }>;
	readonly transactionOwner: object;
	onError(error: unknown): void;
	readonly now: () => number;
	readonly uuid: () => string;
	changed(): void;
	startChild<I extends EngineJsonValue>(
		options: StartRunOptions<I>,
		parentRunId: string,
		policy: "cancel" | "abandon",
	): Promise<{ readonly runId: string; readonly created: boolean }>;
};

export function cloneJson<T>(value: T): T {
	return copyJson(value, { omitUndefinedProperties: true }) as T;
}

function sleepUntil(deadline: number, signal: AbortSignal, now: () => number): Promise<void> {
	signal.throwIfAborted();
	if (deadline <= now()) return Promise.resolve();
	return new Promise<void>((resolve, reject) => {
		const onAbort = () => {
			cancel();
			reject(signal.reason);
		};
		const cancel = scheduleDeadline(
			deadline,
			() => {
				signal.removeEventListener("abort", onAbort);
				resolve();
			},
			{ now },
		);
		signal.addEventListener("abort", onAbort, { once: true });
	});
}

function raceActivityWithSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
	if (signal.aborted) return Promise.reject(signal.reason ?? new Error("Aborted"));
	return new Promise<T>((resolve, reject) => {
		let done = false;
		const onAbort = () => {
			queueMicrotask(() => {
				if (done) return;
				done = true;
				reject(signal.reason ?? new Error("Aborted"));
			});
		};
		signal.addEventListener("abort", onAbort, { once: true });
		promise.then(
			(value) => {
				if (done) return;
				done = true;
				signal.removeEventListener("abort", onAbort);
				resolve(value);
			},
			(error) => {
				if (done) return;
				done = true;
				signal.removeEventListener("abort", onAbort);
				reject(error);
			},
		);
	});
}

export function createInProcessContext(host: InProcessHost, live: LiveRun, scopeSignal?: AbortSignal): WorkflowContext {
	function wait<T>(key: string, reason: TaskBlockedReason, work: () => Promise<T>): Promise<T> {
		return memoryWait(host.runs, live, host.changed, key, reason, work);
	}
	const currentSignal = (): AbortSignal => {
		if (scopeSignal) return scopeSignal;
		const scoped = host.signalScope.getStore();
		return scoped?.run === live ? scoped.signal : live.controller.signal;
	};
	const ctx: WorkflowContext = {
		runId: live.runId,
		get signal() {
			return currentSignal();
		},
		async now(_stepKey: string): Promise<number> {
			currentSignal().throwIfAborted();
			return host.now();
		},
		async uuid(_stepKey: string): Promise<string> {
			currentSignal().throwIfAborted();
			return host.uuid();
		},
		async step(stepKey: string, activityName: string, input: EngineJsonValue, options?: StepOptions) {
			const sig = AbortSignal.any([currentSignal(), live.settledController.signal]);
			sig.throwIfAborted();
			const handler = resolveActivity(host.activities, activityName);
			if (!handler) throw new Error(`Unknown activity: ${activityName}`);
			const policy = resolveStepOptions(stepKey, options);

			let lastError: unknown;
			for (let attempt = 1; attempt <= policy.maxAttempts; attempt++) {
				sig.throwIfAborted();
				const stepController = new AbortController();
				const hardController = new AbortController();
				const onParentAbort = () => stepController.abort(sig.reason);
				const onCloseAbort = () => {
					const err = host.closed.reason ?? new Error("Engine closed");
					if (!stepController.signal.aborted) stepController.abort(err);
					if (!hardController.signal.aborted) hardController.abort(err);
				};
				sig.addEventListener("abort", onParentAbort, { once: true });
				if (host.closed.aborted) {
					onCloseAbort();
				} else {
					host.closed.addEventListener("abort", onCloseAbort, { once: true });
				}
				let cancelTimeout: (() => void) | undefined;
				const effectiveTimeoutMs = options?.timeoutMs !== undefined ? options.timeoutMs : host.defaultStepTimeoutMs;
				if (effectiveTimeoutMs > 0) {
					cancelTimeout = scheduleDeadline(Date.now() + effectiveTimeoutMs, () => {
						const timeoutErr = new Error(`Step ${stepKey} timed out after ${effectiveTimeoutMs}ms`);
						if (!stepController.signal.aborted) stepController.abort(timeoutErr);
						if (!hardController.signal.aborted) hardController.abort(timeoutErr);
					});
				}
				let stepCommitted = false;
				let stepCommittedValue: EngineJsonValue = null;
				let commitInFlight = false;
				let activeCommitPromise: Promise<unknown> | undefined;
				const actCtx: ActivityContext = {
					runId: live.runId,
					stepKey,
					attempt,
					signal: stepController.signal,
					...(live.trace === undefined ? {} : { trace: live.trace }),
					heartbeat() {
						resetHeartbeat();
					},
					async commit<T extends EngineJsonValue>(fn: (tx: StepCommitTransaction) => Promise<T>): Promise<T> {
						if (!activityActive) throw new Error("Activity already completed");
						if (commitInFlight) throw new Error(`Step "${stepKey}" cannot nest commit() calls`);
						if (stepCommitted) throw new Error(`Step "${stepKey}" already committed`);
						stepController.signal.throwIfAborted();
						commitInFlight = true;
						const control = createApplicationTransactionScope({ kind: "memory", owner: host.transactionOwner });
						const onAbortCommit = () => control.rollback();
						stepController.signal.addEventListener("abort", onAbortCommit, { once: true });
						const commitPromise = (async (): Promise<T> => {
							let applied = false;
							try {
								const raw = await fn({ kind: "memory", scope: control.scope });
								control.validate();
								if (!activityActive) throw new Error("Activity already completed");
								stepController.signal.throwIfAborted();
								const normalized = raw === undefined ? null : cloneJson(raw);
								stepController.signal.removeEventListener("abort", onAbortCommit);
								control.apply();
								applied = true;
								stepCommitted = true;
								stepCommittedValue = normalized;
								control.commit();
								return cloneJson(normalized) as T;
							} catch (error) {
								if (!applied) control.rollback();
								throw error;
							} finally {
								stepController.signal.removeEventListener("abort", onAbortCommit);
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
						stepController.signal.throwIfAborted();
						if (!activityActive) throw new Error("Activity already completed");
						if (childOptions.parentClosePolicy === "abandon") throw new Error("Activity children must be owned");
						const child = await ctx.startChild<I, R>(`activity:${JSON.stringify([stepKey, key])}`, childOptions);
						const cancelOnStepAbort = () => {
							if (host.closed.aborted) return;
							const rawReason = stepController.signal.reason;
							const reason =
								rawReason instanceof Error ? rawReason.message : String(rawReason ?? "Activity aborted");
							return host.cancelRun(child.runId, reason);
						};
						if (stepController.signal.aborted) {
							void cancelOnStepAbort()?.catch(() => {});
						} else {
							const childRun = host.runs.get(child.runId);
							const onStepAbort = () => {
								void cancelOnStepAbort()?.catch(() => {});
							};
							const detachStepAbort = () => stepController.signal.removeEventListener("abort", onStepAbort);
							stepController.signal.addEventListener("abort", onStepAbort, { once: true });
							childRun?.done.promise.then(detachStepAbort, detachStepAbort);
						}
						let result: Promise<RunOutcome<R>> | undefined;
						const waiter = new AbortController();
						return {
							runId: child.runId,
							handoff() {
								waiter.abort();
							},
							result() {
								if (!result) {
									result = (async () => {
										try {
											return await readChildResult(host.runs, live, host.changed, child.runId, () =>
												host.waitForRun<R>(
													child.runId,
													AbortSignal.any([stepController.signal, waiter.signal]),
												),
											);
										} catch (error) {
											if (stepController.signal.aborted) await cancelOnStepAbort();
											throw error;
										}
									})();
								}
								return result;
							},
							cancel: child.cancel,
						};
					},
				};
				let cancelHeartbeat: (() => void) | undefined;
				let activityActive = true;
				const resetHeartbeat = () => {
					if (!activityActive || !options?.heartbeatTimeoutMs || options.heartbeatTimeoutMs <= 0) return;
					cancelHeartbeat?.();
					cancelHeartbeat = scheduleDeadline(Date.now() + options.heartbeatTimeoutMs, () => {
						const error = new Error(`Step ${stepKey} missed its heartbeat for ${options.heartbeatTimeoutMs}ms`);
						stepController.abort(error);
						hardController.abort(error);
					});
				};
				resetHeartbeat();
				let succeeded = false;
				let out: unknown;
				let stepError: unknown;
				try {
					try {
						const safeInput = cloneJson(input);
						out = await raceActivityWithSignal(
							Promise.resolve(handler(safeInput, actCtx)),
							hardController.signal,
						);
						succeeded = true;
					} catch (error) {
						stepError = error;
					} finally {
						activityActive = false;
					}
					if (commitInFlight && !stepCommitted && !stepController.signal.aborted) {
						stepController.abort(new Error("Activity ended with an unawaited commit"));
					}
					if (activeCommitPromise !== undefined) {
						await raceActivityWithSignal(
							activeCommitPromise.catch(() => {}),
							AbortSignal.any([hardController.signal, sig]),
						).catch(() => {});
					}
				} finally {
					cancelHeartbeat?.();
					cancelTimeout?.();
					sig.removeEventListener("abort", onParentAbort);
					host.closed.removeEventListener("abort", onCloseAbort);
				}
				if (stepCommitted) {
					if (host.closed.aborted) throw host.closed.reason ?? stepError;
					if (!succeeded) {
						notifyObserver(() => host.onError(stepError));
					}
					return cloneJson(stepCommittedValue);
				}
				if (succeeded) {
					return copyJson(out ?? null, { omitUndefinedProperties: true });
				}
				lastError = stepError;
				const retrySignal = AbortSignal.any([sig, live.settledController.signal]);
				if (retrySignal.aborted || attempt >= policy.maxAttempts) throw stepError;
				await delay(policy.delayMs(attempt), undefined, { signal: retrySignal });
			}
			throw lastError;
		},
		async sleepUntil(stepKey: string, timestampMs: number): Promise<void> {
			if (typeof timestampMs !== "number" || !Number.isFinite(timestampMs)) {
				throw new RangeError(`sleepUntil timestampMs must be a finite number for step "${stepKey}"`);
			}
			const sig = AbortSignal.any([currentSignal(), live.settledController.signal]);
			sig.throwIfAborted();
			if (timestampMs <= host.now()) return;
			await wait(`sleep:${stepKey}`, { kind: "sleep", until: timestampMs }, () =>
				sleepUntil(timestampMs, sig, host.now),
			);
		},
		async waitForSignal<T extends EngineJsonValue>(
			stepKey: string,
			subscriptions: readonly SignalSubscription[],
			options?: { readonly deadlineMs?: number },
		): Promise<SignalWake<T>> {
			if (
				options?.deadlineMs !== undefined &&
				(typeof options.deadlineMs !== "number" || !Number.isFinite(options.deadlineMs))
			) {
				throw new RangeError(`waitForSignal deadlineMs must be a finite number for step "${stepKey}"`);
			}
			const signal = currentSignal();
			signal.throwIfAborted();
			if (live.outcome !== undefined) {
				throw new Error(`Run ${live.runId} settled`);
			}
			const read = () => live.signals.read<T>(stepKey, subscriptions, options?.deadlineMs, host.now());
			const ready = read();
			if (ready) return ready;
			return new Promise<SignalWake<T>>((resolve, reject) => {
				let cancelTimer: (() => void) | undefined;
				const cleanup = () => {
					live.waiters.delete(waiter);
					cancelTimer?.();
					signal.removeEventListener("abort", onAbort);
					host.changed();
				};
				const onAbort = () => waiter.reject(signal.reason);
				const waiter: SignalWaiter = {
					subscriptions,
					check() {
						const wake = read();
						if (wake) {
							cleanup();
							resolve(wake);
						}
					},
					reject(error) {
						cleanup();
						reject(error);
					},
				};
				live.waiters.add(waiter);
				signal.addEventListener("abort", onAbort, { once: true });
				if (options?.deadlineMs !== undefined)
					cancelTimer = scheduleDeadline(options.deadlineMs, waiter.check, { now: host.now });
				host.changed();
			});
		},
		withCleanup: (fn) => runCleanup(host.closed, (signal) => createInProcessContext(host, live, signal), fn),
		async nonCancellable<T>(fn: () => Promise<T>): Promise<T> {
			const fresh = new AbortController();
			const onClose = () => {
				if (!fresh.signal.aborted) fresh.abort(host.closed.reason);
			};
			if (host.closed.aborted) {
				onClose();
			} else {
				host.closed.addEventListener("abort", onClose, { once: true });
			}
			try {
				return await host.signalScope.run({ run: live, signal: fresh.signal }, fn);
			} finally {
				host.closed.removeEventListener("abort", onClose);
			}
		},
		async startChild<I extends EngineJsonValue, R extends EngineJsonValue>(
			_stepKey: string,
			options: ChildRunOptions<I>,
		): Promise<ChildRunHandle<R>> {
			const sig = currentSignal();
			sig.throwIfAborted();

			if (options.runId === live.runId || live.ancestorRunIds.has(options.runId)) {
				throw new Error("A run cannot start itself or an ancestor as its child");
			}
			await startMemoryChild(host.runs, live, options, host.startChild);
			return {
				runId: options.runId,
				result: () =>
					readChildResult(host.runs, live, host.changed, options.runId, () =>
						host.waitForRun<R>(options.runId, currentSignal()),
					),
				cancel: async (reason?: string) => {
					await host.cancelRun(options.runId, reason);
				},
			};
		},
		async waitForChild<R extends EngineJsonValue = EngineJsonValue>(
			stepKey: string,
			runId: string,
		): Promise<RunOutcome<R>> {
			const sig = AbortSignal.any([currentSignal(), live.settledController.signal]);
			sig.throwIfAborted();
			assertNoWaitCycle(host.runs, live.runId, [runId]);
			return wait(`child:${stepKey}`, { kind: "children", runIds: [runId] }, () => host.waitForRun<R>(runId, sig));
		},
		async waitForAnyChild<R extends EngineJsonValue = EngineJsonValue>(
			stepKey: string,
			runIds: readonly string[],
		): Promise<ChildRunSelection<R>> {
			if (runIds.length === 0) throw new Error("waitForAnyChild requires at least one run");
			const selection = new AbortController();
			const signal = AbortSignal.any([currentSignal(), live.settledController.signal, selection.signal]);
			signal.throwIfAborted();
			assertNoWaitCycle(host.runs, live.runId, runIds);
			try {
				return await wait(`any-child:${stepKey}`, { kind: "children", runIds: [...runIds] }, () =>
					Promise.race(
						runIds.map((runId) => host.waitForRun<R>(runId, signal).then((outcome) => ({ runId, outcome }))),
					),
				);
			} finally {
				selection.abort();
			}
		},
		async version(changeId: string, minSupported: number, maxSupported: number): Promise<number> {
			const gate = workflowVersionGate(live.workflow, changeId, minSupported, maxSupported);
			const existing = live.versions.get(changeId);
			if (existing !== undefined) return gate.read(existing);
			currentSignal().throwIfAborted();
			live.versions.set(changeId, maxSupported);
			return maxSupported;
		},
	};
	return ctx;
}
