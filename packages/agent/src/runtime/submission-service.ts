import type { ReportInfo } from "./runtime-options.ts";
import type { CreateRuntimeOptions, SubmissionHandle } from "./agent-runtime.ts";
import { cloneJson } from "@tome/spine/json";
import { delay, raceWithAbort, randomUUID } from "@tome/spine/platform";
import {
	BACKGROUND_CONTEXT,
	createContextKey,
	withAbortSignal,
	withoutAbortSignal,
	type Context,
} from "@tome/spine/context";
import { createTypedSpanStarter } from "@tome/telemetry";
import type { AgentStreamEvent } from "../stream/agent-stream-events.ts";
import type { ConversationLiveProjection } from "../conversations/conversation-view.ts";
import type { StartRunOptions, DurableEngine, EngineJsonValue } from "@tome/core/engine";
import { errorMessage, RuntimeClosedError } from "../errors.ts";
import type { ConversationStore, SubmissionStateStore } from "../store/conversation-store.ts";
import { conversationRun, confirmTurnDispatch, publishSettlement } from "../turns/turn-admission.ts";
import { notifySettledSubmissions } from "./submission-notifications.ts";
import { AGENT_TELEMETRY_SCHEMA } from "../telemetry.ts";
import type { ConversationId, SubmissionId } from "../conversations/record-ids.ts";
import type {
	ActiveRunRecord,
	AfterFailedRun,
	EntryRecord,
	SettledSubmissionRecord,
	SubmissionDraft,
	SubmissionRecord,
} from "../conversations/conversation-records.ts";
import type { AgentLoopOutput } from "../workflows/index.ts";
import type { ActivityHost } from "../activities/index.ts";

export const recordAdmission =
	createContextKey<(store: ConversationStore, submission: SubmissionRecord) => Promise<void>>("agent.recordAdmission");

function atomicAdmission(store: ConversationStore) {
	const admit = store.admitSubmissionWithState;
	if (store.supportsAtomicSubmissionState !== true || typeof admit !== "function")
		throw new Error("Conversation store does not support atomic submission state updates");
	return admit.bind(store);
}

function isSettledSubmission(record: SubmissionRecord): record is SettledSubmissionRecord {
	return (record.status === "done" || record.status === "unanswered") && record.settlement !== undefined;
}

// The reservation, recovery loop and waiters share the same in-flight run index.
export function createSubmissionService(
	host: ActivityHost,
	engine: DurableEngine,
	options: Pick<CreateRuntimeOptions, "trace" | "engine" | "orphanGraceMs" | "pollIntervalMs">,
	liveProjection: ConversationLiveProjection,
	isClosed: () => boolean,
	ensureOpen: () => void,
) {
	const { report, store, now, telemetry, stream } = host;
	const pollIntervalMs = Math.max(10, options.pollIntervalMs ?? 150);
	const orphanGraceMs = Math.max(0, options.orphanGraceMs ?? (options.engine === undefined ? 0 : 2_000));
	const startingRuns = new Map<
		string,
		{ readonly promise: Promise<void>; readonly placeholder: boolean; readonly release?: () => void }
	>();
	const reserveStartingRun = (runId: string): (() => void) => {
		if (startingRuns.has(runId)) return () => {};

		const { promise, resolve: release } = Promise.withResolvers<void>();
		const entry = { promise, placeholder: true, release };
		startingRuns.set(runId, entry);
		return () => {
			if (startingRuns.get(runId) === entry) startingRuns.delete(runId);
			release();
		};
	};
	const recoverableDispatch =
		engine.durableStartIds === true &&
		store.acknowledgeRunDispatch !== undefined &&
		store.listPendingRunDispatches !== undefined;
	const startInConversation = async <I extends EngineJsonValue>(id: ConversationId, run: StartRunOptions<I>) => {
		const owner = store.listOwnedConversations ? (await store.getConversation(id))?.ownerRunId : undefined;
		if (owner === undefined) {
			await engine.startRun(run);
			return false;
		}
		if (!engine.startRunForOwner) throw new Error("This engine cannot run work in a task-owned conversation");
		await engine.startRunForOwner(owner, run);
		return true;
	};
	const startConversationRun = (
		id: ConversationId,
		runId: string,
		context: Context,
		trace = options.trace,
		dispatched = false,
	): Promise<void> => {
		const existing = startingRuns.get(runId);
		if (existing && !existing.placeholder) return existing.promise;
		const dispatch = async () => {
			const owned = dispatched || (await startInConversation(id, conversationRun(id, runId, trace)));
			try {
				if (owned) await confirmTurnDispatch(host, id, runId, withoutAbortSignal(context));
				else await store.acknowledgeRunDispatch?.(id, runId);
			} catch (error) {
				report(error, { kind: "run_error", runId, conversationId: id }, withoutAbortSignal(context));
			}
		};
		const start = dispatch().finally(() => {
			if (startingRuns.get(runId)?.promise === start) startingRuns.delete(runId);
			existing?.release?.();
		});
		startingRuns.set(runId, { promise: start, placeholder: false });
		return start;
	};
	type Waiter<V> = { resolve: (value: V) => void; reject: (error: unknown) => void };
	const submissionWaiters = new Map<SubmissionId, Set<Waiter<SettledSubmissionRecord>>>();
	const idleWaiters = new Map<ConversationId, Set<Waiter<void>>>();

	const publishEntries = (id: ConversationId, entries?: readonly EntryRecord[]) => {
		if (!entries?.length) return;
		if (entries.some((entry) => entry.head !== undefined)) host.contextCache.delete(id);
		stream.publish({ type: "entry_appended", conversationId: id, entries });
	};
	const publishSettlements = (id: ConversationId, settled: readonly SettledSubmissionRecord[]) => {
		for (const submission of settled) stream.publish({ type: "submission_settled", conversationId: id, submission });
	};
	const failurePolicy = async (id: ConversationId, context: Context) => {
		const fallback = host.settings().afterFailedRun;
		try {
			return (await host.resolveAgent(id, context)).afterFailedRun ?? fallback;
		} catch (error) {
			report(error, { kind: "host_error", callback: "resolveAgent" }, context);
			return fallback;
		}
	};

	const reconcileOrphanedRun = async (
		id: ConversationId,
		context: Context,
	): Promise<"awaiting_parent" | undefined> => {
		if (isClosed()) return;
		const active = await store.getActiveRun(id, context);
		if (isClosed() || !active || startingRuns.has(active.runId)) return;
		const runState = await engine.getRun(active.runId);
		if (isClosed()) return;
		if (runState === undefined && typeof active.pendingDispatch === "object") {
			const parent = await engine.getRun(active.pendingDispatch.parentRunId);
			if (parent?.status === "running") return "awaiting_parent";
		}
		const pending = active.pendingDispatch && recoverableDispatch;
		if (pending && runState === undefined) {
			if (isClosed()) return;
			await startConversationRun(id, active.runId, context);
			return;
		}
		if (runState?.status === "running") {
			if (pending) await confirmTurnDispatch(host, id, active.runId, context);
			return;
		}
		if (runState === undefined && orphanGraceMs > 0 && now() - active.startedAt < orphanGraceMs) return;

		const currentActive = await store.getActiveRun(id, context);
		if (isClosed() || currentActive?.runId !== active.runId) return;

		const aborted = runState?.status === "cancelled";
		const afterFailedRun = aborted ? "withdraw" : await failurePolicy(id, context);
		if (isClosed()) return;
		const stillActive = await store.getActiveRun(id, context);
		if (isClosed() || stillActive?.runId !== active.runId) return;
		const failure = aborted
			? { reason: "aborted" as const }
			: runState?.status === "failed"
				? { reason: "failed" as const, error: runState.error.message }
				: { reason: "interrupted" as const, error: "Previous run is no longer active on the engine" };
		await settleUnanswered(id, stillActive, failure, afterFailedRun, context);
		return;
	};
	async function settleUnanswered(
		id: ConversationId,
		active: ActiveRunRecord,
		failure: { reason: "aborted" } | { reason: "failed" | "interrupted"; error: string },
		afterFailedRun: AfterFailedRun,
		context: Context,
	) {
		const settlement = { status: "unanswered" as const, ...failure };
		const settledRes = await store.settleRun(
			id,
			{ runId: active.runId, settlement, afterFailedRun, now: now() },
			context,
		);
		const releaseNextReservation = settledRes.nextRun ? reserveStartingRun(settledRes.nextRun.runId) : undefined;
		try {
			await publishSettlement(host, id, settledRes, context);
			stream.publish({
				type: "run_end",
				conversationId: id,
				runId: active.runId,
				summary: {
					runId: active.runId,
					...settlement,
					...(active.firstEntryId === undefined ? {} : { firstEntryId: active.firstEntryId }),
					turns: active.turn,
				},
			});
			if (settledRes.nextRun && !isClosed()) {
				await startConversationRun(id, settledRes.nextRun.runId, context);
			}
		} finally {
			releaseNextReservation?.();
		}
	}

	const onStreamEvent = (event: AgentStreamEvent) => {
		liveProjection.accept(event);
		if (event.type === "submission_settled") {
			for (const waiter of submissionWaiters.get(event.submission.id) ?? []) waiter.resolve(event.submission);
		}
		if (event.type === "run_end") {
			const group = idleWaiters.get(event.conversationId);
			if (!group) return;
			// A new run can acquire waiters before the store returns this snapshot.
			const waiting = [...group];
			void store
				.getActiveRun(event.conversationId)
				.then((active) => {
					if (!active) for (const waiter of waiting) waiter.resolve();
				})
				.catch((error) => {
					if (!isClosed()) report(error, { kind: "listener_error" });
				});
		}
	};

	const waitForUpdate = <K, V>(
		waiters: Map<K, Set<Waiter<V>>>,
		key: K,
		context: Context,
		poll: (finish: (value: V) => void) => Promise<void>,
	): Promise<V> =>
		new Promise((resolve, reject) => {
			ensureOpen();
			const signal = context.abortSignal;
			signal?.throwIfAborted();
			const group = waiters.get(key) ?? new Set<Waiter<V>>();
			waiters.set(key, group);
			let timer: ReturnType<typeof setTimeout> | undefined;
			const cleanup = () => {
				if (!group.delete(waiter)) return;
				if (!group.size) waiters.delete(key);
				clearTimeout(timer);
				signal?.removeEventListener("abort", abort);
			};
			const waiter: Waiter<V> = {
				resolve(value) {
					cleanup();
					resolve(value);
				},
				reject(error) {
					cleanup();
					reject(error);
				},
			};
			const abort = () => waiter.reject(signal?.reason ?? new Error("Aborted"));
			group.add(waiter);
			signal?.addEventListener("abort", abort, { once: true });
			const check = async () => {
				if (isClosed()) return waiter.reject(new RuntimeClosedError());
				try {
					await poll(waiter.resolve);
				} catch (error) {
					if (!isClosed() && group.has(waiter))
						report(error, { kind: "host_error", callback: "waitForUpdate" }, context);
				}
				if (group.has(waiter)) timer = setTimeout(check, pollIntervalMs);
			};
			void check();
		});

	const waitForSubmission = async (
		id: SubmissionId,
		context: Context = BACKGROUND_CONTEXT,
	): Promise<SettledSubmissionRecord> => {
		context.abortSignal?.throwIfAborted();
		const current = await store.getSubmission(id, context);
		context.abortSignal?.throwIfAborted();
		if (!current) throw new Error(`Submission ${id} does not exist`);
		if (isSettledSubmission(current)) return current;
		return waitForUpdate(submissionWaiters, id, context, async (finish) => {
			await reconcileOrphanedRun(current.conversationId, withoutAbortSignal(context)).catch((error) => {
				if (!isClosed()) report(error, { kind: "host_error", callback: "reconcileOrphanedRun" }, context);
			});
			context.abortSignal?.throwIfAborted();
			const record = await store.getSubmission(id, context);
			if (record && isSettledSubmission(record)) finish(record);
		});
	};

	const makeHandle = (id: SubmissionId, runId?: string): SubmissionHandle => ({
		id,
		...(runId === undefined ? {} : { runId }),
		async status(context = BACKGROUND_CONTEXT) {
			const rec = await store.getSubmission(id, context);
			if (!rec) throw new Error(`Submission ${id} does not exist`);
			return rec;
		},
		wait: (context = BACKGROUND_CONTEXT) => waitForSubmission(id, context),
		async abort(context = BACKGROUND_CONTEXT) {
			ensureOpen();
			const result = await store.abortSubmission(id, undefined, context);
			if (result === "aborted" || result === "settled") {
				const rec = await store.getSubmission(id, withoutAbortSignal(context));
				if (rec && isSettledSubmission(rec)) {
					if (result === "aborted") {
						stream.publish({ type: "submission_settled", conversationId: rec.conversationId, submission: rec });
					}
					await notifySettledSubmissions(host, [rec], context);
				}
			}
			return result;
		},
	});

	const submit = async (
		id: ConversationId,
		input: SubmissionDraft,
		context: Context,
		update?: (store: SubmissionStateStore) => Promise<void>,
	): Promise<SubmissionHandle> => {
		ensureOpen();
		const admitWithState = update && atomicAdmission(store);
		const draft = cloneJson(input);
		await reconcileOrphanedRun(id, context);
		const starter = createTypedSpanStarter(telemetry, [AGENT_TELEMETRY_SCHEMA]);
		return starter("tome.agent.submit", { "conversation.id": id, "submission.type": draft.type }, async (span) => {
			const trace = options.trace ?? telemetry.propagation?.inject(span);
			let releaseReserved: (() => void) | undefined;
			const admissionOptions = {
				now: now(),
				runIdFactory: () => {
					const runId = `run:${id}:${randomUUID()}`;
					releaseReserved?.();
					releaseReserved = reserveStartingRun(runId);
					return runId;
				},
			};
			try {
				const admit = (target: ConversationStore) => {
					if (!update) return target.admitSubmission(id, draft, admissionOptions, context);
					const atomic = target === store && admitWithState ? admitWithState : atomicAdmission(target);
					return atomic(id, draft, admissionOptions, update, context);
				};
				const owner = store.listOwnedConversations
					? (await store.getConversation(id, context))?.ownerRunId
					: undefined;
				if (owner !== undefined && !engine.startRunForOwner)
					throw new Error("This engine cannot run work in a task-owned conversation");
				let dispatched = false;
				const stage = engine.startRunForOwnerInTransaction?.bind(engine);
				const record = context.value(recordAdmission);
				const admitted =
					store.transaction && (record || (owner !== undefined && stage))
						? await store.transaction(async (tx) => {
								const result = await admit(tx.store);
								if (record) await record(tx.store, result.submission);
								if (owner !== undefined && stage && result.action === "start_run") {
									dispatched = await stage(tx.scope, owner, conversationRun(id, result.runId, trace));
								}
								return result;
							})
						: await admit(store);
				span.setAttributes({
					"submission.id": admitted.submission.id,
					result: admitted.action,
					...(admitted.action === "start_run" ? { "run.id": admitted.runId } : {}),
				});
				if (!admitted.duplicate) {
					if (admitted.action === "start_run") {
						publishEntries(id, admitted.drainedEntries);
						if (admitted.drainedSettled) publishSettlements(id, admitted.drainedSettled);
					}
					if (admitted.entry) publishEntries(id, [admitted.entry]);
				}
				if (admitted.action === "start_run") {
					const releaseAdmitted = reserveStartingRun(admitted.runId);
					try {
						await startConversationRun(id, admitted.runId, context, trace, dispatched);
					} catch (error) {
						releaseAdmitted();
						releaseReserved?.();
						releaseReserved = undefined;
						const cleanupContext = withoutAbortSignal(context);
						if (admitted.drainedSettled) {
							await notifySettledSubmissions(host, admitted.drainedSettled, cleanupContext).catch((error) =>
								report(error, { kind: "host_error", callback: "notifySettledSubmissions" }, cleanupContext),
							);
						}
						if (recoverableDispatch) throw error;
						const afterFailedRun = await failurePolicy(id, cleanupContext);
						const settledRes = await store.settleRun(
							id,
							{
								runId: admitted.runId,
								settlement: {
									status: "unanswered",
									reason: "failed",
									error: errorMessage(error),
								},
								afterFailedRun,
								now: now(),
							},
							cleanupContext,
						);
						const releaseNext = settledRes.nextRun ? reserveStartingRun(settledRes.nextRun.runId) : undefined;
						try {
							await publishSettlement(host, id, settledRes, cleanupContext);
							const nextRun = settledRes.nextRun;
							if (nextRun && !isClosed()) {
								await startConversationRun(id, nextRun.runId, cleanupContext).catch((err) => {
									if (!isClosed()) {
										report(
											err,
											{ kind: "run_error", conversationId: id, runId: nextRun.runId },
											cleanupContext,
										);
									}
								});
							}
						} finally {
							releaseNext?.();
						}
						throw error;
					} finally {
						releaseAdmitted();
					}
					if (admitted.drainedSettled) {
						await notifySettledSubmissions(host, admitted.drainedSettled, context);
					}
					return makeHandle(admitted.submission.id, admitted.submission.runId);
				}
				if (
					(admitted.action === "done" || admitted.action === "stale") &&
					isSettledSubmission(admitted.submission)
				) {
					if (!admitted.duplicate) publishSettlements(id, [admitted.submission]);
					await notifySettledSubmissions(host, [admitted.submission], context);
				}
				return makeHandle(admitted.submission.id, admitted.submission.runId);
			} finally {
				releaseReserved?.();
			}
		});
	};

	const shutdown = new AbortController();
	const recoverPendingDispatches = async () => {
		if (!recoverableDispatch || !store.listPendingRunDispatches) return;
		const listPending = store.listPendingRunDispatches.bind(store);
		const retry = async <T>(operation: () => Promise<T>, info: ReportInfo) => {
			try {
				return await operation();
			} catch (error) {
				if (isClosed()) return;
				report(error, info);
				await delay(pollIntervalMs, undefined, { signal: shutdown.signal, ref: false });
				return isClosed() ? undefined : operation();
			}
		};
		let pending = await retry(listPending, {
			kind: "host_error",
			callback: "recoverPendingDispatches",
		});
		while (pending?.length && !isClosed()) {
			const waiting = [];
			for (const item of pending) {
				if (isClosed()) return;
				const { conversationId, runId } = item;
				try {
					const state = await retry(
						async () => {
							const active = await store.getActiveRun(conversationId);
							if (active?.runId !== runId || !active.pendingDispatch || isClosed()) return;
							return reconcileOrphanedRun(conversationId, BACKGROUND_CONTEXT);
						},
						{ kind: "run_error", conversationId, runId },
					);
					if (state === "awaiting_parent") waiting.push(item);
				} catch (error) {
					if (!isClosed()) report(error, { kind: "run_error", conversationId, runId });
				}
			}
			pending = waiting;
			if (waiting.length > 0 && !isClosed()) {
				await delay(pollIntervalMs, undefined, { signal: shutdown.signal, ref: false });
			}
		}
	};
	const startRecovery = () =>
		recoverPendingDispatches().catch((error) => {
			if (!isClosed()) report(error, { kind: "host_error", callback: "recoverPendingDispatches" });
		});

	function waitForIdle(id: ConversationId, parent: Context = BACKGROUND_CONTEXT) {
		const context = withAbortSignal(shutdown.signal, parent);
		return raceWithAbort(waitUntilIdle(id, context), context.abortSignal);
	}
	async function waitUntilIdle(id: ConversationId, context: Context) {
		ensureOpen();
		context.abortSignal?.throwIfAborted();
		await reconcileOrphanedRun(id, context);
		const active = await store.getActiveRun(id, context);
		if (!active) return;
		const runStatus = await engine.getRun(active.runId);
		if (runStatus?.status === "running") {
			await engine.waitForRun<AgentLoopOutput>(active.runId, context.abortSignal);
		}
		const stillActive = await store.getActiveRun(id, context);
		if (!stillActive) return;
		return waitForUpdate(idleWaiters, id, context, async (finish) => {
			await reconcileOrphanedRun(id, withoutAbortSignal(context));
			context.abortSignal?.throwIfAborted();
			if (!(await store.getActiveRun(id, context))) finish();
		});
	}
	function rejectWaiters() {
		const closedError = new RuntimeClosedError();
		for (const set of [...submissionWaiters.values()]) {
			for (const waiter of [...set]) waiter.reject(closedError);
		}
		submissionWaiters.clear();
	}
	return {
		submit,
		makeHandle,
		startInConversation,
		settleUnanswered,
		waitForIdle,
		pendingStart: (runId: string) => startingRuns.get(runId)?.promise,
		rejectWaiters,
		subscribe: () => stream.subscribeAll(onStreamEvent),
		beginShutdown: () => shutdown.abort(new RuntimeClosedError()),
		startRecovery,
	};
}
