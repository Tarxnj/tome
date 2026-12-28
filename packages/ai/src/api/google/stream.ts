import { cancelStream } from "../../utils/abort.ts";
import { requestPayload } from "../../internal/request-payload.ts";
import {
	responseDeadline,
	waitForHeaders,
	observeResponse,
	streamObserver,
	interruptibleBody,
	ResponseObserverError,
} from "../../internal/stream-cleanup.ts";
import { textBlocks } from "../shared/text-blocks.ts";
import { pendingAssistantMessage } from "../../internal/assistant-message.ts";
import { isJsonObject } from "../../internal/is-record.ts";
import { checkedTokenTotal, inputTokens } from "../../internal/usage.ts";
import type { GoogleGenAI } from "@google/genai";
import { streamCounters, streamUsage } from "../../internal/stream-usage.ts";
import type { AssistantMessage, Model, ToolCall, TranscriptContext } from "../../types.ts";
import { formatProviderError, normalizeProviderError } from "../../utils/error-body.ts";
import { AssistantMessageEventStream } from "../../utils/event-stream.ts";
import {
	formatGooglePromptBlockError,
	isThinkingPart,
	mapStopReason,
	retainThoughtSignature,
	retryGoogleRequest,
} from "./protocol.ts";
import { googleRequest } from "./request.ts";
import type { GoogleOptions } from "../shared/options.ts";
function googleFetch(
	model: Model<"google-generative-ai" | "google-vertex">,
	options: GoogleOptions,
	lifetime: AbortSignal,
	output: AssistantMessage,
): typeof globalThis.fetch {
	const { signal: caller, timeoutMs, fetch = globalThis.fetch } = options;
	if (!caller && !timeoutMs && !options.onResponse && !options.onProviderStreamEvent) return fetch;
	return async (input, init) => {
		const { signal, clear } = responseDeadline("Google", timeoutMs, caller, init?.signal, lifetime);
		let response: Response;
		try {
			response = await waitForHeaders(fetch(input, { ...init, signal }), signal);
		} finally {
			clear();
		}
		try {
			if (response.ok) await observeResponse(response, model, options, signal);
			return interruptibleBody(response, signal);
		} catch (error) {
			cancelStream(response.body);
			// The SDK supplies its own error message for non-Error rejections.
			if (error instanceof ResponseObserverError && !(error.cause instanceof Error))
				throw ResponseObserverError.unwrap(error, output);
			throw error;
		}
	};
}
let nextToolId = 0;

export function googleStream(
	model: Model<"google-generative-ai" | "google-vertex">,
	context: TranscriptContext,
	options: GoogleOptions,
	createClient: (fetch: typeof globalThis.fetch) => GoogleGenAI,
): AssistantMessageEventStream {
	const events = new AssistantMessageEventStream();
	const output = pendingAssistantMessage(model);
	void (async () => {
		const { append, endBlock } = textBlocks(output, events);
		const index = () => output.content.length - 1;
		const lifetime = new AbortController();
		try {
			const client = createClient(googleFetch(model, options, lifetime.signal, output));
			const payload = await requestPayload(options, model, googleRequest(model, context, options));
			const source = await retryGoogleRequest(() => client.models.generateContentStream(payload), model, options);
			const toolIds = new Set<string>();
			const providerName = model.api === "google-vertex" ? "Google Vertex" : "Google";
			let received = 0;
			let blocked: string | undefined;
			events.push({ type: "start", partial: output });
			const observe = streamObserver(options);
			for await (const chunk of source) {
				await observe?.(chunk, model);
				received++;
				if (chunk.promptFeedback?.blockReason && blocked === undefined)
					blocked = formatGooglePromptBlockError(providerName, chunk.promptFeedback);
				if (chunk.responseId !== undefined) output.responseId ||= chunk.responseId;
				const candidate = chunk.candidates?.[0];
				for (const part of candidate?.content?.parts ?? []) {
					if (part.text !== undefined)
						append(isThinkingPart(part) ? "thinking" : "text", part.text, part.thoughtSignature);
					if (part.functionCall) {
						endBlock();
						const call = part.functionCall;
						const thoughtSignature = retainThoughtSignature(undefined, part.thoughtSignature);
						const args = call.args ?? {};
						if (!isJsonObject(args)) throw new Error("Tool arguments must be a JSON object");
						let id = call.id;
						while (typeof id !== "string" || !id || toolIds.has(id)) {
							id = `${(call.name || "tool").slice(0, 32)}_${Date.now()}_${++nextToolId}`;
						}
						toolIds.add(id);
						const toolCall: ToolCall = {
							type: "toolCall",
							id,
							name: call.name || "",
							arguments: args,
							...(thoughtSignature ? { thoughtSignature } : {}),
						};
						output.content.push(toolCall);
						events.push({ type: "toolcall_start", contentIndex: index(), partial: output });
						events.push({
							type: "toolcall_delta",
							contentIndex: index(),
							delta: JSON.stringify(toolCall.arguments),
							partial: output,
						});
						events.push({ type: "toolcall_end", contentIndex: index(), toolCall, partial: output });
					}
				}
				if (candidate?.finishReason) {
					output.rawStopReason = candidate.finishReason;
					output.stopReason = mapStopReason(candidate.finishReason);
					if (output.stopReason === "stop" && output.content.some((block) => block.type === "toolCall"))
						output.stopReason = "toolUse";
				}
				const usage = chunk.usageMetadata;
				if (usage) {
					const previous = output.usage;
					const { count } = streamCounters(usage.promptTokenCount, usage.candidatesTokenCount);
					const cacheRead = count(usage.cachedContentTokenCount, previous.cacheRead);
					const prompt = count(usage.promptTokenCount, inputTokens(previous));
					const reasoning = count(usage.thoughtsTokenCount, previous.reasoning);
					const candidates = count(usage.candidatesTokenCount, previous.output - (previous.reasoning ?? 0));
					output.usage = streamUsage(
						model,
						previous,
						{
							input: Math.max(0, prompt - cacheRead),
							output: checkedTokenTotal(candidates + reasoning),
							cacheRead,
							cacheWrite: 0,
							reasoning,
						},
						usage.totalTokenCount,
					);
				}
			}
			endBlock();
			if (options.signal?.aborted) throw new Error("Request was aborted");
			if (output.stopReason === "pending") {
				if (blocked) throw new Error(blocked);
				throw new Error(
					`${providerName} stream ended without a finish reason after receiving ${received} ${received === 1 ? "chunk" : "chunks"}`,
				);
			}
			if (output.stopReason === "error" || output.stopReason === "aborted")
				throw new Error(
					output.rawStopReason ? `Provider stopped with: ${output.rawStopReason}` : "An unknown error occurred",
				);
			events.push({ type: "done", reason: output.stopReason, message: output });
		} catch (cause) {
			const error = ResponseObserverError.unwrap(cause, output);
			lifetime.abort();
			output.stopReason = options.signal?.aborted ? "aborted" : "error";
			output.errorMessage = formatProviderError(normalizeProviderError(error));
			events.push({ type: "error", reason: output.stopReason, error: output });
		} finally {
			events.end();
		}
	})();
	return events;
}
