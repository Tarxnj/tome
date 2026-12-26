import { observeResponse, streamObserver, ResponseObserverError } from "../../internal/stream-cleanup.ts";
import { pendingAssistantMessage } from "../../internal/assistant-message.ts";
import { checkedTokenTotal, isTokenCount } from "../../internal/usage.ts";
import {
	BedrockRuntimeServiceException,
	CacheTTL,
	type ConverseStreamMetadataEvent,
	type ConverseStreamCommandOutput,
} from "@aws-sdk/client-bedrock-runtime";
import { streamCounters, streamUsage } from "../../internal/stream-usage.ts";
import type { AssistantMessage, JsonObject, Model, TextContent, ThinkingContent, ToolCall } from "../../types.ts";
import { appendAssistantMessageDiagnostic } from "../../utils/diagnostics.ts";
import { formatProviderError, normalizeProviderError } from "../../utils/error-body.ts";
import { AssistantMessageEventStream } from "../../utils/event-stream.ts";
import { ToolCallArgumentsStream } from "../../utils/streaming-json.ts";
import type { BedrockOptions } from "../shared/options.ts";
type StreamingBlock = TextContent | ThinkingContent | ToolCall;
type OpenBlock = { block: StreamingBlock; arguments?: ToolCallArgumentsStream; redactedChunks?: Uint8Array[] };
function bounded(value: unknown): string | undefined {
	return typeof value === "string" && value.trim().length > 0 && value.trim().length <= 200 ? value.trim() : undefined;
}
function failure(output: AssistantMessage, error: unknown, requestId?: string): void {
	const core = formatProviderError(normalizeProviderError(error));
	const prefixes: Record<string, string> = {
		InternalServerException: "Internal server error",
		ModelStreamErrorException: "Model stream error",
		ValidationException: "Validation error",
		ThrottlingException: "Throttling error",
		ServiceUnavailableException: "Service unavailable",
	};
	output.errorMessage = `${error instanceof BedrockRuntimeServiceException ? `${prefixes[error.name] ?? error.name}: ` : ""}${core}${/data retention mode/i.test(core) ? " See https://docs.aws.amazon.com/bedrock/latest/userguide/data-retention.html for supported data retention modes." : ""}`;
	if (output.stopReason !== "error") return;
	const metadata = error !== null && typeof error === "object" && "$metadata" in error ? error.$metadata : undefined;
	const details: JsonObject = {};
	if (metadata && typeof metadata === "object") {
		if ("httpStatusCode" in metadata && typeof metadata.httpStatusCode === "number")
			details.status = metadata.httpStatusCode;
		if ("requestId" in metadata) requestId = bounded(metadata.requestId) ?? requestId;
	}
	if (requestId !== undefined) details.requestId = requestId;
	const code = error instanceof Error && error.name.endsWith("Exception") ? bounded(error.name) : undefined;
	if (code !== undefined) details.errorCode = code;
	if (Object.keys(details).length)
		appendAssistantMessageDiagnostic(output, { type: "bedrock_response_failure", timestamp: Date.now(), details });
}
function usage(
	event: ConverseStreamMetadataEvent,
	model: Model<"bedrock-converse-stream">,
	output: AssistantMessage,
): void {
	const source = event.usage;
	if (!source) return;
	const previous = output.usage;
	const { count, complete } = streamCounters(source.inputTokens, source.outputTokens);
	let cacheWrite1h = complete ? undefined : previous.cacheWrite1h;
	if (source.cacheDetails) {
		cacheWrite1h = 0;
		for (const detail of source.cacheDetails) {
			if (detail.ttl !== CacheTTL.ONE_HOUR || (complete && detail.inputTokens === undefined)) continue;
			if (!isTokenCount(detail.inputTokens)) {
				cacheWrite1h = previous.cacheWrite1h;
				break;
			}
			cacheWrite1h = checkedTokenTotal(cacheWrite1h + detail.inputTokens);
		}
	}
	output.usage = streamUsage(
		model,
		previous,
		{
			input: count(source.inputTokens, previous.input),
			output: count(source.outputTokens, previous.output),
			cacheRead: count(source.cacheReadInputTokens, previous.cacheRead),
			cacheWrite: count(source.cacheWriteInputTokens, previous.cacheWrite),
			...(cacheWrite1h !== undefined && { cacheWrite1h }),
		},
		source.totalTokens,
	);
}
function flush(slot: OpenBlock): void {
	const block = slot.block;
	if (block.type !== "thinking" || !slot.redactedChunks) return;
	let binary = "";
	for (const bytes of slot.redactedChunks)
		for (let offset = 0; offset < bytes.length; offset += 0x8000)
			binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
	block.thinkingSignature = btoa(binary);
	delete slot.redactedChunks;
}
export function bedrockStream(
	model: Model<"bedrock-converse-stream">,
	options: BedrockOptions,
	setup: (
		output: AssistantMessage,
	) => Promise<{ response: ConverseStreamCommandOutput; observed: boolean; cleanup?: () => void }>,
): AssistantMessageEventStream {
	const events = new AssistantMessageEventStream();
	const output = pendingAssistantMessage(model);
	void (async () => {
		const blocks: StreamingBlock[] = output.content;
		const open = new Map<number | undefined, OpenBlock>();
		let requestId: string | undefined;
		let cleanup: (() => void) | undefined;
		const add = (index: number | undefined, block: StreamingBlock): StreamingBlock => {
			if (open.has(index)) throw new Error(`Duplicate Bedrock block at index ${index}`);
			open.set(index, { block, ...(block.type === "toolCall" && { arguments: new ToolCallArgumentsStream() }) });
			blocks.push(block);
			const contentIndex = output.content.length - 1;
			events.push({
				type:
					block.type === "text" ? "text_start" : block.type === "thinking" ? "thinking_start" : "toolcall_start",
				contentIndex,
				partial: output,
			});
			return block;
		};
		try {
			const opened = await setup(output);
			cleanup = opened.cleanup;
			const { response, observed } = opened;
			requestId = bounded(response.$metadata.requestId);
			if (!observed && response.$metadata.httpStatusCode !== undefined)
				await observeResponse(
					{
						status: response.$metadata.httpStatusCode,
						headers: response.$metadata.requestId ? { "x-amzn-requestid": response.$metadata.requestId } : {},
					},
					model,
					options,
				);
			if (!response.stream) throw new Error("Missing Bedrock response stream");
			const observe = streamObserver(options);
			for await (const item of response.stream) {
				await observe?.(item, model);
				if (item.messageStart) {
					if (item.messageStart.role !== "assistant")
						throw new Error("Unexpected assistant message start but got user message start instead");
					events.push({ type: "start", partial: output });
				} else if (item.contentBlockStart) {
					const tool = item.contentBlockStart.start?.toolUse;
					if (tool)
						add(item.contentBlockStart.contentBlockIndex, {
							type: "toolCall",
							id: tool.toolUseId || "",
							name: tool.name || "",
							arguments: {},
						});
				} else if (item.contentBlockDelta) {
					const { delta, contentBlockIndex } = item.contentBlockDelta;
					let slot = open.get(contentBlockIndex);
					let block = slot?.block;
					if (delta?.text !== undefined) {
						block ??= add(contentBlockIndex, { type: "text", text: "" });
						if (block.type === "text") {
							block.text += delta.text;
							events.push({
								type: "text_delta",
								contentIndex: blocks.indexOf(block),
								delta: delta.text,
								partial: output,
							});
						}
					} else if (delta?.toolUse && slot && block?.type === "toolCall") {
						if (!slot.arguments) throw new Error("Missing tool argument stream");
						block.arguments = slot.arguments.append(delta.toolUse.input || "");
						events.push({
							type: "toolcall_delta",
							contentIndex: blocks.indexOf(block),
							delta: delta.toolUse.input || "",
							partial: output,
						});
					} else if (delta?.reasoningContent) {
						block ??= add(contentBlockIndex, { type: "thinking", thinking: "", thinkingSignature: "" });
						slot = open.get(contentBlockIndex);
						if (!slot) throw new Error("Missing reasoning block");
						const contentIndex = blocks.indexOf(block),
							reasoning = delta.reasoningContent;
						if (block.type !== "thinking") continue;
						if (reasoning.text) {
							block.thinking += reasoning.text;
							events.push({ type: "thinking_delta", contentIndex, delta: reasoning.text, partial: output });
						}
						if (reasoning.signature && !block.redacted)
							block.thinkingSignature = (block.thinkingSignature || "") + reasoning.signature;
						if (reasoning.redactedContent?.length) {
							if (!block.redacted) {
								block.redacted = true;
								block.thinkingSignature = "";
								block.thinking += "[Reasoning redacted]";
								events.push({
									type: "thinking_delta",
									contentIndex,
									delta: "[Reasoning redacted]",
									partial: output,
								});
							}
							slot.redactedChunks ??= [];
							slot.redactedChunks.push(reasoning.redactedContent);
						}
					}
				} else if (item.contentBlockStop) {
					const target = item.contentBlockStop.contentBlockIndex;
					const slot = open.get(target);
					open.delete(target);
					const block = slot?.block;
					const contentIndex = block === undefined ? -1 : blocks.indexOf(block);
					if (!block) continue;
					if (block.type === "text")
						events.push({ type: "text_end", contentIndex, content: block.text, partial: output });
					else if (block.type === "thinking") {
						flush(slot);
						events.push({ type: "thinking_end", contentIndex, content: block.thinking, partial: output });
					} else {
						if (!slot.arguments) throw new Error("Missing tool argument stream");
						Object.assign(block, slot.arguments.finish());
						events.push({ type: "toolcall_end", contentIndex, toolCall: block, partial: output });
					}
				} else if (item.messageStop) {
					const reason = item.messageStop.stopReason;
					if (reason !== undefined) output.rawStopReason = reason;
					output.stopReason =
						reason === "end_turn" || reason === "stop_sequence"
							? "stop"
							: reason === "max_tokens" || reason === "model_context_window_exceeded"
								? "length"
								: reason === "tool_use"
									? "toolUse"
									: "error";
					if (output.stopReason === "error" && reason) output.errorMessage = `Provider stopped with: ${reason}`;
				} else if (item.metadata) usage(item.metadata, model, output);
				else
					for (const key of [
						"internalServerException",
						"modelStreamErrorException",
						"validationException",
						"throttlingException",
						"serviceUnavailableException",
					] as const)
						if (item[key]) throw item[key];
			}
			if (options.signal?.aborted) throw new Error("Request was aborted");
			if (output.stopReason === "pending") throw new Error("Bedrock stream ended without a stop reason");
			if (output.stopReason === "error" || output.stopReason === "aborted")
				throw new Error(output.errorMessage || "An unknown error occurred");
			for (const slot of open.values()) {
				if (slot.block.type === "toolCall" && output.stopReason !== "length")
					throw new Error("Bedrock stream ended with an unfinished tool call");
				flush(slot);
			}
			open.clear();
			events.push({ type: "done", reason: output.stopReason, message: output });
		} catch (cause) {
			const error = ResponseObserverError.unwrap(cause, output);
			for (const slot of open.values()) flush(slot);
			open.clear();
			output.stopReason = options.signal?.aborted ? "aborted" : "error";
			failure(output, error, requestId);
			events.push({ type: "error", reason: output.stopReason, error: output });
		} finally {
			cleanup?.();
			events.end();
		}
	})();
	return events;
}
