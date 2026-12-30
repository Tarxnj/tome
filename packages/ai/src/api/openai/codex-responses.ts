import { retryLimit } from "../../utils/retry.ts";
import { retryDelayLimit } from "../../internal/retry-after.ts";
import { requestPayload } from "../../internal/request-payload.ts";
import { cancelStream, operationSignal } from "../../utils/abort.ts";
import { sleep } from "../../utils/sleep.ts";
import {
	observeResponse,
	streamObserver,
	readResponseText,
	waitForHeaders,
	ResponseObserverError,
} from "../../internal/stream-cleanup.ts";
import { isRecord } from "../../internal/is-record.ts";
import { responsesUsage } from "../../internal/stream-usage.ts";
import { calculateCost } from "../../internal/usage.ts";
import { emptyUsage } from "../../internal/assistant-message.ts";
import { getIdentityHeaders } from "../../utils/client-identity.ts";
import type { ResponseStreamEvent } from "openai/resources/responses/responses.js";
import { clampThinkingLevel } from "../../internal/thinking.ts";
import type { AssistantMessage, Model, SimpleStreamOptions, StreamFunction, TranscriptContext } from "../../types.ts";
import { combineAbortSignals } from "../../utils/abort-signals.ts";
import { appendAssistantMessageDiagnostic, createAssistantMessageDiagnostic } from "../../utils/diagnostics.ts";
import { formatProviderError, normalizeProviderError } from "../../utils/error-body.ts";
import { AssistantMessageEventStream } from "../../utils/event-stream.ts";
import { getDeclaredTools, normalizeContext, resolveTranscript } from "../../utils/transcript.ts";
import { uuidv7 } from "../../utils/uuid.ts";
import { createGrammarToolInputProperties } from "../shared/constrained-sampling.ts";
import {
	CodexApiError,
	CodexProtocolError,
	type CodexRequest,
	codexAccount,
	codexEvents,
	codexHeaders,
	codexHttpError,
	codexRetryable,
	codexRetryDelay,
	codexSSE,
	codexTimeout,
	codexUrl,
	ProviderStreamEventCallbackError,
	RetryDelayExceededError,
} from "./codex-protocol.ts";
import {
	ClosedSocketSessionError,
	recordWebsocketFailure,
	recordWebsocketFallback,
	runCodexWebSocket,
	websocketFallbackActive,
} from "./codex-websocket.ts";
import { clampOpenAIPromptCacheKey } from "./prompt-cache.ts";
import { convertResponsesMessages, prepareResponsesPrompt, processResponsesStream } from "./responses-codec.ts";
import { applyResponseTier } from "./responses-request.ts";
import type { OpenAICodexResponsesOptions } from "../shared/options.ts";
import { buildBaseOptions } from "../shared/simple-options.ts";

export {
	closeOpenAICodexWebSocketSessions,
	getOpenAICodexWebSocketDebugStats,
	type OpenAICodexWebSocketDebugStats,
	resetOpenAICodexWebSocketDebugStats,
} from "./codex-websocket.ts";
export type { OpenAICodexResponsesOptions } from "../shared/options.ts";

const toolProviders = new Set(["openai", "openai-codex", "opencode"]);
function effort(
	model: Model<"openai-codex-responses">,
	level: NonNullable<OpenAICodexResponsesOptions["reasoningEffort"]>,
) {
	if (level === "none") return model.thinkingLevelMap?.off === undefined ? "none" : model.thinkingLevelMap.off;
	const mapped = model.thinkingLevelMap?.[level];
	return mapped === undefined ? level : mapped;
}
function request(
	model: Model<"openai-codex-responses">,
	context: TranscriptContext,
	options: OpenAICodexResponsesOptions,
	session: string | undefined,
	grammar: ReadonlyMap<string, string>,
	configurationUpdateEffort: string | undefined,
): CodexRequest {
	const compat = model.compat,
		additions = compat?.supportsAdditionalTools ?? false,
		search = compat?.supportsToolSearch ?? false;
	const toolOptions = {
		strict: null,
		supportsStrictMode: compat?.supportsStrictMode ?? true,
		supportsOpenAIGrammarTools: compat?.supportsOpenAIGrammarTools ?? false,
	};
	const { input, requestTools, requestEffortBaseline } = prepareResponsesPrompt(model, context, toolProviders, {
		grammarToolInputProperties: grammar,
		supportsMidConvoSystemMessages: compat?.supportsMidConvoSystemMessages ?? false,
		supportsAdditionalTools: additions,
		supportsToolSearch: search,
		toolOptions,
		configurationUpdateEffort,
		effortBaseline: "initial",
	});
	const body: CodexRequest = {
		model: model.id,
		store: false,
		stream: true,
		input,
		text: { verbosity: options.textVerbosity || "low" },
		include: ["reasoning.encrypted_content"],
		...(session !== undefined && { prompt_cache_key: session }),
		tool_choice: options.toolChoice ?? "auto",
		parallel_tool_calls: true,
	};
	if (options.maxTokens && (compat?.supportsMaxOutputTokens ?? true))
		body.max_output_tokens = Math.max(16, options.maxTokens);
	if (options.temperature !== undefined) body.temperature = options.temperature;
	if (options.serviceTier !== undefined) body.service_tier = options.serviceTier;
	if (requestTools.length) body.tools = requestTools;
	if (options.reasoningEffort !== undefined) {
		// Pin the initial selection because a later update does not reliably replace the backend's starting effort.
		const requested = requestEffortBaseline ?? effort(model, options.reasoningEffort);
		if (requested !== null) body.reasoning = { effort: requested, summary: options.reasoningSummary ?? "auto" };
	} else if (model.reasoning && model.thinkingLevelMap?.off !== null)
		body.reasoning = { effort: model.thinkingLevelMap?.off ?? "none" };
	return body;
}
function compress(json: string): Uint8Array<ArrayBuffer> | string {
	if (typeof process === "undefined" || !process.versions?.node) return json;
	const zlib = process.getBuiltinModule?.("node:zlib");
	if (typeof zlib?.zstdCompressSync !== "function") return json;
	try {
		return new Uint8Array(zlib.zstdCompressSync(json, { params: { [zlib.constants.ZSTD_c_compressionLevel]: 3 } }));
	} catch {
		return json;
	}
}
async function delay(ms: number, signal?: AbortSignal): Promise<void> {
	try {
		await sleep(ms, operationSignal(signal));
	} catch (error) {
		if (signal?.aborted) throw new Error("Request was aborted");
		throw error;
	}
}
async function http(
	url: string,
	body: string,
	headers: Headers,
	model: Model<"openai-codex-responses">,
	options: OpenAICodexResponsesOptions,
	timeout: number | undefined,
): Promise<Response> {
	const encoded = compress(body);
	if (typeof encoded !== "string") headers.set("content-encoding", "zstd");
	const maximum = retryLimit(options.maxRetries ?? 0);
	for (let attempt = 0; ; attempt++) {
		if (options.signal?.aborted) throw new Error("Request was aborted");
		let response: Response;
		try {
			const timed = timeout !== undefined && timeout > 0 ? AbortSignal.timeout(timeout) : undefined;
			const signals = combineAbortSignals([options.signal, timed]);
			try {
				const pending = (options.fetch ?? globalThis.fetch)(url, {
					method: "POST",
					headers,
					body: encoded,
					signal: signals.signal ?? null,
				});
				response = await waitForHeaders(pending, signals.signal);
			} catch (error) {
				if (timed?.aborted && !options.signal?.aborted)
					throw new Error(`Codex SSE response headers timed out after ${timeout}ms`);
				throw error;
			} finally {
				signals.cleanup();
			}
		} catch (cause) {
			if (cause instanceof Error && (cause.name === "AbortError" || cause.message === "Request was aborted"))
				throw new Error("Request was aborted");
			const error = cause instanceof Error ? cause : new Error(String(cause));
			if (
				attempt < maximum &&
				!(error instanceof RetryDelayExceededError) &&
				!error.message.includes("usage limit")
			) {
				await delay(1000 * 2 ** attempt, options.signal);
				continue;
			}
			throw error;
		}
		try {
			await observeResponse(response, model, options);
			options.signal?.throwIfAborted();
		} catch (error) {
			cancelStream(response.body);
			throw error;
		}
		if (response.ok) return response;
		const text = await readResponseText(response, options.signal);
		if (attempt < maximum && codexRetryable(response.status, text)) {
			await delay(codexRetryDelay(response.headers, options, attempt), options.signal);
			continue;
		}
		throw codexHttpError(text, response);
	}
}
export const stream: StreamFunction<"openai-codex-responses", OpenAICodexResponsesOptions> = (
	model,
	context,
	options = {},
) => {
	const events = new AssistantMessageEventStream(),
		transcript = resolveTranscript(context, model.compat?.supportsMidConvoSystemMessages);
	const configurationUpdateEffort =
		model.compat?.supportsMidConvoEffort && options.reasoningEffort !== undefined
			? (effort(model, options.reasoningEffort) ?? undefined)
			: undefined;
	const output: AssistantMessage = {
		role: "assistant",
		api: "openai-codex-responses",
		provider: model.provider,
		model: model.id,
		...(configurationUpdateEffort === undefined ? {} : { providerThinkingLevel: configurationUpdateEffort }),
		content: [],
		stopReason: "pending",
		timestamp: Date.now(),
		usage: emptyUsage(),
	};
	let requestedTier: CodexRequest["service_tier"];
	const applyServiceTierPricing = (usage: AssistantMessage["usage"], received: unknown) => {
		const tier = received === "default" || received == null ? requestedTier : received;
		if (tier === "flex" || tier === "priority") applyResponseTier(usage, tier, model.id);
	};
	const recordFailedResponse = (cause: unknown) => {
		if (!(cause instanceof CodexApiError) || cause.payload.type !== "response.failed") return;
		const response = cause.payload.response;
		if (!isRecord(response)) return;
		if (typeof response.id === "string" && response.id) output.responseId = response.id;
		if (typeof response.status === "string") output.rawStopReason = response.status;
		const usage = responsesUsage(response.usage);
		if (!usage) return;
		calculateCost(model, usage);
		applyServiceTierPricing(usage, response.service_tier);
		output.usage = usage;
	};
	const finish = () => {
		if (output.stopReason === "pending") throw new Error("Codex stream ended without a stop reason");
		if (output.stopReason === "error" || output.stopReason === "aborted")
			throw new Error(output.errorMessage || "An unknown error occurred");
		events.push({ type: "done", reason: output.stopReason, message: output });
	};
	void (async () => {
		try {
			const apiKey = options.apiKey;
			if (!apiKey) throw new Error(`No API key for provider: ${model.provider}`);
			const account = codexAccount(apiKey),
				session = options.cacheRetention === "none" ? undefined : options.sessionId;
			const requestId = clampOpenAIPromptCacheKey(session);
			const grammar = createGrammarToolInputProperties(
				getDeclaredTools(transcript.messages),
				model.compat?.supportsOpenAIGrammarTools ?? false,
			);
			const body = await requestPayload(
				options,
				model,
				request(model, transcript, options, requestId, grammar, configurationUpdateEffort),
			);
			requestedTier = body.service_tier;
			const wsRequestId = requestId || uuidv7();
			const identityHeaders = { originator: "tome", ...getIdentityHeaders(model, options.identity) };
			const sseHeaders = codexHeaders(
				identityHeaders,
				model.headers,
				options.headers,
				account,
				apiKey,
				"sse",
				requestId,
			);
			const wsHeaders = codexHeaders(
				identityHeaders,
				model.headers,
				options.headers,
				account,
				apiKey,
				"websocket",
				wsRequestId,
			);
			retryDelayLimit(options.maxRetryDelayMs);
			const json = JSON.stringify(body),
				timeout = codexTimeout(options.timeoutMs),
				connectTimeout = codexTimeout(options.websocketConnectTimeoutMs);
			const transport = options.transport || "auto";
			let started = false;
			const start = () => {
				if (!started) {
					started = true;
					events.push({ type: "start", partial: output });
				}
			};
			const consumeResponses = (input: AsyncIterable<ResponseStreamEvent>) =>
				processResponsesStream(input, output, events, model, {
					grammarToolInputProperties: grammar,
					applyServiceTierPricing,
				});
			const disabled = transport !== "sse" && websocketFallbackActive(session);
			if (disabled) recordWebsocketFallback(session);
			if (transport !== "sse" && !disabled) {
				let retriedLimit = false,
					retriedContinuation = false;
				for (;;) {
					let emitted = false;
					try {
						const url = new URL(codexUrl(model.baseUrl));
						if (url.protocol === "https:") url.protocol = "wss:";
						if (url.protocol === "http:") url.protocol = "ws:";
						await runCodexWebSocket({
							url: url.toString(),
							headers: wsHeaders,
							session,
							account,
							signal: options.signal,
							connectTimeout,
							idleTimeout: timeout,
							body,
							cached:
								options.disableContinuation !== true &&
								(transport === "auto" || transport === "websocket-cached"),
							consume: async (frames) => {
								async function* mapped(): AsyncGenerator<ResponseStreamEvent> {
									for await (const event of codexEvents(frames, output, model, streamObserver(options))) {
										if (!emitted) {
											emitted = true;
											start();
										}
										yield event;
									}
								}
								await consumeResponses(mapped());
								return {
									...(output.responseId !== undefined && { responseId: output.responseId }),
									items: convertResponsesMessages(
										model,
										normalizeContext({ messages: [output] }),
										toolProviders,
										{
											grammarToolInputProperties: grammar,
										},
									).filter(
										(item) => item.type !== "function_call_output" && item.type !== "custom_tool_call_output",
									),
								};
							},
						});
					} catch (error) {
						const aborted = options.signal?.aborted;
						const limit =
							!emitted && error instanceof CodexApiError && error.code === "websocket_connection_limit_reached";
						if (
							!aborted &&
							output.content.length === 0 &&
							error instanceof CodexApiError &&
							error.code === "previous_response_not_found" &&
							!retriedContinuation
						) {
							retriedContinuation = true;
							continue;
						}
						if (!aborted && limit && !retriedLimit) {
							retriedLimit = true;
							continue;
						}
						if (
							aborted ||
							error instanceof ClosedSocketSessionError ||
							(!limit &&
								(error instanceof CodexApiError ||
									error instanceof CodexProtocolError ||
									error instanceof ProviderStreamEventCallbackError))
						)
							throw error;
						appendAssistantMessageDiagnostic(
							output,
							createAssistantMessageDiagnostic("provider_transport_failure", error, {
								configuredTransport: transport,
								...(emitted ? {} : { fallbackTransport: "sse" }),
								eventsEmitted: emitted,
								phase: emitted ? "after_message_stream_start" : "before_message_stream_start",
								requestBytes: new TextEncoder().encode(json).byteLength,
							}),
						);
						recordWebsocketFailure(session, error);
						if (emitted) throw error;
						recordWebsocketFallback(session);
						break;
					}
					if (options.signal?.aborted) throw new Error("Request was aborted");
					finish();
					return;
				}
			}
			const response = await http(codexUrl(model.baseUrl), json, sseHeaders, model, options, timeout);
			if (!response.body) throw new Error("No response body");
			start();
			await consumeResponses(
				codexEvents(codexSSE(response, options.signal), output, model, streamObserver(options)),
			);
			if (options.signal?.aborted) throw new Error("Request was aborted");
			finish();
		} catch (cause) {
			try {
				recordFailedResponse(cause);
			} catch (invalidUsage) {
				appendAssistantMessageDiagnostic(
					output,
					createAssistantMessageDiagnostic("invalid_response_usage", invalidUsage),
				);
			}
			const error = ResponseObserverError.unwrap(cause, output);
			output.stopReason = options.signal?.aborted ? "aborted" : "error";
			output.errorMessage = formatProviderError(normalizeProviderError(error));
			events.push({ type: "error", reason: output.stopReason, error: output });
		} finally {
			events.end();
		}
	})();
	return events;
};
export const streamSimple: StreamFunction<"openai-codex-responses", SimpleStreamOptions> = (
	model,
	context,
	options,
) => {
	const apiKey = options?.apiKey;
	if (!apiKey) throw new Error(`No API key for provider: ${model.provider}`);
	const base = buildBaseOptions(model, context, options, apiKey);
	const level = options?.reasoning ? clampThinkingLevel(model, options.reasoning) : "off";
	return stream(model, context, {
		...base,
		...(level === "off"
			? model.reasoning && { reasoningEffort: "none" }
			: level !== undefined && { reasoningEffort: level }),
	});
};
