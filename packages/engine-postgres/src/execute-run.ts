import { activityChildren, childLauncher } from "./child-runs.ts";
import { cloneJson, copyJson, parseJson } from "@tome/kit/json";
import { postgresTransaction } from "./transactions.ts";
import { applyRunMigration, InvalidWorkflowMigration } from "./run-migration.ts";

import {
	LeaseLostError,
	EngineShutdownError,
	JournaledStepError,
	extractErrorMeta,
	assertRunId,
	readChildOutcome,
	assertStepMatches,
	readChildSelection,
	readSignalWake,
	resolveWakeAt,
	snapshotSignalWait,
	readTrace,
	type StepCommitTransaction,
	recordedActivityChildren,
	resolveActivity,
	resolveStepOptions,
	decodeCancellationRequest,
	decodeRunOutcome,
	recordStepKey,
	workflowVersionGate,
	workflowRevision,
	SignalValidationError,
	WaitCycleError,
	type ActivityContext,
	type ChildRunHandle,
	type ChildRunOptions,
	type ChildRunSelection,
	type EngineJsonValue,
	type RunOutcome,
	type SignalSubscription,
	type SignalWake,
	type StepOptions,
	type WorkflowContext,
} from "@tome/core/engine";
import { raceWithAbort } from "@tome/kit/platform";
import { watchActivityDeadlines } from "@tome/core";
import { writeOne, toNullableNumber, toNumber } from "./database.ts";
import { decodePgJournalEntry, type PgJournalRow, type PgRunRow } from "./engine-records.ts";
import { releaseClaim } from "./run-claim.ts";
import { cancellationTransaction, type ActiveExecution, type ExecutionHost } from "./run-host.ts";

class UnknownChildError extends Error {}

type SuspendReason = {
	readonly nonCancellable?: boolean;
	readonly missingActivity?: string;
	readonly wakeAt?: number;
	readonly waitingSignals?: readonly SignalSubscription[];
	readonly waitingChildren?: { readonly stepKey: string; readonly runIds: readonly string[] };
};

function holdsLease(row: PgRunRow | undefined, workerId: string, epoch: number): row is PgRunRow {
	return row?.status === "running" && row.lease_owner === workerId && toNumber(row.lease_epoch) === epoch;
}

export async function executeRun(host: ExecutionHost, row: PgRunRow, exec: ActiveExecution): Promise<void> {
	const runId = row.run_id;
	const leaseEpoch = exec.leaseEpoch;
	let def = host.resolveWorkflow(row.workflow, toNumber(row.version));
	if (!def) {
		const latest = host.resolveWorkflow(row.workflow);
		const expectedVersion = latest?.version;
		const migrate = latest?.migrate;
		if (latest && migrate && expectedVersion !== undefined && toNumber(row.version) < expectedVersion) {
			try {
				const migrated = await host.db.transaction(async (tx) => {
					const current = (
						await tx.query<PgRunRow>(
							`SELECT * FROM ${host.prefix}runs WHERE run_id = $1 AND status = 'running' AND lease_owner = $2 AND lease_epoch = $3 FOR UPDATE`,
							[runId, host.workerId, leaseEpoch],
						)
					).rows[0];
					if (!current) throw new LeaseLostError(runId);
					if (toNumber(current.version) === expectedVersion) {
						return {
							inputJson: current.input_json,
							version: toNumber(current.version),
							signalSchemasJson: current.signal_schemas_json,
							supervision: current.supervision,
						};
					}
					return applyRunMigration(tx, current, {
						toVersion: expectedVersion,
						migrate,
						prefix: host.prefix,
						now: host.now(),
						targetDefinition: () => host.resolveWorkflow(current.workflow, expectedVersion),
						lease: { owner: host.workerId, epoch: leaseEpoch },
					});
				});
				row = {
					...row,
					version: migrated.version,
					input_json: migrated.inputJson,
					signal_schemas_json: migrated.signalSchemasJson,
					supervision: migrated.supervision,
					definition_revision: await workflowRevision(latest),
				};
				def = latest;
			} catch (error) {
				if (error instanceof LeaseLostError) return;
				if (!(error instanceof InvalidWorkflowMigration)) throw error;
				return settleRun(host, exec, {
					status: "failed",
					error: {
						message: `Workflow ${row.workflow} migration v${toNumber(row.version)} -> v${expectedVersion} failed: ${error.message}`,
						code: "WORKFLOW_MIGRATION_FAILED",
					},
				});
			}
		} else if (host.missingCodePolicy === "fail") {
			return settleRun(host, exec, {
				status: "failed",
				error: {
					code: "WORKFLOW_VERSION_MISMATCH",
					message: `Workflow ${row.workflow} v${row.version} is unavailable`,
				},
			});
		} else {
			await releaseClaim(host, runId, leaseEpoch);
			return;
		}
	}
	const journalRes = await host.db.query<PgJournalRow>(`SELECT * FROM ${host.prefix}journal WHERE run_id = $1`, [
		runId,
	]);
	const seen = new Set<string>();
	const journalRows = journalRes.rows;
	const journal = new Map<string, PgJournalRow>(journalRows.map((j) => [j.step_key, j]));
	let recorded: ReturnType<typeof recordedActivityChildren> | undefined;
	const activeRevision = workflowRevision(def);
	const pendingVersions = new Map<string, Promise<number>>();

	let passActive = true;
	let pendingOps = 0;
	let quiescenceScheduled = false;
	const suspensions: SuspendReason[] = [];
	const runSignal = AbortSignal.any([exec.controller.signal, exec.infraController.signal]);
	const parkedDeferred = Promise.withResolvers<readonly SuspendReason[]>();

	const scheduleQuiescence = () => {
		if (!passActive || quiescenceScheduled) return;
		quiescenceScheduled = true;
		setTimeout(() => {
			quiescenceScheduled = false;
			if (!passActive) return;
			if (pendingOps === 0 && suspensions.length > 0) {
				passActive = false;
				parkedDeferred.resolve([...suspensions]);
			}
		}, 0);
	};

	const beginOp = (): (() => void) => {
		pendingOps++;
		return () => {
			pendingOps--;
			if (pendingOps === 0 && suspensions.length > 0) {
				scheduleQuiescence();
			}
		};
	};

	const ensurePassActive = (): void => {
		if (!passActive) throw new EngineShutdownError();
	};

	// A workflow may catch a storage error. Its fallback must never become the durable outcome.
	const storageFailure = (error: unknown): never => {
		exec.infraController.abort(error);
		throw error;
	};

	const writeJournal = async (
		stepKey: string,
		kind: string,
		activity: string | null,
		status: "ok" | "err",
		value: EngineJsonValue,
	): Promise<PgJournalRow> => {
		const now = host.now();
		const encoded = JSON.stringify(cloneJson(value));
		const saved = await host.db
			.transaction(async (tx): Promise<PgJournalRow> => {
				await host.assertLeaseTx(tx, runId, leaseEpoch);
				const inserted = await tx.query(
					`INSERT INTO ${host.prefix}journal (run_id,step_key,kind,activity,status,value_json,created_at)
 VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (run_id,step_key) DO NOTHING RETURNING 1`,
					[runId, stepKey, kind, activity, status, encoded, now],
				);
				if (inserted.rows.length)
					return {
						run_id: runId,
						step_key: stepKey,
						kind,
						activity,
						status,
						value_json: encoded,
						created_at: now,
					};
				// A child can record the winning selection after this pass read its history.
				const [prior] = (
					await tx.query<PgJournalRow>(`SELECT * FROM ${host.prefix}journal WHERE run_id=$1 AND step_key=$2`, [
						runId,
						stepKey,
					])
				).rows;
				if (!prior) throw new Error(`Missing journal record after write: ${stepKey}`);
				return prior;
			})
			.catch(storageFailure);
		journal.set(stepKey, saved);
		return saved;
	};

	const registerChildWait = async <R extends EngineJsonValue>(
		key: string,
		runIds: readonly string[],
	): Promise<ChildRunSelection<R> | undefined> => {
		try {
			return await host.db.transaction(async (tx) => {
				await host.assertLeaseTx(tx, runId, leaseEpoch);
				for (const id of runIds) {
					const target = (await tx.query<PgRunRow>(`SELECT * FROM ${host.prefix}runs WHERE run_id = $1`, [id]))
						.rows[0];
					if (!target) throw new UnknownChildError(`Unknown child run: ${id}`);
					const outcome = decodeRunOutcome<R>(target);
					if (outcome) return { runId: id, outcome };
				}
				await host.assertNoWaitCycleTx(tx, runId, runIds);
				for (const id of runIds) {
					await writeOne(
						tx,
						"child wait",
						`INSERT INTO ${host.prefix}waiters (target_run_id, waiter_run_id, step_key)
						 VALUES ($1, $2, $3)
						 ON CONFLICT (target_run_id, waiter_run_id, step_key) DO UPDATE SET step_key = EXCLUDED.step_key`,
						[id, runId, key],
					);
				}
				return undefined;
			});
		} catch (error) {
			if (error instanceof UnknownChildError || error instanceof WaitCycleError) throw error;
			return storageFailure(error);
		}
	};

	const startChildRun = childLauncher(host, exec, row, journal, seen);
	const makeWorkflowContext = (inCleanup: boolean): WorkflowContext => {
		const isCleanup = () => inCleanup || host.cleanupScope.getStore() === true;
		const parkOp = (reason: SuspendReason, endOp: () => void): Promise<never> => {
			suspensions.push({ ...reason, nonCancellable: isCleanup() });
			endOp();
			return new Promise<never>(() => {});
		};
		const assertActive = () => {
			ensurePassActive();
			exec.infraController.signal.throwIfAborted();
			if (!isCleanup()) exec.controller.signal.throwIfAborted();
		};
		const ctx: WorkflowContext = {
			runId,
			get signal() {
				return isCleanup() ? exec.infraController.signal : runSignal;
			},
			now: async (stepKey) => {
				const endOp = beginOp();
				try {
					const key = `now:${stepKey}`;
					recordStepKey(seen, runId, key);
					const hit = journal.get(key);
					if (hit) return parseJson(hit.value_json, "number");
					assertActive();
					const val = host.now();
					await writeJournal(key, "now", null, "ok", val);
					return val;
				} finally {
					endOp();
				}
			},
			uuid: async (stepKey) => {
				const endOp = beginOp();
				try {
					const key = `uuid:${stepKey}`;
					recordStepKey(seen, runId, key);
					const hit = journal.get(key);
					if (hit) return parseJson(hit.value_json, "string");
					assertActive();
					const val = host.uuid();
					await writeJournal(key, "uuid", null, "ok", val);
					return val;
				} finally {
					endOp();
				}
			},
			version: async (changeId, minSupported, maxSupported) => {
				const endOp = beginOp();
				try {
					const gate = workflowVersionGate(row.workflow, changeId, minSupported, maxSupported);
					const hit = journal.get(gate.key);
					if (hit) return gate.read(parseJson(hit.value_json));
					assertActive();
					// Reserve the decision before yielding so pooled connections cannot reorder two calls.
					const pending = pendingVersions.get(gate.key);
					if (pending) return gate.read(await pending);
					const choice = activeRevision.then(async (revision) => {
						const selected = gate.select(row.definition_revision === revision);
						await writeJournal(gate.key, "version", null, "ok", selected);
						return selected;
					});
					pendingVersions.set(gate.key, choice);
					try {
						return await choice;
					} finally {
						pendingVersions.delete(gate.key);
					}
				} finally {
					endOp();
				}
			},
			step: async (stepKey, activityName, input, opts?: StepOptions) => {
				const endOp = beginOp();
				let parked = false;
				try {
					const key = `step:${stepKey}`;
					const hit = journal.get(key);
					const entry = hit && decodePgJournalEntry(hit);
					if (entry) assertStepMatches(entry, stepKey, activityName, opts);
					recordStepKey(seen, runId, key);
					if (entry) {
						if (entry.status === "err") throw JournaledStepError.restore(entry.value);
						return entry.value;
					}
					assertActive();
					const handler = resolveActivity(host.activities, activityName);
					if (!handler) {
						if (host.missingCodePolicy === "wait") {
							parked = true;
							return parkOp({ missingActivity: activityName }, endOp);
						}
						throw new Error(`Unknown activity: ${activityName}`);
					}
					const policy = resolveStepOptions(stepKey, opts);
					const stepInput = cloneJson(input);
					const attemptRow = (
						await host.db
							.query<{ attempts: number | string; next_retry_at: number | string | null }>(
								`SELECT attempts, next_retry_at FROM ${host.prefix}step_attempts WHERE run_id = $1 AND step_key = $2`,
								[runId, key],
							)
							.catch(storageFailure)
					).rows[0];
					const priorAttempts = attemptRow ? toNumber(attemptRow.attempts) : 0;
					const nextRetryAt = toNullableNumber(attemptRow?.next_retry_at);
					if (nextRetryAt !== null && nextRetryAt > host.now()) {
						parked = true;
						return parkOp({ wakeAt: nextRetryAt }, endOp);
					}
					const attempt = priorAttempts + 1;
					recorded ??= recordedActivityChildren(journal);
					const previousChildren = recorded.get(stepKey);
					const stepInCleanup = isCleanup();
					const outerSignal = ctx.signal;
					const stepController = new AbortController();
					const onOuterAbort = () => stepController.abort(outerSignal.reason);
					outerSignal.addEventListener("abort", onOuterAbort, { once: true });
					if (outerSignal.aborted) onOuterAbort();

					const deadlines = watchActivityDeadlines(
						stepController,
						stepKey,
						policy.timeoutMs ?? host.defaultStepTimeoutMs,
						policy.heartbeatTimeoutMs,
					);
					let committed: { value: EngineJsonValue } | undefined;
					let pending: Promise<EngineJsonValue> | undefined;
					let finished = false;
					const openChildren = () =>
						activityChildren(host, exec, stepController.signal, stepKey, startChildRun, previousChildren);
					let children = previousChildren ? openChildren() : undefined;
					const activityCtx: ActivityContext = {
						...(children && { restoreChildHandoffs: children.restoreChildHandoffs }),
						commit<T extends EngineJsonValue>(fn: (tx: StepCommitTransaction) => Promise<T>): Promise<T> {
							if (pending || committed || finished)
								return Promise.reject(new Error(`Step "${stepKey}" cannot commit twice or after returning`));
							if (stepController.signal.aborted) return Promise.reject(stepController.signal.reason);
							const save = () =>
								postgresTransaction(
									host.db,
									async (scope, tx) => {
										await host.assertLeaseTx(tx, runId, leaseEpoch).catch(storageFailure);
										stepController.signal.throwIfAborted();
										const value = cloneJson(
											await raceWithAbort(fn({ kind: "postgres", scope }), stepController.signal),
										);
										stepController.signal.throwIfAborted();
										await host.assertLeaseTx(tx, runId, leaseEpoch).catch(storageFailure);
										const encoded = JSON.stringify(value);
										const now = host.now();
										await writeOne(
											tx,
											"activity journal",
											`INSERT INTO ${host.prefix}journal (run_id,step_key,kind,activity,status,value_json,created_at)
        VALUES ($1,$2,'step',$3,'ok',$4,$5)`,
											[runId, key, activityName, encoded, now],
										).catch(storageFailure);
										await tx
											.query(`DELETE FROM ${host.prefix}step_attempts WHERE run_id=$1 AND step_key=$2`, [
												runId,
												key,
											])
											.catch(storageFailure);
										stepController.signal.throwIfAborted();
										return value;
									},
									storageFailure,
								);
							const work = (children ? children.finish().then(save) : save()).then((value) => {
								committed = { value };
								journal.set(key, {
									run_id: runId,
									step_key: key,
									kind: "step",
									activity: activityName,
									status: "ok",
									value_json: JSON.stringify(value),
									created_at: host.now(),
								});
								return cloneJson(value);
							});
							pending = work;
							const clear = () => {
								pending = undefined;
							};
							void work.then(clear, clear);
							return work;
						},
						runId,
						stepKey,
						attempt,
						signal: stepController.signal,
						recovery: { reclaims: toNumber(row.reclaim_count), maxReclaims: host.maxReclaims },
						...(row.trace_json ? { trace: readTrace(parseJson(row.trace_json)) } : {}),
						heartbeat: (details?: EngineJsonValue) => {
							if (finished || stepController.signal.aborted) return;
							deadlines.heartbeat();
							if (details !== undefined) {
								void host.db
									.query(
										`UPDATE ${host.prefix}runs SET heartbeat_json = $1, updated_at = $2 WHERE run_id = $3 AND lease_epoch = $4 AND status = 'running' AND lease_owner = $5`,
										[JSON.stringify(cloneJson(details)), host.now(), runId, leaseEpoch, host.workerId],
									)
									.catch(host.reportError);
							}
						},
						startChild: <ChildInput extends EngineJsonValue, ChildResult extends EngineJsonValue>(
							childKey: string,
							childOpts: ChildRunOptions<ChildInput>,
						): Promise<ChildRunHandle<ChildResult>> => {
							if (finished || committed || pending)
								return Promise.reject(new Error("Activity already completed"));
							children ??= openChildren();
							return children.startChild<ChildInput, ChildResult>(childKey, childOpts);
						},
					};

					try {
						stepController.signal.throwIfAborted();
						let output: EngineJsonValue = null;
						let succeeded = false;
						try {
							const result = await raceWithAbort(handler(stepInput, activityCtx), stepController.signal);
							if (!committed) output = copyJson(result ?? null, { omitUndefinedProperties: true });
							succeeded = true;
						} finally {
							finished = true;
							if (pending) {
								stepController.abort(new Error("Activity ended with an unawaited commit"));
								await Promise.allSettled([pending]);
							}
							if (children)
								await children
									.finish(!succeeded && !committed && attempt < policy.maxAttempts ? "retry" : "settle")
									.catch(storageFailure);
						}
						if (committed) return committed.value;
						exec.infraController.signal.throwIfAborted();
						await writeJournal(key, "step", activityName, "ok", output);
						return output;
					} catch (error) {
						if (committed) return committed.value;
						exec.infraController.signal.throwIfAborted();
						if (!stepInCleanup) exec.controller.signal.throwIfAborted();
						if (attempt < policy.maxAttempts) {
							const delayMs = policy.delayMs(attempt);
							const retryAt = host.now() + delayMs;
							await host.db
								.transaction(async (tx) => {
									await host.assertLeaseTx(tx, runId, leaseEpoch);
									for (const childKey of children?.cancelled ?? []) {
										await tx.query(
											`DELETE FROM ${host.prefix}journal WHERE run_id=$1 AND step_key=$2 AND kind='activity_child'`,
											[runId, `child:${childKey}`],
										);
									}
									await writeOne(
										tx,
										"step attempt",
										`INSERT INTO ${host.prefix}step_attempts (run_id, step_key, attempts, last_error_json, next_retry_at)
									 VALUES ($1, $2, $3, $4, $5)
									 ON CONFLICT (run_id, step_key)
									 DO UPDATE SET attempts = EXCLUDED.attempts, last_error_json = EXCLUDED.last_error_json, next_retry_at = EXCLUDED.next_retry_at`,
										[runId, key, attempt, JSON.stringify(extractErrorMeta(error)), retryAt],
									);
								})
								.catch(storageFailure);
							parked = true;
							return parkOp({ wakeAt: retryAt }, endOp);
						}
						const meta = extractErrorMeta(error);
						await writeJournal(key, "step", activityName, "err", meta);
						throw new JournaledStepError(meta.message, meta.code, meta.name);
					} finally {
						deadlines.close();
						outerSignal.removeEventListener("abort", onOuterAbort);
					}
				} finally {
					if (!parked) endOp();
				}
			},
			sleepUntil: async (stepKey, timestampMs) => {
				const endOp = beginOp();
				let parked = false;
				try {
					const wakeAt = resolveWakeAt(stepKey, timestampMs);

					const key = `sleep:${stepKey}`;
					recordStepKey(seen, runId, key);
					if (journal.has(key)) return;
					assertActive();
					if (host.now() >= wakeAt) {
						await writeJournal(key, "sleep", null, "ok", timestampMs);
						return;
					}
					parked = true;
					return parkOp({ wakeAt }, endOp);
				} finally {
					if (!parked) endOp();
				}
			},
			waitForSignal: async <T extends EngineJsonValue = EngineJsonValue>(
				stepKey: string,
				targets: readonly SignalSubscription[],
				waitOpts?: { readonly deadlineMs?: number },
			): Promise<SignalWake<T>> => {
				const endOp = beginOp();
				let parked = false;
				try {
					const { subscriptions, deadlineMs } = snapshotSignalWait(stepKey, targets, waitOpts);
					const key = `signal:${stepKey}`;
					recordStepKey(seen, runId, key);
					const hit = journal.get(key);
					if (hit) return readSignalWake<T>(parseJson(hit.value_json), subscriptions);
					assertActive();
					const now = host.now();

					const outcome = await host.db
						.transaction(async (tx): Promise<SignalWake<T> | "consumed" | undefined> => {
							await host.assertLeaseTx(tx, runId, leaseEpoch);
							let resolved: SignalWake<T> | undefined;
							let consumed = 0;
							for (const sub of subscriptions) {
								const sig = (
									await tx.query<{
										payload_json: string;
										consumed: number | string;
										validated: number | string;
										created_at: number | string;
									}>(
										`SELECT payload_json, validated, consumed, created_at FROM ${host.prefix}signals
										 WHERE run_id = $1 AND signal = $2 AND key = $3
										 FOR UPDATE`,
										[runId, sub.signal, sub.key],
									)
								).rows[0];
								if (!sig) continue;
								if (toNumber(sig.consumed) === 1) {
									consumed++;
									continue;
								}
								if (deadlineMs === undefined || toNumber(sig.created_at) < deadlineMs) {
									let decoded: EngineJsonValue = parseJson(sig.payload_json);
									if (toNumber(sig.validated) !== 1) {
										const validator = def.signals?.find((s) => s.name === sub.signal);
										if (validator) {
											try {
												decoded = cloneJson(validator.parse(decoded));
											} catch (error) {
												throw new SignalValidationError(extractErrorMeta(error).message, {
													signal: sub.signal,
													key: sub.key,
													runId,
												});
											}
										}
									}
									await writeOne(
										tx,
										"signal receipt",
										`UPDATE ${host.prefix}signals SET consumed = 1, consumed_by = $1 WHERE run_id = $2 AND signal = $3 AND key = $4`,
										[key, runId, sub.signal, sub.key],
									);
									await tx.query(
										`DELETE FROM ${host.prefix}signal_waits WHERE run_id = $1 AND step_key = $2`,
										[runId, key],
									);
									resolved = readSignalWake<T>({ kind: "signal", ...sub, value: decoded }, subscriptions);
									break;
								}
							}
							if (resolved === undefined) {
								if (deadlineMs === undefined && consumed === subscriptions.length) return "consumed";
								for (const sub of subscriptions) {
									await writeOne(
										tx,
										"signal wait",
										`INSERT INTO ${host.prefix}signal_waits (run_id, signal, key, step_key, deadline_ms)
									 VALUES ($1, $2, $3, $4, $5)
									 ON CONFLICT (run_id, signal, key, step_key) DO UPDATE SET deadline_ms = EXCLUDED.deadline_ms`,
										[runId, sub.signal, sub.key, key, deadlineMs ?? null],
									);
								}
								if (deadlineMs === undefined || now < deadlineMs) return undefined;
								resolved = { kind: "timeout" };
							}
							const encoded = JSON.stringify(resolved);
							await writeOne(
								tx,
								"signal journal",
								`INSERT INTO ${host.prefix}journal (run_id, step_key, kind, activity, status, value_json, created_at)
									 VALUES ($1, $2, 'signal', NULL, 'ok', $3, $4)
									 ON CONFLICT (run_id, step_key) DO NOTHING`,
								[runId, key, encoded, now],
							);
							return resolved;
						})
						.catch((error: unknown) => {
							if (error instanceof SignalValidationError) throw error;
							return storageFailure(error);
						});
					if (outcome === "consumed") throw new RangeError("All signal keys for this wait were already consumed");
					if (outcome !== undefined) return outcome;
					parked = true;
					return parkOp(
						{
							...(deadlineMs === undefined ? {} : { wakeAt: deadlineMs }),
							waitingSignals: [...subscriptions],
						},
						endOp,
					);
				} finally {
					if (!parked) endOp();
				}
			},
			withCleanup: async <T>(fn: (scope: WorkflowContext) => Promise<T>): Promise<T> => {
				const cleanupCtx = makeWorkflowContext(true);
				return host.cleanupScope.run(true, () => fn(cleanupCtx));
			},
			nonCancellable: async <T>(fn: () => Promise<T>): Promise<T> => {
				return host.cleanupScope.run(true, fn);
			},
			startChild: async <ChildInput extends EngineJsonValue, ChildResult extends EngineJsonValue>(
				stepKey: string,
				childOpts: ChildRunOptions<ChildInput>,
			): Promise<ChildRunHandle<ChildResult>> => {
				const endOp = beginOp();
				try {
					ensurePassActive();
					const childRunId = await startChildRun(`child:${stepKey}`, "child", childOpts, ctx.signal);
					return {
						runId: childRunId,
						result: () => ctx.waitForChild<ChildResult>(`${stepKey}:result`, childRunId),
						cancel: async (reason?: string) => {
							await host.cancelRun(childRunId, reason, exec);
						},
					};
				} finally {
					endOp();
				}
			},
			waitForChild: async <ChildResult extends EngineJsonValue = EngineJsonValue>(
				stepKey: string,
				targetRunId: string,
			): Promise<RunOutcome<ChildResult>> => {
				const endOp = beginOp();
				let parked = false;
				try {
					assertRunId(targetRunId);
					const key = `wait_child:${stepKey}`;
					recordStepKey(seen, runId, key);
					const hit = journal.get(key);
					if (hit) return readChildOutcome<ChildResult>(parseJson(hit.value_json));
					assertActive();
					const settledOutcome = (await registerChildWait<ChildResult>(key, [targetRunId]))?.outcome;
					if (settledOutcome !== undefined) {
						const saved = await writeJournal(key, "wait_child", null, "ok", settledOutcome);
						return readChildOutcome<ChildResult>(parseJson(saved.value_json));
					}
					parked = true;
					return parkOp({ waitingChildren: { stepKey: key, runIds: [targetRunId] } }, endOp);
				} finally {
					if (!parked) endOp();
				}
			},
			waitForAnyChild: async <ChildResult extends EngineJsonValue = EngineJsonValue>(
				stepKey: string,
				candidates: readonly string[],
			): Promise<ChildRunSelection<ChildResult>> => {
				const endOp = beginOp();
				let parked = false;
				try {
					const runIds = [...candidates];
					for (const id of runIds) assertRunId(id);
					if (runIds.length === 0) throw new Error("waitForAnyChild requires at least one run");
					const key = `wait_any_child:${stepKey}`;
					recordStepKey(seen, runId, key);
					const hit = journal.get(key);
					if (hit) return readChildSelection<ChildResult>(parseJson(hit.value_json), runIds);
					assertActive();
					const winner = await registerChildWait<ChildResult>(key, runIds);
					if (winner !== undefined) {
						const saved = await writeJournal(key, "wait_any_child", null, "ok", winner);
						return readChildSelection<ChildResult>(parseJson(saved.value_json), runIds);
					}
					parked = true;
					return parkOp({ waitingChildren: { stepKey: key, runIds } }, endOp);
				} finally {
					if (!parked) endOp();
				}
			},
		};
		return ctx;
	};

	const wfCtx = makeWorkflowContext(false);
	let finalOutcome: RunOutcome;

	type PassResult =
		| { readonly kind: "completed"; readonly value: EngineJsonValue }
		| { readonly kind: "parked"; readonly reasons: readonly SuspendReason[] };

	const runPromise: Promise<PassResult> = (async () => {
		const input = parseJson(row.input_json);
		const value = await def.run(wfCtx, input);
		return { kind: "completed", value: cloneJson(value ?? null) };
	})();
	const parkPromise: Promise<PassResult> = parkedDeferred.promise.then((reasons) => ({ kind: "parked", reasons }));

	try {
		const pass = await Promise.race([runPromise, parkPromise]);
		passActive = false;
		exec.infraController.signal.throwIfAborted();
		if (pass.kind === "parked") {
			let wakeAt: number | undefined;
			const missing = pass.reasons.flatMap((reason) =>
				reason.missingActivity === undefined ? [] : [reason.missingActivity],
			);
			const waitingSignals: { sub: SignalSubscription; deadlineMs: number | undefined }[] = [];
			const waitingChildren = new Set<string>();
			const childSteps: string[] = [];
			for (const reason of pass.reasons) {
				if (reason.wakeAt !== undefined) {
					wakeAt = wakeAt === undefined ? reason.wakeAt : Math.min(wakeAt, reason.wakeAt);
				}
				for (const sub of reason.waitingSignals ?? []) waitingSignals.push({ sub, deadlineMs: reason.wakeAt });
				if (reason.waitingChildren) {
					childSteps.push(reason.waitingChildren.stepKey);
					for (const cid of reason.waitingChildren.runIds) waitingChildren.add(cid);
				}
			}
			const suspension = host.db.transaction(async (tx) => {
				const now = host.now();
				const fresh = (
					await tx.query<PgRunRow>(`SELECT * FROM ${host.prefix}runs WHERE run_id = $1 FOR UPDATE`, [runId])
				).rows[0];
				if (!holdsLease(fresh, host.workerId, leaseEpoch)) return;
				let shouldRequeue =
					toNumber(fresh.cancel_requested) === 1 && pass.reasons.some((reason) => !reason.nonCancellable);
				if (!shouldRequeue && wakeAt !== undefined && wakeAt <= now) {
					shouldRequeue = true;
				}
				if (!shouldRequeue && waitingSignals.length > 0) {
					const consumed = new Set<string>();
					for (const { sub, deadlineMs } of waitingSignals) {
						const sig = (
							await tx.query<{ consumed: number | string; created_at: number | string }>(
								`SELECT consumed, created_at FROM ${host.prefix}signals WHERE run_id = $1 AND signal = $2 AND key = $3`,
								[runId, sub.signal, sub.key],
							)
						).rows[0];
						if (!sig) continue;
						if (toNumber(sig.consumed) === 0) {
							if (deadlineMs !== undefined && toNumber(sig.created_at) >= deadlineMs) continue;
							shouldRequeue = true;
							break;
						}
						consumed.add(`${sub.signal}\0${sub.key}`);
					}
					// A sibling may have consumed the last key after this wait parked. Replay to report it to the workflow.
					shouldRequeue ||= pass.reasons.some(
						(reason) =>
							reason.wakeAt === undefined &&
							reason.waitingSignals?.every((sub) => consumed.has(`${sub.signal}\0${sub.key}`)),
					);
				}
				if (!shouldRequeue && waitingChildren.size > 0) {
					const ids = [...waitingChildren];
					const placeholders = ids.map((_, idx) => `$${idx + 1}`).join(", ");
					// Lock even unfinished children until suspension commits. Otherwise a concurrent
					// completion can miss the still-running parent while we miss its uncommitted outcome.
					const children = await tx.query<{ done: boolean }>(
						`SELECT status IN ('completed', 'failed', 'cancelled') AS done FROM ${host.prefix}runs
						 WHERE run_id IN (${placeholders}) ORDER BY run_id FOR SHARE`,
						ids,
					);
					shouldRequeue = children.rows.some((row) => row.done);
					// A child can settle and be requeued while a sibling activity still holds this pass open.
					if (!shouldRequeue) {
						const keys = childSteps.map((_, idx) => `$${idx + 2}`).join(", ");
						const receipt = await tx.query(
							`SELECT 1 FROM ${host.prefix}journal WHERE run_id = $1 AND step_key IN (${keys}) LIMIT 1`,
							[runId, ...childSteps],
						);
						shouldRequeue = receipt.rows.length > 0;
					}
				}
				if (shouldRequeue) {
					await writeOne(
						tx,
						"suspension",
						`UPDATE ${host.prefix}runs
		SET status = 'queued', lease_owner = NULL, lease_expires_at = NULL,
							     wake_at = NULL, waiting_signals_json = NULL, updated_at = $1
							 WHERE run_id = $2 AND lease_epoch = $3`,
						[now, runId, leaseEpoch],
					);
					return;
				}
				await writeOne(
					tx,
					"suspension",
					`UPDATE ${host.prefix}runs
		SET status = 'suspended', lease_owner = NULL, lease_expires_at = NULL,
						     wake_at = $1, waiting_signals_json = $2, updated_at = $3, waiting_activities_json = $6
						 WHERE run_id = $4 AND lease_epoch = $5`,
					[
						wakeAt ?? null,
						waitingSignals.length === 0 ? null : JSON.stringify(waitingSignals.map(({ sub }) => sub)),
						now,
						runId,
						leaseEpoch,
						missing.length > 0 ? JSON.stringify(missing) : null,
					],
				);
			});
			await suspension.catch(storageFailure);
			return;
		}
		finalOutcome = { status: "completed", value: pass.value };
	} catch (error) {
		passActive = false;
		if (
			error instanceof LeaseLostError ||
			error instanceof EngineShutdownError ||
			exec.shutdownAborted ||
			exec.leaseLost
		) {
			if (exec.shutdownAborted) {
				await releaseClaim(host, runId, leaseEpoch).catch(host.reportError);
			}
			return;
		}
		exec.infraController.signal.throwIfAborted();
		if (exec.controller.signal.aborted) {
			finalOutcome = {
				status: "cancelled",
				...(row.cancel_reason ? { reason: row.cancel_reason } : {}),
			};
		} else {
			finalOutcome = { status: "failed", error: extractErrorMeta(error) };
		}
	}

	await settleRun(host, exec, finalOutcome);
}

async function settleRun(host: ExecutionHost, { runId, leaseEpoch }: ActiveExecution, finalOutcome: RunOutcome) {
	const now = host.now();
	const { result } = await cancellationTransaction(host, async (tx, effects) => {
		const fresh = (await tx.query<PgRunRow>(`SELECT * FROM ${host.prefix}runs WHERE run_id = $1 FOR UPDATE`, [runId]))
			.rows[0];
		if (!holdsLease(fresh, host.workerId, leaseEpoch)) return;
		const settledOutcome = decodeCancellationRequest(fresh) ?? finalOutcome;
		const ownedChildren = (
			await tx.query<{ run_id: string }>(
				`SELECT run_id FROM ${host.prefix}runs
					 WHERE parent_run_id = $1 AND parent_close_policy = 'cancel'
					   AND status NOT IN ('completed', 'failed', 'cancelled')`,
				[runId],
			)
		).rows;
		const deferTerminal = host.participants.length > 0;
		if (settledOutcome.status !== "completed" || fresh.supervision !== "drain") {
			for (const child of ownedChildren) {
				await host.cascadeCancelTx(tx, child.run_id, `Parent run ${runId} closed`, now, effects, deferTerminal);
			}
		}
		if (deferTerminal || (fresh.supervision === "drain" && ownedChildren.length)) {
			await writeOne(
				tx,
				"completion",
				`UPDATE ${host.prefix}runs SET status='completing', completion_json=$1,
                    lease_owner=NULL, lease_expires_at=NULL, updated_at=$2 WHERE run_id=$3`,
				[JSON.stringify(settledOutcome), now, runId],
			);
			return;
		}
		await host.commitTerminalTx(tx, runId, settledOutcome, now);
		return settledOutcome;
	});
	if (result) {
		host.notifySettled(runId, result);
		await host.notifyChannelPeers("settled");
	}
}
