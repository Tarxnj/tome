import { emitToolDelta } from "../../internal/assistant-message.ts";
import { optionalJson } from "../../internal/optional-json.ts";
import { calculateCost } from "../../internal/usage.ts";
import { responsesUsage } from "../../internal/stream-usage.ts";
import type {
	CustomTool,
	FunctionTool,
	ResponseCreateParamsStreaming,
	ResponseInput,
	ResponseInputContent,
	ResponseOutputItem,
	ResponseReasoningItem,
	ResponseStreamEvent,
} from "openai/resources/responses/responses.js";
import { Type } from "typebox";
import { Value } from "typebox/value";
import type {
	Api,
	AssistantMessage,
	ImageContent,
	Model,
	StreamOptions,
	TextContent,
	ThinkingContent,
	Tool,
	ToolCall,
	TranscriptContext,
	Usage,
} from "../../types.ts";
import type { AssistantMessageEventStream } from "../../utils/event-stream.ts";
import { appendAssistantMessageDiagnostic } from "../../utils/diagnostics.ts";
import { shortHash } from "../../utils/hash.ts";
import { ToolCallArgumentsStream } from "../../utils/streaming-json.ts";
import { sanitizeSurrogates } from "../../utils/sanitize-unicode.ts";
import { getSystemMessageText, renderSystemMessageUpdate } from "../../utils/text.ts";
import { resolveTranscript, resolveTranscriptTools, type TranscriptToolSupport } from "../../utils/transcript.ts";
import {
	appendGrammarToolInputJsonDelta,
	closeGrammarToolInputJson,
	type GrammarToolInputJsonBuffer,
	getGrammarToolInput,
	getJsonSchemaToolParameters,
	resolveGrammarConstrainedSampling,
	resolveJsonSchemaStrictSampling,
} from "../shared/constrained-sampling.ts";
import { transformMessages, wireCallId } from "../shared/transform-messages.ts";

export interface OpenAIResponsesStreamOptions {
	onProviderStreamEvent?: StreamOptions["onProviderStreamEvent"];
	serviceTier?: ResponseCreateParamsStreaming["service_tier"];
	grammarToolInputProperties?: ReadonlyMap<string, string>;
	resolveServiceTier?: (
		responseServiceTier: ResponseCreateParamsStreaming["service_tier"] | undefined,
		requestServiceTier: ResponseCreateParamsStreaming["service_tier"] | undefined,
	) => ResponseCreateParamsStreaming["service_tier"] | undefined;
	applyServiceTierPricing?: (
		usage: Usage,
		serviceTier: ResponseCreateParamsStreaming["service_tier"] | undefined,
	) => void;
}
export interface ConvertResponsesToolsOptions {
	strict?: boolean | null;
	supportsStrictMode?: boolean;
	supportsOpenAIGrammarTools?: boolean;
	toolSearchResult?: boolean;
}
export interface ConvertResponsesMessagesOptions {
	grammarToolInputProperties?: ReadonlyMap<string, string>;
	supportsMidConvoSystemMessages?: boolean;
	supportsAdditionalTools?: boolean;
	supportsToolSearch?: boolean;
	toolOptions?: ConvertResponsesToolsOptions;
	configurationUpdateEffort?: string | undefined;
}

const reasoningSignatureSchema = Type.Object({
	type: Type.Literal("reasoning"),
	id: Type.String({ minLength: 1 }),
	summary: Type.Optional(Type.Array(Type.Object({ type: Type.Literal("summary_text"), text: Type.String() }))),
	content: Type.Optional(Type.Array(Type.Object({ type: Type.Literal("reasoning_text"), text: Type.String() }))),
	encrypted_content: Type.Optional(Type.Union([Type.String(), Type.Null()])),
	status: Type.Optional(Type.Enum(["in_progress", "completed", "incomplete"])),
});
function reasoningSignature(text: string) {
	const value = optionalJson(text);
	if (!Value.Check(reasoningSignatureSchema, value)) return undefined;
	return value;
}

const signatureSchema = Type.Object({ v: Type.Literal(1), id: Type.String(), phase: Type.Optional(Type.Unknown()) });
function textSignature(
	signature: string | undefined,
): { id: string; phase?: "commentary" | "final_answer" } | undefined {
	if (!signature) return undefined;
	if (signature.startsWith("{")) {
		const parsed = optionalJson(signature);
		if (Value.Check(signatureSchema, parsed))
			return {
				id: parsed.id,
				...(parsed.phase === "commentary" || parsed.phase === "final_answer" ? { phase: parsed.phase } : {}),
			};
	}
	return { id: signature };
}
function image(image: ImageContent): Extract<ResponseInputContent, { type: "input_image" }> {
	return { type: "input_image", detail: "auto", image_url: `data:${image.mimeType};base64,${image.data}` };
}
function toolOutput(
	model: Model<Api>,
	blocks: readonly (TextContent | ImageContent)[],
): string | Extract<ResponseInputContent, { type: "input_text" | "input_image" }>[] {
	const text = blocks
		.filter((block) => block.type === "text")
		.map((block) => block.text)
		.join("\n");
	const images = blocks.filter((block) => block.type === "image");
	if (!images.length || !model.input.includes("image"))
		return sanitizeSurrogates(text.trim() ? text : images.length ? "(see attached image)" : "(no tool output)");
	return [
		...(text.trim() ? [{ type: "input_text" as const, text: sanitizeSurrogates(text) }] : []),
		...images.map(image),
	];
}
export function convertResponsesTools(
	tools: readonly Tool[],
	options: ConvertResponsesToolsOptions = {},
): (CustomTool | FunctionTool)[] {
	return tools.map((tool): CustomTool | FunctionTool => {
		const deferred = options.toolSearchResult ? { defer_loading: true } : {};
		const grammar = resolveGrammarConstrainedSampling(tool, options.supportsOpenAIGrammarTools ?? false);
		if (grammar)
			return {
				type: "custom",
				name: tool.name,
				description: tool.description,
				format: { type: "grammar", syntax: grammar.format, definition: grammar.definition },
				...deferred,
			};
		const supported = options.supportsStrictMode ?? true;
		const strict =
			resolveJsonSchemaStrictSampling(tool, supported) ?? (options.strict === undefined ? false : options.strict);
		const converted = {
			type: "function",
			name: tool.name,
			description: tool.description,
			parameters: getJsonSchemaToolParameters(tool, strict === true),
			...(supported ? { strict } : {}),
			...deferred,
		};
		// Compatible servers can reject strict, although the SDK declares it required.
		return converted as FunctionTool;
	});
}
// Compatible endpoints can map levels to names outside the SDK's built-in effort union.
export function responseEffort(value: string) {
	type Effort = NonNullable<NonNullable<ResponseCreateParamsStreaming["reasoning"]>["effort"]>;
	return { effort: value as Effort };
}
export function getResponsesToolSupport(options: {
	supportsMidConvoSystemMessages?: boolean;
	supportsAdditionalTools?: boolean;
	supportsToolSearch?: boolean;
}): TranscriptToolSupport {
	if (options.supportsMidConvoSystemMessages && options.supportsAdditionalTools) return "changes";
	return options.supportsToolSearch ? "additions" : "none";
}
export function convertResponsesMessages<A extends Api>(
	model: Model<A>,
	context: TranscriptContext,
	allowedToolCallProviders: ReadonlySet<string>,
	options: ConvertResponsesMessagesOptions = {},
): ResponseInput {
	return renderResponsesTranscript(model, context, allowedToolCallProviders, options).input;
}

export function prepareResponsesPrompt<A extends Api>(
	model: Model<A>,
	context: TranscriptContext,
	allowedToolCallProviders: ReadonlySet<string>,
	options: ConvertResponsesMessagesOptions & { effortBaseline?: "initial" } = {},
) {
	const rendered = renderResponsesTranscript(model, context, allowedToolCallProviders, options);
	return { ...rendered, requestTools: convertResponsesTools(rendered.requestTools, options.toolOptions) };
}

function renderResponsesTranscript<A extends Api>(
	model: Model<A>,
	context: TranscriptContext,
	allowedToolCallProviders: ReadonlySet<string>,
	options: ConvertResponsesMessagesOptions & { effortBaseline?: "initial" },
) {
	const transcript = resolveTranscript(context, options.supportsMidConvoSystemMessages);
	const bounded = (part: string) =>
		part
			.replace(/[^a-zA-Z0-9_-]/g, "_")
			.slice(0, 64)
			.replace(/_+$/, "") || `call_${shortHash(part)}`;
	const messages = transformMessages(transcript.messages, model, (id, _target, source) => {
		if (!allowedToolCallProviders.has(model.provider) || !id.includes("|")) return bounded(id);
		const call = wireCallId(id);
		const item = wireCallId(id.slice(call.length + 1));
		const prefix = item.startsWith("ctc_") ? "ctc_" : "fc_";
		let replayId =
			source.api !== model.api || source.provider !== model.provider ? `${prefix}${shortHash(item)}` : bounded(item);
		if (!replayId.startsWith("fc_") && !replayId.startsWith("ctc_")) replayId = bounded(`fc_${replayId}`);
		return `${bounded(call)}|${replayId}`;
	});
	const support = getResponsesToolSupport(options);
	const tools = resolveTranscriptTools(transcript.messages, support);
	const unavailable = new Set<string>();
	let declared = false,
		systemIndex = 0;
	const result: ResponseInput = [];
	let requestEffortBaseline: string | undefined;
	let previousEffort: string | undefined;
	const configuration = (effort: string) => {
		if (options.effortBaseline === "initial") {
			if (previousEffort === effort) return;
			previousEffort = effort;
			if (requestEffortBaseline === undefined) {
				requestEffortBaseline = effort;
				return;
			}
		}
		result.push({
			type: "configuration_update",
			reasoning: responseEffort(effort),
		});
	};
	const supportsDeveloper =
		!model.compat || !("supportsDeveloperRole" in model.compat) || model.compat.supportsDeveloperRole !== false;
	const role = model.reasoning && supportsDeveloper ? "developer" : "system";
	let ordinal = 0;
	for (const [sourceIndex, message] of messages.entries()) {
		const leading = sourceIndex === 0 && message.role === "system";
		switch (message.role) {
			case "system": {
				const anchored = systemIndex++ >= tools.foldedSystemMessages;
				const additions = anchored ? (message.toolsAdded ?? []) : [];
				for (const tool of additions) unavailable.delete(tool.name);
				if (additions.length && support === "changes") {
					if (declared)
						result.push({
							role,
							content:
								"Apply this incremental tools update. Each new definition enables the named tool and replaces its earlier definition. Keep all other tools in their current state." +
								(unavailable.size ? `\nStill unavailable: ${[...unavailable].join(", ")}.` : ""),
						});
					declared = true;
					result.push({
						type: "additional_tools",
						role: "developer",
						tools: convertResponsesTools(additions, options.toolOptions),
					});
				} else if (additions.length && support === "additions") {
					const names = additions.map((tool) => tool.name);
					const callId = `tome_tool_load_${shortHash(`system:${ordinal}:${names.join(",")}`)}`;
					result.push(
						{
							type: "tool_search_call",
							call_id: callId,
							execution: "client",
							status: "completed",
							arguments: { query: names.join(" "), limit: names.length },
						},
						{
							type: "tool_search_output",
							call_id: callId,
							execution: "client",
							status: "completed",
							tools: convertResponsesTools(additions, { ...options.toolOptions, toolSearchResult: true }),
						},
					);
				}
				const parts = [leading ? getSystemMessageText(message) : renderSystemMessageUpdate(message)];
				if (anchored) {
					const names = new Set(additions.map((tool) => tool.name));
					const removed = (message.toolsRemoved ?? []).map((tool) => tool.name).filter((name) => !names.has(name));
					if (removed.length)
						parts.push(
							`The following tools are no longer available. Do not call them:\n${removed.map((name) => `- ${name}`).join("\n")}`,
						);
					for (const name of removed) unavailable.add(name);
				}
				const text = parts.filter((part) => part.length).join("\n\n");
				if (text.length) result.push({ role, content: sanitizeSurrogates(text) });
				break;
			}
			case "user": {
				const content: ResponseInputContent[] =
					typeof message.content === "string"
						? [{ type: "input_text", text: sanitizeSurrogates(message.content) }]
						: message.content.map((block) =>
								block.type === "image"
									? image(block)
									: { type: "input_text", text: sanitizeSurrogates(block.text) },
							);
				if (!content.length) continue;
				result.push({ role: "user", content });
				break;
			}
			case "assistant": {
				const sameApi = model.provider === message.provider && model.api === message.api;
				const sameModel = sameApi && model.id === message.model;
				const items: ResponseInput = [];
				let texts = 0;
				for (const block of message.content) {
					if (block.type === "thinking") {
						if (!block.thinkingSignature) continue;
						const item = reasoningSignature(block.thinkingSignature);
						if (!item) continue;
						if (item.summary) items.push({ ...item, summary: item.summary });
						// The SDK requires a summary even on encrypted-only items. Preserve the original wire shape.
						else if (item.encrypted_content) items.push(item as ResponseReasoningItem);
					} else if (block.type === "text") {
						const signature = textSignature(block.textSignature);
						const fallback = `msg_tome_${ordinal}${texts ? `_${texts}` : ""}`;
						texts++;
						const id = signature?.id
							? signature.id.length > 64
								? `msg_${shortHash(signature.id)}`
								: signature.id
							: fallback;
						items.push({
							type: "message",
							role: "assistant",
							status: "completed",
							id,
							...(signature?.phase === undefined ? payloadSlots("phase") : { phase: signature.phase }),
							content: [{ type: "output_text", text: sanitizeSurrogates(block.text), annotations: [] }],
						});
					} else {
						const callId = wireCallId(block.id);
						const rawId = wireCallId(block.id.slice(callId.length + 1));
						const property = options.grammarToolInputProperties?.get(block.name);
						const prefix = property === undefined ? "fc_" : "ctc_";
						const id = (sameApi && !sameModel) || !rawId.startsWith(prefix) ? undefined : rawId;
						const namespace = sameModel && block.namespace !== undefined ? { namespace: block.namespace } : {};
						// Replayed calls must match completed server items to retain the reasoning prefix.
						const replay = { status: "completed" as const, ...namespace };
						items.push(
							property === undefined
								? {
										type: "function_call",
										...(id === undefined ? payloadSlots("id") : { id }),
										call_id: callId,
										name: block.name,
										arguments: JSON.stringify(block.arguments),
										...replay,
									}
								: {
										type: "custom_tool_call",
										...(id === undefined ? payloadSlots("id") : { id }),
										call_id: callId,
										name: block.name,
										input: sanitizeSurrogates(getGrammarToolInput(block.name, block.arguments, property)),
										...replay,
									},
						);
					}
				}
				if (!items.length) continue;
				if (
					options.configurationUpdateEffort !== undefined &&
					sameModel &&
					message.providerThinkingLevel !== undefined
				)
					configuration(message.providerThinkingLevel);
				result.push(...items);
				break;
			}
			case "toolResult": {
				const reply = { call_id: wireCallId(message.toolCallId), output: toolOutput(model, message.content) };
				result.push(
					options.grammarToolInputProperties?.has(message.toolName)
						? { type: "custom_tool_call_output", ...reply }
						: { type: "function_call_output", ...reply },
				);
				break;
			}
		}
		if (!leading) ordinal++;
	}
	if (options.configurationUpdateEffort !== undefined) configuration(options.configurationUpdateEffort);
	return { input: result, requestTools: tools.requestTools, requestEffortBaseline };
}

type ToolInput =
	| { kind: "json"; arguments: ToolCallArgumentsStream }
	| { kind: "custom"; property: string; jsonBuffer: GrammarToolInputJsonBuffer; unsent: string };
type StreamSlot =
	| { kind: "thinking"; block: ThinkingContent; index: number; summaryStart: number }
	| { kind: "text"; block: TextContent; index: number; partIndex: number; partStart: number }
	| { kind: "toolCall"; block: ToolCall; index: number; input: ToolInput; callId: string; itemId: string | undefined };
type Terminal = Extract<ResponseStreamEvent, { type: "response.completed" | "response.incomplete" }>["response"];
function responseText(value: unknown): string {
	if (typeof value !== "string") throw new Error("OpenAI Responses stream expected text");
	return value;
}

export async function processResponsesStream<A extends Api>(
	events: AsyncIterable<ResponseStreamEvent>,
	output: AssistantMessage,
	stream: AssistantMessageEventStream,
	model: Model<A>,
	options: OpenAIResponsesStreamOptions = {},
): Promise<void> {
	const slots = new Map<number | undefined, StreamSlot>();
	const unfinished = new Set<ToolCall>();
	const callIds = new Set<string>();
	const reasoning = new Map<string, ThinkingContent>();
	let terminal = false;
	const phase = (item: ResponseOutputItem) => {
		if (item.type === "message" && item.phase === "final_answer") output.stopReason = "stop";
	};
	const open = (position: number, item: ResponseOutputItem): StreamSlot | undefined => {
		const index = output.content.length;
		let slot: StreamSlot;
		if (item.type === "reasoning")
			slot = { kind: "thinking", index, block: { type: "thinking", thinking: "" }, summaryStart: 0 };
		else if (item.type === "message") {
			phase(item);
			slot = { kind: "text", index, block: { type: "text", text: "" }, partIndex: 0, partStart: 0 };
		} else if (item.type === "function_call" || item.type === "custom_tool_call") {
			const { call_id: callId, id: itemId, name } = item;
			if (
				typeof callId !== "string" ||
				!callId.trim() ||
				typeof name !== "string" ||
				!name.trim() ||
				callIds.has(callId)
			)
				throw new Error("OpenAI Responses stream has an empty or duplicate tool call identity");
			callIds.add(callId);
			const block: ToolCall = {
				type: "toolCall",
				id: itemId ? `${callId}|${itemId}` : callId,
				name: item.name,
				arguments: {},
				...(item.namespace !== undefined ? { namespace: item.namespace } : {}),
			};
			let input: ToolInput;
			if (item.type === "function_call") {
				const argumentsStream = new ToolCallArgumentsStream();
				if (item.arguments) block.arguments = argumentsStream.append(item.arguments);
				input = { kind: "json", arguments: argumentsStream };
			} else {
				const property = options.grammarToolInputProperties?.get(item.name) ?? "input";
				const jsonBuffer = { input: "", started: false, closed: false };
				block.arguments = { [property]: item.input || "" };
				input = {
					kind: "custom",
					property,
					jsonBuffer,
					unsent: appendGrammarToolInputJsonDelta(jsonBuffer, property, item.input || "") ?? "",
				};
			}
			slot = { kind: "toolCall", index, block, input, callId, itemId };
			unfinished.add(block);
		} else return undefined;
		output.content.push(slot.block);
		slots.set(position, slot);
		stream.push({
			type: slot.kind === "toolCall" ? "toolcall_start" : slot.kind === "text" ? "text_start" : "thinking_start",
			contentIndex: index,
			partial: output,
		});
		return slot;
	};
	const endTool = ({ block, index }: Extract<StreamSlot, { kind: "toolCall" }>, namespace?: string) => {
		if (namespace !== undefined) block.namespace = namespace;
		unfinished.delete(block);
		stream.push({ type: "toolcall_end", contentIndex: index, toolCall: block, partial: output });
	};
	const grammarDelta = (slot: Extract<StreamSlot, { kind: "toolCall" }>, value: string, close: boolean) => {
		const input = slot.input;
		if (input.kind !== "custom") return;
		let delta = close
			? closeGrammarToolInputJson(input.jsonBuffer, input.property, value)
			: appendGrammarToolInputJsonDelta(input.jsonBuffer, input.property, value);
		slot.block.arguments = { [input.property]: input.jsonBuffer.input };
		if (input.unsent !== "") {
			delta = input.unsent + (delta ?? "");
			input.unsent = "";
		}
		emitToolDelta(stream, output, slot.index, delta);
	};
	const recordMetadata = (response: Terminal) => {
		const removals = Array.isArray(response.input_transformations)
			? response.input_transformations.filter(
					(item) => item?.type === "reasoning" && item.action === "removed" && item.reason !== "turn_boundary",
				)
			: [];
		// Routine turn boundaries repeat on every replay and would make stored diagnostics grow quadratically.
		if (removals.length)
			appendAssistantMessageDiagnostic(output, {
				type: "openai_input_transformations",
				timestamp: Date.now(),
				details: {
					transformations: removals.map(({ type, id, action, reason }) => ({ type, id, action, reason })),
				},
			});
		for (const item of response.output ?? []) {
			if (item.type !== "reasoning" || !item.encrypted_content) continue;
			const stored = reasoning.get(item.id);
			if (!stored?.thinkingSignature) continue;
			const signature = reasoningSignature(stored.thinkingSignature);
			if (signature?.id === item.id && !signature.encrypted_content)
				stored.thinkingSignature = JSON.stringify({ ...signature, encrypted_content: item.encrypted_content });
		}
		if (response.id) output.responseId = response.id;
		output.usage = responsesUsage(response.usage) ?? output.usage;
		calculateCost(model, output.usage);
		if (options.applyServiceTierPricing) {
			const tier = options.resolveServiceTier
				? options.resolveServiceTier(response.service_tier, options.serviceTier)
				: (response.service_tier ?? options.serviceTier);
			options.applyServiceTierPricing(output.usage, tier);
		}
	};
	const finish = (response: Terminal) => {
		terminal = true;
		recordMetadata(response);
		const rawReason: unknown = response.incomplete_details?.reason;
		const reason = typeof rawReason === "string" ? rawReason : undefined;
		const stopReason = reason ? `${response.status}.${reason}` : response.status;
		if (stopReason !== undefined) output.rawStopReason = stopReason;
		delete output.errorMessage;
		const status: Terminal["status"] | undefined = response.status;
		if (!status) output.stopReason = "stop";
		else
			switch (status) {
				case "completed":
				case "in_progress":
				case "queued":
					output.stopReason = "stop";
					break;
				case "failed":
				case "cancelled":
					output.stopReason = "error";
					if (response.error?.message) output.errorMessage = response.error.message;
					break;
				case "incomplete":
					output.stopReason = reason === "max_output_tokens" ? "length" : "error";
					if (output.stopReason === "error")
						output.errorMessage = reason
							? `Response incomplete: ${reason}`
							: "Response incomplete without a provider reason";
					break;
				default: {
					const unhandled: never = status;
					throw new Error(`Unhandled stop reason: ${unhandled}`);
				}
			}
		if (output.stopReason === "stop" && output.content.some((block) => block.type === "toolCall"))
			output.stopReason = "toolUse";
	};
	for await (const event of events) {
		await options.onProviderStreamEvent?.(event, model);
		// An explicit raw observer can inspect trailing diagnostics without reopening the answer.
		if (terminal) continue;
		const slot = slots.get("output_index" in event ? event.output_index : undefined);
		if (slot?.kind === "toolCall" && slot.itemId && "item_id" in event && event.item_id !== slot.itemId)
			throw new Error("OpenAI Responses tool update belongs to another output item");
		switch (event.type) {
			case "response.created":
				output.responseId = event.response.id;
				break;
			case "response.output_item.added":
				open(event.output_index, event.item);
				break;
			case "response.reasoning_summary_text.delta":
			case "response.reasoning_text.delta":
			case "response.reasoning_summary_text.done":
			case "response.reasoning_summary_part.done": {
				if (slot?.kind !== "thinking") break;
				let delta: string;
				if (
					event.type === "response.reasoning_summary_text.done" ||
					event.type === "response.reasoning_summary_part.done"
				) {
					const partDone = event.type === "response.reasoning_summary_part.done";
					const full = partDone ? event.part?.text : event.text;
					const seen = slot.block.thinking.slice(slot.summaryStart);
					delta = full?.startsWith(seen) ? full.slice(seen.length) : "";
					if (partDone && (seen || delta)) {
						delta += "\n\n";
						slot.summaryStart = slot.block.thinking.length + delta.length;
					}
					if (!delta) break;
				} else delta = responseText(event.delta);
				slot.block.thinking += delta;
				stream.push({ type: "thinking_delta", contentIndex: slot.index, delta, partial: output });
				break;
			}
			case "response.output_text.delta":
			case "response.refusal.delta":
			case "response.output_text.done":
			case "response.refusal.done":
			case "response.content_part.done": {
				if (slot?.kind !== "text") break;
				const part = event.type === "response.content_part.done" ? event.part : event;
				if (!part || part.type === "reasoning_text") break;
				const index = event.content_index ?? slot.partIndex;
				if (index > slot.partIndex) {
					slot.partIndex = index;
					slot.partStart = slot.block.text.length;
				}
				let delta: string;
				if (part.type === "response.output_text.delta" || part.type === "response.refusal.delta")
					delta = responseText(part.delta);
				else {
					if (index < slot.partIndex) break;
					const full =
						part.type === "response.output_text.done" || part.type === "output_text" ? part.text : part.refusal;
					const seen = slot.block.text.slice(slot.partStart);
					if (typeof full !== "string" || !full.startsWith(seen) || full === seen) break;
					delta = full.slice(seen.length);
				}
				slot.block.text += delta;
				stream.push({ type: "text_delta", contentIndex: slot.index, delta, partial: output });
				break;
			}
			case "response.function_call_arguments.delta":
				if (slot?.kind === "toolCall" && slot.input.kind === "json") {
					const delta = responseText(event.delta);
					slot.block.arguments = slot.input.arguments.append(delta);
					emitToolDelta(stream, output, slot.index, delta);
				}
				break;
			case "response.function_call_arguments.done":
				if (slot?.kind === "toolCall" && slot.input.kind === "json") {
					const replaced = slot.input.arguments.replace(responseText(event.arguments));
					slot.block.arguments = replaced.arguments;
					if (replaced.delta) emitToolDelta(stream, output, slot.index, replaced.delta);
				}
				break;
			case "response.custom_tool_call_input.delta":
				if (slot?.kind === "toolCall") grammarDelta(slot, responseText(event.delta), false);
				break;
			case "response.custom_tool_call_input.done":
				if (slot?.kind === "toolCall") grammarDelta(slot, responseText(event.input), true);
				break;
			case "response.output_item.done": {
				const item = event.item;
				phase(item);
				if (
					slot?.kind === "toolCall" &&
					((item.type !== "function_call" && item.type !== "custom_tool_call") ||
						slot.callId !== item.call_id ||
						(slot.itemId && item.id && slot.itemId !== item.id) ||
						(slot.block.namespace !== undefined &&
							item.namespace !== undefined &&
							slot.block.namespace !== item.namespace) ||
						slot.block.name !== item.name)
				)
					throw new Error("OpenAI Responses stream changed the identity of a tool call");
				const current = slot ?? open(event.output_index, item);
				if (current?.kind === "thinking" && item.type === "reasoning") {
					current.block.thinking =
						item.summary?.map((part) => part.text).join("\n\n") ||
						item.content?.map((part) => part.text).join("\n\n") ||
						current.block.thinking;
					current.block.thinkingSignature = JSON.stringify(item);
					reasoning.set(item.id, current.block);
					stream.push({
						type: "thinking_end",
						contentIndex: current.index,
						content: current.block.thinking,
						partial: output,
					});
				} else if (current?.kind === "text" && item.type === "message") {
					if (item.content?.length)
						current.block.text = item.content
							.map((part) => (part.type === "output_text" ? part.text : part.refusal))
							.join("");
					current.block.textSignature = JSON.stringify({
						v: 1,
						id: item.id,
						...(item.phase ? { phase: item.phase } : {}),
					});
					stream.push({
						type: "text_end",
						contentIndex: current.index,
						content: current.block.text,
						partial: output,
					});
				} else if (current?.kind === "toolCall" && item.type === "function_call" && current.input.kind === "json") {
					if (item.arguments) current.input.arguments.replace(item.arguments);
					Object.assign(current.block, current.input.arguments.finish());
					endTool(current, item.namespace);
				} else if (
					current?.kind === "toolCall" &&
					item.type === "custom_tool_call" &&
					current.input.kind === "custom"
				) {
					grammarDelta(current, item.input, true);
					endTool(current, item.namespace);
				} else break;
				slots.delete(event.output_index);
				break;
			}
			case "response.completed":
			case "response.incomplete":
				finish(event.response);
				break;
			case "error":
				throw new Error(`Error Code ${event.code}: ${event.message}`);
			case "response.failed":
				if (event.response) recordMetadata(event.response);
				if (event.response?.status !== undefined) output.rawStopReason = event.response.status;
				throw new Error(
					event.response?.error
						? `${event.response.error.code || "unknown"}: ${event.response.error.message || "no message"}`
						: event.response?.incomplete_details?.reason
							? `incomplete: ${event.response.incomplete_details.reason}`
							: "Unknown error (no error details in response)",
				);
		}
		if (terminal && !options.onProviderStreamEvent) break;
	}
	if (!terminal) throw new Error("OpenAI Responses stream ended before a terminal response event");
	if (output.stopReason === "toolUse")
		for (const call of unfinished)
			throw new Error(`OpenAI Responses stream completed with an unfinished tool call: ${call.name} (${call.id})`);
	if (output.stopReason === "length" && slots.size > 0) {
		for (const [outputIndex, current] of slots) {
			if (current.kind === "thinking") {
				stream.push({
					type: "thinking_end",
					contentIndex: current.index,
					content: current.block.thinking,
					partial: output,
				});
			} else if (current.kind === "text") {
				stream.push({
					type: "text_end",
					contentIndex: current.index,
					content: current.block.text,
					partial: output,
				});
			} else {
				if (current.input.kind === "json") Object.assign(current.block, current.input.arguments.finish());
				else grammarDelta(current, current.input.jsonBuffer.input, true);
				endTool(current);
			}
			slots.delete(outputIndex);
		}
	}
}

// Payload callbacks inspect key presence and order before JSON encoding drops empty fields.
export function payloadSlots(...keys: string[]) {
	return Object.fromEntries(keys.map((key) => [key, undefined] as const));
}
