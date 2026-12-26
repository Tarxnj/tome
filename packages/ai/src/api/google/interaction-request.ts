import type { JsonObject } from "../../json-types.ts";
import type { ImageContent, Model, TextContent, TranscriptContext } from "../../types.ts";
import { getSystemMessageText } from "../../utils/text.ts";
import {
	collapseSystemMessages,
	getCurrentTools,
	getInitialSystemMessage,
	withoutInitialSystemMessage,
} from "../../utils/transcript.ts";
import { getJsonSchemaToolParameters, resolveJsonSchemaStrictSampling } from "../shared/constrained-sampling.ts";
import type { GoogleInteractionsOptions } from "../shared/options.ts";
import { transformMessages } from "../shared/transform-messages.ts";

type InputPart = { type: "text"; text: string } | { type: "image"; mime_type: string; data: string };

/** The five input shapes emitted by this adapter. Function arguments retain the transcript's JSON contract. */
type InteractionStep =
	| { type: "user_input" | "model_output"; content: InputPart[] }
	| { type: "thought"; signature?: string; summary?: InputPart[] }
	| { type: "function_call"; id: string; name: string; arguments: JsonObject }
	| { type: "function_result"; name: string; call_id: string; is_error: boolean; result: string | InputPart[] };

function content(block: TextContent | ImageContent): InputPart {
	return block.type === "text"
		? { type: "text", text: block.text }
		: { type: "image", mime_type: block.mimeType, data: block.data };
}

export function interactionRequest(
	model: Model<"google-interactions">,
	context: TranscriptContext,
	options: GoogleInteractionsOptions,
) {
	const { messages } = collapseSystemMessages(context);
	const system = getInitialSystemMessage(messages);
	const input: InteractionStep[] = [];
	for (const message of transformMessages(withoutInitialSystemMessage(messages), model)) {
		if (message.role === "user") {
			input.push({
				type: "user_input",
				content:
					typeof message.content === "string"
						? [{ type: "text", text: message.content }]
						: message.content.map(content),
			});
		} else if (message.role === "assistant") {
			let signed = false;
			for (const block of message.content) {
				if (block.type === "thinking") {
					signed ||= Boolean(block.thinkingSignature);
					input.push({
						type: "thought",
						...(block.thinkingSignature !== undefined && { signature: block.thinkingSignature }),
						...(block.thinking && { summary: [{ type: "text", text: block.thinking }] }),
					});
				} else if (block.type === "text" && block.text) {
					const previous = input.at(-1);
					const item = { type: "text" as const, text: block.text };
					if (previous?.type === "model_output") previous.content.push(item);
					else input.push({ type: "model_output", content: [item] });
				} else if (block.type === "toolCall") {
					if (!signed) input.push({ type: "thought", signature: "skip_thought_signature_validator" });
					signed = true;
					input.push({ type: "function_call", id: block.id, name: block.name, arguments: block.arguments });
				}
			}
		} else if (message.role === "toolResult") {
			const blocks = message.content.map(content);
			const result = blocks.every((item) => item.type === "text")
				? blocks.map((item) => item.text).join("\n")
				: blocks;
			input.push({
				type: "function_result",
				name: message.toolName,
				call_id: message.toolCallId,
				is_error: message.isError,
				result,
			});
		}
	}
	const tools = getCurrentTools(messages).map((tool) => ({
		type: "function" as const,
		name: tool.name,
		description: tool.description,
		parameters: getJsonSchemaToolParameters(tool, resolveJsonSchemaStrictSampling(tool, false)),
	}));
	return {
		model: model.id,
		input,
		store: false,
		stream: true,
		system_instruction: system ? getSystemMessageText(system) : undefined,
		tools: tools.length ? tools : undefined,
		generation_config: {
			max_output_tokens: options.maxTokens,
			thinking_level: options.thinkingLevel,
			thinking_summaries: options.thinkingLevel ? "auto" : undefined,
			tool_choice: tools.length ? options.toolChoice : undefined,
		},
	};
}
