import { isRecord, copyJson, parseJson } from "@tome/core/json";
import { raceWithAbort, scheduleDeadline } from "@tome/core/host";
import {
	decodeJournalEntry,
	readChildOutcome,
	resolveActivity,
	resolveStepOptions,
	createApplicationTransactionScope,
	type ActivityContext,
	type ChildRunHandle,
	type ChildRunOptions,
	type EngineJsonValue,
	type RunOutcome,
	type StepCommitTransaction,
	type StepOptions,
	type WorkflowContext,
} from "@tome/core/engine";
import type { SqliteExecutor } from "@tome/core/sqlite";
import type { JournalRow, RunRow } from "./engine-records.ts";
import {
	EngineShutdownError,
	isRuntimeClosedError,
	JournaledStepError,
	LeaseLostError,
	type SuspendReason,
} from "./suspension-reason.ts";
import { type ActiveExecution, type ExecutionHost, cloneJsonValue, extractErrorMeta } from "./run-host.ts";

type StepScope = {
	readonly host: ExecutionHost;
	readonly row: RunRow;
	readonly exec: ActiveExecution;
	readonly trace: Readonly<Record<string, string>> | undefined;
	readonly passController: AbortController;
	readonly activityChildKeys: Set<string>;
	readonly inFlight: Set<Promise<unknown>>;
	readonly journalCache: Map<string, JournalRow>;
	startOp(): (madeProgress: boolean) => void;
	recordKey(key: string): void;
	storageFailure(error: unknown): never;
	readJournal(jk: string): Promise<JournalRow | undefined>;
	ensurePassActive(): void;
	assertLeaseHeldTx(tx: SqliteExecutor): Promise<void>;
	abortPassInfra(error: Error): void;
	runEngineTx<T>(fn: (tx: SqliteExecutor) => Promise<T>, passthrough?: (error: unknown) => boolean): Promise<T>;
	writeJournal(
		jk: string,
		kind: string,
		status: "ok" | "err",
		value: EngineJsonValue,
		activity?: string,
		clearAttemptKey?: string,
	): Promise<JournalRow & { inserted: boolean }>;
	flushPendingHeartbeat(): Promise<void>;
	scheduleActivityHeartbeat(details?: EngineJsonValue): void;
	parkOp(reason: SuspendReason, finish: (madeProgress: boolean) => void): Promise<never>;
	currentSignal(): AbortSignal;
};

function savedStep(row: JournalRow, stepKey: string, activityName: string): EngineJsonValue {
	const entry = decodeJournalEntry(row);
	if (entry.kind !== "step" || (entry.activity !== undefined && entry.activity !== activityName)) {
		throw new Error(
			`Replay mismatch for step "${stepKey}" in run ${entry.runId}: journaled activity "${entry.activity ?? entry.kind}", called "${activityName}"`,
		);
	}
	if (entry.status === "ok") return entry.value;
	const error = isRecord(entry.value) ? entry.value : {};
	throw new JournaledStepError(
		typeof error.message === "string" ? error.message : "Step failed",
		typeof error.code === "string" ? error.code : undefined,
		typeof error.name === "string" ? error.name : undefined,
	);
}

export function createStep(
	{
		host,
		row,
		exec,
		trace,
		passController,
		activityChildKeys,
		inFlight,
		journalCache,
		startOp,
		recordKey,
		readJournal,
		storageFailure,
		ensurePassActive,
		assertLeaseHeldTx,
		abortPassInfra,
		runEngineTx,
		writeJournal,
		flushPendingHeartbeat,
		scheduleActivityHeartbeat,
		parkOp,
		currentSignal,
	}: StepScope,
	startChild: WorkflowContext["startChild"],
): WorkflowContext["step"] {
	return async function step(
		stepKey: string,
		activityName: string,
		stepInput: EngineJsonValue,
		options?: StepOptions,
	) {
		const finish = startOp();
		try {
			const jk = `step:${stepKey}`;
			recordKey(jk);
			const cached = await readJournal(jk);
			if (cached) return savedStep(cached, stepKey, activityName);
			const sig = currentSignal();
			sig.throwIfAborted();

			const handler = resolveActivity(host.activities, activityName);
			if (!handler) {
				if (host.missingCodePolicy === "wait") {
					return parkOp(
						{
							kind: "activity",
							name: activityName,
							nonCancellable: sig !== passController.signal,
						},
						finish,
					);
				}
				throw new Error(`Unknown activity: ${activityName}`);
			}
			const policy = resolveStepOptions(stepKey, options);

			const attemptRow = await host.db
				.get<{ attempts: number; next_retry_at: number | null }>(
					`SELECT attempts, next_retry_at FROM ${host.prefix}step_attempts WHERE run_id = ? AND step_key = ?`,
					row.run_id,
					stepKey,
				)
				.catch(storageFailure);
			if (attemptRow?.next_retry_at !== null && attemptRow?.next_retry_at !== undefined) {
				if (attemptRow.next_retry_at > host.now()) {
					return parkOp(
						{
							kind: "sleep",
							wakeAt: attemptRow.next_retry_at,
							nonCancellable: sig !== passController.signal,
						},
						finish,
					);
				}
			}
			const attempt = (attemptRow?.attempts ?? 0) + 1;

			const stepController = new AbortController();
			const hardController = new AbortController();
			const onParentAbort = () => {
				if (!stepController.signal.aborted) stepController.abort(sig.reason);
				if (!hardController.signal.aborted) hardController.abort(sig.reason);
			};
			sig.addEventListener("abort", onParentAbort, { once: true });
			if (sig.aborted) onParentAbort();

			let cancelTimeout: (() => void) | undefined;
			const timeoutMs = options?.timeoutMs !== undefined ? options.timeoutMs : host.defaultStepTimeoutMs;
			if (timeoutMs > 0) {
				cancelTimeout = host.signalScope.exit(() =>
					scheduleDeadline(Date.now() + timeoutMs, () => {
						const err = new Error(`Step ${stepKey} timed out after ${timeoutMs}ms`);
						if (!stepController.signal.aborted) stepController.abort(err);
						if (!hardController.signal.aborted) hardController.abort(err);
					}),
				);
			}
			let stepCommitted = false;
			let stepCommittedValue: EngineJsonValue = null;
			let commitInFlight = false;
			let activeCommitPromise: Promise<unknown> | undefined;
			const startedActivityChildren = new Map<
				string,
				{ childKey: string; settled: boolean; waitingResult?: Promise<unknown> }
			>();
			const cancelledActivityChildKeys = new Set<string>();
			const expectedLease = { runId: row.run_id, owner: host.workerId, epoch: exec.leaseEpoch };
			const actCtx: ActivityContext = {
				runId: row.run_id,
				stepKey,
				attempt,
				signal: stepController.signal,
				recovery: { reclaims: row.reclaim_count, maxReclaims: host.maxReclaims },
				...(trace === undefined ? {} : { trace }),
				heartbeat(details?: EngineJsonValue) {
					if (!activityActive || stepController.signal.aborted) return;
					resetHeartbeat();
					scheduleActivityHeartbeat(details);
				},
				async commit<T extends EngineJsonValue>(fn: (tx: StepCommitTransaction) => Promise<T>): Promise<T> {
					if (!activityActive) throw new Error("Activity already completed");
					if (commitInFlight) throw new Error(`Step "${stepKey}" cannot nest commit() calls`);
					if (stepCommitted) throw new Error(`Step "${stepKey}" already committed`);
					stepController.signal.throwIfAborted();
					ensurePassActive();
					commitInFlight = true;
					let control: ReturnType<typeof createApplicationTransactionScope> | undefined;
					const commitPromise = (async (): Promise<T> => {
						let dbCommitted = false;
						try {
							const committedResult = await host.db.transaction(async (tx) => {
								if (control !== undefined) {
									const previous = control;
									control = undefined;
									previous.rollback();
								}
								await assertLeaseHeldTx(tx);
								const existing = await tx.get<JournalRow>(
									`SELECT * FROM ${host.prefix}journal WHERE run_id = ? AND step_key = ?`,
									row.run_id,
									jk,
								);
								if (existing) return savedStep(existing, stepKey, activityName) as T;
								const txControl = createApplicationTransactionScope({
									kind: "sqlite",
									owner: host.transactionOwner,
									sql: tx,
								});
								control = txControl;
								const raw = await fn({
									kind: "sqlite",
									sql: tx,
									owner: host.transactionOwner,
									scope: txControl.scope,
								});
								txControl.validate();
								if (!activityActive) throw new Error("Activity already completed");
								ensurePassActive();
								stepController.signal.throwIfAborted();
								await assertLeaseHeldTx(tx);
								const normalized = raw === undefined ? null : cloneJsonValue(raw);
								const now = host.now();
								const inserted = await tx.runCounted(
									`INSERT OR IGNORE INTO ${host.prefix}journal (run_id, step_key, kind, activity, status, value_json, created_at)
												 VALUES (?, ?, 'step', ?, 'ok', ?, ?)`,
									row.run_id,
									jk,
									activityName,
									JSON.stringify(normalized),
									now,
								);
								if (inserted === 0) {
									throw new Error(`Step "${stepKey}" journal entry already exists`);
								}
								await tx.run(
									`DELETE FROM ${host.prefix}step_attempts WHERE run_id = ? AND step_key = ?`,
									row.run_id,
									stepKey,
								);
								return normalized as T;
							});
							dbCommitted = true;
							stepCommitted = true;
							stepCommittedValue = committedResult;
							journalCache.set(jk, {
								run_id: row.run_id,
								step_key: jk,
								kind: "step",
								activity: activityName,
								status: "ok",
								value_json: JSON.stringify(committedResult),
								created_at: host.now(),
							});
							control?.commit();
							return cloneJsonValue(committedResult);
						} catch (error) {
							if (!dbCommitted) control?.rollback();
							throw error;
						} finally {
							commitInFlight = false;
						}
					})();
					activeCommitPromise = commitPromise;
					inFlight.add(commitPromise);
					commitPromise.then(
						() => inFlight.delete(commitPromise),
						() => inFlight.delete(commitPromise),
					);
					return commitPromise;
				},
				async startChild<I extends EngineJsonValue, R extends EngineJsonValue>(
					key: string,
					childOptions: ChildRunOptions<I>,
				): Promise<ChildRunHandle<R>> {
					stepController.signal.throwIfAborted();
					if (!activityActive) throw new Error("Activity already completed");
					if (childOptions.parentClosePolicy === "abandon") throw new Error("Activity children must be owned");
					const childKey = `activity:${JSON.stringify([stepKey, key])}`;
					activityChildKeys.add(childKey);
					const child = await startChild<I, R>(childKey, childOptions);
					const trackedChild: { childKey: string; settled: boolean; waitingResult?: Promise<unknown> } = {
						childKey,
						settled: false,
					};
					startedActivityChildren.set(child.runId, trackedChild);
					let result: Promise<RunOutcome<R>> | undefined;
					const waiter = new AbortController();
					return {
						runId: child.runId,
						handoff() {
							trackedChild.settled = true;
							waiter.abort();
						},
						result() {
							if (result) return result;
							if (!activityActive) return Promise.reject(new Error("Activity already completed"));
							const waitingResult = (async () => {
								ensurePassActive();
								const resultKey = `wait_child:${childKey}:result`;
								recordKey(resultKey);
								const cached = await readJournal(resultKey);
								if (cached) {
									trackedChild.settled = true;
									return readChildOutcome<R>(parseJson(cached.value_json));
								}
								let waiting = host.activityChildWaits.get(row.run_id);
								if (!waiting) {
									waiting = new Set();
									host.activityChildWaits.set(row.run_id, waiting);
								}
								waiting.add(child.runId);
								host.poke();
								try {
									const waitSignal = AbortSignal.any([
										stepController.signal,
										waiter.signal,
										exec.infraController.signal,
									]);
									const outcome = await host.waitForRun<R>(child.runId, waitSignal);
									trackedChild.settled = true;
									const saved = await writeJournal(resultKey, "wait_child", "ok", outcome);
									return readChildOutcome<R>(parseJson(saved.value_json));
								} catch (error) {
									if (
										!waiter.signal.aborted &&
										stepController.signal.aborted &&
										!exec.shutdownAborted &&
										!exec.leaseLost &&
										!exec.infraController.signal.aborted &&
										!host.isClosing()
									) {
										cancelledActivityChildKeys.add(childKey);
										try {
											await host.cancelRunInternal(
												child.runId,
												String(stepController.signal.reason ?? "Activity aborted"),
												expectedLease,
											);
										} catch (cancelErr) {
											if (cancelErr instanceof LeaseLostError) {
												exec.leaseLost = true;
												abortPassInfra(cancelErr);
											}
										}
									}
									throw error;
								} finally {
									waiting.delete(child.runId);
									if (waiting.size === 0) host.activityChildWaits.delete(row.run_id);
									host.poke();
								}
							})();
							trackedChild.waitingResult = waitingResult;
							inFlight.add(waitingResult);
							waitingResult.then(
								() => {
									if (trackedChild.waitingResult === waitingResult) delete trackedChild.waitingResult;
									inFlight.delete(waitingResult);
								},
								() => {
									if (trackedChild.waitingResult === waitingResult) delete trackedChild.waitingResult;
									inFlight.delete(waitingResult);
								},
							);
							result = waitingResult;
							return waitingResult;
						},
						async cancel(reason?: string) {
							trackedChild.settled = true;
							cancelledActivityChildKeys.add(childKey);
							try {
								await host.cancelRunInternal(child.runId, reason, expectedLease);
							} catch (cancelErr) {
								if (cancelErr instanceof LeaseLostError) {
									exec.leaseLost = true;
									abortPassInfra(cancelErr);
								}
								throw cancelErr;
							}
						},
					};
				},
			};
			let cancelHeartbeat: (() => void) | undefined;
			const heartbeatTimeoutMs = options?.heartbeatTimeoutMs;
			let activityActive = true;
			const resetHeartbeat = () => {
				if (!heartbeatTimeoutMs || heartbeatTimeoutMs <= 0) return;
				cancelHeartbeat?.();
				cancelHeartbeat = host.signalScope.exit(() =>
					scheduleDeadline(Date.now() + heartbeatTimeoutMs, () => {
						const err = new Error(`Step ${stepKey} missed its heartbeat for ${heartbeatTimeoutMs}ms`);
						if (!stepController.signal.aborted) stepController.abort(err);
						if (!hardController.signal.aborted) hardController.abort(err);
					}),
				);
			};
			resetHeartbeat();

			let succeeded = false;
			let rawOutput: unknown;
			let activityError: unknown;
			try {
				try {
					const invocation = Promise.resolve().then(() => {
						stepController.signal.throwIfAborted();
						return handler(cloneJsonValue(stepInput), actCtx);
					});
					const raced = raceWithAbort(invocation, stepController.signal);
					inFlight.add(raced);
					try {
						rawOutput = await raced;
						succeeded = true;
					} finally {
						inFlight.delete(raced);
					}
				} catch (error) {
					activityError = error;
				} finally {
					activityActive = false;
				}
				if (commitInFlight && !stepCommitted && !stepController.signal.aborted) {
					stepController.abort(new Error("Activity ended with an unawaited commit"));
				}
				if (activeCommitPromise !== undefined) {
					await raceWithAbort(
						activeCommitPromise.catch(() => {}),
						AbortSignal.any([hardController.signal, exec.infraController.signal]),
					).catch(() => {});
				}
				const activeChildWaits: Promise<unknown>[] = [];
				for (const state of startedActivityChildren.values()) {
					if (state.waitingResult !== undefined) activeChildWaits.push(state.waitingResult);
				}
				if (activeChildWaits.length > 0) {
					if (!stepController.signal.aborted) {
						stepController.abort(new Error("Activity completed with unawaited child wait"));
					}
					await Promise.allSettled(activeChildWaits);
				}
			} finally {
				cancelHeartbeat?.();
				cancelTimeout?.();
				sig.removeEventListener("abort", onParentAbort);
				await flushPendingHeartbeat();
			}

			if (exec.leaseLost || activityError instanceof LeaseLostError) {
				const err = new LeaseLostError(row.run_id);
				abortPassInfra(err);
				throw err;
			}

			const cancelUnsettledActivityChildren = async () => {
				if (
					startedActivityChildren.size === 0 ||
					exec.shutdownAborted ||
					exec.leaseLost ||
					exec.infraController.signal.aborted ||
					host.isClosing()
				) {
					return;
				}
				for (const [childRunId, state] of startedActivityChildren) {
					if (!state.settled) {
						state.settled = true;
						cancelledActivityChildKeys.add(state.childKey);
						try {
							await host.cancelRunInternal(
								childRunId,
								"Activity completed without awaiting child",
								expectedLease,
							);
						} catch (cancelErr) {
							if (cancelErr instanceof LeaseLostError) {
								exec.leaseLost = true;
								abortPassInfra(cancelErr);
								return;
							}
						}
					}
				}
			};

			if (!stepCommitted && activeCommitPromise !== undefined) {
				const committedRow = await readJournal(jk);
				if (committedRow) {
					await cancelUnsettledActivityChildren();
					if (!succeeded && committedRow.status === "ok") host.reportError(activityError);
					return savedStep(committedRow, stepKey, activityName);
				}
			}

			if (stepCommitted) {
				await cancelUnsettledActivityChildren();
				if (!succeeded) host.reportError(activityError);
				return cloneJsonValue(stepCommittedValue);
			}

			if (succeeded) {
				await cancelUnsettledActivityChildren();
				const normalized = copyJson(rawOutput ?? null, { omitUndefinedProperties: true });
				const saved = await writeJournal(jk, "step", "ok", normalized, activityName, stepKey);
				return savedStep(saved, stepKey, activityName);
			}

			if (exec.shutdownAborted || host.isClosing() || isRuntimeClosedError(activityError)) {
				const err = new EngineShutdownError();
				abortPassInfra(err);
				throw err;
			}

			if (sig.aborted) throw activityError;

			const meta = extractErrorMeta(activityError);
			if (attempt < policy.maxAttempts) {
				const nextRetryAt = Math.ceil(host.now() + policy.delayMs(attempt));
				const alreadyCommitted = await runEngineTx(async (tx) => {
					await assertLeaseHeldTx(tx);
					const existing = await tx.get<JournalRow>(
						`SELECT * FROM ${host.prefix}journal WHERE run_id = ? AND step_key = ?`,
						row.run_id,
						jk,
					);
					if (existing) return existing;
					for (const cancelledChildKey of cancelledActivityChildKeys) {
						await tx.run(
							`DELETE FROM ${host.prefix}journal WHERE run_id = ? AND step_key IN (?, ?)`,
							row.run_id,
							`child:${cancelledChildKey}`,
							`wait_child:${cancelledChildKey}:result`,
						);
						journalCache.delete(`child:${cancelledChildKey}`);
						journalCache.delete(`wait_child:${cancelledChildKey}:result`);
					}
					await tx.run(
						`INSERT INTO ${host.prefix}step_attempts (run_id, step_key, attempts, last_error_json, next_retry_at)
									 VALUES (?, ?, ?, ?, ?)
									 ON CONFLICT(run_id, step_key) DO UPDATE SET
									   attempts = excluded.attempts,
									   last_error_json = excluded.last_error_json,
									   next_retry_at = excluded.next_retry_at`,
						row.run_id,
						stepKey,
						attempt,
						JSON.stringify(meta),
						nextRetryAt,
					);
					return undefined;
				});
				if (alreadyCommitted) {
					await cancelUnsettledActivityChildren();
					host.reportError(activityError);
					return savedStep(alreadyCommitted, stepKey, activityName);
				}
				return parkOp(
					{ kind: "sleep", wakeAt: nextRetryAt, nonCancellable: sig !== passController.signal },
					finish,
				);
			}

			await cancelUnsettledActivityChildren();
			const savedErr = await writeJournal(jk, "step", "err", meta, activityName, stepKey);
			if (savedErr.inserted) throw activityError;
			host.reportError(activityError);
			return savedStep(savedErr, stepKey, activityName);
		} finally {
			finish(true);
		}
	};
}
