import { observeResponse, streamObserver, ResponseObserverError } from "../../internal/stream-cleanup.ts";
import { requestPayload } from "../../internal/request-payload.ts";
import { strictToolFallback } from "../../internal/strict-tool-fallback.ts";
import { cancelStream } from "../../utils/abort.ts";
import { emptyUsage } from "../../internal/assistant-message.ts";
import { isTokenCount } from "../../internal/usage.ts";
import Anthropic from "@anthropic-ai/sdk";
import type {
	BetaInputTransformation,
	BetaToolUnion,
	MessageCreateParamsStreaming,
} from "@anthropic-ai/sdk/resources/beta/messages/messages.js";
import { streamUsage } from "../../internal/stream-usage.ts";
import type {
	AssistantMessage,
	Model,
	SimpleStreamOptions,
	StreamFunction,
	TextContent,
	ThinkingContent,
	ToolCall,
	Usage,
} from "../../types.ts";
import { appendAssistantMessageDiagnostic, formatThrownValue } from "../../utils/diagnostics.ts";
import { AssistantMessageEventStream } from "../../utils/event-stream.ts";
import { normalizeProviderError } from "../../utils/error-body.ts";
import { applyOpenRouterReportedCost, isOpenRouterModel } from "../../utils/openrouter-cost.ts";
import { ToolCallArgumentsStream } from "../../utils/streaming-json.ts";
import { isJsonObject } from "../../internal/is-record.ts";
import { retryProviderRequest } from "../../utils/provider-retry.ts";
import { getCurrentTools, resolveTranscript } from "../../utils/transcript.ts";
import {
	anthropicClient,
	anthropicCompat,
	anthropicFederation,
	anthropicRetention,
	assertAnthropicAuth,
} from "./client.ts";
import { anthropicRequest, isAnthropicEffort } from "./request.ts";
import { anthropicEvents } from "./sse.ts";
import {
	isAnthropicThreadDisabled,
	prepareAnthropicThread,
	recordAnthropicThread,
	sendAnthropicThread,
	type PendingThread,
} from "./threads.ts";
import { hasExceededStrictToolLimits, markStrictToolLimitsExceeded } from "../shared/strict-tool-limits.ts";
import type { AnthropicEffort, AnthropicMessagesSettings, AnthropicOptions } from "../shared/options.ts";
import { adjustMaxTokensForThinking, buildBaseOptions, clampMaxTokensToContext } from "../shared/simple-options.ts";

export type { AnthropicEffort, AnthropicOptions, AnthropicThinkingDisplay } from "../shared/options.ts";

type WireUsage = {
	input_tokens?: number | null;
	output_tokens?: number | null;
	cache_read_input_tokens?: number | null;
	cache_creation_input_tokens?: number | null;
	cache_creation?: { ephemeral_1h_input_tokens?: number | null } | null;
	output_tokens_details?: { thinking_tokens?: number | null } | null;
};
type StreamingBlock = TextContent | ThinkingContent | ToolCall;
function updateUsage(model: Model<"anthropic-messages">, previous: Usage, raw: WireUsage, initial: boolean): Usage {
	const usage = { ...previous };
	for (const [field, value] of [
		["input", raw.input_tokens],
		["output", raw.output_tokens],
		["cacheRead", raw.cache_read_input_tokens],
		["cacheWrite", raw.cache_creation_input_tokens],
		["cacheWrite1h", raw.cache_creation?.ephemeral_1h_input_tokens],
	] as const) {
		if (isTokenCount(value)) usage[field] = value;
		else if (initial) usage[field] = 0;
	}
	if (!initial && isTokenCount(raw.output_tokens_details?.thinking_tokens))
		usage.reasoning = raw.output_tokens_details.thinking_tokens;
	return streamUsage(model, previous, usage);
}
function sentPreferences(body: MessageCreateParamsStreaming, preferredNames: ReadonlySet<string>) {
	if (!preferredNames.size) return preferredNames;
	const sent = new Set<string>();
	const include = (tool: BetaToolUnion) => {
		if ("strict" in tool && tool.strict === true && preferredNames.has(tool.name)) sent.add(tool.name);
	};
	body.tools?.forEach(include);
	for (const message of body.messages)
		if (message.role === "system" && Array.isArray(message.content))
			for (const block of message.content)
				if (block.type === "tool_addition" && block.tool.type === "tool_definition") include(block.tool.definition);
	return sent;
}
export const stream: StreamFunction<"anthropic-messages", AnthropicOptions> = (model, context, options = {}) => {
	const events = new AssistantMessageEventStream();
	const transcript = resolveTranscript(context, anthropicCompat(model).supportsMidConvoSystemMessages);
	const tools = getCurrentTools(transcript.messages);
	const output: AssistantMessage = {
		role: "assistant",
		content: [],
		api: model.api,
		provider: model.provider,
		model: model.id,
		timestamp: Date.now(),
		stopReason: "pending",
		usage: emptyUsage(),
	};
	void (async () => {
		let response: Response | undefined;
		try {
			const { client, oauth } = anthropicClient(model, transcript, options);
			const mapToolNames = oauth && options.claudeCodeToolNames !== false;
			const threadSession =
				anthropicCompat(model).supportsMessageThreads && anthropicRetention(options) !== "none"
					? options.sessionId
					: undefined;
			const requestOptions = {
				maxRetries: 0,
				...(options.signal ? { signal: options.signal } : {}),
				...(options.timeoutMs !== undefined ? { timeout: options.timeoutMs } : {}),
			};
			let downgraded = hasExceededStrictToolLimits(options.sessionId);
			let preferredNames: ReadonlySet<string>;
			let full: MessageCreateParamsStreaming;
			let thread: PendingThread | undefined;
			const send = (body: MessageCreateParamsStreaming) =>
				retryProviderRequest(() => client.beta.messages.create(body, requestOptions).asResponse(), {
					maxRetries: options.maxRetries,
					maxRetryDelayMs: options.maxRetryDelayMs,
					signal: options.signal,
					onErrorResponse: (response) => options.onResponse?.(response, model),
				});
			for (;;) {
				options.signal?.throwIfAborted();
				const useThreads =
					threadSession !== undefined &&
					options.disableContinuation !== true &&
					!isAnthropicThreadDisabled(threadSession);
				const request = anthropicRequest(model, transcript, options, oauth, downgraded, useThreads);
				preferredNames = request.preferredNames;
				if (request.level) output.providerThinkingLevel = request.level;
				const body = await requestPayload(options, model, request.body);
				full = body.stream === true ? body : { ...body, stream: true };
				const prepared =
					threadSession !== undefined && options.disableContinuation !== true
						? prepareAnthropicThread(threadSession, model, full)
						: undefined;
				try {
					const result = prepared
						? await sendAnthropicThread(prepared, full, send, output, options.signal)
						: { response: await send(full), thread: undefined };
					response = result.response;
					thread = result.thread;
					break;
				} catch (error) {
					if (
						options.signal?.aborted ||
						downgraded ||
						!(error instanceof Anthropic.APIError) ||
						error.status !== 400 ||
						error.type !== "invalid_request_error"
					)
						throw error;
					const message = typeof error.apiMessage === "string" ? error.apiMessage : error.message;
					const reason = strictToolFallback(message, sentPreferences(full, preferredNames));
					if (!reason) throw error;
					downgraded = true;
					markStrictToolLimitsExceeded(options.sessionId);
					appendAssistantMessageDiagnostic(output, {
						type: "anthropic_strict_tools_fallback",
						timestamp: Date.now(),
						error: { message: formatThrownValue(error) },
						details: { reason },
					});
				}
			}
			await observeResponse(response, model, options);
			events.push({ type: "start", partial: output });
			const open = new Map<
				number,
				{ block: StreamingBlock; contentIndex: number; arguments?: ToolCallArgumentsStream }
			>();
			let pricingModel = model;
			let transformations: BetaInputTransformation[] | undefined;
			const observe = streamObserver(options);
			for await (const event of anthropicEvents(response, options.signal)) {
				await observe?.(event, model);
				switch (event.type) {
					case "message_start": {
						output.responseId = event.message.id;
						if (Array.isArray(event.message.input_transformations))
							transformations = event.message.input_transformations;
						const served = event.message.model;
						if (served !== model.id) output.responseModel = served;
						const rates =
							served === model.id
								? undefined
								: model.compat?.allowedFallbackModels?.find(
										(fallback) => fallback.provider === model.provider && fallback.model === served,
									)?.cost;
						pricingModel = rates ? { ...model, id: served, cost: rates } : model;
						output.usage = updateUsage(pricingModel, output.usage, event.message.usage, true);
						break;
					}
					case "content_block_start": {
						const incoming = event.content_block;
						let block: StreamingBlock;
						switch (incoming.type) {
							case "fallback":
								if (output.content.length)
									throw new Error("Anthropic performed an unsupported mid-output model fallback");
								continue;
							case "text":
								block = { type: "text", text: incoming.text ?? "" };
								break;
							case "thinking":
								block = {
									type: "thinking",
									thinking: incoming.thinking ?? "",
									thinkingSignature: incoming.signature ?? "",
								};
								break;
							case "redacted_thinking":
								block = {
									type: "thinking",
									thinking: "[Reasoning redacted]",
									thinkingSignature: incoming.data,
									redacted: true,
								};
								break;
							case "tool_use": {
								const args = incoming.input ?? {};
								if (!isJsonObject(args)) throw new Error("Tool arguments must be a JSON object");
								block = {
									type: "toolCall",
									id: incoming.id,
									name: mapToolNames
										? (tools.find((tool) => tool.name.toLowerCase() === incoming.name.toLowerCase())?.name ??
											incoming.name)
										: incoming.name,
									arguments: args,
								};
								break;
							}
							default:
								continue;
						}
						if (open.has(event.index)) throw new Error(`Duplicate Anthropic block at index ${event.index}`);
						const position = output.content.length;
						open.set(event.index, {
							block,
							contentIndex: position,
						});
						output.content.push(block);
						const type =
							block.type === "toolCall"
								? "toolcall_start"
								: block.type === "thinking"
									? "thinking_start"
									: "text_start";
						events.push({ type, contentIndex: position, partial: output });
						break;
					}
					case "content_block_delta": {
						const slot = open.get(event.index);
						const contentIndex = slot?.contentIndex ?? -1;
						const block = slot?.block,
							delta = event.delta;
						if (!block) break;
						if (delta.type === "text_delta" && block.type === "text") {
							block.text += delta.text;
							events.push({ type: "text_delta", contentIndex, delta: delta.text, partial: output });
						} else if (delta.type === "thinking_delta" && block.type === "thinking") {
							block.thinking += delta.thinking;
							events.push({ type: "thinking_delta", contentIndex, delta: delta.thinking, partial: output });
						} else if (delta.type === "signature_delta" && block.type === "thinking")
							block.thinkingSignature = (block.thinkingSignature || "") + delta.signature;
						else if (delta.type === "input_json_delta" && block.type === "toolCall") {
							slot.arguments ??= new ToolCallArgumentsStream();
							block.arguments = slot.arguments.append(delta.partial_json);
							events.push({ type: "toolcall_delta", contentIndex, delta: delta.partial_json, partial: output });
						}
						break;
					}
					case "content_block_stop": {
						const slot = open.get(event.index);
						open.delete(event.index);
						const contentIndex = slot?.contentIndex ?? -1;
						const block = slot?.block;
						if (!block) break;
						if (block.type === "text")
							events.push({ type: "text_end", contentIndex, content: block.text, partial: output });
						else if (block.type === "thinking")
							events.push({ type: "thinking_end", contentIndex, content: block.thinking, partial: output });
						else if (block.type === "toolCall") {
							if (slot.arguments) Object.assign(block, slot.arguments.finish());
							events.push({ type: "toolcall_end", contentIndex, toolCall: block, partial: output });
						}
						break;
					}
					case "message_delta": {
						if (Array.isArray(event.input_transformations)) transformations = event.input_transformations;
						const reason: string | null = event.delta.stop_reason;
						if (reason) {
							output.rawStopReason = reason;
							switch (reason) {
								case "end_turn":
								case "pause_turn":
								case "stop_sequence":
									output.stopReason = "stop";
									break;
								case "tool_use":
									output.stopReason = "toolUse";
									break;
								case "max_tokens":
									output.stopReason = "length";
									break;
								case "refusal":
									output.stopReason = "error";
									output.errorMessage =
										event.delta.stop_details?.explanation || "The model refused to complete the request";
									break;
								case "schema_enforcement_failed":
									output.stopReason = "error";
									output.errorMessage = `Anthropic could not match the requested schema (${reason})`;
									break;
								case "sensitive":
									output.stopReason = "error";
									output.errorMessage = "Provider stopped with: sensitive";
									break;
								default:
									throw new Error(`Unhandled stop reason: ${reason}`);
							}
						}
						if (event.usage) {
							output.usage = updateUsage(pricingModel, output.usage, event.usage, false);
							if (isOpenRouterModel(model)) applyOpenRouterReportedCost(output.usage, event.usage);
						}
						break;
					}
				}
			}
			if (options.signal?.aborted) throw new Error("Request was aborted");
			if (output.stopReason === "pending") throw new Error("Anthropic stream ended without a stop reason");
			if (
				output.rawStopReason === "schema_enforcement_failed" &&
				options.sessionId &&
				sentPreferences(full, preferredNames).size
			) {
				markStrictToolLimitsExceeded(options.sessionId);
				appendAssistantMessageDiagnostic(output, {
					type: "anthropic_strict_tools_fallback",
					timestamp: Date.now(),
					details: { reason: output.rawStopReason },
				});
			}
			if (output.stopReason === "aborted" || output.stopReason === "error")
				throw new Error(output.errorMessage || "An unknown error occurred");
			if (output.stopReason !== "length")
				for (const { block } of open.values())
					if (block.type === "toolCall") throw new Error("Anthropic stream ended with an unfinished tool call");
			if (thread) recordAnthropicThread(thread, model, full, output, mapToolNames);
			if (transformations?.length)
				appendAssistantMessageDiagnostic(output, {
					type: "anthropic_input_transformations",
					timestamp: Date.now(),
					details: {
						transformations: transformations.map((item) => ({
							type: item.type ?? undefined,
							path: item.path ?? undefined,
							reason: item.reason ?? undefined,
						})),
					},
				});
			events.push({ type: "done", reason: output.stopReason, message: output });
		} catch (cause) {
			const error = ResponseObserverError.unwrap(cause, output);
			output.stopReason = options.signal?.aborted ? "aborted" : "error";
			output.errorMessage = normalizeProviderError(error).message;
			events.push({ type: "error", reason: output.stopReason, error: output });
		} finally {
			cancelStream(response?.body);
			events.end();
		}
	})();
	return events;
};
function effortFor(model: Model<"anthropic-messages">, level: SimpleStreamOptions["reasoning"]): AnthropicEffort {
	const mapped = level ? model.thinkingLevelMap?.[level] : undefined;
	if (isAnthropicEffort(mapped)) return mapped;
	return level === "minimal" || level === "low" ? "low" : level === "medium" ? "medium" : "high";
}
export const streamSimple: StreamFunction<"anthropic-messages", SimpleStreamOptions & AnthropicMessagesSettings> = (
	model,
	context,
	options = {},
) => {
	if (!anthropicFederation(model, options)) assertAnthropicAuth(model, options);
	const base: AnthropicOptions = {
		...buildBaseOptions(model, context, options, options.apiKey),
		...(options.claudeCodeToolNames !== undefined && { claudeCodeToolNames: options.claudeCodeToolNames }),
	};
	if (!options.reasoning) return stream(model, context, { ...base, thinkingEnabled: false });
	if (model.compat?.forceAdaptiveThinking || model.compat?.supportsMidConvoEffort)
		return stream(model, context, { ...base, thinkingEnabled: true, effort: effortFor(model, options.reasoning) });
	const adjusted = adjustMaxTokensForThinking(
		base.maxTokens,
		model.maxTokens,
		options.reasoning,
		options.thinkingBudgets,
	);
	const maxTokens = clampMaxTokensToContext(model, context, adjusted.maxTokens);
	const thinkingBudgetTokens = Math.min(adjusted.thinkingBudget, Math.max(0, maxTokens - 1024));
	if (thinkingBudgetTokens <= 0) {
		return stream(model, context, { ...base, maxTokens, thinkingEnabled: false });
	}
	return stream(model, context, {
		...base,
		maxTokens,
		thinkingEnabled: true,
		thinkingBudgetTokens,
	});
};
