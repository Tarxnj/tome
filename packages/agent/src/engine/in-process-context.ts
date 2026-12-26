import { createMemoryActivity } from "./memory-activity.ts";
import { trackSignalWait } from "./memory-observations.ts";
import { watchActivityDeadlines } from "@tome/core";
import { startMemoryChild, type MemoryParent } from "./memory-admission.ts";
import { assertNoWaitCycle, memoryWait, sleepUntil, readChildResult, type MemoryRun } from "./memory-runs.ts";
import { notifyObserver } from "@tome/spine/observer";
import { delay, runCleanup, scheduleDeadline, type AsyncScope } from "@tome/spine/platform";
import { cloneJson, copyJson } from "@tome/spine/json";
import {
	workflowVersionGate,
	resolveActivity,
	resolveStepOptions,
	resolveWakeAt,
	snapshotSignalWait,
	type TaskBlockedReason,
	type ActivityMap,
	type ChildRunHandle,
	type ChildRunOptions,
	type ChildRunSelection,
	type DurableEngine,
	type EngineJsonValue,
	type RunOutcome,
	type SignalSubscription,
	type SignalWake,
	type StepOptions,
	type WorkflowContext,
} from "@tome/core/engine";

type SignalWaiter = {
	check(): void;
	reject(error: unknown): void;
};

export type LiveRun = MemoryRun & {
	readonly versions: Map<string, number>;
	readonly ancestorRunIds: ReadonlySet<string>;
	readonly settledController: AbortController;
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
		options: ChildRunOptions<I>,
		link: MemoryParent,
	): Promise<{ readonly runId: string; readonly created: boolean }>;
};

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
			const submitted = cloneJson(input);

			let previousChildren: ReadonlyMap<string, string> | undefined;
			for (let attempt = 1; ; attempt++) {
				sig.throwIfAborted();
				host.closed.throwIfAborted();
				const stepController = new AbortController();
				const hardController = new AbortController();
				const onParentAbort = () => stepController.abort(sig.reason);
				const onCloseAbort = () => {
					const err = host.closed.reason ?? new Error("Engine closed");
					if (!stepController.signal.aborted) stepController.abort(err);
					if (!hardController.signal.aborted) hardController.abort(err);
				};
				sig.addEventListener("abort", onParentAbort, { once: true });
				host.closed.addEventListener("abort", onCloseAbort, { once: true });
				const deadlines = watchActivityDeadlines(
					stepController,
					stepKey,
					policy.timeoutMs ?? host.defaultStepTimeoutMs,
					policy.heartbeatTimeoutMs,
					hardController,
				);
				const current = createMemoryActivity(
					{
						ctx,
						stepKey,
						attempt,
						engine: host,
						runs: host.runs,
						run: live,
						changed: host.changed,
						controller: stepController,
						interrupted: () => host.closed.aborted,
						transactionOwner: host.transactionOwner,
						heartbeat: deadlines.heartbeat,
						onError: host.onError,
					},
					previousChildren,
				);
				let succeeded = false;
				let output: EngineJsonValue = null;
				let stepError: unknown;
				try {
					try {
						const safeInput = policy.maxAttempts === 1 ? submitted : cloneJson(submitted);
						const result = await raceActivityWithSignal(
							Promise.resolve(handler(safeInput, current.context)),
							hardController.signal,
						);
						if (!current.committed) output = copyJson(result ?? null, { omitUndefinedProperties: true });
						succeeded = true;
					} catch (error) {
						stepError = error;
					} finally {
						await current.finish(!succeeded && attempt < policy.maxAttempts);
						previousChildren = current.children?.pending;
					}
				} finally {
					deadlines.close();
					sig.removeEventListener("abort", onParentAbort);
					host.closed.removeEventListener("abort", onCloseAbort);
				}
				if (current.committed) {
					if (host.closed.aborted) throw host.closed.reason ?? stepError;
					if (!succeeded) {
						notifyObserver(() => host.onError(stepError));
					}
					return cloneJson(current.committed.value);
				}
				if (succeeded) return output;
				const retrySignal = AbortSignal.any([sig, live.settledController.signal]);
				if (retrySignal.aborted || attempt >= policy.maxAttempts) throw stepError;
				await delay(policy.delayMs(attempt), undefined, { signal: retrySignal });
			}
		},
		async sleepUntil(stepKey: string, timestampMs: number): Promise<void> {
			const wakeAt = resolveWakeAt(stepKey, timestampMs);
			const sig = AbortSignal.any([currentSignal(), live.settledController.signal]);
			sig.throwIfAborted();
			if (wakeAt <= host.now()) return;
			await wait(`sleep:${stepKey}`, { kind: "sleep", until: wakeAt }, () => sleepUntil(wakeAt, sig, host.now));
		},
		async waitForSignal<T extends EngineJsonValue>(
			stepKey: string,
			targets: readonly SignalSubscription[],
			options?: { readonly deadlineMs?: number },
		): Promise<SignalWake<T>> {
			const { subscriptions, deadlineMs } = snapshotSignalWait(stepKey, targets, options);
			const signal = currentSignal();
			signal.throwIfAborted();
			if (live.outcome !== undefined) {
				throw new Error(`Run ${live.runId} settled`);
			}
			const read = () => live.signals.read<T>(stepKey, subscriptions, deadlineMs, host.now());
			const ready = read();
			if (ready) return ready;
			return new Promise<SignalWake<T>>((resolve, reject) => {
				let cancelTimer: (() => void) | undefined;
				const stopWaiting = trackSignalWait(live, subscriptions, deadlineMs);
				const cleanup = () => {
					stopWaiting();
					live.waiters.delete(waiter);
					cancelTimer?.();
					signal.removeEventListener("abort", onAbort);
					host.changed();
				};
				const onAbort = () => waiter.reject(signal.reason);
				const waiter: SignalWaiter = {
					check() {
						try {
							const wake = read();
							if (wake) {
								cleanup();
								resolve(wake);
							}
						} catch (error) {
							waiter.reject(error);
						}
					},
					reject(error) {
						cleanup();
						reject(error);
					},
				};
				live.waiters.add(waiter);
				signal.addEventListener("abort", onAbort, { once: true });
				if (signal.aborted) {
					onAbort();
					return;
				}
				if (deadlineMs !== undefined) {
					cancelTimer = scheduleDeadline(deadlineMs, waiter.check, { now: host.now });
					if (!live.waiters.has(waiter)) cancelTimer();
				}
				host.changed();
			});
		},
		withCleanup: (fn) => runCleanup(host.closed, (signal) => createInProcessContext(host, live, signal), fn),
		async nonCancellable<T>(fn: () => Promise<T>): Promise<T> {
			return runCleanup(
				host.closed,
				(signal) => signal,
				(signal) => host.signalScope.run({ run: live, signal }, fn),
			);
		},
		async startChild<I extends EngineJsonValue, R extends EngineJsonValue>(
			_stepKey: string,
			options: ChildRunOptions<I>,
		): Promise<ChildRunHandle<R>> {
			const sig = currentSignal();
			sig.throwIfAborted();

			const runId = await startMemoryChild(
				host.runs,
				live,
				options,
				sig,
				(id) => id === live.runId || live.ancestorRunIds.has(id),
				host.startChild,
			);
			return {
				runId,
				result: () =>
					readChildResult(host.runs, live, host.changed, runId, () => host.waitForRun<R>(runId, currentSignal())),
				cancel: async (reason?: string) => {
					await host.cancelRun(runId, reason);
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
			const gate = workflowVersionGate(live.definition.name, changeId, minSupported, maxSupported);
			const existing = live.versions.get(changeId);
			if (existing !== undefined) return gate.read(existing);
			currentSignal().throwIfAborted();
			live.versions.set(changeId, maxSupported);
			return maxSupported;
		},
	};
	return ctx;
}
