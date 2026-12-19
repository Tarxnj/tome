import { cancelStream, readResponseText, waitForHeaders } from "../../internal/stream-cleanup.ts";
import { emptyUsage } from "../../internal/assistant-message.ts";
import { readInteractionEvent } from "./interaction-event.ts";
import { calculateCost, clampThinkingLevel } from "../../model-registry.ts";
import type { AssistantMessage, SimpleStreamOptions, StreamFunction } from "../../types.ts";
import { getIdentityHeaders } from "../../utils/client-identity.ts";
import { AssistantMessageEventStream } from "../../utils/event-stream.ts";
import { headersToRecord, providerHeadersToRecord } from "../../utils/headers.ts";
import { parseToolCallArguments, parseStreamingJson } from "../../utils/json-parse.ts";
import { retryProviderRequest } from "../../utils/provider-retry.ts";
import { readSseFrames } from "../../utils/sse.ts";
import type { GoogleInteractionsOptions } from "../shared/options.ts";
import { buildBaseOptions } from "../shared/simple-options.ts";
import { resolveGoogleThinkingLevel } from "./protocol.ts";
import { interactionRequest } from "./interaction-request.ts";

export type { GoogleInteractionsOptions } from "../shared/options.ts";

export const stream: StreamFunction<"google-interactions", GoogleInteractionsOptions> = (
	model,
	context,
	options = {},
) => {
	const events = new AssistantMessageEventStream();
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
	void (async () => {
		try {
			const headers = new Headers(
				providerHeadersToRecord(
					getIdentityHeaders(model, options.identity),
					{ "content-type": "application/json", accept: "text/event-stream" },
					model.headers,
					options.headers,
				),
			);
			if (!headers.has("authorization")) throw new Error("Google AI Ultra requires a signed-in plan account");
			const request = interactionRequest(model, context, options);
			const body = JSON.stringify((await options.onPayload?.(request, model)) ?? request);
			const url = `${model.baseUrl.replace(/\/+$/, "")}/interactions:createPerUserQuota`;
			const response = await retryProviderRequest(async () => {
				const deadline = new AbortController();
				const timer =
					options.timeoutMs && options.timeoutMs > 0
						? setTimeout(() => deadline.abort(new Error("Google response headers timed out")), options.timeoutMs)
						: undefined;
				const signal = options.signal ? AbortSignal.any([options.signal, deadline.signal]) : deadline.signal;
				let res: Response;
				try {
					const pending = (options.fetch ?? fetch)(url, { method: "POST", headers, body, signal });
					res = await waitForHeaders(pending, signal);
				} finally {
					clearTimeout(timer);
				}
				try {
					await options.onResponse?.({ status: res.status, headers: headersToRecord(res.headers) }, model);
					options.signal?.throwIfAborted();
				} catch (error) {
					await cancelStream(res.body);
					throw error;
				}
				if (!res.ok) {
					const detail = await readResponseText(res, options.signal);
					const error = new Error(`Google AI Ultra (${res.status}): ${detail || res.statusText}`);
					if (
						res.status === 429 &&
						(/monthly|per.?month|not (?:available|included).*plan|limit:\s*0|["']quotaValue["']\s*:\s*["']?0/i.test(
							detail,
						) ||
							Number(res.headers.get("retry-after")) >= 300)
					)
						throw new Error(`Google AI Ultra plan limit: ${detail || res.statusText}`);
					throw Object.assign(error, { status: res.status, headers: res.headers });
				}
				return res;
			}, options);
			if (!response.body) throw new Error("Google returned an empty interaction stream");
			const open = new Map<number, { index: number; args: string }>();
			events.push({ type: "start", partial: output });
			for await (const frame of readSseFrames(response.body, options.signal)) {
				const raw: unknown = JSON.parse(frame.data);
				const event = readInteractionEvent(raw);
				await options.onProviderStreamEvent?.(raw, model);
				if (!event) continue;
				if (event.event_type === "error") throw new Error(event.error?.message ?? "Google interaction failed");
				if (event.event_type === "interaction.completed") {
					const end = event.interaction;
					if (end.status === "completed")
						output.stopReason = output.content.some((b) => b.type === "toolCall") ? "toolUse" : "stop";
					else if (end.status === "requires_action") output.stopReason = "toolUse";
					else if (end.status === "incomplete") output.stopReason = "length";
					else throw new Error(`Google interaction ended with status ${end.status}`);
					if (end.id !== undefined) output.responseId = end.id;
					if (end.usage) {
						const usage = end.usage;
						output.usage.cacheRead = usage.total_cached_tokens ?? 0;
						output.usage.input = Math.max(0, (usage.total_input_tokens ?? 0) - output.usage.cacheRead);
						output.usage.reasoning = usage.total_thought_tokens ?? 0;
						output.usage.output = (usage.total_output_tokens ?? 0) + output.usage.reasoning;
						output.usage.totalTokens =
							usage.total_tokens ?? output.usage.input + output.usage.output + output.usage.cacheRead;
						calculateCost(model, output.usage);
					}
					break;
				}
				if (event.event_type === "step.start") {
					const index = output.content.length;
					const { step } = event;
					if (step.type === "model_output") {
						output.content.push({ type: "text", text: "" });
						events.push({ type: "text_start", contentIndex: index, partial: output });
					} else if (step.type === "thought") {
						output.content.push({
							type: "thinking",
							thinking: "",
							...(step.signature !== undefined && { thinkingSignature: step.signature }),
						});
						events.push({ type: "thinking_start", contentIndex: index, partial: output });
					} else if (step.type === "function_call") {
						output.content.push({
							type: "toolCall",
							id: step.id ?? `call-${event.index}`,
							name: step.name ?? "",
							arguments: step.arguments ?? {},
						});
						events.push({ type: "toolcall_start", contentIndex: index, partial: output });
					} else continue;
					open.set(event.index, { index, args: "" });
				} else if (event.event_type === "step.delta" || event.event_type === "step.stop") {
					const item = open.get(event.index);
					if (!item) continue;
					const contentIndex = item.index;
					const block = output.content[contentIndex];
					if (!block) throw new Error("Missing content for interaction step");
					if (event.event_type === "step.stop") {
						if (block.type === "text")
							events.push({ type: "text_end", contentIndex, content: block.text, partial: output });
						if (block.type === "thinking")
							events.push({ type: "thinking_end", contentIndex, content: block.thinking, partial: output });
						if (block.type === "toolCall") {
							if (item.args) Object.assign(block, parseToolCallArguments(item.args));
							events.push({ type: "toolcall_end", contentIndex, toolCall: block, partial: output });
						}
						open.delete(event.index);
					} else {
						const delta = event.delta;
						if (block.type === "text" && delta.type === "text" && delta.text) {
							block.text += delta.text;
							events.push({ type: "text_delta", contentIndex, delta: delta.text, partial: output });
						}
						if (block.type === "thinking" && delta.type === "thought_signature")
							block.thinkingSignature = (block.thinkingSignature ?? "") + (delta.signature ?? "");
						if (
							block.type === "thinking" &&
							delta.type === "thought_summary" &&
							delta.content?.type === "text" &&
							delta.content.text
						) {
							block.thinking += delta.content.text;
							events.push({ type: "thinking_delta", contentIndex, delta: delta.content.text, partial: output });
						}
						if (block.type === "toolCall" && delta.type === "arguments_delta" && delta.arguments) {
							item.args += delta.arguments;
							block.arguments = parseStreamingJson(item.args);
							events.push({ type: "toolcall_delta", contentIndex, delta: delta.arguments, partial: output });
						}
					}
				}
			}
			if (
				(output.stopReason !== "stop" && output.stopReason !== "toolUse" && output.stopReason !== "length") ||
				open.size
			)
				throw new Error("Google interaction ended before stream completion");
			events.push({ type: "done", reason: output.stopReason, message: output });
		} catch (error) {
			output.stopReason = options.signal?.aborted ? "aborted" : "error";
			output.errorMessage = error instanceof Error ? error.message : String(error);
			events.push({ type: "error", reason: output.stopReason, error: output });
		}
		events.end();
	})();
	return events;
};

export const streamSimple: StreamFunction<"google-interactions", SimpleStreamOptions> = (model, context, options) => {
	const level = options?.reasoning && clampThinkingLevel(model, options.reasoning);
	return stream(model, context, {
		...buildBaseOptions(model, context, options),
		...(level && level !== "off" && { thinkingLevel: resolveGoogleThinkingLevel(model, level) }),
	});
};
