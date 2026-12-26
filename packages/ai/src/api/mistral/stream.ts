import { textBlocks } from "../shared/text-blocks.ts";
import { streamCounters, streamUsage } from "../../internal/stream-usage.ts";
import { isJsonObject, isRecord } from "../../internal/is-record.ts";
import { inputTokens } from "../../internal/usage.ts";
import type { AssistantMessage, Model, StreamOptions } from "../../types.ts";
import type { AssistantMessageEventStream } from "../../utils/event-stream.ts";
import { ToolCallArgumentsStream } from "../../utils/streaming-json.ts";
import type { MistralChunk } from "./http.ts";
import { mistralToolId } from "./request.ts";
function cachedTokens(usage: Record<string, unknown>): unknown {
	const field = (details: unknown, name: string) => (isRecord(details) ? details[name] : undefined);
	return (
		field(usage.promptTokensDetails, "cachedTokens") ??
		field(usage.prompt_tokens_details, "cached_tokens") ??
		field(usage.promptTokenDetails, "cachedTokens") ??
		field(usage.prompt_token_details, "cached_tokens") ??
		usage.numCachedTokens ??
		usage.num_cached_tokens
	);
}
export async function consumeMistral(
	source: AsyncIterable<MistralChunk>,
	model: Model<"mistral-conversations">,
	output: AssistantMessage,
	events: AssistantMessageEventStream,
	observer: StreamOptions["onProviderStreamEvent"],
): Promise<void> {
	const { append, endBlock } = textBlocks(output, events);
	// Parser ownership follows the output position across draft replacements.
	const argumentsByCall = new Map<number, ToolCallArgumentsStream>();
	const blocks = output.content;
	const tools = new Map<string | number, number>();
	let latest: number | undefined;
	let promptTokens: number | undefined;
	for await (const chunk of source) {
		await observer?.(chunk, model);
		if (chunk.id) output.responseId ||= chunk.id;
		if (chunk.usage) {
			const previous = output.usage;
			const { count } = streamCounters(chunk.usage.prompt_tokens, chunk.usage.completion_tokens);
			if (chunk.usage.prompt_tokens !== undefined)
				promptTokens = count(chunk.usage.prompt_tokens, inputTokens(previous));
			const cacheRead = count(cachedTokens(chunk.usage), previous.cacheRead);
			const prompt = promptTokens ?? cacheRead;
			const cached = Math.min(prompt, cacheRead);
			output.usage = streamUsage(
				model,
				previous,
				{
					input: prompt - cached,
					output: count(chunk.usage.completion_tokens, previous.output),
					cacheRead: cached,
					cacheWrite: 0,
				},
				chunk.usage.total_tokens,
			);
		}
		const choice = chunk.choices[0];
		if (!choice) continue;
		const reason = choice.finish_reason;
		if (reason) {
			output.rawStopReason = reason;
			output.stopReason =
				reason === "stop"
					? "stop"
					: reason === "length" || reason === "model_length"
						? "length"
						: reason === "tool_calls"
							? "toolUse"
							: "error";
			if (output.stopReason === "error") output.errorMessage = `Provider stopped with: ${reason}`;
		}
		const delta = choice.delta;
		if (!delta) continue;
		if (typeof delta.content === "string") append("text", delta.content);
		else
			for (const item of delta.content ?? []) {
				if (typeof item === "string") append("text", item);
				else if (item.type === "thinking")
					append(
						"thinking",
						(item.thinking ?? [])
							.map((part) => part.text ?? "")
							.filter(Boolean)
							.join(""),
					);
				else if (item.type === "text") append("text", item.text ?? "");
			}
		for (const call of delta.tool_calls ?? []) {
			const rawArgs = call.function.arguments;
			if (rawArgs != null && typeof rawArgs !== "string" && !isJsonObject(rawArgs))
				throw new Error("Invalid Mistral tool arguments");
			endBlock();
			const explicitId = call.id && call.id !== "null" ? call.id : undefined;
			const id = explicitId ?? mistralToolId(`toolcall:${call.index ?? 0}`);
			// Continuations can identify an existing call by either field.
			let position = explicitId === undefined ? undefined : tools.get(explicitId);
			if (position === undefined && call.index != null) position = tools.get(call.index);
			if (call.index == null && explicitId === undefined) position = latest;
			let block = position === undefined ? undefined : blocks[position];
			if (
				position !== undefined &&
				block?.type === "toolCall" &&
				explicitId !== undefined &&
				block.id !== explicitId &&
				!tools.has(block.id) &&
				(!call.function.name || !block.name || call.function.name === block.name)
			) {
				block.id = explicitId;
			}
			if (
				position === undefined ||
				block?.type !== "toolCall" ||
				(explicitId !== undefined && block.id !== explicitId)
			) {
				block = { type: "toolCall", id, name: call.function.name ?? "", arguments: {} };
				position = blocks.push(block) - 1;
				argumentsByCall.set(position, new ToolCallArgumentsStream());
				events.push({ type: "toolcall_start", contentIndex: position, partial: output });
			} else if (!block.name && call.function.name) {
				block.name = call.function.name;
			}
			latest = position;
			if (call.index != null) tools.set(call.index, position);
			if (explicitId) tools.set(explicitId, position);
			const text = typeof rawArgs === "string" ? rawArgs : rawArgs == null ? "" : JSON.stringify(rawArgs);
			if (text !== "") {
				const parser = argumentsByCall.get(position);
				if (!parser) throw new Error("Missing tool argument stream");
				block.arguments = parser.append(text);
				events.push({
					type: "toolcall_delta",
					contentIndex: position,
					delta: text,
					partial: output,
				});
			}
		}
	}
	endBlock();
	for (const [position, parser] of argumentsByCall) {
		const block = blocks[position];
		if (block?.type !== "toolCall") continue;
		Object.assign(block, parser.finish());
		events.push({
			type: "toolcall_end",
			contentIndex: position,
			toolCall: block,
			partial: output,
		});
	}
}
