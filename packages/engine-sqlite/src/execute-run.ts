import { parseJson } from "@tome/core/json";
import { createStep } from "./execute-step.ts";
import { assertNoWaitCycle } from "./child-waits.ts";
import { takeSignal } from "./signal-delivery.ts";
import { applyRunMigration } from "./run-migration.ts";
import { runCleanup, scheduleDeadline } from "@tome/core/host";
import {
	readChildOutcome,
	readChildSelection,
	readSignalWake,
	readTrace,
	encodeSignalSchemas,
	SignalValidationError,
	decodeRunOutcome,
	drainsOwnedChildren,
	selectWorkflowVersion,
	workflowVersionGate,
	workflowRevision,
	type ChildRunHandle,
	type ChildRunOptions,
	type ChildRunSelection,
	type EngineJsonValue,
	type RunOutcome,
	type SignalSubscription,
	type SignalWake,
	type WorkflowContext,
} from "@tome/core/engine";
import type { SqliteExecutor } from "@tome/core/sqlite";
import type { JournalRow, RunRow } from "./engine-records.ts";
import {
	EngineInfrastructureError,
	EngineShutdownError,
	LeaseLostError,
	type SuspendReason,
} from "./suspension-reason.ts";
import { type ActiveExecution, type ExecutionHost, cloneJsonValue, extractErrorMeta } from "./run-host.ts";

class ChildOwnershipError extends Error {}

export async function executeRun(host: ExecutionHost, row: RunRow, exec: ActiveExecution): Promise<void> {
	const versions = host.workflows.get(row.workflow);
	if (!versions || versions.size === 0) {
		await host.releaseLease(row.run_id, exec.leaseEpoch, false);
		return;
	}
	let workflow = versions.get(row.version);
	if (!workflow) {
		const latest = selectWorkflowVersion(versions);
		if (!latest) throw new Error(`No registered workflow version for ${row.workflow}`);
		const expectedVersion = latest.version ?? 1;
		if (row.version > expectedVersion) {
			await host.releaseLease(row.run_id, exec.leaseEpoch, false);
			return;
		}
		const migrate = latest.migrate;
		if (row.version < expectedVersion && migrate !== undefined) {
			try {
				const migrated = await host.db.transaction(async (tx) => {
					const current = await tx.get<RunRow>(
						`SELECT * FROM ${host.prefix}runs WHERE run_id = ? AND status = 'running' AND lease_owner = ? AND lease_epoch = ?`,
						row.run_id,
						host.workerId,
						exec.leaseEpoch,
					);
					if (!current) throw new LeaseLostError(row.run_id);
					if (current.version === expectedVersion) {
						return {
							inputJson: current.input_json,
							version: current.version,
							supervision: current.supervision,
							signalSchemasJson: current.signal_schemas_json,
						};
					}
					return applyRunMigration(tx, current, {
						toVersion: expectedVersion,
						migrate,
						prefix: host.prefix,
						now: host.now(),
						targetDefinition: () => host.resolveWorkflow(current.workflow, expectedVersion),
						lease: { owner: host.workerId, epoch: exec.leaseEpoch },
					});
				});
				row = {
					...row,
					version: migrated.version,
					input_json: migrated.inputJson,
					supervision: migrated.supervision,
					signal_schemas_json: migrated.signalSchemasJson,
					definition_revision: await workflowRevision(latest),
				};
				workflow = latest;
			} catch (error) {
				if (error instanceof LeaseLostError) return;
				if (error instanceof EngineShutdownError || exec.shutdownAborted || host.isClosing()) {
					await host.releaseLease(row.run_id, exec.leaseEpoch, true);
					return;
				}
				const meta = extractErrorMeta(error);
				await host.settleRun(row.run_id, exec.leaseEpoch, {
					status: "failed",
					error: {
						message: `Workflow ${row.workflow} migration v${row.version} -> v${expectedVersion} failed: ${meta.message}`,
						code: "WORKFLOW_MIGRATION_FAILED",
					},
				});
				return;
			}
		} else if (host.missingCodePolicy === "wait") {
			await host.releaseLease(row.run_id, exec.leaseEpoch, false);
			return;
		} else {
			await host.settleRun(row.run_id, exec.leaseEpoch, {
				status: "failed",
				error: {
					message: `Workflow ${row.workflow} version mismatch: run recorded v${row.version}, worker registered v${expectedVersion}`,
					code: "WORKFLOW_VERSION_MISMATCH",
				},
			});
			return;
		}
	}

	const trace = row.trace_json === null ? undefined : readTrace(parseJson(row.trace_json));
	const input = parseJson(row.input_json);

	const initialJournalRows = await host.db.all<JournalRow>(
		`SELECT * FROM ${host.prefix}journal WHERE run_id = ?`,
		row.run_id,
	);
	const journalCache = new Map<string, JournalRow>(initialJournalRows.map((entry) => [entry.step_key, entry]));

	const passController = new AbortController();
	const onExecAbort = () => {
		if (!passController.signal.aborted) {
			passController.abort(exec.controller.signal.reason);
		}
	};
	if (exec.controller.signal.aborted) {
		passController.abort(exec.controller.signal.reason);
	} else {
		exec.controller.signal.addEventListener("abort", onExecAbort, { once: true });
	}

	const seenThisPass = new Set<string>();
	const activityChildKeys = new Set<string>();
	const suspensions: SuspendReason[] = [];
	const inFlight = new Set<Promise<unknown>>();
	const activeRevision = workflowRevision(workflow);

	let lastHeartbeatSentAt = -Infinity;
	let hasPendingHeartbeat = false;
	let pendingHeartbeatDetails: EngineJsonValue | undefined;
	let heartbeatThrottleTimer: (() => void) | undefined;

	const flushPendingHeartbeat = async (): Promise<void> => {
		if (heartbeatThrottleTimer !== undefined) {
			heartbeatThrottleTimer();
			heartbeatThrottleTimer = undefined;
		}
		if (!hasPendingHeartbeat || host.isClosing() || exec.leaseLost) return;
		const details = pendingHeartbeatDetails;
		hasPendingHeartbeat = false;
		pendingHeartbeatDetails = undefined;
		lastHeartbeatSentAt = host.now();
		await host.renewLease(row.run_id, exec, details);
	};

	const scheduleActivityHeartbeat = (value?: EngineJsonValue): void => {
		if (host.isClosing() || exec.leaseLost) return;
		const details = value === undefined ? undefined : cloneJsonValue(value);
		const nowMs = host.now();
		const elapsed = nowMs - lastHeartbeatSentAt;
		if (host.heartbeatThrottleMs === 0 || elapsed >= host.heartbeatThrottleMs) {
			if (heartbeatThrottleTimer !== undefined) {
				heartbeatThrottleTimer();
				heartbeatThrottleTimer = undefined;
			}
			hasPendingHeartbeat = false;
			pendingHeartbeatDetails = undefined;
			lastHeartbeatSentAt = nowMs;
			void host.renewLease(row.run_id, exec, details);
			return;
		}
		hasPendingHeartbeat = true;
		pendingHeartbeatDetails = details;
		if (heartbeatThrottleTimer === undefined) {
			const waitMs = Math.max(1, host.heartbeatThrottleMs - elapsed);
			heartbeatThrottleTimer = host.signalScope.exit(() =>
				scheduleDeadline(Date.now() + waitMs, () => {
					heartbeatThrottleTimer = undefined;
					void flushPendingHeartbeat();
				}),
			);
		}
	};

	let pendingOps = 0;
	let progressEpoch = 0;
	let settled = false;
	let quiescenceScheduled = false;
	const parkSignal = Promise.withResolvers<void>();

	const ensurePassActive = (): void => {
		if (exec.leaseLost) throw new LeaseLostError(row.run_id);
		if (settled || exec.shutdownAborted || host.isClosing()) throw new EngineShutdownError();
		if (exec.infraController.signal.aborted) {
			const reason = exec.infraController.signal.reason;
			throw reason instanceof Error ? reason : new EngineShutdownError();
		}
	};

	const abortPassInfra = (error: Error): void => {
		if (!exec.infraController.signal.aborted) {
			exec.infraController.abort(error);
		}
	};

	const assertLeaseHeldTx = async (tx: SqliteExecutor): Promise<void> => {
		const held = await tx.get<{ ok: number }>(
			`SELECT 1 AS ok FROM ${host.prefix}runs
				 WHERE run_id = ? AND status = 'running' AND lease_owner = ? AND lease_epoch = ?`,
			row.run_id,
			host.workerId,
			exec.leaseEpoch,
		);
		if (!held) {
			exec.leaseLost = true;
			const err = new LeaseLostError(row.run_id);
			abortPassInfra(err);
			if (!exec.controller.signal.aborted) exec.controller.abort(err);
			throw err;
		}
	};

	const scheduleQuiescence = (): void => {
		if (settled || quiescenceScheduled || pendingOps > 0 || suspensions.length === 0) return;
		quiescenceScheduled = true;
		const epoch = progressEpoch;
		host.signalScope.exit(() => {
			setTimeout(() => {
				quiescenceScheduled = false;
				if (settled || pendingOps > 0 || suspensions.length === 0) return;
				if (progressEpoch === epoch) {
					parkSignal.resolve();
				} else {
					scheduleQuiescence();
				}
			});
		});
	};

	const startOp = (): ((madeProgress: boolean) => void) => {
		ensurePassActive();
		pendingOps++;
		progressEpoch++;
		let ended = false;
		return (madeProgress: boolean) => {
			if (ended) return;
			ended = true;
			pendingOps--;
			if (madeProgress) progressEpoch++;
			if (pendingOps === 0 && suspensions.length > 0) {
				scheduleQuiescence();
			}
		};
	};

	const parkOp = (reason: SuspendReason, finish: (madeProgress: boolean) => void): Promise<never> => {
		suspensions.push(reason);
		finish(false);
		return new Promise<never>(() => {});
	};

	const recordKey = (key: string): void => {
		if (seenThisPass.has(key)) {
			throw new Error(`Duplicate stepKey "${key}" within replay of run ${row.run_id}`);
		}
		seenThisPass.add(key);
	};

	const storageFailure = (cause: unknown): never => {
		const error = new EngineInfrastructureError(cause);
		abortPassInfra(error);
		throw error;
	};

	const readJournal = async (jk: string): Promise<JournalRow | undefined> => {
		if (journalCache.has(jk)) return journalCache.get(jk);
		const found = await host.db
			.get<JournalRow>(`SELECT * FROM ${host.prefix}journal WHERE run_id = ? AND step_key = ?`, row.run_id, jk)
			.catch(storageFailure);
		if (found) journalCache.set(jk, found);
		return found;
	};

	const runEngineTx = async <T>(
		fn: (tx: SqliteExecutor) => Promise<T>,
		passthrough?: (error: unknown) => boolean,
	): Promise<T> => {
		try {
			return await host.db.transaction(fn);
		} catch (error) {
			if (
				error instanceof LeaseLostError ||
				error instanceof EngineShutdownError ||
				error instanceof EngineInfrastructureError
			) {
				abortPassInfra(error);
				throw error;
			}
			if (passthrough?.(error)) throw error;
			return storageFailure(error);
		}
	};

	const writeJournal = async (
		jk: string,
		kind: string,
		status: "ok" | "err",
		value: EngineJsonValue,
		activity?: string,
		clearAttemptKey?: string,
	): Promise<JournalRow & { inserted: boolean }> => {
		ensurePassActive();
		const encoded = JSON.stringify(cloneJsonValue(value));
		const now = host.now();
		return runEngineTx(async (tx) => {
			await assertLeaseHeldTx(tx);
			const inserted = await tx.runCounted(
				`INSERT OR IGNORE INTO ${host.prefix}journal (run_id, step_key, kind, activity, status, value_json, created_at)
					 VALUES (?, ?, ?, ?, ?, ?, ?)`,
				row.run_id,
				jk,
				kind,
				activity ?? null,
				status,
				encoded,
				now,
			);
			if (clearAttemptKey !== undefined) {
				await tx.run(
					`DELETE FROM ${host.prefix}step_attempts WHERE run_id = ? AND step_key = ?`,
					row.run_id,
					clearAttemptKey,
				);
			}
			const saved = await tx.get<JournalRow>(
				`SELECT * FROM ${host.prefix}journal WHERE run_id = ? AND step_key = ?`,
				row.run_id,
				jk,
			);
			if (!saved) throw new Error(`Missing journal record after write: ${jk}`);
			journalCache.set(saved.step_key, saved);
			return { ...saved, inserted: inserted === 1 };
		});
	};

	const makeContext = (scopeSignal?: AbortSignal): WorkflowContext => {
		const currentSignal = (): AbortSignal => {
			if (scopeSignal) return scopeSignal;
			const scoped = host.signalScope.getStore();
			return scoped && scoped.exec === exec ? scoped.signal : passController.signal;
		};
		const ctx: WorkflowContext = {
			runId: row.run_id,
			get signal() {
				return currentSignal();
			},
			async now(stepKey: string): Promise<number> {
				const finish = startOp();
				try {
					const jk = `now:${stepKey}`;
					recordKey(jk);
					const cached = await readJournal(jk);
					if (cached) return parseJson(cached.value_json, "number");
					currentSignal().throwIfAborted();
					const saved = await writeJournal(jk, "now", "ok", host.now());
					return parseJson(saved.value_json, "number");
				} finally {
					finish(true);
				}
			},
			async uuid(stepKey: string): Promise<string> {
				const finish = startOp();
				try {
					const jk = `uuid:${stepKey}`;
					recordKey(jk);
					const cached = await readJournal(jk);
					if (cached) return parseJson(cached.value_json, "string");
					currentSignal().throwIfAborted();
					const saved = await writeJournal(jk, "uuid", "ok", host.uuid());
					return parseJson(saved.value_json, "string");
				} finally {
					finish(true);
				}
			},
			step: createStep(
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
				},
				(key, options) => ctx.startChild(key, options),
			),
			async sleepUntil(stepKey: string, timestampMs: number): Promise<void> {
				const finish = startOp();
				try {
					if (typeof timestampMs !== "number" || !Number.isFinite(timestampMs)) {
						throw new RangeError(`sleepUntil timestampMs must be a finite number for step "${stepKey}"`);
					}
					const normalizedTs = Math.ceil(timestampMs);
					const jk = `sleep:${stepKey}`;
					recordKey(jk);
					const cached = await readJournal(jk);
					if (cached) return;
					currentSignal().throwIfAborted();
					if (normalizedTs <= host.now()) {
						await writeJournal(jk, "sleep", "ok", true);
						return;
					}
					return parkOp(
						{ kind: "sleep", wakeAt: normalizedTs, nonCancellable: currentSignal() !== passController.signal },
						finish,
					);
				} finally {
					finish(true);
				}
			},
			async waitForSignal<T extends EngineJsonValue = EngineJsonValue>(
				stepKey: string,
				subscriptions: readonly SignalSubscription[],
				options?: { readonly deadlineMs?: number },
			): Promise<SignalWake<T>> {
				const finish = startOp();
				try {
					if (
						options?.deadlineMs !== undefined &&
						(typeof options.deadlineMs !== "number" || !Number.isFinite(options.deadlineMs))
					) {
						throw new RangeError(`waitForSignal deadlineMs must be a finite number for step "${stepKey}"`);
					}
					const deadlineMs = options?.deadlineMs === undefined ? undefined : Math.ceil(options.deadlineMs);
					const jk = `signal:${stepKey}`;
					recordKey(jk);
					const cached = await readJournal(jk);
					if (cached) return readSignalWake<T>(parseJson(cached.value_json), subscriptions);
					currentSignal().throwIfAborted();

					const resolved = await runEngineTx(
						async (tx) => {
							const now = host.now();
							await assertLeaseHeldTx(tx);
							return takeSignal<T>(tx, {
								prefix: host.prefix,
								runId: row.run_id,
								stepKey: jk,
								subscriptions,
								deadlineMs,
								now,
								signals: workflow.signals,
							});
						},
						(error) => error instanceof SignalValidationError,
					);

					if (resolved) {
						journalCache.set(jk, resolved.entry);
						return resolved.wake;
					}
					return parkOp(
						{
							kind: "signal",
							stepKey: jk,
							subscriptions,
							...(deadlineMs === undefined ? {} : { wakeAt: deadlineMs }),
							nonCancellable: currentSignal() !== passController.signal,
						},
						finish,
					);
				} finally {
					finish(true);
				}
			},
			withCleanup: (fn) => runCleanup(exec.infraController.signal, makeContext, fn),
			async nonCancellable<T>(fn: () => Promise<T>): Promise<T> {
				ensurePassActive();
				const fresh = new AbortController();
				const onInfraAbort = () => {
					if (!fresh.signal.aborted) fresh.abort(exec.infraController.signal.reason);
				};
				if (exec.infraController.signal.aborted) {
					onInfraAbort();
				} else {
					exec.infraController.signal.addEventListener("abort", onInfraAbort, { once: true });
				}
				try {
					return await host.signalScope.run({ exec, signal: fresh.signal }, fn);
				} finally {
					exec.infraController.signal.removeEventListener("abort", onInfraAbort);
				}
			},
			async startChild<I extends EngineJsonValue, R extends EngineJsonValue>(
				stepKey: string,
				options: ChildRunOptions<I>,
			): Promise<ChildRunHandle<R>> {
				const finish = startOp();
				try {
					const jk = `child:${stepKey}`;
					recordKey(jk);
					const cached = await readJournal(jk);
					if (!cached) {
						currentSignal().throwIfAborted();
						const childDef = host.resolveWorkflow(options.workflow, options.version);
						if (!childDef) {
							throw new Error(
								options.version === undefined
									? `Unknown workflow: ${options.workflow}`
									: `Unknown workflow: ${options.workflow} v${options.version}`,
							);
						}
						const now = host.now();
						const policy = options.parentClosePolicy ?? "cancel";
						await runEngineTx(
							async (tx) => {
								await assertLeaseHeldTx(tx);
								const ancestor = await tx.get<{ run_id: string }>(
									`WITH RECURSIVE ancestors(run_id) AS (
									 SELECT ? UNION SELECT r.parent_run_id FROM ${host.prefix}runs r
									 JOIN ancestors a ON a.run_id = r.run_id WHERE r.parent_run_id IS NOT NULL
									) SELECT run_id FROM ancestors WHERE run_id = ?`,
									row.run_id,
									options.runId,
								);
								if (ancestor)
									throw new ChildOwnershipError("A run cannot start itself or an ancestor as its child");
								const existing = await tx.get<RunRow>(
									`SELECT * FROM ${host.prefix}runs WHERE run_id = ?`,
									options.runId,
								);
								if (
									(activityChildKeys.has(stepKey) ||
										row.supervision === "drain" ||
										childDef.supervision === "drain" ||
										existing?.supervision === "drain") &&
									existing &&
									(existing.parent_run_id !== row.run_id || existing.parent_close_policy !== policy)
								) {
									throw new ChildOwnershipError(`Run ${options.runId} already has different ownership`);
								}
								const created = await tx.runCounted(
									`INSERT OR IGNORE INTO ${host.prefix}runs (
										run_id, workflow, version, concurrency_key, status, input_json, trace_json,
										parent_run_id, parent_close_policy, supervision, signal_schemas_json, definition_revision, cancel_requested, created_at, updated_at
									) VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
									options.runId,
									options.workflow,
									childDef.version ?? 1,
									options.concurrencyKey ?? null,
									JSON.stringify(cloneJsonValue(options.input)),
									(options.trace ?? trace) === undefined ? null : JSON.stringify(options.trace ?? trace),
									row.run_id,
									policy,
									drainsOwnedChildren(childDef.supervision, row.supervision === "drain") ? "drain" : null,
									encodeSignalSchemas(childDef),
									await workflowRevision(childDef),
									now,
									now,
								);
								if (created > 0) await host.beforeStartTx(tx, options.runId, options.workflow, row.run_id);
								const childKind = activityChildKeys.has(stepKey) ? "activity_child" : "child";
								await tx.run(
									`INSERT OR IGNORE INTO ${host.prefix}journal (run_id, step_key, kind, status, value_json, created_at)
									 VALUES (?, ?, ?, 'ok', ?, ?)`,
									row.run_id,
									jk,
									childKind,
									JSON.stringify(options.runId),
									now,
								);
								journalCache.set(jk, {
									run_id: row.run_id,
									step_key: jk,
									kind: childKind,
									activity: null,
									status: "ok",
									value_json: JSON.stringify(options.runId),
									created_at: now,
								});
							},
							(error) => error instanceof ChildOwnershipError,
						);
						host.poke();
					}
					const childRunId = cached ? parseJson(cached.value_json, "string") : options.runId;
					return {
						runId: childRunId,
						result: () => ctx.waitForChild<R>(`${stepKey}:result`, childRunId),
						cancel: async (reason?: string) => {
							const cancelFinish = startOp();
							try {
								await host.requestCancelRun(childRunId, reason, {
									runId: row.run_id,
									owner: host.workerId,
									epoch: exec.leaseEpoch,
								});
							} catch (cancelErr) {
								if (cancelErr instanceof LeaseLostError) {
									exec.leaseLost = true;
									abortPassInfra(cancelErr);
								}
								throw cancelErr;
							} finally {
								cancelFinish(true);
							}
						},
					};
				} finally {
					finish(true);
				}
			},
			async waitForChild<R extends EngineJsonValue = EngineJsonValue>(
				stepKey: string,
				targetRunId: string,
			): Promise<RunOutcome<R>> {
				const finish = startOp();
				try {
					const jk = `wait_child:${stepKey}`;
					recordKey(jk);
					const cached = await readJournal(jk);
					if (cached) return readChildOutcome<R>(parseJson(cached.value_json));
					currentSignal().throwIfAborted();

					const target = await host.db
						.get<RunRow>(`SELECT * FROM ${host.prefix}runs WHERE run_id = ?`, targetRunId)
						.catch(storageFailure);
					if (!target) throw new Error(`Unknown run: ${targetRunId}`);
					const targetOutcome = decodeRunOutcome<R>(target);
					if (targetOutcome) {
						await writeJournal(jk, "wait_child", "ok", targetOutcome);
						return targetOutcome;
					}
					await assertNoWaitCycle(host.db, host.prefix, row.run_id, [targetRunId]);
					return parkOp(
						{
							kind: "child",
							targetRunId,
							stepKey: jk,
							nonCancellable: currentSignal() !== passController.signal,
						},
						finish,
					);
				} finally {
					finish(true);
				}
			},
			async waitForAnyChild<R extends EngineJsonValue = EngineJsonValue>(
				stepKey: string,
				runIds: readonly string[],
			): Promise<ChildRunSelection<R>> {
				const finish = startOp();
				try {
					const [firstRunId, ...restRunIds] = runIds;
					if (firstRunId === undefined) throw new Error("waitForAnyChild requires at least one run");
					const jk = `wait_any_child:${stepKey}`;
					recordKey(jk);
					const cached = await readJournal(jk);
					if (cached) return readChildSelection<R>(parseJson(cached.value_json), runIds);
					currentSignal().throwIfAborted();
					const legacyKeys = new Map(runIds.map((runId, index) => [`wait_child:${stepKey}:${index}`, runId]));
					const legacy = (
						await host.db
							.all<JournalRow>(
								`SELECT * FROM ${host.prefix}journal WHERE run_id = ? AND kind = 'wait_child' ORDER BY rowid`,
								row.run_id,
							)
							.catch(storageFailure)
					).find((entry) => !seenThisPass.has(entry.step_key) && legacyKeys.has(entry.step_key));
					let selection: ChildRunSelection<R> | undefined;
					const childId = legacy && legacyKeys.get(legacy.step_key);
					if (legacy && childId !== undefined) {
						seenThisPass.add(legacy.step_key);
						selection = {
							runId: childId,
							outcome: readChildOutcome<R>(parseJson(legacy.value_json)),
						};
					} else
						for (const runId of runIds) {
							const target = await host.db
								.get<RunRow>(`SELECT * FROM ${host.prefix}runs WHERE run_id = ?`, runId)
								.catch(storageFailure);
							if (!target) throw new Error(`Unknown run: ${runId}`);
							const outcome = decodeRunOutcome<R>(target);
							if (outcome && !selection) selection = { runId, outcome };
						}
					if (selection) {
						const saved = await writeJournal(jk, "wait_any_child", "ok", selection);
						return readChildSelection<R>(parseJson(saved.value_json), runIds);
					}
					ensurePassActive();
					currentSignal().throwIfAborted();
					await assertNoWaitCycle(host.db, host.prefix, row.run_id, runIds);
					const nonCancellable = currentSignal() !== passController.signal;
					for (const runId of restRunIds) {
						suspensions.push({ kind: "child", targetRunId: runId, stepKey: jk, nonCancellable });
					}
					return parkOp({ kind: "child", targetRunId: firstRunId, stepKey: jk, nonCancellable }, finish);
				} finally {
					finish(true);
				}
			},
			async version(changeId: string, minSupported: number, maxSupported: number): Promise<number> {
				const finish = startOp();
				try {
					const gate = workflowVersionGate(row.workflow, changeId, minSupported, maxSupported);
					const jk = gate.key;
					seenThisPass.add(jk);
					const cached = await readJournal(jk);
					if (cached) return gate.read(parseJson(cached.value_json));
					currentSignal().throwIfAborted();
					const sameRevision = row.definition_revision === (await activeRevision);
					const chosen = await runEngineTx(
						async (tx) => {
							await assertLeaseHeldTx(tx);
							const existing = await tx.get<JournalRow>(
								`SELECT * FROM ${host.prefix}journal WHERE run_id = ? AND step_key = ?`,
								row.run_id,
								jk,
							);
							if (existing) {
								journalCache.set(existing.step_key, existing);
								return parseJson(existing.value_json);
							}
							const selected = gate.select(sameRevision);
							await tx.run(
								`INSERT OR IGNORE INTO ${host.prefix}journal (run_id, step_key, kind, status, value_json, created_at)
								 VALUES (?, ?, 'version', 'ok', ?, ?)`,
								row.run_id,
								jk,
								JSON.stringify(selected),
								host.now(),
							);
							const saved = await tx.get<JournalRow>(
								`SELECT * FROM ${host.prefix}journal WHERE run_id = ? AND step_key = ?`,
								row.run_id,
								jk,
							);
							if (!saved) throw new Error(`Missing journal record after write: ${jk}`);
							journalCache.set(saved.step_key, saved);
							return parseJson(saved.value_json);
						},
						(error) => error instanceof Error && "code" in error && error.code === "WORKFLOW_VERSION_MISMATCH",
					);
					return gate.read(chosen);
				} finally {
					finish(true);
				}
			},
		};
		return ctx;
	};
	const ctx = makeContext();

	type PassResult =
		| { readonly kind: "settled"; readonly value: EngineJsonValue }
		| { readonly kind: "thrown"; readonly error: unknown }
		| { readonly kind: "parked" };

	try {
		const workflowOutcome: Promise<PassResult> = Promise.resolve()
			.then(() => workflow.run(ctx, cloneJsonValue(input)))
			.then(
				(value): PassResult => {
					settled = true;
					return { kind: "settled", value };
				},
				(error): PassResult => {
					settled = true;
					return { kind: "thrown", error };
				},
			);

		const pass = await Promise.race<PassResult>([
			workflowOutcome,
			parkSignal.promise.then((): PassResult => ({ kind: "parked" })),
		]);
		settled = true;

		if (!passController.signal.aborted) {
			passController.abort(new EngineShutdownError());
		}
		if (inFlight.size > 0) {
			await Promise.allSettled([...inFlight]);
		}

		if (exec.leaseLost) return;
		if (exec.infraController.signal.aborted) {
			const reason: unknown = exec.infraController.signal.reason;
			if (reason instanceof LeaseLostError) return;
			if (reason instanceof EngineInfrastructureError) {
				host.reportError(reason);
			}
			await host.releaseLease(row.run_id, exec.leaseEpoch, exec.shutdownAborted || host.isClosing());
			return;
		}

		if (pass.kind === "parked") {
			if (exec.shutdownAborted || host.isClosing()) {
				await host.releaseLease(row.run_id, exec.leaseEpoch, true);
				return;
			}
			await host.suspendRun(row.run_id, exec.leaseEpoch, suspensions);
			return;
		}

		if (pass.kind === "settled") {
			if (exec.shutdownAborted || host.isClosing()) {
				await host.releaseLease(row.run_id, exec.leaseEpoch, true);
				return;
			}
			if (exec.controller.signal.aborted) {
				const latestRow = await host.db.get<RunRow>(
					`SELECT * FROM ${host.prefix}runs WHERE run_id = ?`,
					row.run_id,
				);
				await host.settleRun(row.run_id, exec.leaseEpoch, {
					status: "cancelled",
					...(latestRow?.cancel_reason ? { reason: latestRow.cancel_reason } : {}),
				});
				return;
			}
			await host.settleRun(row.run_id, exec.leaseEpoch, {
				status: "completed",
				value: pass.value === undefined ? null : cloneJsonValue(pass.value),
			});
			return;
		}

		if (pass.error instanceof LeaseLostError) return;
		if (
			pass.error instanceof EngineShutdownError ||
			pass.error instanceof EngineInfrastructureError ||
			exec.shutdownAborted ||
			host.isClosing()
		) {
			if (pass.error instanceof EngineInfrastructureError) {
				host.reportError(pass.error);
			}
			await host.releaseLease(row.run_id, exec.leaseEpoch, exec.shutdownAborted || host.isClosing());
			return;
		}
		const latestRow = await host.db.get<RunRow>(`SELECT * FROM ${host.prefix}runs WHERE run_id = ?`, row.run_id);
		if (exec.controller.signal.aborted || latestRow?.cancel_requested === 1) {
			await host.settleRun(row.run_id, exec.leaseEpoch, {
				status: "cancelled",
				...(latestRow?.cancel_reason ? { reason: latestRow.cancel_reason } : {}),
			});
		} else {
			await host.settleRun(row.run_id, exec.leaseEpoch, {
				status: "failed",
				error: extractErrorMeta(pass.error),
			});
		}
	} finally {
		settled = true;
		if (heartbeatThrottleTimer !== undefined) {
			heartbeatThrottleTimer();
			heartbeatThrottleTimer = undefined;
		}
		exec.controller.signal.removeEventListener("abort", onExecAbort);
		if (!passController.signal.aborted) {
			passController.abort(new EngineShutdownError());
		}
	}
}
