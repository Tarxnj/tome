import { limitPromptCacheOverride } from "../../internal/openai-prompt-cache.ts";
import { observeResponse, streamObserver, ResponseObserverError } from "../../internal/stream-cleanup.ts";
import { requestPayload } from "../../internal/request-payload.ts";
import { cancelStream } from "../../utils/abort.ts";
import { emptyUsage } from "../../internal/assistant-message.ts";
import type OpenAI from "openai";
import type { ResponseCreateParamsStreaming } from "openai/resources/responses/responses.js";
import type { Api, AssistantMessage, Model, StreamOptions, Usage } from "../../types.ts";
import { formatProviderError, normalizeProviderError } from "../../utils/error-body.ts";
import { AssistantMessageEventStream } from "../../utils/event-stream.ts";
import { retryProviderRequest } from "../../utils/provider-retry.ts";
import { resolveSamplingParams } from "../shared/simple-options.ts";
import type { OpenAIResponsesOptions } from "../shared/options.ts";
import { type OpenAIResponsesStreamOptions, processResponsesStream, responseEffort } from "./responses-codec.ts";

interface PreparedRequest {
	client: Pick<OpenAI, "responses">;
	body: ResponseCreateParamsStreaming;
	parsing?: OpenAIResponsesStreamOptions;
}
export function requestedEffort(model: Model<Api>, level: OpenAIResponsesOptions["reasoningEffort"]) {
	if (!level || level === "none") return;
	const mapped = model.thinkingLevelMap?.[level];
	if (mapped === null && model.api === "azure-openai-responses") return level;
	return mapped === undefined ? level : mapped;
}

export function applyResponseReasoning(
	body: ResponseCreateParamsStreaming,
	model: Model<"openai-responses" | "azure-openai-responses">,
	options: Pick<OpenAIResponsesOptions, "reasoningEffort" | "reasoningSummary" | "samplingParams" | "cacheRetention">,
	configurationUpdateEffort?: string,
) {
	const { reasoningEffort, reasoningSummary } = options;
	const level =
		reasoningEffort === "none" ? undefined : (reasoningEffort ?? (reasoningSummary ? "medium" : undefined));
	if (model.reasoning) {
		if (level) {
			const effort =
				configurationUpdateEffort !== undefined
					? "medium"
					: reasoningEffort
						? requestedEffort(model, reasoningEffort)
						: level;
			if (effort != null) {
				body.reasoning = {
					...responseEffort(effort),
					summary: reasoningSummary === undefined ? "auto" : reasoningSummary,
				};
				body.include = ["reasoning.encrypted_content"];
			}
		} else if (model.provider !== "github-copilot" && model.thinkingLevelMap?.off !== null) {
			body.reasoning = responseEffort(model.thinkingLevelMap?.off ?? "none");
		}
		if (model.provider === "xai") body.include = ["reasoning.encrypted_content"];
	}
	const sampling = resolveSamplingParams(model, level ?? "off", options.samplingParams);
	if (!sampling) return;
	if (model.compat?.supportsMaxOutputTokens === false) delete sampling.max_output_tokens;
	limitPromptCacheOverride(sampling, options.cacheRetention, model.compat?.promptCacheKeyMode);
	Object.assign(body, sampling);
}

export function applyResponseTier(
	{ cost }: Usage,
	tier: ResponseCreateParamsStreaming["service_tier"],
	modelId: string,
): void {
	const factor = tier === "flex" ? 0.5 : tier === "priority" ? (modelId === "gpt-5.5" ? 2.5 : 2) : 1;
	if (factor === 1) return;
	cost.input *= factor;
	cost.output *= factor;
	cost.cacheRead *= factor;
	cost.cacheWrite *= factor;
	cost.total = cost.input + cost.output + cost.cacheRead + cost.cacheWrite;
}

export function createResponsesRequest<A extends Api>({
	model,
	options,
	label,
	errorPrefix,
	prepare,
	providerThinkingLevel,
	formatError,
}: {
	model: Model<A>;
	options: StreamOptions;
	label: string;
	errorPrefix: string;
	prepare: () => PreparedRequest;
	providerThinkingLevel?: string;
	formatError?: (message: string) => string;
}): AssistantMessageEventStream {
	const events = new AssistantMessageEventStream();
	const output: AssistantMessage = {
		role: "assistant",
		content: [],
		api: model.api,
		provider: model.provider,
		model: model.id,
		...(providerThinkingLevel === undefined ? {} : { providerThinkingLevel }),
		usage: emptyUsage(),
		stopReason: "pending",
		timestamp: Date.now(),
	};
	void (async () => {
		let responseBody: ReadableStream<Uint8Array> | null | undefined;
		try {
			const prepared = prepare();
			const body = await requestPayload(options, model, prepared.body);
			const requestOptions = {
				...(options.signal ? { signal: options.signal } : {}),
				...(options.timeoutMs !== undefined ? { timeout: options.timeoutMs } : {}),
				maxRetries: 0,
			};
			const { data, response } = await retryProviderRequest(
				() => prepared.client.responses.create(body, requestOptions).withResponse(),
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
			await processResponsesStream(data, output, events, model, {
				...prepared.parsing,
				onProviderStreamEvent: streamObserver(options),
			});
			if (options.signal?.aborted) throw new Error("Request was aborted");
			if (output.stopReason === "pending") throw new Error(`${label} Responses stream ended without a stop reason`);
			if (output.stopReason === "error" || output.stopReason === "aborted")
				throw new Error(output.errorMessage || "An unknown error occurred");
			events.push({ type: "done", reason: output.stopReason, message: output });
		} catch (cause) {
			const error = ResponseObserverError.unwrap(cause, output);
			output.stopReason = options.signal?.aborted ? "aborted" : "error";
			const message = formatProviderError(normalizeProviderError(error), errorPrefix);
			output.errorMessage = formatError ? formatError(message) : message;
			events.push({ type: "error", reason: output.stopReason, error: output });
		} finally {
			cancelStream(responseBody);
			events.end();
		}
	})();
	return events;
}
