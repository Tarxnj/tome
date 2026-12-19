import { saveStreamProgress } from "../store/stream-checkpoints.ts";
import { settleConversationTurn } from "./turn-admission.ts";
import type {
	AssistantMessage,
	DeferredHandle,
	Message,
	ModelThinkingLevel,
	SimpleStreamOptions,
	ToolCall,
} from "@tome/ai";
import { isContextOverflow } from "@tome/ai/utils/overflow";
import { isRetryableAssistantError, retryDelayMs } from "@tome/ai/utils/retry";
import { getCurrentTools } from "@tome/ai/utils/transcript";
import { withoutAbortSignal, type Context } from "@tome/core/context";
import { copyJson, type JsonValue } from "@tome/core/json";
import { Progress, utf8ByteLength } from "@tome/core/output";
import type { ExecutionEnv } from "@tome/environments";
import { readContext } from "../agents/model-context.ts";
import { planSystemEntries, renderSections, replaySections } from "../agents/prompt-builder.ts";
import { compactionPolicy, sectionExtension } from "../agents/resolve-agent.ts";
import { AssistantEntry, SystemEntry, ToolResultEntry, UserEntry } from "../conversations/entries.ts";
import { readDefinedState } from "../conversations/state.ts";
import { isEngineInterruption } from "../execution/interruption.ts";
import type { EngineJsonValue } from "@tome/core/engine";
import type { SettleRunResult } from "../store/conversation-store.ts";
import { withHookWorkflow } from "../runtime/hook-workflow.ts";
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
import type { AgentActivityMap, CallModelResult, PlannedToolCall } from "../execution/workflow-steps.ts";
import { estimateContext, selectCut } from "../compaction/compaction-activities.ts";
import { ownedSubagentRunIds } from "../subagents/subagent-lifecycle.ts";
import { clearCommittedProgress, runEachHook, type ActivityHost } from "../runtime/activity-host.ts";
import { toolProgressKeyForStep } from "../tools/invocation.ts";
import { buildInterruptedToolResult, commitToolResultEntry, runtimeToolError } from "../tools/tool-results.ts";

function hasStreamedAssistantContent(message: AssistantMessage): boolean {
	return message.content.some(
		(part) =>
			(part.type === "text" && part.text.length > 0) || (part.type === "thinking" && part.thinking.length > 0),
	);
}

function sanitizeInterruptedAssistantMessage(
	message: AssistantMessage,
	errorMessage: string,
	timestamp: number,
): AssistantMessage {
	const content = message.content.filter(
		(part) =>
			(part.type === "text" && part.text.length > 0) || (part.type === "thinking" && part.thinking.length > 0),
	);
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

	async function publishSettlement(
		conversationId: ConversationId,
		settled: SettleRunResult,
		context: Context,
	): Promise<void> {
		if (settled.appendedEntries && settled.appendedEntries.length > 0) {
			if (settled.appendedEntries.some((entry) => entry.head !== undefined))
				host.contextCache.delete(conversationId);
			host.stream.publish({ type: "entry_appended", conversationId, entries: settled.appendedEntries });
		}
		for (const submission of settled.settled) {
			host.stream.publish({ type: "submission_settled", conversationId, submission });
		}
		if (settled.nextRun?.entry) {
			const nextEntries = settled.nextRun.entries ?? [settled.nextRun.entry];
			if (nextEntries.some((entry) => entry.head !== undefined)) host.contextCache.delete(conversationId);
			host.stream.publish({
				type: "entry_appended",
				conversationId,
				entries: nextEntries,
			});
		}
		await notifySettledSubmissions(host, settled.settled, context);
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

	function normalizeToolCallIds(message: AssistantMessage, stepKey: string): AssistantMessage {
		const seen = new Set<string>();
		let changed = false;
		const content = message.content.map((part, index) => {
			if (part.type !== "toolCall") return part;
			if (part.id.length > 0 && !seen.has(part.id)) {
				seen.add(part.id);
				return part;
			}
			changed = true;
			let synthetic = `${stepKey}#${index}`;
			while (seen.has(synthetic)) synthetic += "_";
			seen.add(synthetic);
			return { ...part, id: synthetic };
		});
		return changed ? { ...message, content } : message;
	}

	async function classifyAndCommitModelResponse(params: {
		readonly convId: ConversationId;
		readonly runId: string;
		readonly stepKey: string;
		readonly modelProvider: string;
		readonly modelId: string;
		readonly contextWindow: number;
		readonly attempt: number;
		readonly thinkingLevel: ModelThinkingLevel;
		readonly offeredNames: ReadonlySet<string>;
		readonly message: AssistantMessage;
		readonly forceRetryableError?: boolean;
		readonly context: ReturnType<ActivityHost["contextFor"]>;
		readonly signal: AbortSignal;
	}): Promise<CallModelResult> {
		const {
			convId,
			runId,
			stepKey,
			modelProvider,
			modelId,
			contextWindow,
			attempt,
			thinkingLevel,
			offeredNames,
			context,
			signal,
		} = params;
		const stamped: AssistantMessage = { ...params.message, thinkingLevel };
		const message = normalizeToolCallIds(stamped, stepKey);
		const agent = await host.resolveAgent(convId, context);
		const settings = host.settings();
		const env = await host.env({ conversationId: convId, agent }, context);
		const hookApi = host.makeHookApi(convId, runId, signal, env);

		if (message.stopReason === "deferred" && message.deferred) {
			const rawPollAfterMs = message.deferred.pollAfterMs;
			const pollAfterMs =
				typeof rawPollAfterMs === "number" && Number.isFinite(rawPollAfterMs) && rawPollAfterMs >= 0
					? rawPollAfterMs
					: 5_000;
			return {
				kind: "deferred",
				handle: message.deferred as unknown as EngineJsonValue,
				pollAfterMs,
				modelProvider,
				modelId,
				offeredNames: [...offeredNames],
			};
		}

		await runEachHook(agent, "afterResponse", (hook) => hook(message, hookApi, context), host, signal, context);

		const classifyMessage = (entryId: EntryId, committed: AssistantMessage): CallModelResult => {
			if (committed.stopReason === "error" || committed.stopReason === "aborted") {
				const overflow = isContextOverflow(committed, contextWindow);
				if (overflow) {
					return {
						kind: "overflow",
						assistantEntryId: entryId,
						error: committed.errorMessage ?? "Context overflow",
					};
				}
				const retryable = params.forceRetryableError === true || isRetryableAssistantError(committed);
				if (settings.retry.enabled && attempt <= settings.retry.maxRetries && retryable) {
					const retryAt =
						host.now() +
						retryDelayMs(
							{ baseDelayMs: settings.retry.baseDelayMs, maxAgentDelayMs: settings.retry.maxDelayMs },
							attempt,
						);
					return {
						kind: "retryable_error",
						assistantEntryId: entryId,
						error: committed.errorMessage ?? "Transient model error",
						retryAt,
					};
				}
				return {
					kind: "error",
					assistantEntryId: entryId,
					error: committed.errorMessage ?? `Model stopped with reason: ${committed.stopReason}`,
				};
			}
			const rawCalls =
				committed.stopReason === "length"
					? []
					: committed.content.filter((part): part is ToolCall => part.type === "toolCall");
			const toolCalls: PlannedToolCall[] = rawCalls.map((call) => {
				const reg = agent.tools.find((t) => t.name === call.name);
				const unoffered = !reg || !offeredNames.has(call.name);
				return {
					callId: call.id,
					name: call.name,
					executionMode: reg?.executionMode ?? agent.toolExecution ?? settings.toolExecution,
					replay: reg?.replay ?? "unsafe",
					...(unoffered ? { unoffered: true } : {}),
				};
			});
			return { kind: "ok", assistantEntryId: entryId, toolCalls };
		};

		const now = host.now();
		if (signal.aborted && (message.stopReason === "error" || message.stopReason === "aborted")) {
			signal.throwIfAborted();
		}
		const memoScope = `model-result:${runId}:${stepKey}`;
		const [saved] = await host.store.appendEntries(
			convId,
			[{ kind: AssistantEntry.kind, timestamp: now, model: [message] }],
			{
				idempotencyKey: `${runId}:${stepKey}`,
				now,
				usage: { bucket: "models", key: `${message.provider}/${message.model}`, usage: message.usage },
				memo: {
					scopeKey: memoScope,
					makeValue: ([entry]) => {
						if (!entry) throw new Error("Missing assistant entry for the turn memo");
						const persisted = entry.model?.find((m): m is AssistantMessage => m.role === "assistant") ?? message;
						return classifyMessage(entry.id, persisted) as unknown as JsonValue;
					},
				},
			},
			context,
		);
		if (!saved) throw new Error("Missing assistant entry after append");
		host.stream.publish({ type: "entry_appended", conversationId: convId, entries: [saved] });

		const persistedMessage = saved.model?.find((m): m is AssistantMessage => m.role === "assistant") ?? message;
		if (persistedMessage.stopReason === "error" || persistedMessage.stopReason === "aborted") {
			signal.throwIfAborted();
		}
		const result =
			(await host.store.getMemo<CallModelResult>(memoScope, context)) ?? classifyMessage(saved.id, persistedMessage);
		if (result.kind === "retryable_error") {
			host.stream.publish({
				type: "retry_scheduled",
				conversationId: convId,
				runId,
				attempt,
				retryAt: result.retryAt,
				error: result.error,
			});
		}
		return result;
	}

	return {
		"turn.prepare": async (input, actCtx) =>
			host.withStepSpan("turn.prepare", actCtx, async (context) => {
				const convId = parseConversationId(input.conversationId);
				if (input.turn === 0 && !input.alreadyCompacted) {
					if (
						host.store.acknowledgeRunDispatch &&
						!(await host.store.acknowledgeRunDispatch(convId, actCtx.runId, context))
					) {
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
				const settings = host.settings();
				const afterFailedRun = agent.afterFailedRun ?? settings.afterFailedRun;

				const effectiveTurn = input.turnCount ?? input.turn;
				if (agent.maxTurns !== undefined && effectiveTurn >= agent.maxTurns) {
					return {
						kind: "stop",
						reason: "turn_limit",
						error: `Reached turn limit (${agent.maxTurns})`,
						afterFailedRun,
					};
				}

				if (!agent.model) {
					return { kind: "stop", reason: "no_model", error: "No model is configured", afterFailedRun };
				}

				const view = await readContext(host.store, convId, { cache: host.contextCache }, context);
				const last = view.messages.findLast((m) => m.role !== "system");
				if (
					last?.role !== "user" &&
					last?.role !== "toolResult" &&
					!(last?.role === "assistant" && (last.stopReason === "aborted" || last.stopReason === "error"))
				) {
					return {
						kind: "stop",
						reason: "nothing_to_answer",
						error: "The conversation has nothing to answer",
						afterFailedRun,
					};
				}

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
				if (!model) {
					return {
						kind: "stop",
						reason: "no_model",
						error: `Model ${ref.provider}/${ref.modelId} is not available`,
						afterFailedRun,
					};
				}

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
						const extension = sectionExtension(sec);
						host.report(error, { kind: "extension_error", ...(extension ? { extension } : {}) }, context);
					},
					context,
				);

				const viewLatestId = view.entries.at(-1)?.id;
				const latestAfterRender = await host.store.latestEntryId(convId, context);
				const currentView =
					latestAfterRender !== viewLatestId
						? await readContext(host.store, convId, { cache: host.contextCache }, context)
						: view;

				const now = host.now();
				const systemDrafts = planSystemEntries(currentView, desired, agent.tools, now);
				const policy = compactionPolicy(settings, ref, agent.compaction);
				let compaction: "none" | "blocking" | "background" = "none";
				if (!input.alreadyCompacted && policy.enabled && model.contextWindow > 0) {
					const tokens = estimateContext(
						currentView,
						systemDrafts.flatMap((d) => d.model ?? []),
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

				const cutoffEntryId =
					lastAppendedId ?? currentView.entries.at(-1)?.id ?? (await host.store.latestEntryId(convId, context));
				if (cutoffEntryId === undefined) {
					return {
						kind: "stop",
						reason: "nothing_to_answer",
						error: "Conversation has no entries to send",
						afterFailedRun,
					};
				}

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
				const cached = await host.store.getMemo<CallModelResult>(
					`model-result:${actCtx.runId}:${actCtx.stepKey}`,
					context,
				);
				if (cached) return cached;
				const convId = parseConversationId(input.conversationId);
				const cutoffId = parseEntryId(input.cutoffEntryId);
				const agent = await host.resolveAgent(convId, context);
				const settings = host.settings();
				const model = host.models().getModel(input.modelProvider, input.modelId);
				if (!model) {
					return { kind: "error", error: `Model ${input.modelProvider}/${input.modelId} is not available` };
				}
				const progressKey = modelProgressKey(actCtx.stepKey);
				const persistEnabled = settings.progress.persist !== false && host.store.putProgress !== undefined;
				const savedProgress = await host.store.getProgress?.(convId, actCtx.runId, progressKey, context);
				if (savedProgress?.payload.kind === "model") {
					if (
						settings.progress.interruptedModelStream !== "retry" &&
						hasStreamedAssistantContent(savedProgress.payload.message)
					) {
						const view = await readContext(
							host.store,
							convId,
							{ at: cutoffId, cache: host.contextCache },
							context,
						);
						const offeredNames = new Set(getCurrentTools(view.messages).map((t) => t.name));
						const partial = sanitizeInterruptedAssistantMessage(
							savedProgress.payload.message,
							"Model stream interrupted before completion",
							host.now(),
						);
						const committed = await classifyAndCommitModelResponse({
							convId,
							runId: actCtx.runId,
							stepKey: actCtx.stepKey,
							modelProvider: model.provider,
							modelId: model.id,
							contextWindow: model.contextWindow,
							attempt: input.attempt,
							thinkingLevel: agent.thinkingLevel,
							offeredNames,
							message: partial,
							forceRetryableError: settings.progress.interruptedModelStream === "commit_and_retry",
							context,
							signal: actCtx.signal,
						});
						await clearCommittedProgress(host, convId, actCtx.runId, progressKey, withoutAbortSignal(context));
						return committed;
					}
					await host.store.deleteProgress?.(convId, actCtx.runId, progressKey, withoutAbortSignal(context));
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
				let settled = false;
				const persistContext = withoutAbortSignal(context);
				const flushPartial = async (snapshot: AssistantMessage): Promise<number> => {
					if (!persistEnabled || !host.store.putProgress) return 0;
					const cloned = copyJson(snapshot, {
						omitUndefinedProperties: true,
					}) as unknown as AssistantMessage;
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
					if (!persistEnabled || !partial || !hasStreamedAssistantContent(partial)) return;
					try {
						await flushPartial(partial);
					} catch (error) {
						host.report(error, { kind: "host_error", callback: "store.putProgress" }, persistContext);
					}
				};
				const progress = persistEnabled
					? new Progress(
							async () => {
								if (settled || !latestPartial || !hasStreamedAssistantContent(latestPartial)) return 0;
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
							settings.progress.partialIntervalMs ?? settings.progress.outputIntervalMs,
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
							if (progress && hasStreamedAssistantContent(event.partial)) progress.mark();
						}
					}
					message = await stream.result();
				} catch (error) {
					settled = true;
					await progress?.stop();
					await saveInterrupted(latestPartial);
					throw error;
				}
				settled = true;
				await progress?.stop();
				if (actCtx.signal.aborted && (message.stopReason === "error" || message.stopReason === "aborted")) {
					await saveInterrupted(hasStreamedAssistantContent(message) ? message : latestPartial);
					actCtx.signal.throwIfAborted();
				}
				const offeredNames = new Set(getCurrentTools(messages).map((t) => t.name));
				const result = await classifyAndCommitModelResponse({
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
				const message = await host.models().fetchDeferred(model, input.handle as unknown as DeferredHandle, {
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
				return classifyAndCommitModelResponse({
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
						await host.models().cancelDeferred(model, input.handle as unknown as DeferredHandle, {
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
				const hookApi = host.makeHookApi(convId, actCtx.runId, actCtx.signal, env);
				let continuation: UserInput | undefined;

				await runEachHook(
					agent,
					"onYield",
					async (hook, extension) => {
						if (continuation !== undefined) return;
						const decision = await hook(
							answer,
							withHookWorkflow(hookApi, actCtx, extension, host.report),
							context,
						);
						if (decision?.continue !== undefined) continuation = decision.continue;
					},
					host,
					actCtx.signal,
					context,
				);

				if (continuation === undefined) {
					const activeChildRunIds = await ownedSubagentRunIds(host.store, convId, actCtx.runId, context);
					return activeChildRunIds.length > 0
						? { continueTurn: false, ownedSubagentRunIds: activeChildRunIds }
						: { continueTurn: false };
				}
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
				const agent = input.status === "done" ? await host.resolveAgent(convId, context) : undefined;
				const settings = host.settings();
				const afterRun =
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
						(name) => `Tool ${name} skipped after an earlier run error`,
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
				const { settled, nextRunId } = await settleConversationTurn(
					host,
					convId,
					{
						runId: actCtx.runId,
						settlement,
						afterFailedRun: input.afterFailedRun,
						now: host.now(),
						idempotencyKey: `${actCtx.runId}:${actCtx.stepKey}`,
						...(afterRun ? { retainActiveRun: true } : {}),
						steeringMode: agent?.steeringMode ?? settings.steeringMode,
						followUpMode: agent?.followUpMode ?? settings.followUpMode,
						...(input.continuation === undefined ? {} : { continuation: input.continuation }),
					},
					context,
					actCtx.trace,
				);
				await publishSettlement(convId, settled, context);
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
				const firstEntryId = active?.runId === actCtx.runId ? active.firstEntryId : undefined;
				const agent = await host.resolveAgent(convId, context);
				const env = await resolveEnvSafe(convId, agent, actCtx.signal, context);
				const hookApi = host.makeHookApi(convId, actCtx.runId, actCtx.signal, env);
				const runSummary = summary(input, actCtx.runId, firstEntryId);
				await runEachHook(
					agent,
					"afterRun",
					(hook, extension) =>
						hook(runSummary, withHookWorkflow(hookApi, actCtx, extension, host.report), context),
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
				await publishSettlement(convId, settled, context);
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
					const children = await ownedSubagentRunIds(host.store, convId, actCtx.runId, context);
					const results = await Promise.allSettled(
						children.map(async (id) => {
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
				const settings = host.settings();
				const persistedProgress = (await host.store.listProgress?.(convId, { runId: actCtx.runId }, context)) ?? [];
				if (settings.progress.interruptedModelStream !== "retry") {
					for (const item of persistedProgress) {
						if (item.payload.kind !== "model" || !hasStreamedAssistantContent(item.payload.message)) continue;
						const memoScope = `model-result:${actCtx.runId}:${item.payload.stepKey}`;
						if (await host.store.getMemo(memoScope, context)) continue;
						const now = host.now();
						const partial = sanitizeInterruptedAssistantMessage(item.payload.message, "Generation aborted", now);
						const [saved] = await host.store.appendEntries(
							convId,
							[{ kind: AssistantEntry.kind, timestamp: now, model: [partial] }],
							{
								idempotencyKey: `${actCtx.runId}:${item.payload.stepKey}`,
								now,
								usage: { bucket: "models", key: `${partial.provider}/${partial.model}`, usage: partial.usage },
							},
							context,
						);
						if (saved) {
							host.stream.publish({ type: "entry_appended", conversationId: convId, entries: [saved] });
						}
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
						(name) => `Tool ${name} aborted before execution`,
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
				await publishSettlement(convId, settled, context);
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
					value: found.value as unknown as EngineJsonValue,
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
	code: string,
	formatMessage: (toolName: string) => string,
	context: Context,
): Promise<void> {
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
			const toolResult =
				matchingProgress?.payload.kind === "tool"
					? await buildInterruptedToolResult(
							host,
							convId,
							runId,
							toolProgressKeyForStep(matchingProgress.payload.stepKey),
							call.name,
							context,
							{ code, baseMessage: formatMessage(call.name) },
						)
					: runtimeToolError(code, formatMessage(call.name));
			await commitToolResultEntry(host, convId, call, toolResult, `${runId}:${code}-tool:${call.id}`, context);
		}
	}
}
