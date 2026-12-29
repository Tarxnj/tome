import { saveStreamProgress } from "../store/stream-checkpoints.ts";
import { publishSettlement, settleConversationTurn, tryContinuation } from "./turn-admission.ts";
import type { AssistantMessage, Message, SimpleStreamOptions, ToolCall } from "@tome/ai";
import { getCurrentTools } from "@tome/ai/utils/transcript";
import { withoutAbortSignal, type Context } from "@tome/kit/context";
import { cloneJson } from "@tome/kit/json";
import { Progress, utf8ByteLength } from "@tome/kit/output";
import type { ExecutionEnv } from "@tome/environments";
import { readContext } from "../agents/model-context.ts";
import { directTools, planSystemEntries, renderSections, replaySections } from "../agents/prompt-builder.ts";
import { describePrompt } from "../agents/prompt-inspection.ts";
import { compactionPolicy, sectionExtension } from "../agents/resolve-agent.ts";
import { AssistantEntry, SystemEntry, ToolResultEntry, UserEntry } from "../conversations/entries.ts";
import { readDefinedState } from "../conversations/state.ts";
import { isEngineInterruption } from "../execution/interruption.ts";
import { createWorkflowHookApi } from "../runtime/hook-workflow.ts";
import { notifySettledSubmissions } from "../runtime/submission-notifications.ts";
import {
	entryId as parseEntryId,
	conversationId as parseConversationId,
	type ConversationId,
	type EntryId,
} from "../conversations/record-ids.ts";
import type {
	ActiveRunRecord,
	Cursor,
	SettledSubmissionRecord,
	UserInput,
} from "../conversations/conversation-records.ts";
import type { ResolvedAgent } from "../extensions/agent-extension.ts";
import type { RunSummary } from "../extensions/hooks.ts";
import type { AgentActivityMap, CallModelResult, PrepareTurnResult } from "../execution/workflow-steps.ts";
import { contextCutoff, estimateContext, selectCut } from "../compaction/compaction-activities.ts";
import {
	childCancellationTarget,
	ownedSubagents,
	pendingSubagentRuns,
	type SubagentRecord,
} from "../subagents/subagent-lifecycle.ts";
import { clearCommittedProgress, runEachHook, type ActivityHost } from "../runtime/activity-host.ts";
import { toolProgressKeyForStep, clearPendingGates } from "../tools/tool-preparation.ts";
import { buildInterruptedToolResult, commitToolResultEntry, runtimeToolError } from "../tools/tool-results.ts";
import { commitModelResponse, readDeferredHandle } from "./model-response.ts";

function needsAnswer(messages: readonly Message[]) {
	const last = messages.findLast((message) => message.role !== "system");
	return last?.role === "user" || last?.role === "toolResult";
}

function isPartialText(part: AssistantMessage["content"][number]): boolean {
	return (part.type === "text" && part.text.length > 0) || (part.type === "thinking" && part.thinking.length > 0);
}

function sanitizeInterruptedAssistantMessage(
	message: AssistantMessage,
	errorMessage: string,
	timestamp: number,
): AssistantMessage {
	const content = message.content.filter(isPartialText);
	const { deferred: _deferred, ...rest } = message;
	return {
		...rest,
		content,
		stopReason: "aborted",
		errorMessage,
		timestamp,
	};
}

function modelProgressKey(stepKey: string): string {
	return `model:${stepKey}`;
}

export function createTurnActivities(
	host: ActivityHost,
): Pick<
	AgentActivityMap,
	| "turn.prepare"
	| "turn.callModel"
	| "turn.pollDeferred"
	| "turn.cancelDeferred"
	| "turn.onYield"
	| "turn.drainBoundary"
	| "turn.settleRun"
	| "turn.afterRun"
	| "turn.finishRun"
	| "turn.abortCleanup"
	| "signal.checkBuffered"
> {
	function resolveFirstEntryId(
		activeRun: ActiveRunRecord | undefined,
		runId: string,
		settled: readonly SettledSubmissionRecord[],
	): EntryId | undefined {
		if (activeRun?.runId === runId && activeRun.firstEntryId !== undefined) return activeRun.firstEntryId;
		return settled.find((sub) => sub.runId === runId && sub.entryId !== undefined)?.entryId;
	}

	function summary(
		input: Parameters<AgentActivityMap["turn.settleRun"]>[0],
		runId: string,
		firstEntryId?: EntryId,
	): RunSummary {
		return {
			runId,
			status: input.status,
			...(firstEntryId === undefined ? {} : { firstEntryId }),
			...(input.answerEntryId === undefined ? {} : { answerEntryId: parseEntryId(input.answerEntryId) }),
			...(input.reason === undefined ? {} : { reason: input.reason }),
			...(input.error === undefined ? {} : { error: input.error }),
			turns: input.turns,
		};
	}

	async function ownsDispatch(conversationId: ConversationId, runId: string, context: Context): Promise<boolean> {
		const { store } = host;
		if (!store.acknowledgeRunDispatch) return true;
		try {
			return await store.acknowledgeRunDispatch(conversationId, runId, context);
		} catch (error) {
			if (context.abortSignal?.aborted || isEngineInterruption(error)) throw error;
			host.report(error, { kind: "run_error", conversationId, runId }, context);
			// The acknowledgement may already have committed. Checking the same owner again is idempotent.
			return store.acknowledgeRunDispatch(conversationId, runId, context);
		}
	}

	async function withdrawOrLocateChild(child: SubagentRecord, context: Context): Promise<string | undefined> {
		const target = await childCancellationTarget(host.store, child, "Parent run aborted", context);
		if (!target || target === "cancelled") return;
		const { conversationId, submissionId, runId } = target;
		if (runId !== undefined) return runId;
		if (submissionId === undefined) return (await host.store.getActiveRun(conversationId, context))?.runId;

		// A queued request may start during cancellation. Only its own placement can identify the run.
		const status = await host.store.abortSubmission(submissionId, { conversationId }, context);
		if (status === "not_found") return;
		const current = await host.store.getSubmission(submissionId, context);
		if (current?.conversationId !== conversationId) return;
		if (current.status === "placed") return current.runId;
		if ((current.status === "unanswered" || current.status === "done") && current.settlement) {
			const settled = [{ ...current, status: current.status, settlement: current.settlement }];
			if (status === "aborted") await publishSettlement(host, conversationId, { settled }, context);
			else await notifySettledSubmissions(host, settled, context);
		}
		return undefined;
	}

	async function resolveEnvSafe(
		conversationId: ConversationId,
		agent: ResolvedAgent,
		signal: AbortSignal,
		context: Context,
	): Promise<ExecutionEnv | undefined> {
		try {
			return await host.env({ conversationId, agent }, context);
		} catch (error) {
			if (signal.aborted || isEngineInterruption(error)) throw error;
			host.report(error, { kind: "host_error", callback: "env" }, context);
			return undefined;
		}
	}

	return {
		"turn.prepare": async (input, actCtx) =>
			host.withStepSpan("turn.prepare", actCtx, async (context) => {
				const convId = parseConversationId(input.conversationId);
				if (input.turn === 0 && !input.alreadyCompacted) {
					if (!(await ownsDispatch(convId, actCtx.runId, context))) {
						return {
							kind: "stop",
							reason: "nothing_to_answer",
							error: "The run no longer owns this conversation",
							afterFailedRun: "keep",
							superseded: true,
						};
					}
					host.stream.publish({ type: "run_start", conversationId: convId, runId: actCtx.runId });
				}
				if (!input.alreadyCompacted) {
					host.stream.publish({
						type: "turn_start",
						conversationId: convId,
						runId: actCtx.runId,
						turn: input.turn,
					});
				}

				const agent = await host.resolveAgent(convId, context);
				const stop = (reason: Extract<PrepareTurnResult, { kind: "stop" }>["reason"], error: string) => ({
					kind: "stop" as const,
					reason,
					error,
					afterFailedRun: agent.afterFailedRun ?? host.settings().afterFailedRun,
				});
				const effectiveTurn = input.turnCount ?? input.turn;
				if (agent.maxTurns !== undefined && effectiveTurn >= agent.maxTurns)
					return stop("turn_limit", `Reached turn limit (${agent.maxTurns})`);
				if (!agent.model) return stop("no_model", "No model is configured");

				const view = await readContext(host.store, convId, { cache: host.contextCache }, context);
				const noInput = () => stop("nothing_to_answer", "The conversation has nothing to answer");
				if (!needsAnswer(view.messages)) return noInput();

				const env = await resolveEnvSafe(convId, agent, actCtx.signal, context);

				let ref = agent.model;
				for (const extension of agent.extensions) {
					const select = extension.hooks?.selectModel;
					if (!select) continue;
					// A failed routing decision must not send the prompt to another provider.
					const api = host.makeHookApi(convId, actCtx.runId, actCtx.signal, env);
					ref = (await select({ model: ref, messages: view.messages }, api, context)) ?? ref;
				}
				const model = host.models().getModel(ref.provider, ref.modelId);
				if (!model) return stop("no_model", `Model ${ref.provider}/${ref.modelId} is not available`);

				const shown = replaySections(view.messages);
				const desired = await renderSections(
					agent.sections,
					{
						conversationId: convId,
						agent,
						env,
						shown: Object.fromEntries(shown),
						getState: (ns, c) => host.store.getState(convId, ns, undefined, c ?? context),
						readState: (state, c) => readDefinedState(host.store, convId, state, undefined, c ?? context),
					},
					shown,
					(error, sec) => {
						const extension = sectionExtension(agent, sec.key);
						host.report(error, { kind: "extension_error", ...(extension ? { extension } : {}) }, context);
					},
					context,
				);

				const viewLatestId = contextCutoff(view);
				const latestAfterRender = await host.store.latestEntryId(convId, context);
				const currentView =
					latestAfterRender !== viewLatestId
						? await readContext(host.store, convId, { cache: host.contextCache }, context)
						: view;

				const currentTail = contextCutoff(currentView);
				if (currentTail === undefined || (currentView !== view && !needsAnswer(currentView.messages)))
					return noInput();

				const settings = host.settings(model.contextWindow);
				const afterFailedRun = agent.afterFailedRun ?? settings.afterFailedRun;
				const now = host.now();
				const systemDrafts = planSystemEntries(currentView, desired, directTools(agent), now);
				const policy = compactionPolicy(settings, ref, agent.compaction);
				let compaction: "none" | "blocking" | "background" = "none";
				if (!input.alreadyCompacted && policy.enabled && model.contextWindow > 0) {
					const tokens = estimateContext(
						currentView,
						systemDrafts.flatMap((d) => d.model),
					);
					const limit = model.contextWindow - policy.reserveTokens;
					if (tokens > limit) compaction = "blocking";
					else if (policy.backgroundTokens > 0 && tokens > limit - policy.backgroundTokens)
						compaction = "background";
					if (
						compaction !== "none" &&
						selectCut(currentView, policy.keepRecentTokens, model.contextWindow) === undefined
					)
						compaction = "none";
				}

				let lastAppendedId: EntryId | undefined;
				if (compaction !== "blocking" && systemDrafts.length > 0) {
					const appended = await host.store.appendEntries(
						convId,
						systemDrafts.map((d) => ({ ...d, kind: SystemEntry.kind, timestamp: now })),
						{ idempotencyKey: `${actCtx.runId}:${actCtx.stepKey}:system`, now },
						context,
					);
					lastAppendedId = appended.at(-1)?.id;
					host.stream.publish({ type: "entry_appended", conversationId: convId, entries: appended });
				}

				const cutoffEntryId = lastAppendedId ?? currentTail;
				return {
					kind: "ready",
					cutoffEntryId,
					modelProvider: model.provider,
					modelId: model.id,
					...(agent.maxTurns === undefined ? {} : { maxTurns: agent.maxTurns }),
					toolExecution: agent.toolExecution ?? settings.toolExecution,
					steeringMode: agent.steeringMode ?? settings.steeringMode,
					followUpMode: agent.followUpMode ?? settings.followUpMode,
					afterFailedRun,
					retry: settings.retry,
					compaction,
					overflowCompactionEnabled: policy.enabled,
				};
			}),

		"turn.callModel": async (input, actCtx) =>
			host.withStepSpan("turn.callModel", actCtx, async (context) => {
				const convId = parseConversationId(input.conversationId);
				const progressKey = modelProgressKey(actCtx.stepKey);
				const persistContext = withoutAbortSignal(context);
				const cached = await host.store.getMemo<CallModelResult>(
					`model-result:${actCtx.runId}:${actCtx.stepKey}`,
					context,
				);
				if (cached) {
					await clearCommittedProgress(host, convId, actCtx.runId, progressKey, persistContext);
					return cached;
				}
				const cutoffId = parseEntryId(input.cutoffEntryId);
				const agent = await host.resolveAgent(convId, context);
				const settings = host.settings();
				const model = host.models().getModel(input.modelProvider, input.modelId);
				if (!model) {
					return { kind: "error", error: `Model ${input.modelProvider}/${input.modelId} is not available` };
				}
				const persistEnabled = settings.progress.persist !== false && host.store.putProgress !== undefined;
				const savedProgress = await host.store.getProgress?.(convId, actCtx.runId, progressKey, context);
				if (savedProgress?.payload.kind === "model") {
					if (
						settings.progress.interruptedModelStream !== "retry" &&
						savedProgress.payload.message.content.some(isPartialText)
					) {
						const partial = sanitizeInterruptedAssistantMessage(
							savedProgress.payload.message,
							"Model stream interrupted before completion",
							host.now(),
						);
						const committed = await commitModelResponse(host, {
							convId,
							runId: actCtx.runId,
							stepKey: actCtx.stepKey,
							modelProvider: model.provider,
							modelId: model.id,
							contextWindow: model.contextWindow,
							attempt: input.attempt,
							thinkingLevel: agent.thinkingLevel,
							offeredNames: new Set(),
							message: partial,
							interruptedStream: settings.progress.interruptedModelStream,
							context,
							signal: actCtx.signal,
						});
						await clearCommittedProgress(host, convId, actCtx.runId, progressKey, persistContext);
						return committed;
					}
					await host.store.deleteProgress?.(convId, actCtx.runId, progressKey, persistContext);
				}

				const env = await host.env({ conversationId: convId, agent }, context);
				const hookApi = host.makeHookApi(convId, actCtx.runId, actCtx.signal, env);
				const view = await readContext(host.store, convId, { at: cutoffId, cache: host.contextCache }, context);
				let messages: readonly Message[] = view.messages;

				await runEachHook(
					agent,
					"beforeRequest",
					async (hook) => {
						const next = await hook({ messages }, hookApi, context);
						if (next?.messages) messages = [...next.messages];
					},
					host,
					actCtx.signal,
					context,
				);
				if (host.onPrompt) {
					try {
						await host.onPrompt({
							conversationId: convId,
							composition: describePrompt(messages, agent),
							provider: model.provider,
							modelId: model.id,
							thinkingLevel: agent.thinkingLevel,
							runId: actCtx.runId,
							stepKey: actCtx.stepKey,
							attempt: input.attempt,
							at: host.now(),
						});
					} catch (error) {
						host.report(error, { kind: "host_error", callback: "onPrompt" }, context);
					}
					actCtx.signal.throwIfAborted();
				}

				const options: SimpleStreamOptions = {
					...settings.stream,
					signal: actCtx.signal,
					telemetry: context.telemetry,
					sessionId: await host.ensureProviderSessionId(convId, context),
					onPayload: async (payload) => {
						let current = payload;
						await runEachHook(
							agent,
							"beforeProviderRequest",
							async (hook) => {
								const next = await hook({ model, payload: current }, hookApi, context);
								if (next !== undefined) current = next.payload;
							},
							host,
							actCtx.signal,
							context,
						);
						return current;
					},
					...(agent.thinkingLevel === "off" ? {} : { reasoning: agent.thinkingLevel }),
				};

				const stream = host.models().streamSimple(model, { messages: [...messages] }, options);
				let seq = 0;
				let latestPartial: AssistantMessage | undefined;

				const flushPartial = async (snapshot: AssistantMessage): Promise<number> => {
					const cloned = cloneJson(snapshot);
					await saveStreamProgress(
						host.store,
						convId,
						actCtx.runId,
						progressKey,
						{
							kind: "model",
							stepKey: actCtx.stepKey,
							attempt: input.attempt,
							message: cloned,
						},
						{ now: host.now() },
						persistContext,
					);
					return utf8ByteLength(JSON.stringify(cloned));
				};
				const saveInterrupted = async (partial: AssistantMessage | undefined) => {
					if (!persistEnabled || !partial?.content.some(isPartialText)) return;
					try {
						await flushPartial(partial);
					} catch (error) {
						host.report(error, { kind: "host_error", callback: "store.putProgress" }, persistContext);
					}
				};
				const progress = persistEnabled
					? new Progress(
							async () => {
								if (!latestPartial?.content.some(isPartialText)) return 0;
								return flushPartial(latestPartial);
							},
							(error) => {
								if (!actCtx.signal.aborted) {
									host.report(
										error,
										{ kind: "run_error", runId: actCtx.runId, conversationId: convId },
										context,
									);
								}
							},
							settings.progress.partialIntervalMs,
						)
					: undefined;

				let message: AssistantMessage;
				try {
					for await (const event of stream) {
						host.stream.publish({
							type: "assistant_event",
							conversationId: convId,
							runId: actCtx.runId,
							seq: ++seq,
							event,
						});
						if ("partial" in event) {
							latestPartial = event.partial;
							if (progress && event.partial.content.some(isPartialText)) progress.mark();
						}
					}
					message = await stream.result();
				} catch (error) {
					await progress?.stop();
					await saveInterrupted(latestPartial);
					throw error;
				}

				await progress?.stop();
				if (actCtx.signal.aborted && (message.stopReason === "error" || message.stopReason === "aborted")) {
					await saveInterrupted(message.content.some(isPartialText) ? message : latestPartial);
					actCtx.signal.throwIfAborted();
				}
				const offeredNames = new Set(getCurrentTools(messages).map((t) => t.name));
				const result = await commitModelResponse(host, {
					convId,
					runId: actCtx.runId,
					stepKey: actCtx.stepKey,
					modelProvider: model.provider,
					modelId: model.id,
					contextWindow: model.contextWindow,
					attempt: input.attempt,
					thinkingLevel: agent.thinkingLevel,
					offeredNames,
					message,
					context,
					signal: actCtx.signal,
				});
				if (persistEnabled) {
					await clearCommittedProgress(host, convId, actCtx.runId, progressKey, persistContext);
				}
				return result;
			}),

		"turn.pollDeferred": async (input, actCtx) =>
			host.withStepSpan("turn.pollDeferred", actCtx, async (context) => {
				const cached = await host.store.getMemo<CallModelResult>(
					`model-result:${actCtx.runId}:${actCtx.stepKey}`,
					context,
				);
				if (cached) return cached;
				const convId = parseConversationId(input.conversationId);
				const cutoffId = parseEntryId(input.cutoffEntryId);
				const agent = await host.resolveAgent(convId, context);
				const model = host.models().getModel(input.modelProvider, input.modelId);
				if (!model) {
					return { kind: "error", error: `Model ${input.modelProvider}/${input.modelId} is not available` };
				}
				const message = await host
					.models()
					.fetchDeferred(model, readDeferredHandle(input.handle, model.provider, model.id), {
						signal: actCtx.signal,
						telemetry: context.telemetry,
					});
				const offeredNames =
					input.offeredNames !== undefined
						? new Set(input.offeredNames)
						: new Set(
								getCurrentTools(
									(await readContext(host.store, convId, { at: cutoffId, cache: host.contextCache }, context))
										.messages,
								).map((t) => t.name),
							);
				return commitModelResponse(host, {
					convId,
					runId: actCtx.runId,
					stepKey: actCtx.stepKey,
					modelProvider: model.provider,
					modelId: model.id,
					contextWindow: model.contextWindow,
					attempt: input.attempt,
					thinkingLevel: agent.thinkingLevel,
					offeredNames,
					message,
					context,
					signal: actCtx.signal,
				});
			}),

		"turn.cancelDeferred": async (input, actCtx) =>
			host.withStepSpan("turn.cancelDeferred", actCtx, async (context) => {
				const model = host.models().getModel(input.modelProvider, input.modelId);
				if (model && host.models().getProvider(model.provider)) {
					try {
						await host
							.models()
							.cancelDeferred(model, readDeferredHandle(input.handle, model.provider, model.id), {
								signal: actCtx.signal,
								telemetry: context.telemetry,
							});
					} catch (error) {
						host.report(error, { kind: "host_error", callback: "models.cancelDeferred" }, context);
					}
				}
				return null;
			}),

		"turn.onYield": async (input, actCtx) =>
			host.withStepSpan("turn.onYield", actCtx, async (context) => {
				const convId = parseConversationId(input.conversationId);
				const entry = await host.store.getEntry(convId, parseEntryId(input.assistantEntryId), context);
				const answer = entry?.model?.find((m): m is AssistantMessage => m.role === "assistant");
				if (!answer) return { continueTurn: false };

				const agent = await host.resolveAgent(convId, context);
				const env = await resolveEnvSafe(convId, agent, actCtx.signal, context);
				let continuation: UserInput | undefined;

				await runEachHook(
					agent,
					"onYield",
					async (hook, extension) => {
						if (continuation !== undefined) return;
						const decision = await hook(
							answer,
							createWorkflowHookApi(host, convId, env, actCtx, extension),
							context,
						);
						if (decision?.continue !== undefined) continuation = decision.continue;
					},
					host,
					actCtx.signal,
					context,
				);

				if (continuation === undefined) return { continueTurn: false };
				if (input.deferContinuation) return { continueTurn: true, continuation };

				const now = host.now();
				const [appended] = await host.store.appendEntries(
					convId,
					[
						{
							kind: UserEntry.kind,
							timestamp: now,
							model: [{ role: "user", content: continuation, timestamp: now }],
						},
					],
					{ idempotencyKey: `${actCtx.runId}:${actCtx.stepKey}:yield`, now },
					context,
				);
				if (!appended) throw new Error("Missing continuation entry after append");
				host.stream.publish({ type: "entry_appended", conversationId: convId, entries: [appended] });
				return { continueTurn: true };
			}),

		"turn.drainBoundary": async (input, actCtx) =>
			host.withStepSpan("turn.drainBoundary", actCtx, async (context) => {
				const convId = parseConversationId(input.conversationId);
				const result = await host.store.drainBoundary(
					convId,
					{
						runId: actCtx.runId,
						at: input.at,
						steeringMode: input.steeringMode,
						followUpMode: input.followUpMode,
						now: host.now(),
						idempotencyKey: `${actCtx.runId}:${actCtx.stepKey}`,
					},
					context,
				);
				if (result.entries.length > 0) {
					if (result.reset) host.contextCache.delete(convId);
					host.stream.publish({ type: "entry_appended", conversationId: convId, entries: result.entries });
				}
				const settledSubmissions: SettledSubmissionRecord[] = [];
				for (const sub of result.stale) {
					settledSubmissions.push(sub);
					host.stream.publish({ type: "submission_settled", conversationId: convId, submission: sub });
				}
				for (const sub of result.placed) {
					if (sub.status === "done" && sub.settlement) {
						const settledSub: SettledSubmissionRecord = { ...sub, status: "done", settlement: sub.settlement };
						settledSubmissions.push(settledSub);
						host.stream.publish({
							type: "submission_settled",
							conversationId: convId,
							submission: settledSub,
						});
					}
				}
				await notifySettledSubmissions(host, settledSubmissions, context);
				return {
					placedCount: result.placed.filter((s) => s.type === "input").length,
					reset: result.reset,
				};
			}),

		"turn.settleRun": async (input, actCtx) =>
			host.withStepSpan("turn.settleRun", actCtx, async (context) => {
				const convId = parseConversationId(input.conversationId);
				const activeBeforeSettle = await host.store.getActiveRun(convId, context);
				const agent =
					input.status === "done" || input.reason === "reset"
						? await host.resolveAgent(convId, context)
						: undefined;
				const settings = host.settings();
				const afterRun =
					input.status === "done" &&
					agent?.extensions.some((extension) => typeof extension.hooks?.afterRun === "function") === true;
				if (afterRun && host.store.supportsRetainedActiveRun !== true) {
					throw new Error("ConversationStore must support retained active runs to execute afterRun hooks");
				}
				if (input.continuation !== undefined && host.store.supportsAtomicContinuations !== true) {
					throw new Error("ConversationStore must support atomic continuations to use onYield continuation");
				}
				if (input.assistantEntryId !== undefined && input.completedCallIds !== undefined) {
					await commitMissingToolResults(
						host,
						convId,
						parseEntryId(input.assistantEntryId),
						input.completedCallIds,
						actCtx.runId,
						"failed",
						context,
					);
				}
				const settlement =
					input.status === "done"
						? {
								status: "done" as const,
								...(input.answerEntryId === undefined
									? {}
									: { answerEntryId: parseEntryId(input.answerEntryId) }),
							}
						: {
								status: "unanswered" as const,
								reason: input.reason ?? "failed",
								...(input.error === undefined ? {} : { error: input.error }),
							};
				const options = {
					runId: actCtx.runId,
					settlement,
					afterFailedRun: input.afterFailedRun,
					now: host.now(),
					idempotencyKey: `${actCtx.runId}:${actCtx.stepKey}`,
					...(afterRun ? { retainActiveRun: true } : {}),
					steeringMode: agent?.steeringMode ?? settings.steeringMode,
					followUpMode: agent?.followUpMode ?? settings.followUpMode,
					...(input.continuation === undefined ? {} : { continuation: input.continuation }),
				};
				if (input.status === "done" && activeBeforeSettle?.runId === actCtx.runId) {
					const recovered = (actCtx.recovery?.reclaims ?? 0) > 0;
					const pending = await pendingSubagentRuns(host.store, convId, actCtx.runId, recovered, context);
					if (pending) {
						const result = await tryContinuation(host.store, convId, options, context);
						if (!result) return { pendingSubagentRuns: pending };
						await publishSettlement(host, convId, result, context);
						return { continued: true };
					}
				}
				const { settled, nextRunId } = await settleConversationTurn(host, convId, options, context, actCtx.trace);
				if (settled.continued) return { continued: true };
				if (settled.retainedActiveRun) return { afterRun: true };
				const firstEntryId = resolveFirstEntryId(activeBeforeSettle, actCtx.runId, settled.settled);
				host.stream.publish({
					type: "run_end",
					conversationId: convId,
					runId: actCtx.runId,
					summary: summary(input, actCtx.runId, firstEntryId),
				});
				return nextRunId === undefined ? {} : { nextRunId };
			}),

		"turn.afterRun": async (input, actCtx) =>
			host.withStepSpan("turn.afterRun", actCtx, async (context) => {
				actCtx.signal.throwIfAborted();
				const convId = parseConversationId(input.conversationId);
				const active = await host.store.getActiveRun(convId, context);
				if (active?.runId !== actCtx.runId) return;
				const firstEntryId = active.firstEntryId;
				const agent = await host.resolveAgent(convId, context);
				const env = await resolveEnvSafe(convId, agent, actCtx.signal, context);
				const runSummary = summary(input, actCtx.runId, firstEntryId);
				await runEachHook(
					agent,
					"afterRun",
					(hook, extension) =>
						hook(runSummary, createWorkflowHookApi(host, convId, env, actCtx, extension), context),
					host,
					actCtx.signal,
					context,
				);
				actCtx.signal.throwIfAborted();
			}),

		"turn.finishRun": async (input, actCtx) =>
			host.withStepSpan("turn.finishRun", actCtx, async (context) => {
				const convId = parseConversationId(input.conversationId);
				const activeBeforeFinish = await host.store.getActiveRun(convId, context);
				const agent = await host.resolveAgent(convId, context);
				const settings = host.settings();
				const { settled, nextRunId } = await settleConversationTurn(
					host,
					convId,
					{
						runId: actCtx.runId,
						settlement: { status: "done" },
						afterFailedRun: input.afterFailedRun,
						now: host.now(),
						idempotencyKey: `${actCtx.runId}:${actCtx.stepKey}`,
						steeringMode: agent.steeringMode ?? settings.steeringMode,
						followUpMode: agent.followUpMode ?? settings.followUpMode,
					},
					context,
					actCtx.trace,
				);
				const firstEntryId = resolveFirstEntryId(activeBeforeFinish, actCtx.runId, settled.settled);
				host.stream.publish({
					type: "run_end",
					conversationId: convId,
					runId: actCtx.runId,
					summary: summary(input, actCtx.runId, firstEntryId),
				});
				return nextRunId === undefined ? {} : { nextRunId };
			}),

		"turn.abortCleanup": async (input, actCtx) =>
			host.withStepSpan("turn.abortCleanup", actCtx, async (context) => {
				const convId = parseConversationId(input.conversationId);
				const { engine } = host;
				if (engine) {
					const children = await ownedSubagents(host.store, convId, actCtx.runId, context);
					const results = await Promise.allSettled(
						children.map(async (child) => {
							const id = await withdrawOrLocateChild(child, context);
							if (id === undefined) return;
							await engine.cancelRun(id, "Parent run aborted");
							if ((await engine.getRun(id))?.status === "running") await engine.waitForRun(id);
						}),
					);
					for (const result of results) {
						if (result.status === "rejected") {
							host.report(result.reason, { kind: "host_error", callback: "cancelOwnedSubagent" }, context);
						}
					}
				}
				const activeBeforeCleanup = await host.store.getActiveRun(convId, context);
				if (activeBeforeCleanup && activeBeforeCleanup.runId !== actCtx.runId) {
					await clearPendingGates(host, convId, actCtx.runId, context);
					await clearCommittedProgress(host, convId, actCtx.runId, undefined, context);
					return;
				}
				const settings = host.settings();
				const persistedProgress = (await host.store.listProgress?.(convId, { runId: actCtx.runId }, context)) ?? [];
				if (settings.progress.interruptedModelStream !== "retry") {
					for (const item of persistedProgress) {
						if (item.payload.kind !== "model" || !item.payload.message.content.some(isPartialText)) continue;
						const memoScope = `model-result:${actCtx.runId}:${item.payload.stepKey}`;
						if (await host.store.getMemo(memoScope, context)) continue;
						const now = host.now();
						const partial = sanitizeInterruptedAssistantMessage(item.payload.message, "Generation aborted", now);
						const [saved] = await host.store.appendEntries(
							convId,
							[{ kind: AssistantEntry.kind, timestamp: now, data: { runId: actCtx.runId }, model: [partial] }],
							{
								idempotencyKey: `${actCtx.runId}:${item.payload.stepKey}`,
								now,
								usage: { bucket: "models", key: `${partial.provider}/${partial.model}`, usage: partial.usage },
							},
							context,
						);
						if (!saved) throw new Error("Missing interrupted assistant entry after append");
						host.stream.publish({
							type: "entry_appended",
							conversationId: convId,
							runId: actCtx.runId,
							entries: [saved],
						});
					}
				}
				if (input.assistantEntryId !== undefined) {
					await commitMissingToolResults(
						host,
						convId,
						parseEntryId(input.assistantEntryId),
						input.completedCallIds,
						actCtx.runId,
						"aborted",
						context,
					);
				}

				const settled = await host.store.settleRun(
					convId,
					{
						runId: actCtx.runId,
						settlement: { status: "unanswered", reason: "aborted" },
						afterFailedRun: "withdraw",
						now: host.now(),
						idempotencyKey: `${actCtx.runId}:${actCtx.stepKey}:settle`,
					},
					context,
				);
				await clearCommittedProgress(host, convId, actCtx.runId, undefined, context);
				await publishSettlement(host, convId, settled, context);
				const firstEntryId = resolveFirstEntryId(activeBeforeCleanup, actCtx.runId, settled.settled);
				const summary: RunSummary = {
					runId: actCtx.runId,
					status: "unanswered",
					...(firstEntryId === undefined ? {} : { firstEntryId }),
					reason: "aborted",
					turns: input.turns,
				};
				host.stream.publish({ type: "run_end", conversationId: convId, runId: actCtx.runId, summary });
			}),

		"signal.checkBuffered": async (input, actCtx) =>
			host.withStepSpan("signal.checkBuffered", actCtx, async (context) => {
				const found = await host.store.consumeSignal(
					input.runId,
					input.subscriptions,
					{ consumerKey: `${actCtx.runId}:${actCtx.stepKey}` },
					context,
				);
				if (!found) return null;
				return {
					kind: "signal",
					signal: found.signal,
					key: found.key,
					value: found.value,
				};
			}),
	};
}

async function commitMissingToolResults(
	host: ActivityHost,
	convId: ConversationId,
	assistantId: EntryId,
	completedCallIds: readonly string[],
	runId: string,
	code: "failed" | "aborted",
	context: Context,
): Promise<void> {
	await clearPendingGates(host, convId, runId, context);
	const entry = await host.store.getEntry(convId, assistantId, context);
	const completed = new Set(completedCallIds);
	const pendingCalls =
		entry?.model
			?.flatMap((m) =>
				m.role === "assistant" &&
				m.stopReason !== "length" &&
				m.stopReason !== "error" &&
				m.stopReason !== "aborted"
					? m.content.filter((c): c is ToolCall => c.type === "toolCall")
					: [],
			)
			.filter((c) => !completed.has(c.id)) ?? [];
	if (pendingCalls.length === 0) return;
	const recordedCallIds = new Set<string>();
	let cursor: Cursor | undefined;
	do {
		const page = await host.store.scanEntries(
			{ conversationId: convId, minEntryId: parseEntryId(assistantId + 1), order: "ascending" },
			256,
			cursor,
			context,
		);
		for (const item of page.items) {
			if (!ToolResultEntry.is(item)) continue;
			for (const m of item.model ?? []) {
				if (m.role === "toolResult") recordedCallIds.add(m.toolCallId);
			}
		}
		cursor = page.next;
	} while (cursor !== undefined);
	const runProgress = (await host.store.listProgress?.(convId, { runId }, context)) ?? [];
	for (const call of pendingCalls) {
		if (!recordedCallIds.has(call.id)) {
			const matchingProgress = runProgress.find(
				(item) => item.payload.kind === "tool" && item.payload.callId === call.id,
			);
			const baseMessage = `The run ${code} before the result of ${call.name} was saved. External changes may have completed. Verify the outcome before retrying`;
			const toolResult =
				matchingProgress?.payload.kind === "tool"
					? await buildInterruptedToolResult(
							host,
							convId,
							runId,
							toolProgressKeyForStep(matchingProgress.payload.stepKey),
							call.name,
							context,
							{ code, baseMessage },
						)
					: runtimeToolError(code, baseMessage);
			await commitToolResultEntry(host, convId, call, toolResult, `${runId}:${code}-tool:${call.id}`, context);
		}
	}
}
