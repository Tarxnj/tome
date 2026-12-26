import { requestPayload } from "../../internal/request-payload.ts";
import { cancelStream } from "../../utils/abort.ts";
import { isRecord } from "../../internal/is-record.ts";
import { emptyUsage } from "../../internal/assistant-message.ts";
import { checkedTokenTotal } from "../../internal/usage.ts";
import { calculateContextTokens } from "../../utils/token-estimates.ts";
import { readMessageEvent } from "./message-event.ts";
import { optionalJson } from "../../internal/optional-json.ts";
import {
	observeResponse,
	streamObserver,
	readResponseText,
	waitForHeaders,
	ResponseObserverError,
} from "../../internal/stream-cleanup.ts";
import { readSseFrames } from "../../utils/sse.ts";
import { combineAbortSignals } from "../../utils/abort-signals.ts";
import { getIdentityHeaders } from "../../utils/client-identity.ts";
import type {
	AssistantMessage,
	AssistantMessageEvent,
	JsonObject,
	Model,
	SimpleStreamOptions,
	StreamFunction,
	ToolCall,
} from "../../types.ts";
import {
	appendAssistantMessageDiagnostic,
	createAssistantMessageDiagnostic,
	formatThrownValue,
} from "../../utils/diagnostics.ts";
import { AssistantMessageEventStream } from "../../utils/event-stream.ts";
import { providerHeadersToRecord } from "../../utils/headers.ts";
import { retryProviderRequest } from "../../utils/provider-retry.ts";
import { ToolCallArgumentsStream } from "../../utils/streaming-json.ts";
import { getProviderEnvValue } from "../../utils/provider-env.ts";
import type { TomeMessagesOptions } from "../shared/options.ts";

export type { TomeMessagesOptions } from "../shared/options.ts";
export type TomeMessagesRewriteImpact = {
	policyId: string;
	policyVersion: number;
	changed: boolean;
	tokenCountChange: number;
	messageCountChange: number;
	systemPromptChanged: boolean;
};
export type TomeMessagesEvent =
	| { type: "start" }
	| { type: "text_start"; contentIndex: number }
	| { type: "thinking_start"; contentIndex: number }
	| { type: "text_delta"; contentIndex: number; delta: string }
	| { type: "thinking_delta"; contentIndex: number; delta: string }
	| { type: "toolcall_delta"; contentIndex: number; delta: string }
	| { type: "text_end"; contentIndex: number; content: string; contentSignature?: string }
	| { type: "thinking_end"; contentIndex: number; content: string; contentSignature?: string; redacted?: boolean }
	| { type: "toolcall_start"; contentIndex: number; id: string; toolName: string }
	| { type: "toolcall_end"; contentIndex: number; toolCall: ToolCall }
	| {
			type: "done";
			reason: "stop" | "length" | "toolUse";
			usage: AssistantMessage["usage"];
			responseId?: string;
			responseModel?: string;
			providerThinkingLevel?: string;
			rewrite?: TomeMessagesRewriteImpact;
	  }
	| {
			type: "error";
			reason: "error" | "aborted";
			usage: AssistantMessage["usage"];
			errorMessage?: string;
			responseId?: string;
			responseModel?: string;
			providerThinkingLevel?: string;
			rewrite?: TomeMessagesRewriteImpact;
	  };
export class TomeMessagesResponseError extends Error {
	code: string | undefined;
	readonly status: number | undefined;
	readonly headers: Headers | undefined;
	readonly diagnosticDetails: JsonObject;
	constructor(message: string, code: string | undefined, details: JsonObject, status?: number, headers?: Headers) {
		super(message);
		this.name = "TomeMessagesResponseError";
		this.code = code;
		this.status = status;
		this.headers = headers;
		this.diagnosticDetails = details;
	}
}
function empty(
	model: Model<"tome-messages">,
	failure?: { reason: "error" | "aborted"; message: string },
): AssistantMessage {
	return {
		role: "assistant",
		content: [],
		api: model.api,
		provider: model.provider,
		model: model.id,
		usage: emptyUsage(),
		stopReason: failure?.reason ?? "pending",
		...(failure ? { errorMessage: failure.message } : {}),
		timestamp: Date.now(),
	};
}
function failure(model: Model<"tome-messages">, url: URL, response: Response, body: string): TomeMessagesResponseError {
	const value = optionalJson(body);
	const error = value && typeof value === "object" && "error" in value ? value.error : undefined;
	const details = isRecord(error) ? error : undefined;
	const code = typeof details?.code === "string" ? details.code : undefined;
	return new TomeMessagesResponseError(
		`${response.status} ${response.statusText}: ${typeof details?.message === "string" ? details.message : body}${code ? ` (${code})` : ""}`,
		code,
		{
			version: 1,
			provider: model.provider,
			model: model.id,
			url: String(url),
			status: response.status,
			statusText: response.statusText,
			...(details ? { error: details } : { body: body.length > 8192 ? `${body.slice(0, 8192)}…` : body }),
			timestampMs: Date.now(),
		},
		response.status,
		response.headers,
	);
}
function converter(model: Model<"tome-messages">): {
	partial: AssistantMessage;
	convert: (event: TomeMessagesEvent) => AssistantMessageEvent;
} {
	const partial = empty(model),
		argumentsByIndex = new Map<number, ToolCallArgumentsStream>();
	const convert = (event: TomeMessagesEvent): AssistantMessageEvent => {
		if ("contentIndex" in event) {
			// Validate wire indexes before they can touch array prototypes or create sparse blocks.
			const index: unknown = event.contentIndex;
			const count = partial.content.length;
			const startsBlock = event.type.endsWith("_start");
			if (
				typeof index !== "number" ||
				!Number.isInteger(index) ||
				index < 0 ||
				index >= count + (startsBlock ? 1 : 0)
			)
				throw new Error(`Invalid contentIndex ${JSON.stringify(index)} in tome-messages ${event.type} event`);
			if (startsBlock && index < count && partial.content[index]?.type === "toolCall")
				throw new Error(`Cannot replace a tome-messages tool call at index ${index}`);
		}
		switch (event.type) {
			case "done":
			case "error": {
				Object.assign(partial, {
					stopReason: event.reason,
					usage: { ...event.usage, totalTokens: checkedTokenTotal(calculateContextTokens(event.usage)) },
					...(event.type === "error" ? { errorMessage: event.errorMessage } : {}),
					responseId: event.responseId,
				});
				if (event.responseModel !== undefined) partial.responseModel = event.responseModel;
				if (event.providerThinkingLevel !== undefined) partial.providerThinkingLevel = event.providerThinkingLevel;
				if (event.rewrite)
					appendAssistantMessageDiagnostic(partial, {
						type: "tome_messages_rewrite",
						timestamp: Date.now(),
						details: { ...event.rewrite },
					});
				if (event.type === "done" && event.reason !== "length" && argumentsByIndex.size)
					throw new Error("tome-messages stream ended with an unfinished tool call");
				return event.type === "done"
					? { type: "done", reason: event.reason, message: partial }
					: { type: "error", reason: event.reason, error: partial };
			}
			case "start":
				break;
			case "text_start":
				partial.content[event.contentIndex] = { type: "text", text: "" };
				break;
			case "thinking_start":
				partial.content[event.contentIndex] = { type: "thinking", thinking: "" };
				break;
			case "text_delta": {
				const block = partial.content[event.contentIndex];
				if (block?.type !== "text")
					throw new Error(
						`Invalid tome-messages text_delta for ${block?.type ?? "missing"} block at ${event.contentIndex}`,
					);
				block.text += event.delta;
				break;
			}
			case "thinking_delta": {
				const block = partial.content[event.contentIndex];
				if (block?.type !== "thinking")
					throw new Error(
						`Invalid tome-messages thinking_delta for ${block?.type ?? "missing"} block at ${event.contentIndex}`,
					);
				block.thinking += event.delta;
				break;
			}
			case "text_end": {
				const block = partial.content[event.contentIndex];
				if (block?.type !== "text")
					throw new Error(
						`Invalid tome-messages text_end for ${block?.type ?? "missing"} block at ${event.contentIndex}`,
					);
				Object.assign(block, {
					text: event.content,
					textSignature: event.contentSignature,
				});
				break;
			}
			case "thinking_end": {
				const block = partial.content[event.contentIndex];
				if (block?.type !== "thinking")
					throw new Error(
						`Invalid tome-messages thinking_end for ${block?.type ?? "missing"} block at ${event.contentIndex}`,
					);
				Object.assign(block, {
					thinking: event.content,
					thinkingSignature: event.contentSignature,
					redacted: event.redacted,
				});
				break;
			}
			case "toolcall_start":
				partial.content[event.contentIndex] = {
					type: "toolCall",
					id: event.id,
					name: event.toolName,
					arguments: {},
				};
				argumentsByIndex.set(event.contentIndex, new ToolCallArgumentsStream());
				break;
			case "toolcall_delta": {
				const block = partial.content[event.contentIndex];
				if (block?.type !== "toolCall")
					throw new Error(
						`Invalid tome-messages toolcall_delta for ${block?.type ?? "missing"} block at ${event.contentIndex}`,
					);
				const argumentsStream = argumentsByIndex.get(event.contentIndex);
				if (argumentsStream !== undefined) block.arguments = argumentsStream.append(event.delta);
				break;
			}
			case "toolcall_end": {
				const block = partial.content[event.contentIndex];
				if (block?.type !== "toolCall")
					throw new Error(
						`Invalid tome-messages toolcall_end for ${block?.type ?? "missing"} block at ${event.contentIndex}`,
					);
				if (!argumentsByIndex.delete(event.contentIndex)) throw new Error("Duplicate tome-messages toolcall_end");
				Object.assign(block, event.toolCall);
				return { type: "toolcall_end", contentIndex: event.contentIndex, toolCall: block, partial };
			}
		}
		return { ...event, partial };
	};
	return { partial, convert };
}
async function* wireEvents(body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<TomeMessagesEvent> {
	for await (const frame of readSseFrames(body, signal)) {
		const data = frame.data.trim();
		if (!data || data === "[DONE]") continue;
		const event = readMessageEvent(data);
		if (event) yield event;
	}
}
export const stream: StreamFunction<"tome-messages", TomeMessagesOptions> = (model, context, options = {}) => {
	const output = new AssistantMessageEventStream(),
		{ partial, convert } = converter(model);
	void (async () => {
		let response: Response | undefined;
		try {
			const apiKey = options.apiKey;
			if (!apiKey) throw new Error(`No API key provided for provider "${model.provider}"`);
			const url = new URL(`${model.baseUrl.replace(/\/+$/u, "")}/messages`);
			if (options.debug) url.searchParams.set("debug", "1");
			const payload = await requestPayload(options, model, {
				model: model.id,
				context,
				options: {
					temperature: options.temperature,
					maxTokens: options.maxTokens,
					reasoning: options.reasoning,
					cacheRetention:
						options.cacheRetention ??
						(getProviderEnvValue("TOME_CACHE_RETENTION", options.env) === "long" ? "long" : undefined),
					sessionId: options.sessionId,
					toolChoice: options.toolChoice,
				},
			});
			if (options.timeoutMs !== undefined && (!Number.isFinite(options.timeoutMs) || options.timeoutMs < 0))
				throw new Error(`Invalid timeoutMs: ${String(options.timeoutMs)}`);
			const headers = providerHeadersToRecord(
				getIdentityHeaders(model, options.identity),
				{
					authorization: `Bearer ${apiKey}`,
					accept: "text/event-stream",
					"content-type": "application/json",
				},
				model.headers,
				options.headers,
			);
			const body = JSON.stringify(payload);
			const fetchImpl = options.fetch ?? globalThis.fetch;
			response = await retryProviderRequest(
				async () => {
					const timeout = options.timeoutMs !== undefined ? AbortSignal.timeout(options.timeoutMs) : undefined;
					const combined = combineAbortSignals([options.signal, timeout]);
					let attemptResponse: Response | undefined;
					try {
						const request = fetchImpl(url, {
							method: "POST",
							headers: headers ?? {},
							body,
							signal: combined.signal ?? null,
						});
						attemptResponse = await waitForHeaders(request, combined.signal);
						await observeResponse(attemptResponse, model, options, combined.signal);
						if (options.signal?.aborted) throw options.signal.reason ?? new Error("Request aborted");
						if (timeout?.aborted)
							throw new Error(`${model.provider} request timed out after ${options.timeoutMs}ms`);
						if (!attemptResponse.ok) {
							const text = await readResponseText(attemptResponse, combined.signal);
							throw failure(model, url, attemptResponse, text);
						}
						return attemptResponse;
					} catch (error) {
						cancelStream(attemptResponse?.body);
						if (timeout?.aborted && !options.signal?.aborted) {
							const failure = new Error(`${model.provider} request timed out after ${options.timeoutMs}ms`, {
								cause: error,
							});
							if (error instanceof ResponseObserverError) throw new ResponseObserverError(failure);
							throw failure;
						}
						throw error;
					} finally {
						combined.cleanup();
					}
				},
				{
					maxRetries: options.maxRetries,
					maxRetryDelayMs: options.maxRetryDelayMs,
					signal: options.signal,
				},
			);
			if (!response.body) throw new Error(`${model.provider} response has no body`);
			const observe = streamObserver(options);
			for await (const raw of wireEvents(response.body, options.signal)) {
				await observe?.(raw, model);
				options.signal?.throwIfAborted();
				const event = convert(raw);
				output.push(event);
				if (event.type === "done" || event.type === "error") return;
			}
			throw new Error(`${model.provider} stream ended without a terminal event`);
		} catch (cause) {
			const error = ResponseObserverError.unwrap(cause, partial);
			const reason = options.signal?.aborted ? "aborted" : "error";
			const failed = empty(model, { reason, message: formatThrownValue(error) });
			if (partial.content.length > 0) failed.content = partial.content;
			failed.usage = partial.usage;
			if (partial.responseId !== undefined) failed.responseId = partial.responseId;
			if (partial.responseModel !== undefined) failed.responseModel = partial.responseModel;
			if (partial.providerThinkingLevel !== undefined) failed.providerThinkingLevel = partial.providerThinkingLevel;
			if (partial.diagnostics?.length) failed.diagnostics = [...partial.diagnostics];
			if (reason !== "aborted" && error instanceof TomeMessagesResponseError)
				appendAssistantMessageDiagnostic(
					failed,
					createAssistantMessageDiagnostic("tome_messages_response_failure", error, error.diagnosticDetails),
				);
			output.push({ type: "error", reason, error: failed });
		} finally {
			cancelStream(response?.body);
			output.end();
		}
	})();
	return output;
};
export const streamSimple: StreamFunction<"tome-messages", SimpleStreamOptions> = (model, context, options) =>
	stream(model, context, {
		...options,
	});
