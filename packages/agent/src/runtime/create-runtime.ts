import type { ReportInfo, RuntimeOptions } from "./runtime-options.ts";
import type {
	ConversationOptions,
	CreateRuntimeOptions,
	StartWorkflowOptions,
	WorkflowHandle,
	SubmissionHandle,
	ReloadAgentOptions,
	ReloadAgentResult,
	Conversation,
	AgentRuntime,
} from "./agent-runtime.ts";
import { GATE_RECHECK_SIGNAL, PENDING_GATES_STATE, type PendingGate } from "../execution/workflow-steps.ts";
import { delay, randomUUID } from "@tome/core/host";
import { documentLifecycle } from "../documents/document-service.ts";
import {
	TOME_ATTRIBUTION,
	mergeClientIdentity,
	withClientIdentity,
	type AssistantMessage,
	type ClientIdentity,
	type Models,
} from "@tome/ai";
import { BACKGROUND_CONTEXT, withoutAbortSignal, type Context } from "@tome/core/context";
import { copyJson, type JsonValue } from "@tome/core/json";

import { notifyObserver, type NativeWatchHandle } from "@tome/core/watch";

import { watchDocument, watchDocuments, watchTaskTree } from "../observations.ts";
import { createTypedSpanStarter, NOOP_TELEMETRY_CONTEXT } from "@tome/telemetry";
import { createAgentActivities } from "../activities/index.ts";
import { readContext } from "../agents/model-context.ts";
import { AGENT_STATE_NS, applyAgentChange, configureAgent } from "../agents/resolve-agent.ts";
import { ResetEntry } from "../conversations/entries.ts";
import { readDefinedState, updateDefinedState, writeDefinedState } from "../conversations/state.ts";
import {
	ConversationLiveProjection,
	ConversationViewSource,
	readConversationSnapshot,
} from "../conversations/conversation-view.ts";

import { InProcessEngine } from "../engine/in-process-engine.ts";
import {
	selectWorkflowVersion,
	SignalValidationError,
	type StartRunOptions,
	type ActivityMap,
	type CreateScheduleOptions,
	type DurableEngine,
	type EngineJsonValue,
	type ListSchedulesOptions,
	type ScheduleRecord,
	type ScheduleTriggerResult,
	type SignalValidator,
	type UpdateScheduleOptions,
	type WorkflowDefinition,
} from "@tome/core/engine";
import { ConversationNotFound, RuntimeClosedError } from "../errors.ts";
import type { AgentBlueprint } from "../extensions/agent-definitions.ts";
import { createRegistry } from "../extensions/extension-registry.ts";
import { cancelSubagents, listSubagents, spawnSubagent as spawnSubagentImpl } from "../subagents/subagent-lifecycle.ts";
import { runTaskGraph as runTaskGraphImpl } from "../subagents/task-graph.ts";
import { MemoryConversationStore } from "../store/memory-conversation-store.ts";
import { addUsage } from "../store/submission-admission.ts";
import type { ConversationReadStore, ConversationStore, SubmissionStateStore } from "../store/conversation-store.ts";
import { LiveStreamHub } from "../stream/index.ts";
import { conversationRun } from "../turns/turn-admission.ts";
import { writeConversation } from "./conversation-ownership.ts";
import { isBuiltinWorkflow, prepareWorkflowRegistration } from "./workflow-registration.ts";
import { notifySettledSubmissions } from "./submission-notifications.ts";
import { AGENT_TELEMETRY_SCHEMA } from "../telemetry.ts";
import type { AgentChange, RuntimeSettings } from "../agents/agent-options.ts";
import type { ConversationId, EntryId, SubmissionId } from "../conversations/record-ids.ts";
import type {
	Cursor,
	SettledSubmissionRecord,
	SubmissionDraft,
	SubmissionRecord,
	UsageState,
} from "../conversations/conversation-records.ts";
import { isReloadableRegistry, installAgentExtensions } from "./agent-extensions.ts";
import type { RegistryReader, Extension } from "../extensions/agent-extension.ts";
import type { ToolRegistration } from "../tools/tool-execution.ts";

import {
	CONTEXT_COMPACTION_ID,
	type AgentLoopOutput,
	type ContextCompactionInput,
	type ContextCompactionOutput,
} from "../workflows/index.ts";

/** Client identity used for requests when the host supplies none. */
export const DEFAULT_RUNTIME_IDENTITY: ClientIdentity = { attribution: TOME_ATTRIBUTION };

function makeModelsGetter(models: RuntimeOptions["models"], identity?: ClientIdentity): () => Models {
	const resolved = mergeClientIdentity(DEFAULT_RUNTIME_IDENTITY, identity) ?? DEFAULT_RUNTIME_IDENTITY;
	if (typeof models === "function") return () => withClientIdentity(models(), resolved);
	const wrapped = withClientIdentity(models, resolved);
	return () => wrapped;
}

function isSettledSubmission(record: SubmissionRecord): record is SettledSubmissionRecord {
	return (record.status === "done" || record.status === "unanswered") && record.settlement !== undefined;
}

/** Create an agent runtime. Without a supplied store or engine, conversations and work live in memory. */
export function createRuntime<T extends ToolRegistration = ToolRegistration>(
	options: CreateRuntimeOptions<NoInfer<T>>,
): AgentRuntime<T> {
	if (options.registry && options.extensions?.length)
		throw new TypeError(
			"Supply a registry or a list of extensions. Use createRegistry(extensions) to initialize both.",
		);
	const store: ConversationStore = options.store ?? new MemoryConversationStore();
	const ownsStore = options.ownsStore ?? options.store === undefined;
	const engine: DurableEngine =
		options.engine ??
		new InProcessEngine({
			...(options.now ? { now: options.now } : {}),
			...(store instanceof MemoryConversationStore ? { terminalParticipants: [documentLifecycle(store)] } : {}),
		});
	const ownsEngine = options.ownsEngine ?? options.engine === undefined;
	const registry: RegistryReader<T> = options.registry ?? createRegistry<T>(options.extensions ?? []);
	const observations = new Set<NativeWatchHandle<unknown>>();
	const trackObservation = async <V>(pending: Promise<NativeWatchHandle<V>>): Promise<NativeWatchHandle<V>> => {
		const watch = await pending;
		if (closed) {
			await watch.stop();
			throw new RuntimeClosedError();
		}
		observations.add(watch);
		void watch.closed.then(() => observations.delete(watch));
		return watch;
	};
	const report: NonNullable<typeof options.onReport> = (error, info, context) =>
		notifyObserver(() => options.onReport?.(error, info, context));
	const stream =
		options.stream ?? new LiveStreamHub({ onError: (error) => report(error, { kind: "listener_error" }) });
	const now = options.now ?? Date.now;
	const telemetry = options.telemetry ?? NOOP_TELEMETRY_CONTEXT;
	const settingsGetter = (): RuntimeSettings | undefined =>
		typeof options.settings === "function" ? options.settings() : options.settings;
	const modelsGetter = makeModelsGetter(options.models, options.identity);

	const {
		host,
		activities,
		close: closeActivities,
	} = createAgentActivities({
		store,
		engine,
		...(engine.buffersSignals === true
			? {
					wakeGate: async (runId: string, key: string) => {
						await engine.sendSignal({ runId, signal: GATE_RECHECK_SIGNAL, key, payload: null });
					},
				}
			: {}),
		stream,
		models: modelsGetter,
		registry,
		...(options.env ? { env: options.env } : {}),
		settings: settingsGetter,
		now,
		report,
		telemetry,
	});

	const prepareJobs = (extensions: readonly Extension<T>[]) =>
		prepareWorkflowRegistration([...extensions, options], activities, engine.supervisedChildren === true);
	const registerJobs = () => {
		const { definitions, workflows, activities } = prepareJobs(registry.snapshot().installed());
		engine.register({ workflows, activities });
		return definitions;
	};
	if (options.agents) installAgentExtensions(registry, options.agents, prepareJobs);
	let registeredWorkflowDefs = registerJobs();

	let closed = false;
	let closing: Promise<void> | undefined;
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
		if (owner === undefined) return engine.startRun(run);
		if (!engine.startRunForOwner) throw new Error("This engine cannot run work in a task-owned conversation");
		return engine.startRunForOwner(owner, run);
	};
	const startConversationRun = (id: ConversationId, runId: string): Promise<void> => {
		const existing = startingRuns.get(runId);
		if (existing && !existing.placeholder) return existing.promise;
		const start = startInConversation(id, conversationRun(id, runId, options.trace))
			.then(async () => {
				try {
					await store.acknowledgeRunDispatch?.(id, runId);
				} catch (error) {
					report(error, { kind: "run_error", runId, conversationId: id }, BACKGROUND_CONTEXT);
				}
			})
			.finally(() => {
				if (startingRuns.get(runId)?.promise === start) startingRuns.delete(runId);
				existing?.release?.();
			});
		startingRuns.set(runId, { promise: start, placeholder: false });
		return start;
	};
	type Waiter<V> = { resolve: (value: V) => void; reject: (error: unknown) => void };
	const submissionWaiters = new Map<SubmissionId, Set<Waiter<SettledSubmissionRecord>>>();
	const idleWaiters = new Map<ConversationId, Set<Waiter<void>>>();

	const publishSettledResult = async (
		id: ConversationId,
		settledRes: Awaited<ReturnType<ConversationStore["settleRun"]>>,
		context: Context,
	): Promise<void> => {
		if (settledRes.appendedEntries && settledRes.appendedEntries.length > 0) {
			if (settledRes.appendedEntries.some((entry) => entry.head !== undefined)) {
				host.contextCache.delete(id);
			}
			stream.publish({ type: "entry_appended", conversationId: id, entries: settledRes.appendedEntries });
		}
		for (const sub of settledRes.settled) {
			stream.publish({ type: "submission_settled", conversationId: id, submission: sub });
		}
		if (settledRes.nextRun?.entry) {
			const nextEntries = settledRes.nextRun.entries ?? [settledRes.nextRun.entry];
			if (nextEntries.some((entry) => entry.head !== undefined)) {
				host.contextCache.delete(id);
			}
			stream.publish({
				type: "entry_appended",
				conversationId: id,
				entries: nextEntries,
			});
		}
		await notifySettledSubmissions(host, settledRes.settled, context);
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
		if (closed) return;
		const active = await store.getActiveRun(id, context);
		if (closed || !active || startingRuns.has(active.runId)) return;
		const runState = await engine.getRun(active.runId);
		if (closed) return;
		if (runState === undefined && typeof active.pendingDispatch === "object") {
			const parent = await engine.getRun(active.pendingDispatch.parentRunId);
			if (parent?.status === "running") return "awaiting_parent";
		}
		if (active.pendingDispatch && recoverableDispatch) {
			if (runState === undefined) {
				if (closed) return;
				await startConversationRun(id, active.runId);
				return;
			}
			await store.acknowledgeRunDispatch?.(id, active.runId, context);
		}
		if (runState?.status === "running") return;
		if (runState === undefined && orphanGraceMs > 0 && now() - active.startedAt < orphanGraceMs) return;

		const currentActive = await store.getActiveRun(id, context);
		if (closed || currentActive?.runId !== active.runId) return;

		let reason: "aborted" | "failed" | "interrupted" = "interrupted";
		let errorMsg = "Previous run is no longer active on the engine";
		if (runState?.status === "cancelled") {
			reason = "aborted";
			errorMsg = runState.reason ?? "Run cancelled";
		} else if (runState?.status === "failed") {
			reason = "failed";
			errorMsg = runState.error.message;
		}
		const afterFailedRun = await failurePolicy(id, context);
		if (closed) return;
		const stillActive = await store.getActiveRun(id, context);
		if (closed || stillActive?.runId !== active.runId) return;
		const settledRes = await store.settleRun(
			id,
			{
				runId: active.runId,
				settlement: {
					status: "unanswered",
					reason,
					...(reason === "aborted" ? {} : { error: errorMsg }),
				},
				afterFailedRun: reason === "aborted" ? "withdraw" : afterFailedRun,
				now: now(),
			},
			context,
		);
		const releaseNextReservation = settledRes.nextRun ? reserveStartingRun(settledRes.nextRun.runId) : undefined;
		try {
			await publishSettledResult(id, settledRes, context);
			stream.publish({
				type: "run_end",
				conversationId: id,
				runId: active.runId,
				summary: {
					runId: active.runId,
					status: "unanswered",
					...(active.firstEntryId === undefined ? {} : { firstEntryId: active.firstEntryId }),
					reason,
					...(reason === "aborted" ? {} : { error: errorMsg }),
					turns: active.turn,
				},
			});
			if (settledRes.nextRun && !closed) {
				await startConversationRun(id, settledRes.nextRun.runId);
			}
		} finally {
			releaseNextReservation?.();
		}
		return undefined;
	};

	const liveProjection = new ConversationLiveProjection();
	const viewSources = new Set<ConversationViewSource>();
	const unsubStream = stream.subscribeAll((event) => {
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
					if (!closed) report(error, { kind: "listener_error" });
				});
		}
	});

	const ensureOpen = () => {
		if (closed) throw new RuntimeClosedError();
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
				if (closed) return waiter.reject(new RuntimeClosedError());
				try {
					await poll(waiter.resolve);
				} catch (error) {
					if (!closed && group.has(waiter))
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
				if (!closed) report(error, { kind: "host_error", callback: "reconcileOrphanedRun" }, context);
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
		draft: SubmissionDraft,
		context: Context,
		update?: (store: SubmissionStateStore) => Promise<void>,
	): Promise<SubmissionHandle> => {
		ensureOpen();
		if (update && !store.admitSubmissionWithState)
			throw new Error("Conversation store does not support atomic submission state updates");
		await reconcileOrphanedRun(id, context);
		const starter = createTypedSpanStarter(telemetry, [AGENT_TELEMETRY_SCHEMA]);
		return starter("tome.agent.submit", { "conversation.id": id, "submission.type": draft.type }, async (span) => {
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
				const admit = (target: ConversationStore) =>
					update && target.admitSubmissionWithState
						? target.admitSubmissionWithState(id, draft, admissionOptions, update, context)
						: target.admitSubmission(id, draft, admissionOptions, context);
				const owner = store.listOwnedConversations
					? (await store.getConversation(id, context))?.ownerRunId
					: undefined;
				if (owner !== undefined && !engine.startRunForOwner)
					throw new Error("This engine cannot run work in a task-owned conversation");
				let dispatched = false;
				const stage = engine.startRunForOwnerInTransaction?.bind(engine);
				const admitted =
					owner !== undefined && stage && store.transaction
						? await store.transaction(async (tx) => {
								const result = await admit(tx.store);
								if (result.action === "start_run") {
									dispatched = await stage(tx.scope, owner, conversationRun(id, result.runId, options.trace));
									if (dispatched) await tx.store.acknowledgeRunDispatch?.(id, result.runId);
								}
								return result;
							})
						: await admit(store);
				span.setAttributes({ "submission.id": admitted.submission.id, result: admitted.action });
				if (admitted.entry && !admitted.duplicate) {
					if (admitted.entry.head !== undefined) {
						host.contextCache.delete(id);
					}
					stream.publish({ type: "entry_appended", conversationId: id, entries: [admitted.entry] });
				}
				if (admitted.action === "start_run") {
					const releaseAdmitted = reserveStartingRun(admitted.runId);
					if (!admitted.duplicate) {
						if (admitted.drainedEntries && admitted.drainedEntries.length > 0) {
							if (admitted.drainedEntries.some((entry) => entry.head !== undefined)) {
								host.contextCache.delete(id);
							}
							stream.publish({
								type: "entry_appended",
								conversationId: id,
								entries: admitted.drainedEntries,
							});
						}
						if (admitted.drainedSettled) {
							for (const sub of admitted.drainedSettled) {
								stream.publish({ type: "submission_settled", conversationId: id, submission: sub });
							}
						}
					}
					try {
						if (!dispatched) await startConversationRun(id, admitted.runId);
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
									error: error instanceof Error ? error.message : String(error),
								},
								afterFailedRun,
								now: now(),
							},
							cleanupContext,
						);
						const releaseNext = settledRes.nextRun ? reserveStartingRun(settledRes.nextRun.runId) : undefined;
						try {
							await publishSettledResult(id, settledRes, cleanupContext);
							const nextRun = settledRes.nextRun;
							if (nextRun && !closed) {
								await startConversationRun(id, nextRun.runId).catch((err) => {
									if (!closed) {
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
					if (!admitted.duplicate) {
						stream.publish({
							type: "submission_settled",
							conversationId: id,
							submission: admitted.submission,
						});
					}
					await notifySettledSubmissions(host, [admitted.submission], context);
				}
				return makeHandle(admitted.submission.id, admitted.submission.runId);
			} finally {
				releaseReserved?.();
			}
		});
	};

	const viewObservation = store.observationSource?.(async () => null);
	const viewPosition = viewObservation?.position?.bind(viewObservation);
	const viewSource = (id: ConversationId): ConversationViewSource => {
		const source = new ConversationViewSource(
			makeConversation(id),
			() => liveProjection.current(id),
			async (opts, context) => {
				const read = async (bound: ConversationReadStore) => {
					const snapshot = await readConversationSnapshot(bound, id, opts, context);
					const state: Record<string, JsonValue> = Object.create(null);
					for (const namespace of opts.namespaces ?? []) {
						const value = await bound.getState<JsonValue>(id, namespace, undefined, context);
						if (value !== undefined) state[namespace] = value;
					}
					const persistedProgress =
						snapshot.activeRun && bound.listProgress
							? await bound.listProgress(id, { runId: snapshot.activeRun.runId }, context)
							: undefined;
					return {
						...snapshot,
						state,
						...(persistedProgress === undefined ? {} : { persistedProgress }),
					};
				};
				return store.readTransaction ? store.readTransaction(read) : read(store);
			},
			store.subscribeCommits?.bind(store),
			() => viewSources.delete(source),
			viewPosition,
			(error) => report(error, { kind: "listener_error" }),
		);
		viewSources.add(source);
		return source;
	};
	const makeConversation = (id: ConversationId): Conversation<T> => {
		const conv: Conversation<T> = {
			id,
			agent: (context = BACKGROUND_CONTEXT) => host.resolveAgent(id, context),
			async configure(change, context = BACKGROUND_CONTEXT) {
				ensureOpen();
				await configureAgent(store, id, change, undefined, context);
			},
			submit: (draft, context = BACKGROUND_CONTEXT) => submit(id, draft, context),
			submitWithState: (draft, update, context = BACKGROUND_CONTEXT) => submit(id, draft, context, update),
			async prompt(content, promptOpts) {
				const ctx = promptOpts?.context ?? BACKGROUND_CONTEXT;
				const handle = await this.submit(
					{
						type: "input",
						content,
						...(promptOpts?.requestId === undefined ? {} : { requestId: promptOpts.requestId }),
					},
					ctx,
				);
				const submission = await handle.wait(ctx);
				const view = await this.context(undefined, ctx);
				let answer: AssistantMessage | undefined;
				let answerEntryId: EntryId | undefined;
				if (submission.settlement.status === "done" && submission.settlement.answerEntryId !== undefined) {
					answerEntryId = submission.settlement.answerEntryId;
					const entry = await store.getEntry(id, answerEntryId, ctx);
					answer = entry?.model?.find((m): m is AssistantMessage => m.role === "assistant");
				}
				return {
					submission,
					...(answer === undefined ? {} : { answer }),
					...(answerEntryId === undefined ? {} : { answerEntryId }),
					messages: view.messages,
				};
			},
			steer(content, opts) {
				return this.submit(
					{
						type: "input",
						content,
						whenBusy: "steer",
						...(opts?.requestId === undefined ? {} : { requestId: opts.requestId }),
					},
					opts?.context,
				);
			},
			followUp(content, opts) {
				return this.submit(
					{
						type: "input",
						content,
						whenBusy: "followUp",
						...(opts?.requestId === undefined ? {} : { requestId: opts.requestId }),
					},
					opts?.context,
				);
			},
			async compact(instructions, context = BACKGROUND_CONTEXT) {
				ensureOpen();
				const runId = `compact:${id}:${randomUUID()}`;
				await startInConversation<ContextCompactionInput>(id, {
					runId,
					workflow: CONTEXT_COMPACTION_ID,
					concurrencyKey: `conversation:${id}:compact`,
					input: {
						conversationId: id,
						reason: "manual",
						blocking: false,
						...(instructions === undefined ? {} : { instructions }),
					},
				});
				return engine.waitForRun<ContextCompactionOutput>(runId, context.abortSignal);
			},
			async reset(handoff, context = BACKGROUND_CONTEXT) {
				const handle = await this.submit(
					{
						type: "write",
						entry: {
							kind: ResetEntry.kind,
							head: "self",
							...(handoff === undefined
								? {}
								: { model: [{ role: "user", content: handoff, timestamp: now() }] }),
						},
					},
					context,
				);
				const settled = await handle.wait(context);
				if (settled.status !== "done") {
					const reason = settled.settlement.status === "unanswered" ? settled.settlement.reason : settled.status;
					throw new Error(`Conversation reset was not applied (${reason})`);
				}
			},
			async fork(atEntryId, forkOpts, context = BACKGROUND_CONTEXT) {
				ensureOpen();
				if (forkOpts?.idempotencyKey !== undefined && !store.supportsIdempotentForks)
					throw new Error("Store does not support idempotent forks");
				const created = await writeConversation(engine, store, forkOpts?.ownerRunId, (store) =>
					store.forkConversation(
						id,
						atEntryId,
						{
							...(forkOpts?.idempotencyKey === undefined ? {} : { idempotencyKey: forkOpts.idempotencyKey }),
							...(forkOpts?.ownerRunId === undefined ? {} : { ownerRunId: forkOpts.ownerRunId }),
							...(forkOpts?.metadata === undefined ? {} : { metadata: forkOpts.metadata }),
							now: now(),
						},
						context,
					),
				);
				if (forkOpts?.agent) {
					await configureAgent(
						store,
						created.id,
						forkOpts.agent,
						forkOpts.idempotencyKey === undefined
							? undefined
							: { idempotencyKey: JSON.stringify(["fork", forkOpts.idempotencyKey]) },
						context,
					);
				}
				return makeConversation(created.id);
			},
			context: (opts, context = BACKGROUND_CONTEXT) =>
				readContext(store, id, { ...opts, cache: host.contextCache }, context),
			entries: (query = {}, limit = 100, cursor, context = BACKGROUND_CONTEXT) =>
				store.scanEntries({ ...query, conversationId: id }, limit, cursor, context),
			async snapshot(snapOpts, context = BACKGROUND_CONTEXT) {
				ensureOpen();
				const read = (bound: ConversationReadStore) => readConversationSnapshot(bound, id, snapOpts, context);
				return store.readTransaction ? store.readTransaction(read) : read(store);
			},
			async liveProgress(context = BACKGROUND_CONTEXT) {
				ensureOpen();
				if (!store.listProgress) return [];
				const active = await store.getActiveRun(id, context);
				return store.listProgress(id, active ? { runId: active.runId } : undefined, context);
			},
			usage: (context = BACKGROUND_CONTEXT) => store.getUsage(id, context),
			getState: (namespace, opts, context = BACKGROUND_CONTEXT) => store.getState(id, namespace, opts, context),
			putState: async (namespace, value, opts, context = BACKGROUND_CONTEXT) => {
				ensureOpen();
				await store.putState(id, namespace, value, opts, context);
				stream.publish({ type: "state_changed", conversationId: id, namespace });
			},
			readState: (state, opts, context = BACKGROUND_CONTEXT) => readDefinedState(store, id, state, opts, context),
			writeState: async (state, value, context = BACKGROUND_CONTEXT) => {
				ensureOpen();
				await writeDefinedState(store, id, state, value, context);
				stream.publish({ type: "state_changed", conversationId: id, namespace: state.namespace });
			},
			updateState: async (state, updater, context = BACKGROUND_CONTEXT) => {
				ensureOpen();
				const value = await updateDefinedState(store, id, state, updater, context);
				stream.publish({ type: "state_changed", conversationId: id, namespace: state.namespace });
				return value;
			},
			async abort(target, context = BACKGROUND_CONTEXT) {
				ensureOpen();
				context.abortSignal?.throwIfAborted();
				const cleanupContext = withoutAbortSignal(context);
				const active = await store.getActiveRun(id, context);
				if (typeof target === "object" && active?.runId !== target.runId) return;
				const reason = typeof target === "object" ? target.reason : target;
				await cancelSubagents(runtimeApi, conv, reason ?? "Parent conversation aborted", cleanupContext);
				if (!active) return;
				const pendingStart = startingRuns.get(active.runId);
				if (pendingStart) {
					await pendingStart.promise.catch(() => {});
				}
				context.abortSignal?.throwIfAborted();
				const cancelStatus = await engine.cancelRun(active.runId, reason);
				if (cancelStatus === "cancelled") {
					const runState = await engine.getRun(active.runId);
					if (runState?.status === "running") {
						try {
							await engine.waitForRun(active.runId, context.abortSignal);
						} catch (error) {
							if (context.abortSignal?.aborted) {
								throw context.abortSignal.reason ?? error;
							}
						}
					}
				}
				context.abortSignal?.throwIfAborted();
				const afterCancel = await store.getActiveRun(id, cleanupContext);
				if (!afterCancel || afterCancel.runId === active.runId)
					await cancelSubagents(runtimeApi, conv, reason ?? "Parent conversation aborted", cleanupContext);
				const stillActive = await store.getActiveRun(id, cleanupContext);
				if (stillActive?.runId === active.runId) {
					const finalState = await engine.getRun(active.runId);
					if (finalState === undefined || finalState.status !== "running") {
						const settledRes = await store.settleRun(
							id,
							{
								runId: active.runId,
								settlement: { status: "unanswered", reason: "aborted" },
								afterFailedRun: "withdraw",
								now: now(),
							},
							cleanupContext,
						);
						const releaseNext = settledRes.nextRun ? reserveStartingRun(settledRes.nextRun.runId) : undefined;
						try {
							await publishSettledResult(id, settledRes, cleanupContext);
							stream.publish({
								type: "run_end",
								conversationId: id,
								runId: active.runId,
								summary: {
									runId: active.runId,
									status: "unanswered",
									...(stillActive.firstEntryId === undefined
										? {}
										: { firstEntryId: stillActive.firstEntryId }),
									reason: "aborted",
									turns: stillActive.turn,
								},
							});
							if (settledRes.nextRun && !closed) {
								await startConversationRun(id, settledRes.nextRun.runId);
							}
						} finally {
							releaseNext?.();
						}
					}
				}
			},
			async waitForIdle(context = BACKGROUND_CONTEXT) {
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
			},
			spawnSubagent: (spec) => spawnSubagentImpl(runtimeApi, { ...spec, parentConversation: conv }),
			subagents: (context = BACKGROUND_CONTEXT) => {
				ensureOpen();
				return listSubagents(runtimeApi, conv, context);
			},
			runTaskGraph: (nodes, graphOpts) =>
				runTaskGraphImpl(runtimeApi, nodes, {
					...(graphOpts ?? {}),
					parentConversation: conv,
				}),
			reloadAgent: (blueprint, reloadOpts, context = BACKGROUND_CONTEXT) =>
				reloadAgentImpl(
					blueprint,
					{
						conversations: [id],
						...(reloadOpts?.preserveFields === undefined ? {} : { preserveFields: reloadOpts.preserveFields }),
					},
					context,
				),
			subscribe: (listener) => stream.subscribe(id, listener),
			watch: (context = BACKGROUND_CONTEXT) => stream.watch(id, context),
			watchView: async (opts, context) => {
				ensureOpen();
				return viewSource(id).watch(opts, context);
			},
			observeView: async (observer, opts, context) => {
				ensureOpen();
				return viewSource(id).observe(observer, opts, context);
			},
		};
		return conv;
	};

	const sendSignalInternal = async <V extends EngineJsonValue = EngineJsonValue>(
		runId: string,
		signal: string | SignalValidator<V>,
		key: string,
		payload: V,
		context: Context = BACKGROUND_CONTEXT,
	): Promise<"delivered" | "duplicate" | "not_found" | "closed"> => {
		ensureOpen();
		const signalName = typeof signal === "string" ? signal : signal.name;
		if (engine.buffersSignals && engine.validatesSignals) {
			return engine.sendSignal({
				runId,
				signal: signalName,
				key,
				payload,
				...(typeof signal === "string" ? {} : { validator: signal }),
			});
		}
		let validatedPayload: EngineJsonValue = payload;
		if (typeof signal !== "string") {
			try {
				validatedPayload = copyJson(signal.parse(payload), { omitUndefinedProperties: true });
			} catch (error) {
				throw new SignalValidationError(error instanceof Error ? error.message : String(error), {
					signal: signalName,
					key,
					runId,
				});
			}
		}
		if (engine.buffersSignals) {
			return engine.sendSignal({ runId, signal: signalName, key, payload: validatedPayload });
		}
		const runState = await engine.getRun(runId);
		if (runState === undefined) return "not_found";
		if (runState.status !== "running") return "closed";
		const saved = await store.saveSignal(runId, signalName, key, validatedPayload as JsonValue, context);
		ensureOpen();
		const delivery = await engine.sendSignal({ runId, signal: signalName, key, payload: validatedPayload });
		if (saved === "duplicate" && delivery !== "delivered") return "duplicate";
		return delivery;
	};

	const assertCustomRunId = (runId: string): string => {
		const trimmed = runId.trim();
		if (!trimmed) {
			throw new Error("Workflow runId must be a non-empty string");
		}
		if (trimmed.startsWith("run:") || trimmed.startsWith("compact:")) {
			throw new Error(`Workflow runId "${trimmed}" uses a reserved conversation prefix`);
		}
		return trimmed;
	};

	const fromAgentImpl = async (
		blueprint: AgentBlueprint<T>,
		convOpts?: ConversationOptions,
		context: Context = BACKGROUND_CONTEXT,
	): Promise<Conversation<T>> => {
		ensureOpen();
		installAgentExtensions(registry, [blueprint]);
		const mergedAgent = applyAgentChange(applyAgentChange({}, blueprint.config), convOpts?.agent ?? {});
		const useIdempotentCreate =
			convOpts?.idempotencyKey !== undefined && store.supportsIdempotentConversationCreation;
		const created = await writeConversation(engine, store, convOpts?.ownerRunId, (store) =>
			store.createConversation(
				{
					...(convOpts?.ownerRunId === undefined ? {} : { ownerRunId: convOpts.ownerRunId }),
					metadata: { agent: blueprint.name, ...(convOpts?.metadata ?? {}) },
					...(useIdempotentCreate ? { idempotencyKey: convOpts.idempotencyKey } : {}),
					now: now(),
					...(useIdempotentCreate
						? {
								initialState: [
									{
										namespace: AGENT_STATE_NS,
										value: copyJson(mergedAgent, { omitUndefinedProperties: true }),
										forkPolicy: "asOf",
									},
								],
							}
						: {}),
				},
				context,
			),
		);
		if (!useIdempotentCreate) {
			await configureAgent(store, created.id, blueprint.config, undefined, context);
			if (convOpts?.agent) {
				await configureAgent(store, created.id, convOpts.agent, undefined, context);
			}
		}
		return makeConversation(created.id);
	};

	const makeWorkflowHandle = <R extends EngineJsonValue = EngineJsonValue>(
		runId: string,
		created: boolean,
	): WorkflowHandle<R> => ({
		runId,
		created,
		status: () => {
			ensureOpen();
			return engine.getRun<R>(runId);
		},
		result: (context = BACKGROUND_CONTEXT) => {
			ensureOpen();
			return engine.waitForRun<R>(runId, context.abortSignal);
		},
		signal: (signal, key, payload, context = BACKGROUND_CONTEXT) =>
			sendSignalInternal(runId, signal, key, payload, context),
		cancel: (reason) => {
			ensureOpen();
			return engine.cancelRun(runId, reason);
		},
	});

	const dispatchRecovery = new AbortController();
	const recoverPendingDispatches = async () => {
		if (!recoverableDispatch || !store.listPendingRunDispatches) return;
		const listPending = store.listPendingRunDispatches.bind(store);
		const retry = async <T>(operation: () => Promise<T>, info: ReportInfo) => {
			try {
				return await operation();
			} catch (error) {
				if (closed) return;
				report(error, info);
				await delay(pollIntervalMs, undefined, { signal: dispatchRecovery.signal, ref: false });
				if (!closed) return operation();
			}
			return undefined;
		};
		let pending = await retry(listPending, {
			kind: "host_error",
			callback: "recoverPendingDispatches",
		});
		while (pending?.length && !closed) {
			const waiting = [];
			for (const item of pending) {
				if (closed) return;
				const { conversationId, runId } = item;
				try {
					const state = await retry(
						async () => {
							const active = await store.getActiveRun(conversationId);
							if (active?.runId !== runId || !active.pendingDispatch || closed) return;
							return reconcileOrphanedRun(conversationId, BACKGROUND_CONTEXT);
						},
						{ kind: "run_error", conversationId, runId },
					);
					if (state === "awaiting_parent") waiting.push(item);
				} catch (error) {
					if (!closed) report(error, { kind: "run_error", conversationId, runId });
				}
			}
			pending = waiting;
			if (waiting.length > 0 && !closed) {
				await delay(pollIntervalMs, undefined, { signal: dispatchRecovery.signal, ref: false });
			}
		}
	};
	const startupDispatch = recoverPendingDispatches().catch((error) => {
		if (!closed) report(error, { kind: "host_error", callback: "recoverPendingDispatches" });
	});

	const recheckPendingGates = async () => {
		if (engine.buffersSignals !== true) return;
		let cursor: Cursor | undefined;
		do {
			const page = await store.listConversations(256, cursor);
			for (const conversation of page.items) {
				if (closed) return;
				const active = await store.getActiveRun(conversation.id);
				if (!active) continue;
				const pending = await store.getState<PendingGate[]>(conversation.id, PENDING_GATES_STATE);
				for (const gate of pending ?? []) {
					if (closed) return;
					if (gate.runId === active.runId || (await engine.getRun(gate.runId))?.status === "running") {
						await host.wakeGate?.(gate.runId, gate.key);
					}
				}
			}
			cursor = page.next;
		} while (cursor !== undefined);
	};
	let gateRechecks = Promise.resolve();
	const requestGateRechecks = () => {
		gateRechecks = gateRechecks.then(recheckPendingGates).catch((error) => {
			if (!closed) report(error, { kind: "host_error", callback: "recheckPendingGates" });
		});
	};
	const unsubRegistry = registry.subscribe(() => {
		try {
			if (!closed) registeredWorkflowDefs = registerJobs();
		} catch (error) {
			if (!closed) report(error, { kind: "host_error", callback: "syncRegisteredJobs" });
		}
		requestGateRechecks();
	});
	const unsubscribeValidation = registry.beforeChange?.((next) => {
		prepareJobs(next.installed());
	});
	requestGateRechecks();

	const reloadAgentImpl = async (
		blueprint: AgentBlueprint<T>,
		reloadOpts?: ReloadAgentOptions,
		context: Context = BACKGROUND_CONTEXT,
	): Promise<ReloadAgentResult> => {
		ensureOpen();
		context.abortSignal?.throwIfAborted();
		const reloadable = [...blueprint.extensions];
		if (reloadable.length > 0) {
			if (!isReloadableRegistry(registry)) {
				throw new Error(`Cannot hot-reload agent "${blueprint.name}" because the registry is read-only`);
			}
			registry.reload(reloadable);
		}

		const targetIds: ConversationId[] = [];
		if (reloadOpts?.conversations === "matching") {
			let cursor: Cursor | undefined;
			do {
				context.abortSignal?.throwIfAborted();
				const page = await store.listConversations(256, cursor, context);
				for (const rec of page.items) {
					if (rec.metadata?.agent === blueprint.name) targetIds.push(rec.id);
				}
				cursor = page.next;
			} while (cursor !== undefined);
		} else if (Array.isArray(reloadOpts?.conversations)) {
			targetIds.push(...reloadOpts.conversations);
		}

		const preserve = new Set(reloadOpts?.preserveFields ?? []);
		const updatedIds: ConversationId[] = [];
		for (const convId of targetIds) {
			context.abortSignal?.throwIfAborted();
			const existing = await store.getConversation(convId, context);
			if (!existing) continue;
			const prev = (await store.getState<AgentChange>(convId, AGENT_STATE_NS, undefined, context)) ?? {};
			const nextChange: Record<string, unknown> = {
				model: null,
				thinkingLevel: null,
				instructions: null,
				cwd: null,
				maxTurns: null,
				toolExecution: null,
				steeringMode: null,
				followUpMode: null,
				afterFailedRun: null,
				compaction: null,
				activeTools: null,
				addedTools: null,
				allowedExtensions: null,
				disabledExtensions: null,
				...blueprint.config,
			};
			for (const field of preserve) {
				if (prev[field] !== undefined) nextChange[field] = prev[field];
				else delete nextChange[field];
			}
			await configureAgent(store, convId, nextChange, undefined, context);
			updatedIds.push(convId);
		}

		return {
			extensionsReloaded: reloadable.map((ext) => ext.name),
			conversationsUpdated: updatedIds,
			registryVersion: registry.version?.() ?? 0,
		};
	};

	const runtimeApi: AgentRuntime<T> = {
		store,
		engine,
		stream,
		registry,
		watchDocument(identity, opts, context) {
			ensureOpen();
			return trackObservation(watchDocument(store, identity, opts, context));
		},
		watchDocuments(query, opts, context) {
			ensureOpen();
			return trackObservation(watchDocuments(store, query, opts, context));
		},
		watchTaskTree(rootRunId, opts, context) {
			ensureOpen();
			return trackObservation(watchTaskTree(engine, rootRunId, opts, context));
		},
		async createConversation(convOpts, context = BACKGROUND_CONTEXT) {
			ensureOpen();
			if (convOpts?.idempotencyKey !== undefined && !store.supportsIdempotentConversationCreation) {
				throw new Error("Store does not support idempotent conversation creation");
			}
			const initialAgent = convOpts?.agent === undefined ? undefined : applyAgentChange({}, convOpts.agent);
			const created = await writeConversation(engine, store, convOpts?.ownerRunId, (store) =>
				store.createConversation(
					{
						...(convOpts?.metadata === undefined ? {} : { metadata: convOpts.metadata }),
						...(convOpts?.ownerRunId === undefined ? {} : { ownerRunId: convOpts.ownerRunId }),
						...(convOpts?.idempotencyKey === undefined ? {} : { idempotencyKey: convOpts.idempotencyKey }),
						now: now(),
						...(initialAgent === undefined || !store.supportsIdempotentConversationCreation
							? {}
							: {
									initialState: [
										{
											namespace: AGENT_STATE_NS,
											value: copyJson(initialAgent, { omitUndefinedProperties: true }),
											forkPolicy: "asOf",
										},
									],
								}),
					},
					context,
				),
			);
			if (convOpts?.agent && !store.supportsIdempotentConversationCreation) {
				await configureAgent(store, created.id, convOpts.agent, undefined, context);
			}
			return makeConversation(created.id);
		},
		async openConversation(id, context = BACKGROUND_CONTEXT) {
			ensureOpen();
			const found = await store.getConversation(id, context);
			return found ? makeConversation(id) : undefined;
		},
		fromAgent: fromAgentImpl,
		async run(blueprint, input, runOpts) {
			const ctx = runOpts?.context ?? BACKGROUND_CONTEXT;
			const conversation = await fromAgentImpl(blueprint, runOpts?.agent ? { agent: runOpts.agent } : {}, ctx);
			const result = await conversation.prompt(input, { context: ctx });
			return { ...result, conversation };
		},
		reloadAgent: reloadAgentImpl,
		spawnSubagent: (spec) => spawnSubagentImpl(runtimeApi, spec),
		runTaskGraph: (nodes, graphOpts) => runTaskGraphImpl(runtimeApi, nodes, graphOpts),
		async listOwnedConversations(ownerRunId, limit, cursor, context = BACKGROUND_CONTEXT) {
			if (!store.listOwnedConversations) throw new Error("Store does not support task-owned conversations");
			return store.listOwnedConversations(ownerRunId, limit, cursor, context);
		},
		listConversations: (limit, cursor, context = BACKGROUND_CONTEXT) =>
			store.listConversations(limit, cursor, context),
		async submission(id, context = BACKGROUND_CONTEXT) {
			const rec = await store.getSubmission(id, context);
			return rec ? makeHandle(rec.id, rec.runId) : undefined;
		},
		async usage(context = BACKGROUND_CONTEXT): Promise<UsageState> {
			const models: Record<string, UsageState["models"][string]> = {};
			const tools: Record<string, UsageState["tools"][string]> = {};
			let cursor: Cursor | undefined;
			do {
				context.abortSignal?.throwIfAborted();
				const page = await store.listConversations(256, cursor, context);
				for (const conv of page.items) {
					context.abortSignal?.throwIfAborted();
					const single = await store.getUsage(conv.id, context);
					for (const [k, v] of Object.entries(single.models)) {
						Object.defineProperty(models, k, {
							value: addUsage(Object.hasOwn(models, k) ? models[k] : undefined, v),
							enumerable: true,
							configurable: true,
							writable: true,
						});
					}
					for (const [k, v] of Object.entries(single.tools)) {
						Object.defineProperty(tools, k, {
							value: addUsage(Object.hasOwn(tools, k) ? tools[k] : undefined, v),
							enumerable: true,
							configurable: true,
							writable: true,
						});
					}
				}
				cursor = page.next;
			} while (cursor !== undefined);
			return { models, tools };
		},
		async startWorkflow<
			I extends EngineJsonValue = EngineJsonValue,
			R extends EngineJsonValue = EngineJsonValue,
			A extends ActivityMap = ActivityMap,
		>(
			workflow: WorkflowDefinition<I, R, A> | string,
			input: I,
			wfOpts?: StartWorkflowOptions,
		): Promise<WorkflowHandle<R>> {
			ensureOpen();
			const workflowName = (typeof workflow === "string" ? workflow : workflow.name).trim();
			if (!workflowName) {
				throw new Error("Workflow name must be a non-empty string");
			}
			if (isBuiltinWorkflow(workflowName)) {
				throw new Error(`Built-in workflow "${workflowName}" is managed by Conversation methods`);
			}
			const versions = registeredWorkflowDefs.get(workflowName);
			if (!versions) {
				throw new Error(`Unknown workflow "${workflowName}". Register it via createRuntime({ workflows: [...] }).`);
			}
			if (wfOpts?.concurrencyKey?.startsWith("conversation:")) {
				throw new Error(`Workflow concurrencyKey "${wfOpts.concurrencyKey}" uses a reserved conversation prefix`);
			}
			if (typeof workflow !== "string") {
				if (wfOpts?.version !== undefined) {
					throw new Error(
						`Cannot override version (${wfOpts.version}) when starting typed workflow "${workflowName}" v${workflow.version ?? 1}. Pass the target WorkflowDefinition or the workflow name string.`,
					);
				}
				const registered = versions.get(workflow.version ?? 1);
				if (registered !== workflow) {
					throw new Error(
						`Workflow definition "${workflowName}" v${workflow.version ?? 1} is not the registered definition instance for this runtime. Pass the exact registered WorkflowDefinition or start by workflow name string.`,
					);
				}
			}
			const selected = typeof workflow === "string" ? selectWorkflowVersion(versions, wfOpts?.version) : workflow;
			if (!selected) throw new Error(`Unknown workflow "${workflowName}" version ${wfOpts?.version}`);
			const runId =
				wfOpts?.runId === undefined ? `wf:${workflowName}:${randomUUID()}` : assertCustomRunId(wfOpts.runId);
			const res = await engine.startRun<I>({
				runId,
				workflow: workflowName,
				version: selected.version ?? 1,
				input,
				...(wfOpts?.concurrencyKey === undefined ? {} : { concurrencyKey: wfOpts.concurrencyKey }),
				...((wfOpts?.trace ?? options.trace) === undefined ? {} : { trace: wfOpts?.trace ?? options.trace }),
			});
			return makeWorkflowHandle<R>(res.runId, res.created);
		},
		workflow<R extends EngineJsonValue = EngineJsonValue>(runId: string): WorkflowHandle<R> {
			ensureOpen();
			return makeWorkflowHandle<R>(assertCustomRunId(runId), false);
		},
		sendSignal: sendSignalInternal,
		async createSchedule<I extends EngineJsonValue = EngineJsonValue>(
			scheduleOpts: CreateScheduleOptions<I>,
		): Promise<ScheduleRecord> {
			ensureOpen();
			if (!engine.createSchedule) throw new Error("Engine does not support durable schedules");
			return engine.createSchedule(scheduleOpts);
		},
		async getSchedule(scheduleId: string): Promise<ScheduleRecord | undefined> {
			ensureOpen();
			if (!engine.getSchedule) throw new Error("Engine does not support durable schedules");
			return engine.getSchedule(scheduleId);
		},
		async listSchedules(listOpts?: ListSchedulesOptions): Promise<readonly ScheduleRecord[]> {
			ensureOpen();
			if (!engine.listSchedules) throw new Error("Engine does not support durable schedules");
			return engine.listSchedules(listOpts);
		},
		async updateSchedule<I extends EngineJsonValue = EngineJsonValue>(
			scheduleId: string,
			patch: UpdateScheduleOptions<I>,
		): Promise<ScheduleRecord | undefined> {
			ensureOpen();
			if (!engine.updateSchedule) throw new Error("Engine does not support durable schedules");
			return engine.updateSchedule(scheduleId, patch);
		},
		async pauseSchedule(scheduleId: string): Promise<boolean> {
			ensureOpen();
			if (!engine.pauseSchedule) throw new Error("Engine does not support durable schedules");
			return engine.pauseSchedule(scheduleId);
		},
		async resumeSchedule(scheduleId: string): Promise<boolean> {
			ensureOpen();
			if (!engine.resumeSchedule) throw new Error("Engine does not support durable schedules");
			return engine.resumeSchedule(scheduleId);
		},
		async deleteSchedule(scheduleId: string): Promise<boolean> {
			ensureOpen();
			if (!engine.deleteSchedule) throw new Error("Engine does not support durable schedules");
			return engine.deleteSchedule(scheduleId);
		},
		async triggerSchedule(scheduleId: string): Promise<ScheduleTriggerResult> {
			ensureOpen();
			if (!engine.triggerSchedule) throw new Error("Engine does not support durable schedules");
			return engine.triggerSchedule(scheduleId);
		},
		subscribe: (listener) => stream.subscribeAll(listener),
		close(context = BACKGROUND_CONTEXT) {
			if (closing !== undefined) return closing;
			closed = true;
			dispatchRecovery.abort();
			closing = (async () => {
				const errors: unknown[] = [];
				const cleanup = async (dispose: () => unknown) => {
					try {
						await dispose();
					} catch (error) {
						errors.push(error);
					}
				};
				for (const watch of [...observations]) {
					await cleanup(() => watch.stop());
				}
				await cleanup(unsubStream);
				for (const source of [...viewSources]) {
					await cleanup(() => source.close());
				}
				viewSources.clear();
				liveProjection.clear();
				await cleanup(unsubRegistry);
				if (unsubscribeValidation) await cleanup(unsubscribeValidation);
				await cleanup(() => gateRechecks);
				const closedError = new RuntimeClosedError();
				for (const set of [...submissionWaiters.values()]) {
					for (const waiter of [...set]) waiter.reject(closedError);
				}
				submissionWaiters.clear();
				for (const set of [...idleWaiters.values()]) {
					for (const waiter of [...set]) waiter.reject(closedError);
				}
				idleWaiters.clear();
				await cleanup(() => startupDispatch);
				if (ownsEngine) await cleanup(() => engine.close());
				await cleanup(closeActivities);
				await cleanup(() => stream.close());
				if (ownsStore) await cleanup(() => store.close(context));
				if (errors.length === 1) throw errors[0];
				if (errors.length > 1) throw new AggregateError(errors, "Runtime shutdown failed");
			})();
			return closing;
		},
	};
	return runtimeApi;
}

/** Open a saved conversation or throw ConversationNotFound if its ID is absent. */
export async function requireConversation<T extends ToolRegistration>(
	runtime: AgentRuntime<T>,
	id: ConversationId,
	context?: Context,
): Promise<Conversation<T>> {
	const found = await runtime.openConversation(id, context);
	if (!found) throw new ConversationNotFound(id);
	return found;
}
