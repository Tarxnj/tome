import type { AssistantMessage, DeferredHandle, ModelThinkingLevel, ToolCall } from "@tome/ai";
import { isContextOverflow } from "@tome/ai/utils/overflow";
import { isRetryableAssistantError, retryDelayMs } from "@tome/ai/utils/retry";
import { copyJson, isRecord, type JsonObject, type JsonValue } from "@tome/spine/json";
import type { EntryRecord } from "../conversations/conversation-records.ts";
import { AssistantEntry } from "../conversations/entries.ts";
import type { ConversationId, EntryId } from "../conversations/record-ids.ts";
import type { CallModelResult, PlannedToolCall } from "../execution/workflow-steps.ts";
import { runEachHook, type ActivityHost } from "../runtime/activity-host.ts";

function isDeferredHandle(value: JsonValue): value is JsonObject & DeferredHandle {
	return (
		isRecord(value) &&
		typeof value.provider === "string" &&
		typeof value.modelId === "string" &&
		typeof value.api === "string" &&
		value.api.length > 0 &&
		typeof value.id === "string" &&
		value.id.length > 0 &&
		(value.expiresAt === undefined || typeof value.expiresAt === "number") &&
		(value.pollAfterMs === undefined || typeof value.pollAfterMs === "number")
	);
}

export function readDeferredHandle(raw: unknown, provider: string, modelId: string) {
	const handle = copyJson(raw ?? null, { omitUndefinedProperties: true });
	if (!isDeferredHandle(handle) || handle.provider !== provider || handle.modelId !== modelId) {
		throw new TypeError("Invalid deferred handle for the selected model");
	}
	return handle;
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

function storedAssistant(entry: EntryRecord): AssistantMessage {
	const message = entry.model?.find((m): m is AssistantMessage => m.role === "assistant");
	if (!message || !AssistantEntry.is(entry)) throw new Error("Missing assistant message in the saved entry");
	return message;
}
export async function commitModelResponse(
	host: ActivityHost,
	params: {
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
		readonly interruptedStream?: "commit_partial" | "commit_and_retry";
		readonly context: ReturnType<ActivityHost["contextFor"]>;
		readonly signal: AbortSignal;
	},
): Promise<CallModelResult> {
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
	const response = normalizeToolCallIds(stamped, stepKey);
	const agent = await host.resolveAgent(convId, context);
	const settings = host.settings();
	const env = await host.env({ conversationId: convId, agent }, context);
	const hookApi = host.makeHookApi(convId, runId, signal, env);

	if (response.stopReason === "deferred") {
		const handle = readDeferredHandle(response.deferred, modelProvider, modelId);
		const rawPollAfterMs = handle.pollAfterMs;
		const pollAfterMs = rawPollAfterMs !== undefined && rawPollAfterMs >= 0 ? rawPollAfterMs : 5_000;
		return {
			kind: "deferred",
			handle,
			pollAfterMs,
			modelProvider,
			modelId,
			offeredNames: [...offeredNames],
		};
	}

	await runEachHook(agent, "afterResponse", (hook) => hook(response, hookApi, context), host, signal, context);
	const message: AssistantMessage =
		response.stopReason === "length" && response.content.some((part) => part.type === "toolCall")
			? {
					...response,
					content: response.content.filter((part) => part.type !== "toolCall"),
					rawStopReason: response.rawStopReason ?? response.stopReason,
					stopReason: "error",
					errorMessage: "The model reached its output limit. No tool calls from this response ran.",
				}
			: response;

	const classifyMessage = (entryId: EntryId, committed: AssistantMessage): CallModelResult => {
		if (committed.stopReason === "error" || committed.stopReason === "aborted") {
			if (committed.stopReason === "aborted" && !params.interruptedStream) {
				return {
					kind: "aborted",
					assistantEntryId: entryId,
					error: committed.errorMessage || "Model response canceled",
				};
			}
			if (committed.errorMessage && isContextOverflow(committed, contextWindow)) {
				return {
					kind: "overflow",
					assistantEntryId: entryId,
					error: committed.errorMessage,
				};
			}
			const error = committed.errorMessage ?? `Model stopped with reason: ${committed.stopReason}`;
			const retryable = params.interruptedStream === "commit_and_retry" || isRetryableAssistantError(committed);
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
					error,
					retryAt,
				};
			}
			return {
				kind: "error",
				assistantEntryId: entryId,
				error,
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
	signal.throwIfAborted();
	const memoScope = `model-result:${runId}:${stepKey}`;
	const [saved] = await host.store.appendEntries(
		convId,
		[{ kind: AssistantEntry.kind, timestamp: now, data: { runId }, model: [message] }],
		{
			idempotencyKey: `${runId}:${stepKey}`,
			now,
			usage: { bucket: "models", key: `${message.provider}/${message.model}`, usage: message.usage },
			memo: {
				scopeKey: memoScope,
				makeValue: ([entry]) => {
					if (!entry) throw new Error("Missing assistant entry for the turn memo");
					return copyJson(classifyMessage(entry.id, storedAssistant(entry)));
				},
			},
		},
		context,
	);
	if (!saved) throw new Error("Missing assistant entry after append");
	const persistedMessage = storedAssistant(saved);
	host.stream.publish({ type: "entry_appended", conversationId: convId, runId, entries: [saved] });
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
