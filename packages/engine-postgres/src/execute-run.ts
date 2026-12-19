import { parseJson } from "@tome/core/json";
import { postgresTransaction } from "./transactions.ts";
import { applyRunMigration } from "./run-migration.ts";
import { LeaseLostError, EngineShutdownError, JournaledStepError } from "./execution-errors.ts";
import {
	readChildOutcome,
	readChildSelection,
	readSignalWake,
	readTrace,
	type StepCommitTransaction,
	resolveActivity,
	resolveStepOptions,
	decodeRunOutcome,
	workflowVersionGate,
	workflowRevision,
	SignalValidationError,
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
import { raceWithAbort, watchActivityDeadlines } from "@tome/core/host";
import { toNullableNumber, toNumber } from "./database.ts";
import type { PgJournalRow, PgRunRow } from "./engine-records.ts";
import { type ActiveExecution, type ExecutionHost, cloneJson, extractErrorMeta } from "./run-host.ts";

type SuspendReason = {
	readonly missingActivity?: string;
	readonly wakeAt?: number;
	readonly waitingSignals?: readonly SignalSubscription[];
	readonly waitingChildren?: readonly string[];
};

export async function executeRun(host: ExecutionHost, row: PgRunRow, exec: ActiveExecution): Promise<void> {
	const runId = row.run_id;
	const leaseEpoch = exec.leaseEpoch;
	let def = host.resolveWorkflow(row.workflow, toNumber(row.version));
	if (!def) {
		const latest = host.resolveWorkflow(row.workflow);
		const expectedVersion = latest?.version ?? 1;
		const migrate = latest?.migrate;
		if (latest && migrate !== undefined && toNumber(row.version) < expectedVersion) {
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
				const meta = extractErrorMeta(error);
				await host.db.transaction(async (tx) => {
					await host.assertLeaseTx(tx, runId, leaseEpoch);
					await host.commitTerminalTx(
						tx,
						runId,
						{
							status: "failed",
							error: {
								message: `Workflow ${row.workflow} migration v${toNumber(row.version)} -> v${expectedVersion} failed: ${meta.message}`,
								code: "WORKFLOW_MIGRATION_FAILED",
							},
						},
						host.now(),
					);
				});
				host.notifySettled(runId, {
					status: "failed",
					error: {
						message: `Workflow ${row.workflow} migration v${toNumber(row.version)} -> v${expectedVersion} failed: ${meta.message}`,
						code: "WORKFLOW_MIGRATION_FAILED",
					},
				});
				return;
			}
		} else if (host.missingCodePolicy === "fail") {
			const outcome = {
				status: "failed",
				error: {
					code: "WORKFLOW_VERSION_MISMATCH",
					message: `Workflow ${row.workflow} v${row.version} is unavailable`,
				},
			} as const;
			await host.db.transaction(async (tx) => {
				await host.assertLeaseTx(tx, runId, leaseEpoch);
				await host.commitTerminalTx(tx, runId, outcome, host.now());
			});
			host.notifySettled(runId, outcome);
			return;
		} else {
			await host.db.query(
				`UPDATE ${host.prefix}runs SET status = 'queued', lease_owner = NULL, lease_expires_at = NULL WHERE run_id = $1 AND lease_epoch = $2`,
				[runId, leaseEpoch],
			);
			return;
		}
	}
	const journalRes = await host.db.query<PgJournalRow>(`SELECT * FROM ${host.prefix}journal WHERE run_id = $1`, [
		runId,
	]);
	const journalRows = journalRes.rows;
	const journal = new Map<string, PgJournalRow>(journalRows.map((j) => [j.step_key, j]));
	const activeRevision = workflowRevision(def);

	let passActive = true;
	let pendingOps = 0;
	let quiescenceScheduled = false;
	const suspensions: SuspendReason[] = [];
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
		let ended = false;
		return () => {
			if (ended) return;
			ended = true;
			pendingOps--;
			if (pendingOps === 0 && suspensions.length > 0) {
				scheduleQuiescence();
			}
		};
	};

	const parkOp = (reason: SuspendReason, endOp: () => void): Promise<never> => {
		suspensions.push(reason);
		endOp();
		return new Promise<never>(() => {});
	};

	const ensurePassActive = (): void => {
		if (!passActive) throw new EngineShutdownError();
	};

	const checkAbort = () => {
		if (exec.infraController.signal.aborted) {
			throw exec.infraController.signal.reason ?? new EngineShutdownError();
		}
		const inCleanup = host.cleanupScope.getStore() === true;
		if (!inCleanup && exec.controller.signal.aborted) {
			throw exec.controller.signal.reason ?? new Error(`Run ${runId} cancelled`);
		}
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
	): Promise<void> => {
		const now = host.now();
		const encoded = JSON.stringify(cloneJson(value));
		await host.db
			.transaction(async (tx) => {
				await host.assertLeaseTx(tx, runId, leaseEpoch);
				await tx.query(
					`INSERT INTO ${host.prefix}journal (run_id, step_key, kind, activity, status, value_json, created_at)
					 VALUES ($1, $2, $3, $4, $5, $6, $7)
					 ON CONFLICT (run_id, step_key) DO NOTHING`,
					[runId, stepKey, kind, activity, status, encoded, now],
				);
			})
			.catch(storageFailure);
		journal.set(stepKey, {
			run_id: runId,
			step_key: stepKey,
			kind,
			activity,
			status,
			value_json: encoded,
			created_at: now,
		});
	};

	const admitChild = (childOpts: ChildRunOptions) =>
		host.db.transaction(async (tx) => {
			await host.assertLeaseTx(tx, runId, leaseEpoch);
			await host.admitRunTx(tx, {
				...childOpts,
				parentRunId: runId,
				parentClosePolicy: childOpts.parentClosePolicy ?? "cancel",
				...(row.supervision === "drain" ? { inheritedSupervision: "drain" } : {}),
			});
		});

	const makeWorkflowContext = (inCleanup: boolean): WorkflowContext => {
		const isCleanup = () => inCleanup || host.cleanupScope.getStore() === true;
		const assertActive = () => {
			ensurePassActive();
			if (exec.infraController.signal.aborted) throw exec.infraController.signal.reason ?? new EngineShutdownError();
			if (!isCleanup() && exec.controller.signal.aborted) {
				throw exec.controller.signal.reason ?? new Error(`Run ${runId} cancelled`);
			}
		};
		const ctx: WorkflowContext = {
			runId,
			get signal() {
				return isCleanup() ? exec.infraController.signal : exec.controller.signal;
			},
			now: async (stepKey) => {
				const endOp = beginOp();
				try {
					const key = `now:${stepKey}`;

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
					const selected = gate.select(row.definition_revision === (await activeRevision));
					await writeJournal(gate.key, "version", null, "ok", selected);
					return selected;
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
					if (hit) {
						if (hit.activity !== null && hit.activity !== activityName)
							throw new Error(
								`Replay mismatch for step "${stepKey}" in run ${runId}: journaled activity "${hit.activity}", called "${activityName}"`,
							);
						const val = parseJson(hit.value_json);
						if (hit.status === "err") {
							const meta = val as { readonly message?: string; readonly code?: string };
							throw new JournaledStepError(meta.message ?? "Step failed", meta.code);
						}
						return val;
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
					const stepInCleanup = isCleanup();
					const outerSignal = stepInCleanup ? exec.infraController.signal : exec.controller.signal;
					const stepController = new AbortController();
					const onOuterAbort = () => stepController.abort(outerSignal.reason);
					outerSignal.addEventListener("abort", onOuterAbort, { once: true });
					const onInfraAbort = () => stepController.abort(exec.infraController.signal.reason);
					exec.infraController.signal.addEventListener("abort", onInfraAbort, { once: true });
					if (outerSignal.aborted) onOuterAbort();
					if (exec.infraController.signal.aborted) onInfraAbort();

					const deadlines = watchActivityDeadlines(
						stepController,
						activityName,
						opts?.timeoutMs ?? host.defaultStepTimeoutMs,
						opts?.heartbeatTimeoutMs,
					);
					let committed: { value: EngineJsonValue } | undefined;
					let pending: Promise<EngineJsonValue> | undefined;
					let finished = false;
					const activityCtx: ActivityContext = {
						async commit<T extends EngineJsonValue>(fn: (tx: StepCommitTransaction) => Promise<T>): Promise<T> {
							if (pending || committed || finished)
								throw new Error(`Step "${stepKey}" cannot commit twice or after returning`);
							stepController.signal.throwIfAborted();
							const work = postgresTransaction(host.db, async (scope, tx) => {
								await host.assertLeaseTx(tx, runId, leaseEpoch);
								stepController.signal.throwIfAborted();
								const value = cloneJson(
									await raceWithAbort(fn({ kind: "postgres", scope }), stepController.signal),
								);
								stepController.signal.throwIfAborted();
								await host.assertLeaseTx(tx, runId, leaseEpoch);
								const encoded = JSON.stringify(value);
								const now = host.now();
								await tx.query(
									`INSERT INTO ${host.prefix}journal (run_id,step_key,kind,activity,status,value_json,created_at)
        VALUES ($1,$2,'step',$3,'ok',$4,$5)`,
									[runId, key, activityName, encoded, now],
								);
								await tx.query(`DELETE FROM ${host.prefix}step_attempts WHERE run_id=$1 AND step_key=$2`, [
									runId,
									key,
								]);
								stepController.signal.throwIfAborted();
								return value;
							});
							pending = work;
							try {
								const value = await work;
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
							} finally {
								pending = undefined;
							}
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
										`UPDATE ${host.prefix}runs SET heartbeat_json = $1, updated_at = $2 WHERE run_id = $3 AND lease_epoch = $4`,
										[JSON.stringify(cloneJson(details)), host.now(), runId, leaseEpoch],
									)
									.catch(host.reportError);
							}
						},
						startChild: async <ChildInput extends EngineJsonValue, ChildResult extends EngineJsonValue>(
							_childKey: string,
							childOpts: ChildRunOptions<ChildInput>,
						): Promise<ChildRunHandle<ChildResult>> => {
							await admitChild(childOpts);
							host.poke();
							const waiter = new AbortController();
							return {
								runId: childOpts.runId,
								handoff() {
									waiter.abort();
								},
								result: () =>
									host.waitForRun<ChildResult>(
										childOpts.runId,
										AbortSignal.any([stepController.signal, waiter.signal]),
									),
								cancel: async (reason?: string) => {
									await host.cancelRun(childOpts.runId, reason);
								},
							};
						},
					};

					try {
						stepController.signal.throwIfAborted();
						const output = await raceWithAbort(handler(input, activityCtx), stepController.signal);
						finished = true;
						if (pending) await pending;
						if (committed) return committed.value;
						if (exec.infraController.signal.aborted)
							throw exec.infraController.signal.reason ?? new EngineShutdownError();
						const cloned = cloneJson((output ?? null) as EngineJsonValue);
						await writeJournal(key, "step", activityName, "ok", cloned);
						return cloned;
					} catch (error) {
						finished = true;
						if (pending) await pending.catch(() => {});
						if (committed) return committed.value;
						if (exec.infraController.signal.aborted)
							throw exec.infraController.signal.reason ?? new EngineShutdownError();
						if (!stepInCleanup && exec.controller.signal.aborted) throw exec.controller.signal.reason ?? error;
						if (attempt < policy.maxAttempts) {
							const delayMs = policy.delayMs(attempt);
							const retryAt = host.now() + delayMs;
							await host.db
								.transaction(async (tx) => {
									await host.assertLeaseTx(tx, runId, leaseEpoch);
									await tx.query(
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
						throw new JournaledStepError(meta.message, meta.code);
					} finally {
						deadlines.close();
						outerSignal.removeEventListener("abort", onOuterAbort);
						exec.infraController.signal.removeEventListener("abort", onInfraAbort);
					}
				} finally {
					if (!parked) endOp();
				}
			},
			sleepUntil: async (stepKey, timestampMs) => {
				const endOp = beginOp();
				let parked = false;
				try {
					const key = `sleep:${stepKey}`;

					if (journal.has(key)) return;
					assertActive();
					if (host.now() >= timestampMs) {
						await writeJournal(key, "sleep", null, "ok", timestampMs);
						return;
					}
					parked = true;
					return parkOp({ wakeAt: timestampMs }, endOp);
				} finally {
					if (!parked) endOp();
				}
			},
			waitForSignal: async <T extends EngineJsonValue = EngineJsonValue>(
				stepKey: string,
				subscriptions: readonly SignalSubscription[],
				waitOpts?: { readonly deadlineMs?: number },
			): Promise<SignalWake<T>> => {
				const endOp = beginOp();
				let parked = false;
				try {
					const key = `signal:${stepKey}`;

					const hit = journal.get(key);
					if (hit) return readSignalWake<T>(parseJson(hit.value_json), subscriptions);
					assertActive();
					const now = host.now();
					const deadlineMs = waitOpts?.deadlineMs;

					const outcome = await host.db.transaction(async (tx): Promise<SignalWake<T> | undefined> => {
						await host.assertLeaseTx(tx, runId, leaseEpoch);
						let resolved: SignalWake<T> | undefined;
						for (const sub of subscriptions) {
							const sig = (
								await tx.query<{
									payload_json: string;
									validated: number | string;
									created_at: number | string;
								}>(
									`SELECT payload_json, validated, created_at FROM ${host.prefix}signals
										 WHERE run_id = $1 AND signal = $2 AND key = $3 AND consumed = 0
										 FOR UPDATE`,
									[runId, sub.signal, sub.key],
								)
							).rows[0];
							if (sig && (deadlineMs === undefined || toNumber(sig.created_at) < deadlineMs)) {
								let decoded: EngineJsonValue = parseJson(sig.payload_json);
								if (toNumber(sig.validated) !== 1) {
									const validator = def.signals?.find((s) => s.name === sub.signal);
									if (validator) {
										try {
											decoded = cloneJson(validator.parse(decoded));
										} catch (error) {
											throw new SignalValidationError(
												error instanceof Error ? error.message : String(error),
												{
													signal: sub.signal,
													key: sub.key,
													runId,
												},
											);
										}
									}
								}
								await tx.query(
									`UPDATE ${host.prefix}signals SET consumed = 1, consumed_by = $1 WHERE run_id = $2 AND signal = $3 AND key = $4`,
									[key, runId, sub.signal, sub.key],
								);
								await tx.query(`DELETE FROM ${host.prefix}signal_waits WHERE run_id = $1 AND step_key = $2`, [
									runId,
									key,
								]);
								resolved = {
									kind: "signal",
									signal: sub.signal,
									key: sub.key,
									value: decoded as T,
								};
								break;
							}
						}
						if (resolved === undefined && deadlineMs !== undefined && now >= deadlineMs) {
							await tx.query(`DELETE FROM ${host.prefix}signal_waits WHERE run_id = $1 AND step_key = $2`, [
								runId,
								key,
							]);
							resolved = { kind: "timeout" };
						}
						if (resolved !== undefined) {
							const encoded = JSON.stringify(cloneJson(resolved));
							await tx.query(
								`INSERT INTO ${host.prefix}journal (run_id, step_key, kind, activity, status, value_json, created_at)
									 VALUES ($1, $2, 'signal', NULL, 'ok', $3, $4)
									 ON CONFLICT (run_id, step_key) DO NOTHING`,
								[runId, key, encoded, now],
							);
							return resolved;
						}
						for (const sub of subscriptions) {
							await tx.query(
								`INSERT INTO ${host.prefix}signal_waits (run_id, signal, key, step_key, deadline_ms)
									 VALUES ($1, $2, $3, $4, $5)
									 ON CONFLICT (run_id, signal, key, step_key) DO UPDATE SET deadline_ms = EXCLUDED.deadline_ms`,
								[runId, sub.signal, sub.key, key, deadlineMs ?? null],
							);
						}
						return undefined;
					});

					if (outcome !== undefined) {
						journal.set(key, {
							run_id: runId,
							step_key: key,
							kind: "signal",
							activity: null,
							status: "ok",
							value_json: JSON.stringify(cloneJson(outcome)),
							created_at: now,
						});
						return outcome;
					}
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
					const key = `child:${stepKey}`;

					const hit = journal.get(key);
					let childRunId = childOpts.runId;
					if (hit) {
						childRunId = parseJson(hit.value_json, "string");
					} else {
						ensurePassActive();
						if (!isCleanup()) checkAbort();
						await admitChild(childOpts);
						await writeJournal(key, "child", null, "ok", childRunId);
						host.poke();
						await host.notifyChannelPeers("child");
					}
					return {
						runId: childRunId,
						result: () => ctx.waitForChild<ChildResult>(`${stepKey}:result`, childRunId),
						cancel: async (reason?: string) => {
							await host.cancelRun(childRunId, reason);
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
					const key = `wait_child:${stepKey}`;

					const hit = journal.get(key);
					if (hit) return readChildOutcome<ChildResult>(parseJson(hit.value_json));
					assertActive();
					const settledOutcome = await host.db.transaction(
						async (tx): Promise<RunOutcome<ChildResult> | undefined> => {
							await host.assertLeaseTx(tx, runId, leaseEpoch);
							const target = (
								await tx.query<PgRunRow>(`SELECT * FROM ${host.prefix}runs WHERE run_id = $1`, [targetRunId])
							).rows[0];
							if (!target) throw new Error(`Unknown child run: ${targetRunId}`);
							const out = decodeRunOutcome<ChildResult>(target);
							if (out) return out;
							await host.assertNoWaitCycleTx(tx, runId, [targetRunId]);
							await tx.query(
								`INSERT INTO ${host.prefix}waiters (target_run_id, waiter_run_id, step_key)
								 VALUES ($1, $2, $3)
								 ON CONFLICT DO NOTHING`,
								[targetRunId, runId, key],
							);
							return undefined;
						},
					);
					if (settledOutcome !== undefined) {
						await writeJournal(key, "wait_child", null, "ok", settledOutcome);
						return settledOutcome;
					}
					parked = true;
					return parkOp({ waitingChildren: [targetRunId] }, endOp);
				} finally {
					if (!parked) endOp();
				}
			},
			waitForAnyChild: async <ChildResult extends EngineJsonValue = EngineJsonValue>(
				stepKey: string,
				runIds: readonly string[],
			): Promise<ChildRunSelection<ChildResult>> => {
				const endOp = beginOp();
				let parked = false;
				try {
					if (runIds.length === 0) throw new Error("waitForAnyChild requires at least one run");
					const key = `wait_any_child:${stepKey}`;

					const hit = journal.get(key);
					if (hit) return readChildSelection<ChildResult>(parseJson(hit.value_json), runIds);
					assertActive();
					const winner = await host.db.transaction(
						async (tx): Promise<ChildRunSelection<ChildResult> | undefined> => {
							await host.assertLeaseTx(tx, runId, leaseEpoch);
							for (const id of runIds) {
								const target = (
									await tx.query<PgRunRow>(`SELECT * FROM ${host.prefix}runs WHERE run_id = $1`, [id])
								).rows[0];
								if (!target) throw new Error(`Unknown child run: ${id}`);
								const out = decodeRunOutcome<ChildResult>(target);
								if (out) return { runId: id, outcome: out };
							}
							await host.assertNoWaitCycleTx(tx, runId, runIds);
							for (const id of runIds) {
								await tx.query(
									`INSERT INTO ${host.prefix}waiters (target_run_id, waiter_run_id, step_key)
									 VALUES ($1, $2, $3)
									 ON CONFLICT DO NOTHING`,
									[id, runId, key],
								);
							}
							return undefined;
						},
					);
					if (winner !== undefined) {
						await writeJournal(key, "wait_any_child", null, "ok", winner);
						return winner;
					}
					parked = true;
					return parkOp({ waitingChildren: [...runIds] }, endOp);
				} finally {
					if (!parked) endOp();
				}
			},
		};
		return ctx;
	};

	const wfCtx = makeWorkflowContext(false);
	let finalOutcome: RunOutcome | undefined;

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
			const waitingSignals: SignalSubscription[] = [];
			const waitingChildren = new Set<string>();
			for (const reason of pass.reasons) {
				if (reason.wakeAt !== undefined) {
					wakeAt = wakeAt === undefined ? reason.wakeAt : Math.min(wakeAt, reason.wakeAt);
				}
				if (reason.waitingSignals) waitingSignals.push(...reason.waitingSignals);
				if (reason.waitingChildren) {
					for (const cid of reason.waitingChildren) waitingChildren.add(cid);
				}
			}
			await host.db.transaction(async (tx) => {
				const now = host.now();
				const fresh = (
					await tx.query<PgRunRow>(`SELECT * FROM ${host.prefix}runs WHERE run_id = $1 FOR UPDATE`, [runId])
				).rows[0];
				if (fresh?.status !== "running" || toNumber(fresh.lease_epoch) !== leaseEpoch) return;
				let shouldRequeue = toNumber(fresh.cancel_requested) === 1;
				if (!shouldRequeue && wakeAt !== undefined && wakeAt <= now) {
					shouldRequeue = true;
				}
				if (!shouldRequeue && waitingSignals.length > 0) {
					for (const sub of waitingSignals) {
						const sig = (
							await tx.query<{ ok: number }>(
								`SELECT 1 AS ok FROM ${host.prefix}signals
									 WHERE run_id = $1 AND signal = $2 AND key = $3 AND consumed = 0 LIMIT 1`,
								[runId, sub.signal, sub.key],
							)
						).rows[0];
						if (sig) {
							shouldRequeue = true;
							break;
						}
					}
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
				}
				if (shouldRequeue) {
					await tx.query(
						`UPDATE ${host.prefix}runs
							 SET status = 'queued', lease_owner = NULL, lease_expires_at = NULL,
							     wake_at = NULL, waiting_signals_json = NULL, updated_at = $1
							 WHERE run_id = $2 AND lease_epoch = $3`,
						[now, runId, leaseEpoch],
					);
					return;
				}
				await tx.query(
					`UPDATE ${host.prefix}runs
						 SET status = 'suspended', lease_owner = NULL, lease_expires_at = NULL,
						     wake_at = $1, waiting_signals_json = $2, updated_at = $3, waiting_activities_json = $6
						 WHERE run_id = $4 AND lease_epoch = $5`,
					[
						wakeAt ?? null,
						waitingSignals.length === 0 ? null : JSON.stringify(waitingSignals),
						now,
						runId,
						leaseEpoch,
						missing.length > 0 ? JSON.stringify(missing) : null,
					],
				);
			});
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
				await host.db
					.query(
						`UPDATE ${host.prefix}runs SET status = 'queued', lease_owner = NULL, lease_expires_at = NULL, updated_at = $1
							 WHERE run_id = $2 AND status = 'running' AND lease_owner = $3 AND lease_epoch = $4`,
						[host.now(), runId, host.workerId, leaseEpoch],
					)
					.catch(host.reportError);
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

	if (!finalOutcome) return;
	const now = host.now();
	let settledOutcome: RunOutcome = finalOutcome;
	const cancelEffects: {
		settledImmediately: { readonly runId: string; readonly reason: string }[];
		needsExecution: { readonly runId: string }[];
	} = { settledImmediately: [], needsExecution: [] };
	const settledNow = await host.db.transaction(async (tx): Promise<boolean> => {
		const fresh = (await tx.query<PgRunRow>(`SELECT * FROM ${host.prefix}runs WHERE run_id = $1 FOR UPDATE`, [runId]))
			.rows[0];
		if (fresh?.status !== "running" || toNumber(fresh.lease_epoch) !== leaseEpoch) return false;
		if (fresh.lease_owner !== host.workerId) return false;
		if (toNumber(fresh.cancel_requested) === 1)
			settledOutcome = {
				status: "cancelled",
				...(fresh.cancel_reason === null ? {} : { reason: fresh.cancel_reason }),
			};
		const ownedChildren = (
			await tx.query<{ run_id: string }>(
				`SELECT run_id FROM ${host.prefix}runs
					 WHERE parent_run_id = $1 AND parent_close_policy = 'cancel'
					   AND status NOT IN ('completed', 'failed', 'cancelled')`,
				[runId],
			)
		).rows;
		if (settledOutcome.status !== "completed" || fresh.supervision !== "drain") {
			for (const child of ownedChildren) {
				const cascaded = await host.cascadeCancelTx(tx, child.run_id, `Parent run ${runId} closed`, now);
				cancelEffects.settledImmediately.push(...cascaded.settledImmediately);
				cancelEffects.needsExecution.push(...cascaded.needsExecution);
			}
		}
		if (ownedChildren.length && fresh.supervision === "drain") {
			await tx.query(
				`UPDATE ${host.prefix}runs SET status='completing', completion_json=$1,
                    lease_owner=NULL, lease_expires_at=NULL, updated_at=$2 WHERE run_id=$3`,
				[JSON.stringify(settledOutcome), now, runId],
			);
			return false;
		}
		await host.commitTerminalTx(tx, runId, settledOutcome, now);
		return true;
	});
	for (const item of cancelEffects.settledImmediately) {
		host.notifySettled(item.runId, { status: "cancelled", reason: item.reason });
	}
	for (const item of cancelEffects.needsExecution) {
		const live = host.active.get(item.runId);
		if (live && !live.controller.signal.aborted) {
			live.controller.abort(new Error(`Parent run ${runId} closed`));
		}
	}
	if (settledNow) {
		host.notifySettled(runId, settledOutcome);
		await host.notifyChannelPeers("settled");
	}
}
