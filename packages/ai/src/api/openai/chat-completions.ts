import { observeResponse, streamObserver, sdkFetch, ResponseObserverError } from "../../internal/stream-cleanup.ts";
import { requestPayload } from "../../internal/request-payload.ts";
import { cancelStream } from "../../utils/abort.ts";
import { emptyUsage } from "../../internal/assistant-message.ts";
import { isRecord } from "../../internal/is-record.ts";
import { clientKey } from "../../internal/openai-client-key.ts";
import { inputTokens, tokenCount } from "../../internal/usage.ts";
import OpenAI from "openai";
import { streamCounters, streamUsage } from "../../internal/stream-usage.ts";
import { clampThinkingLevel } from "../../model-registry.ts";
import type {
	AssistantMessage,
	Model,
	ProviderHeaders,
	SimpleStreamOptions,
	StreamFunction,
	TextContent,
	ThinkingContent,
	ToolCall,
} from "../../types.ts";
import { formatProviderError, normalizeProviderError } from "../../utils/error-body.ts";
import { formatThrownValue } from "../../utils/diagnostics.ts";
import { AssistantMessageEventStream } from "../../utils/event-stream.ts";
import { applyOpenRouterReportedCost, isOpenRouterModel } from "../../utils/openrouter-cost.ts";
import { ToolCallArgumentsStream } from "../../utils/streaming-json.ts";
import { getProviderEnvValue } from "../../utils/provider-env.ts";
import { retryProviderRequest } from "../../utils/provider-retry.ts";
import {
	applyOpenRouterNativeFinishReason,
	flagOpenRouterEmptyStop,
	readOpenRouterNativeFinishReason,
} from "../../utils/openrouter-finish-reason.ts";
import { getDeclaredTools, resolveTranscript } from "../../utils/transcript.ts";
import { getIdentityHeaders } from "../../utils/client-identity.ts";
import {
	appendGrammarToolInputJsonDelta,
	closeGrammarToolInputJson,
	createGrammarToolInputProperties,
	type GrammarToolInputJsonBuffer,
} from "../shared/constrained-sampling.ts";
import { buildCopilotDynamicHeaders, hasCopilotVisionInput } from "../github-copilot/headers.ts";
import { completionsCompat } from "./chat-completions-compat.ts";
import {
	encodeReasoningSignature,
	streamedReasoningDetail,
	type ReasoningDetail,
	type ReasoningField,
} from "./chat-completions-messages.ts";
import { completionsRequest } from "./chat-completions-request.ts";
import type { OpenAICompletionsOptions } from "../shared/options.ts";
import { buildBaseOptions } from "../shared/simple-options.ts";

export { type ConvertCompletionsMessagesOptions, convertMessages } from "./chat-completions-messages.ts";
export type { OpenAICompletionsOptions } from "../shared/options.ts";

type RawUsage = {
	prompt_tokens?: number;
	completion_tokens?: number;
	total_tokens?: number;
	cached_tokens?: number;
	prompt_cache_hit_tokens?: number;
	prompt_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number };
	completion_tokens_details?: { reasoning_tokens?: number };
	reasoning_tokens?: number;
};
type ToolInput =
	| { kind: "json"; arguments: ToolCallArgumentsStream }
	| { kind: "custom"; property: string; pending?: string; jsonBuffer: GrammarToolInputJsonBuffer };
type ToolState = { streamIndex?: number; input: ToolInput };
function rawDetail(error: unknown): string | undefined {
	try {
		const body = isRecord(error) ? error.error : undefined;
		const metadata = isRecord(body) ? body.metadata : undefined;
		const raw = isRecord(metadata) ? metadata.raw : undefined;
		return raw ? formatThrownValue(raw) : undefined;
	} catch {
		return undefined;
	}
}
function readUsage(
	raw: RawUsage,
	model: Model<"openai-completions">,
	previous: AssistantMessage["usage"],
): AssistantMessage["usage"] {
	const { count } = streamCounters(raw.prompt_tokens, raw.completion_tokens);
	const cacheRead = count(
		raw.prompt_tokens_details?.cached_tokens ?? raw.prompt_cache_hit_tokens ?? raw.cached_tokens,
		previous.cacheRead,
	);
	const cacheWrite = count(raw.prompt_tokens_details?.cache_write_tokens, previous.cacheWrite);
	const input = Math.max(0, count(raw.prompt_tokens, inputTokens(previous)) - cacheRead - cacheWrite);
	const output = count(raw.completion_tokens, previous.output);
	const nested = raw.completion_tokens_details?.reasoning_tokens;
	const usage = streamUsage(
		model,
		previous,
		{
			input,
			output,
			cacheRead,
			cacheWrite,
			reasoning: tokenCount(nested) || count(raw.reasoning_tokens ?? nested, nested === 0 ? 0 : previous.reasoning),
		},
		raw.total_tokens,
	);
	if (isOpenRouterModel(model)) applyOpenRouterReportedCost(usage, raw);
	return usage;
}
function mergeDetail(details: ReasoningDetail[], incoming: ReasoningDetail): void {
	const previous = details.at(-1);
	const sameIndex =
		previous !== undefined &&
		(previous.index === undefined || incoming.index === undefined || previous.index === incoming.index);
	if (
		sameIndex &&
		((previous.type === "reasoning.text" && incoming.type === "reasoning.text") ||
			(previous.type === "reasoning.summary" && incoming.type === "reasoning.summary"))
	) {
		if (previous.type === "reasoning.text" && incoming.type === "reasoning.text") {
			previous.text += incoming.text;
			if (incoming.signature) previous.signature ||= incoming.signature;
		} else if (previous.type === "reasoning.summary" && incoming.type === "reasoning.summary")
			previous.summary += incoming.summary;
		if (incoming.id !== undefined) previous.id ??= incoming.id;
		if (incoming.index !== undefined) previous.index ??= incoming.index;
		if (incoming.format !== undefined) previous.format ||= incoming.format;
	} else details.push({ ...incoming });
}
export const stream: StreamFunction<"openai-completions", OpenAICompletionsOptions> = (
	model,
	context,
	options = {},
) => {
	const events = new AssistantMessageEventStream();
	const compat = completionsCompat(model);
	const transcript = resolveTranscript(context, compat.supportsMidConvoSystemMessages);
	const output: AssistantMessage = {
		role: "assistant",
		api: model.api,
		provider: model.provider,
		model: model.id,
		timestamp: Date.now(),
		content: [],
		stopReason: "pending",
		usage: emptyUsage(),
	};
	let details: ReasoningDetail[] | undefined;
	let reasoningField: ReasoningField | undefined;
	let opaque: string | undefined;
	const saveSignature = (block: ThinkingContent) => {
		if (details) block.thinkingSignature = encodeReasoningSignature({ kind: "details", details });
		else if (opaque !== undefined)
			block.thinkingSignature = encodeReasoningSignature({
				kind: "opaque",
				...(reasoningField !== undefined && { field: reasoningField }),
				opaque,
			});
	};
	void (async () => {
		let responseBody: ReadableStream<Uint8Array> | null | undefined;
		try {
			const key = clientKey(model.provider, options);
			const grammar = createGrammarToolInputProperties(
				getDeclaredTools(transcript.messages),
				compat.supportsOpenAIGrammarTools,
			);
			const retention =
				options.cacheRetention ??
				(getProviderEnvValue("TOME_CACHE_RETENTION", options.env) === "long" ? "long" : "short");
			const headers: ProviderHeaders = { ...getIdentityHeaders(model, options.identity), ...model.headers };
			if (model.provider === "github-copilot")
				Object.assign(
					headers,
					buildCopilotDynamicHeaders({
						messages: transcript.messages,
						hasImages: hasCopilotVisionInput(transcript.messages),
					}),
				);
			if (options.sessionId && retention !== "none" && compat.sendSessionAffinityHeaders) {
				if (compat.sessionAffinityFormat === "openrouter") headers["x-session-id"] = options.sessionId;
				else {
					if (compat.sessionAffinityFormat === "openai") headers.session_id = options.sessionId;
					headers["x-client-request-id"] = headers["x-session-affinity"] = options.sessionId;
				}
			}
			Object.assign(headers, options.headers);
			const client = new OpenAI({
				apiKey: key,
				baseURL: model.baseUrl,
				dangerouslyAllowBrowser: true,
				fetch: sdkFetch(options.fetch),
				defaultHeaders: headers,
			});
			const body = completionsRequest({ model, context: transcript, options, compat, retention, grammar });
			const params = await requestPayload(options, model, body);
			const requestOptions = {
				...(options.signal ? { signal: options.signal } : {}),
				...(options.timeoutMs !== undefined ? { timeout: options.timeoutMs } : {}),
				maxRetries: 0,
			};
			const { data, response } = await retryProviderRequest(
				() => client.chat.completions.create(params, requestOptions).withResponse(),
				{
					maxRetries: options.maxRetries,
					maxRetryDelayMs: options.maxRetryDelayMs,
					signal: options.signal,
					onErrorResponse: (response) => options.onResponse?.(response, model),
				},
			);
			responseBody = response.body;
			await observeResponse(response, model, options);
			events.push({ type: "start", partial: output });
			let text: TextContent | undefined, thinking: ThinkingContent | undefined;
			let finishReason: string | undefined;
			const router = isOpenRouterModel(model);
			let nativeReason: string | undefined;
			// Parser state stays separate so partial messages contain only serializable tool calls.
			const states = new Map<ToolCall, ToolState>();
			const byIndex = new Map<number, ToolCall>(),
				byId = new Map<string, ToolCall>();
			const blocks = output.content;
			const position = (block: AssistantMessage["content"][number]) => output.content.indexOf(block);
			const thinkingBlock = (signature: string): ThinkingContent => {
				if (!thinking) {
					thinking = { type: "thinking", thinking: "", thinkingSignature: signature };
					output.content.push(thinking);
					events.push({ type: "thinking_start", contentIndex: position(thinking), partial: output });
				}
				return thinking;
			};
			const observe = streamObserver(options);
			for await (const chunk of data) {
				await observe?.(chunk, model);
				if (!chunk || typeof chunk !== "object") continue;
				output.responseId ||= chunk.id;
				if (typeof chunk.model === "string" && chunk.model && chunk.model !== model.id)
					output.responseModel ||= chunk.model;
				if (chunk.usage) output.usage = readUsage(chunk.usage, model, output.usage);
				const choice = chunk.choices?.[0];
				if (!Array.isArray(chunk.choices) || !choice) continue;
				if (!chunk.usage && "usage" in choice && choice.usage && typeof choice.usage === "object")
					output.usage = readUsage(choice.usage, model, output.usage);
				if (router) nativeReason = readOpenRouterNativeFinishReason(choice) ?? nativeReason;
				if (choice.finish_reason) finishReason = choice.finish_reason;
				if (finishReason) {
					output.rawStopReason = finishReason;
					switch (finishReason) {
						case "stop":
						case "end":
							output.stopReason = "stop";
							break;
						case "length":
							output.stopReason = "length";
							break;
						case "tool_calls":
						case "function_call":
							output.stopReason = "toolUse";
							break;
						default:
							output.stopReason = "error";
							output.errorMessage = `Provider finish_reason: ${finishReason}`;
					}
					if (nativeReason) applyOpenRouterNativeFinishReason(output, finishReason, nativeReason);
				}
				const delta = choice.delta;
				const fields = isRecord(delta) ? delta : undefined;
				if (!fields) continue;
				for (const field of ["reasoning_content", "reasoning", "reasoning_text"] as const) {
					const value = fields[field];
					if (typeof value !== "string" || !value.length) continue;
					reasoningField = model.provider === "opencode-go" && field === "reasoning" ? "reasoning_content" : field;
					const block = thinkingBlock(reasoningField);
					block.thinking += value;
					events.push({ type: "thinking_delta", contentIndex: position(block), delta: value, partial: output });
					break;
				}
				const opaqueDelta = fields.reasoning_opaque;
				if (typeof opaqueDelta === "string" && opaqueDelta.length > 0) {
					thinkingBlock("");
					opaque = opaqueDelta;
				}
				if ("reasoning_details" in delta && Array.isArray(delta.reasoning_details)) {
					for (const raw of delta.reasoning_details) {
						const item = streamedReasoningDetail(raw);
						if (item) {
							thinkingBlock("");
							details ??= [];
							mergeDetail(details, item);
						}
					}
				}
				if (delta.content?.length) {
					if (!text) {
						text = { type: "text", text: "" };
						output.content.push(text);
						events.push({ type: "text_start", contentIndex: position(text), partial: output });
					}
					text.text += delta.content;
					events.push({ type: "text_delta", contentIndex: position(text), delta: delta.content, partial: output });
				}
				for (const call of delta.tool_calls ?? []) {
					const index = typeof call.index === "number" ? call.index : undefined;
					const name = call.function?.name ?? call.custom?.name ?? "";
					const indexed = index === undefined ? undefined : byIndex.get(index);
					let block =
						(indexed && (!indexed.id || !call.id || indexed.id === call.id) ? indexed : undefined) ??
						(call.id ? byId.get(call.id) : undefined);
					if (!block) {
						const property = call.custom && !call.function ? (grammar.get(name) ?? "input") : undefined;
						block = {
							type: "toolCall",
							id: call.id || "",
							name,
							arguments: property === undefined ? {} : { [property]: "" },
						};
						states.set(block, {
							...(index !== undefined && { streamIndex: index }),
							input:
								property === undefined
									? { kind: "json", arguments: new ToolCallArgumentsStream() }
									: { kind: "custom", property, jsonBuffer: { input: "", started: false, closed: false } },
						});
						if (index !== undefined) byIndex.set(index, block);
						if (call.id) byId.set(call.id, block);
						blocks.push(block);
						events.push({ type: "toolcall_start", contentIndex: position(block), partial: output });
					}
					const state = states.get(block);
					if (!state) throw new Error("Missing tool call state");
					if (index !== undefined && state.streamIndex === undefined) {
						state.streamIndex = index;
						byIndex.set(index, block);
					}
					if (call.id) {
						byId.set(call.id, block);
						block.id ||= call.id;
					}
					block.name ||= name;
					if (call.custom && !call.function && state.input.kind !== "custom") {
						state.input = {
							kind: "custom",
							property: grammar.get(block.name) ?? "input",
							jsonBuffer: { input: "", started: false, closed: false },
						};
					}
					let argumentDelta = "";
					const input = state.input;
					if (input.kind === "custom") {
						// The first JSON fragment fixes the argument key. Wait for the name that selects it.
						const value = (input.pending ?? "") + (call.custom?.input ?? "");
						if (!block.name) {
							input.pending = value;
						} else {
							delete input.pending;
							if (!input.jsonBuffer.started) input.property = grammar.get(block.name) ?? "input";
							argumentDelta = appendGrammarToolInputJsonDelta(input.jsonBuffer, input.property, value) ?? "";
							block.arguments = { [input.property]: input.jsonBuffer.input };
						}
					} else if (call.function?.arguments) {
						argumentDelta = call.function.arguments;
						block.arguments = input.arguments.append(argumentDelta);
					}
					events.push({
						type: "toolcall_delta",
						contentIndex: position(block),
						delta: argumentDelta,
						partial: output,
					});
				}
			}
			if (options.signal?.aborted || output.stopReason === "aborted") throw new Error("Request was aborted");
			if (!finishReason && !compat.supportsFinishReason)
				output.stopReason = output.content.some((block) => block.type === "toolCall") ? "toolUse" : "stop";
			if (nativeReason) flagOpenRouterEmptyStop(output, nativeReason);
			if (output.stopReason === "error")
				throw new Error(output.errorMessage || "Provider returned an error stop reason");
			if ((compat.supportsFinishReason && !finishReason) || output.stopReason === "pending")
				throw new Error("Stream ended without finish_reason");
			for (const block of blocks) {
				const contentIndex = position(block);
				if (block.type === "text")
					events.push({ type: "text_end", contentIndex, content: block.text, partial: output });
				else if (block.type === "thinking") {
					saveSignature(block);
					events.push({ type: "thinking_end", contentIndex, content: block.thinking, partial: output });
				} else if (block.type === "toolCall") {
					const state = states.get(block);
					if (!state) throw new Error("Missing tool call state");
					const input = state.input;
					states.delete(block);
					if (input.kind === "json") Object.assign(block, input.arguments.finish());
					else {
						const ending = closeGrammarToolInputJson(input.jsonBuffer, input.property, input.pending);
						if (input.pending !== undefined) block.arguments = { [input.property]: input.pending };
						if (ending !== undefined)
							events.push({ type: "toolcall_delta", contentIndex, delta: ending, partial: output });
					}
					events.push({ type: "toolcall_end", contentIndex, toolCall: block, partial: output });
				}
			}
			events.push({ type: "done", reason: output.stopReason, message: output });
		} catch (cause) {
			const error = ResponseObserverError.unwrap(cause, output);
			for (const block of output.content) {
				if (block.type === "thinking") saveSignature(block);
			}
			output.stopReason = options.signal?.aborted ? "aborted" : "error";
			output.errorMessage = formatProviderError(normalizeProviderError(error));
			const detail = rawDetail(error);
			if (detail && !output.errorMessage.includes(detail)) output.errorMessage += `\n${detail}`;
			events.push({ type: "error", reason: output.stopReason, error: output });
		} finally {
			cancelStream(responseBody);
			events.end();
		}
	})();
	return events;
};
export const streamSimple: StreamFunction<"openai-completions", SimpleStreamOptions> = (
	model,
	context,
	options = {},
) => {
	clientKey(model.provider, options);
	const base = buildBaseOptions(model, context, options, options.apiKey);
	const level = options.reasoning ? clampThinkingLevel(model, options.reasoning) : undefined;
	return stream(model, context, {
		...base,
		...(level !== undefined && level !== "off" && { reasoningEffort: level }),
		...(options.thinkingBudgets !== undefined && { thinkingBudgets: options.thinkingBudgets }),
	});
};
