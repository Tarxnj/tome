import { watchActivityDeadlines } from "@tome/core";
import { cloneJson, copyJson, parseJson } from "@tome/kit/json";
import { raceWithAbort } from "@tome/kit/platform";
import {
	createActivityChildren,
	recordedActivityChildren,
	type ActivityChildren,
	EngineShutdownError,
	assertStepMatches,
	JournaledStepError,
	LeaseLostError,
	extractErrorMeta,
	decodeJournalEntry,
	readChildOutcome,
	resolveActivity,
	resolveStepOptions,
	createApplicationTransactionScope,
	type ActivityContext,
	type ChildRunHandle,
	type ChildRunOptions,
	type EngineJsonValue,
	type StepCommitTransaction,
	type StepOptions,
	type WorkflowContext,
} from "@tome/core/engine";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import type { JournalRow, RunRow } from "./engine-records.ts";
import { isRuntimeClosedError, type SuspendReason } from "./suspension-reason.ts";
import type { ActiveExecution, ExecutionHost } from "./run-host.ts";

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

function snapshotStepOptions({ previousActivity, timeoutMs, heartbeatTimeoutMs, retry }: StepOptions): StepOptions {
	const { maxAttempts, initialDelayMs, maxDelayMs, backoffCoefficient } = retry ?? {};
	return {
		...(previousActivity !== undefined && { previousActivity }),
		...(timeoutMs !== undefined && { timeoutMs }),
		...(heartbeatTimeoutMs !== undefined && { heartbeatTimeoutMs }),
		retry: {
			...(maxAttempts !== undefined && { maxAttempts }),
			...(initialDelayMs !== undefined && { initialDelayMs }),
			...(maxDelayMs !== undefined && { maxDelayMs }),
			...(backoffCoefficient !== undefined && { backoffCoefficient }),
		},
	};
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
	let recorded: ReturnType<typeof recordedActivityChildren> | undefined;
	return async function step(stepKey: string, activityName: string, input: EngineJsonValue, options?: StepOptions) {
		function savedStep(row: JournalRow) {
			const entry = decodeJournalEntry(row);
			assertStepMatches(entry, stepKey, activityName, options);
			if (entry.status === "err") throw JournaledStepError.restore(entry.value);
			return entry.value;
		}
		const finish = startOp();
		try {
			const jk = `step:${stepKey}`;
			recordKey(jk);
			const stepInput = cloneJson(input);
			if (options) {
				const recorded = journalCache.get(jk);
				if (recorded) return savedStep(recorded);
				options = snapshotStepOptions(options);
			}
			const cached = await readJournal(jk);
			if (cached) return savedStep(cached);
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
			recorded ??= recordedActivityChildren(journalCache);
			const previousChildren = recorded.get(stepKey);

			const stepController = new AbortController();
			const hardController = new AbortController();
			const onParentAbort = () => {
				stepController.abort(sig.reason);
				hardController.abort(sig.reason);
			};
			sig.addEventListener("abort", onParentAbort, { once: true });
			if (sig.aborted) onParentAbort();

			const deadlines = host.signalScope.exit(() =>
				watchActivityDeadlines(
					stepController,
					stepKey,
					policy.timeoutMs ?? host.defaultStepTimeoutMs,
					policy.heartbeatTimeoutMs,
					hardController,
				),
			);
			let stepCommitted = false;
			let stepCommittedValue: EngineJsonValue = null;
			let commitInFlight = false;
			let activeCommitPromise: Promise<unknown> | undefined;

			const expectedLease = { runId: row.run_id, owner: host.workerId, epoch: exec.leaseEpoch };
			const openChildren = () =>
				createActivityChildren(
					stepKey,
					{
						signal: stepController.signal,
						interrupted: () =>
							exec.shutdownAborted || exec.leaseLost || exec.infraController.signal.aborted || host.isClosing(),
						async start(childKey, childOptions) {
							activityChildKeys.add(childKey);
							return (await startChild(childKey, childOptions)).runId;
						},
						async wait<Output extends EngineJsonValue>(childKey: string, runId: string, signal: AbortSignal) {
							ensurePassActive();
							const key = `wait_child:${childKey}:result`;
							recordKey(key);
							const cached = await readJournal(key);
							if (cached) return readChildOutcome<Output>(parseJson(cached.value_json));
							signal.throwIfAborted();
							const wait = [runId, row.run_id, `activity:${exec.leaseEpoch}:${childKey}`] as const;
							await runEngineTx(async (tx) => {
								await assertLeaseHeldTx(tx);
								const saved = await tx.runCounted(
									`INSERT INTO ${host.prefix}waiters (target_run_id, waiter_run_id, step_key) VALUES (?, ?, ?)`,
									...wait,
								);
								if (!saved) throw new Error("Could not register activity child wait");
							});
							host.poke();
							try {
								const outcome = await host.waitForRun<Output>(
									runId,
									AbortSignal.any([signal, exec.infraController.signal]),
								);
								const saved = await writeJournal(key, "wait_child", "ok", outcome);
								return readChildOutcome<Output>(parseJson(saved.value_json));
							} finally {
								await host.db
									.run(
										`DELETE FROM ${host.prefix}waiters WHERE target_run_id = ? AND waiter_run_id = ? AND step_key = ?`,
										...wait,
									)
									.catch(storageFailure);
								host.poke();
							}
						},
						cancel: (id, reason) => host.cancelRunInternal(id, reason, expectedLease),
					},
					previousChildren,
				);
			let children: ActivityChildren | undefined = previousChildren ? openChildren() : undefined;
			const actCtx: ActivityContext = {
				...(children && { restoreChildHandoffs: children.restoreChildHandoffs }),
				runId: row.run_id,
				stepKey,
				attempt,
				signal: stepController.signal,
				recovery: { reclaims: row.reclaim_count, maxReclaims: host.maxReclaims },
				...(trace === undefined ? {} : { trace }),
				heartbeat(details?: EngineJsonValue) {
					if (!activityActive || stepController.signal.aborted) return;
					host.signalScope.exit(deadlines.heartbeat);
					scheduleActivityHeartbeat(details);
				},
				commit<T extends EngineJsonValue>(fn: (tx: StepCommitTransaction) => Promise<T>): Promise<T> {
					if (!activityActive) return Promise.reject(new Error("Activity already completed"));
					if (commitInFlight) return Promise.reject(new Error(`Step "${stepKey}" cannot nest commit() calls`));
					if (stepCommitted) return Promise.reject(new Error(`Step "${stepKey}" already committed`));
					commitInFlight = true;
					let control: ReturnType<typeof createApplicationTransactionScope> | undefined;
					const commitPromise = (async (): Promise<T> => {
						try {
							stepController.signal.throwIfAborted();
							ensurePassActive();
							if (children) {
								await children.finish();
								stepController.signal.throwIfAborted();
							}
							const committedResult = await host.db
								.transaction(async (tx) => {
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
									if (existing) return savedStep(existing) as T;
									const txControl = createApplicationTransactionScope({
										kind: "sqlite",
										owner: host.transactionOwner,
										sql: tx,
									});
									control = txControl;
									stepController.signal.throwIfAborted();
									const raw = await raceWithAbort(
										fn({
											kind: "sqlite",
											sql: tx,
											owner: host.transactionOwner,
											scope: txControl.scope,
										}),
										stepController.signal,
									);
									txControl.validate();
									ensurePassActive();
									stepController.signal.throwIfAborted();
									await assertLeaseHeldTx(tx);
									stepController.signal.throwIfAborted();
									const normalized = raw === undefined ? null : cloneJson(raw);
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
									stepController.signal.throwIfAborted();
									txControl.apply();
									return normalized as T;
								})
								.catch((error: unknown) => {
									control?.rollback();
									throw error;
								});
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
							return cloneJson(committedResult);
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
				startChild<I extends EngineJsonValue, R extends EngineJsonValue>(
					key: string,
					options: ChildRunOptions<I>,
				): Promise<ChildRunHandle<R>> {
					if (!activityActive || stepCommitted || commitInFlight)
						return Promise.reject(new Error("Activity already completed"));
					children ??= openChildren();
					return children.startChild<I, R>(key, options);
				},
			};
			let activityActive = true;
			let succeeded = false;
			let output: EngineJsonValue = null;
			let activityError: unknown;
			try {
				try {
					const invocation = Promise.resolve().then(() => {
						stepController.signal.throwIfAborted();
						return handler(stepInput, actCtx);
					});
					const raced = raceWithAbort(invocation, stepController.signal);
					inFlight.add(raced);
					try {
						const result = await raced;
						if (!stepCommitted) output = copyJson(result ?? null, { omitUndefinedProperties: true });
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
				if (children)
					await children
						.finish(!succeeded && !stepCommitted && attempt < policy.maxAttempts ? "retry" : "settle")
						.catch((error: unknown) => {
							if (error instanceof LeaseLostError) {
								exec.leaseLost = true;
								abortPassInfra(error);
								throw error;
							}
							storageFailure(error);
						});
			} finally {
				deadlines.close();
				sig.removeEventListener("abort", onParentAbort);
				await flushPendingHeartbeat();
			}

			if (exec.leaseLost || activityError instanceof LeaseLostError) {
				const err = new LeaseLostError(row.run_id);
				abortPassInfra(err);
				throw err;
			}

			if (!stepCommitted && activeCommitPromise !== undefined) {
				const committedRow = await readJournal(jk);
				if (committedRow) {
					if (!succeeded && committedRow.status === "ok") host.reportError(activityError);
					return savedStep(committedRow);
				}
			}

			if (stepCommitted) {
				if (!succeeded) host.reportError(activityError);
				return cloneJson(stepCommittedValue);
			}

			if (succeeded) {
				const saved = await writeJournal(jk, "step", "ok", output, activityName, stepKey);
				return savedStep(saved);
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
					for (const cancelledChildKey of children?.cancelled ?? []) {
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
					host.reportError(activityError);
					return savedStep(alreadyCommitted);
				}
				return parkOp(
					{ kind: "sleep", wakeAt: nextRetryAt, nonCancellable: sig !== passController.signal },
					finish,
				);
			}

			const savedErr = await writeJournal(jk, "step", "err", meta, activityName, stepKey);
			if (savedErr.inserted) throw activityError;
			host.reportError(activityError);
			return savedStep(savedErr);
		} finally {
			finish(true);
		}
	};
}
