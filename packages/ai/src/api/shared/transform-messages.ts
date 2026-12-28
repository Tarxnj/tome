import type {
	Api,
	AssistantMessage,
	ImageContent,
	Message,
	Model,
	TextContent,
	ToolCall,
	ToolResultMessage,
} from "../../types.ts";
// Adapters send all tools from one turn before any images that follow their results.
export function* groupToolResults(messages: readonly Message[]) {
	let results: ToolResultMessage[] = [];
	for (const message of messages) {
		if (message.role === "toolResult") {
			results.push(message);
			continue;
		}
		if (results.length) {
			yield { role: "toolResults" as const, results };
			results = [];
		}
		yield message;
	}
	if (results.length) yield { role: "toolResults" as const, results };
}
export interface SplitErrorToolResult {
	content: TextContent[];
	caption: string;
	images: ImageContent[];
}
function replaceImages(content: (TextContent | ImageContent)[], placeholder: string): TextContent[] {
	const output: TextContent[] = [];
	let repeated = false;
	for (const block of content) {
		if (block.type === "image") {
			if (!repeated) output.push({ type: "text", text: placeholder });
			repeated = true;
		} else {
			output.push(block);
			repeated = block.text === placeholder;
		}
	}
	return output;
}
export function splitErrorToolResultImages(message: ToolResultMessage): SplitErrorToolResult | undefined {
	if (!message.isError) return undefined;
	const images = message.content.filter((block): block is ImageContent => block.type === "image");
	return images.length
		? {
				content: replaceImages(message.content, "(image attached after the tool results)"),
				caption: `Images from the error result of tool call ${message.toolCallId} (${message.toolName}):`,
				images,
			}
		: undefined;
}
// Responses appends an item ID to history, but pairs outputs by the call ID alone.
export function wireCallId(id: string): string {
	const pipe = id.indexOf("|");
	return pipe < 0 ? id : id.slice(0, pipe);
}
function reserveToolCallId(rawId: string, candidate: string, owners: Map<string, string>): string {
	const call = wireCallId(candidate);
	const item = candidate.slice(call.length);
	const compact = !item && /^[a-zA-Z0-9]{9}$/.test(call);
	const limit = compact ? 9 : item ? Math.max(40, call.length) : call.length > 40 ? 64 : 40;
	let key = call;
	for (let n = 2; owners.has(key) && owners.get(key) !== rawId; n++) {
		const suffix = compact ? n.toString(36) : `_${n}`;
		key = call.slice(0, limit - suffix.length) + suffix;
	}
	owners.set(key, rawId);
	return key + item;
}
export function transformMessages<A extends Api>(
	messages: Message[],
	model: Model<A>,
	normalizeToolCallId?: (id: string, model: Model<A>, source: AssistantMessage) => string,
): Message[] {
	const pending = new Map<string, ToolCall>();
	const owners = new Map<string, string>();
	const native = (input: AssistantMessage) =>
		input.provider === model.provider && input.api === model.api && input.model === model.id;
	// Read contents first: capability getters and ID callbacks can observe this order.
	const admitted = messages.map((message) => (message.content == null ? { ...message, content: [] } : message));
	const imageAware = model.input.includes("image")
		? admitted
		: admitted.map((input) => {
				if (input.role === "user" && Array.isArray(input.content))
					return {
						...input,
						content: replaceImages(input.content, "(image omitted: model does not support images)"),
					};
				if (input.role === "toolResult")
					return {
						...input,
						content: replaceImages(input.content, "(tool image omitted: model does not support images)"),
					};
				return input;
			});
	if (normalizeToolCallId) {
		for (const input of imageAware) {
			if (input.role !== "assistant" || !native(input)) continue;
			for (const block of input.content) {
				if (block.type === "toolCall") owners.set(wireCallId(block.id), block.id);
			}
		}
	}
	const assistant = (input: AssistantMessage): AssistantMessage => {
		const same = native(input);
		const content: AssistantMessage["content"] = [];
		for (const block of input.content) {
			if (block.type === "thinking") {
				if (same && (block.redacted || block.thinkingSignature || block.thinking?.trim())) content.push(block);
			} else if (block.type === "text") content.push(same ? block : { type: "text", text: block.text });
			else if (block.type === "toolCall") {
				let call = block;
				if (!same && block.thoughtSignature) {
					call = { ...block };
					delete call.thoughtSignature;
				}
				if (!same && normalizeToolCallId) {
					const id = reserveToolCallId(block.id, normalizeToolCallId(block.id, model, input), owners);
					if (id !== block.id) call = { ...call, id };
				}
				pending.set(block.id, call);
				content.push(call);
			} else {
				// Imported histories can contain provider-specific blocks outside the typed union.
				content.push(block);
			}
		}
		return { ...input, content };
	};
	// Defer system messages until pending calls have real or synthetic results.
	const result: Message[] = [],
		held: Message[] = [];
	const finish = () => {
		for (const call of pending.values())
			result.push({
				role: "toolResult",
				toolCallId: call.id,
				toolName: call.name,
				content: [{ type: "text", text: "No result provided" }],
				isError: true,
				timestamp: Date.now(),
			});
		pending.clear();
		result.push(...held);
		held.length = 0;
	};
	for (const message of imageAware) {
		switch (message.role) {
			case "assistant":
				finish();
				if (message.stopReason === "error" || message.stopReason === "aborted") break;
				result.push(assistant(message));
				break;
			case "toolResult": {
				// Match the source ID before conversion so an orphan cannot claim a normalized ID.
				const call = pending.get(message.toolCallId);
				if (!call) break;
				pending.delete(message.toolCallId);
				result.push(call.id === message.toolCallId ? message : { ...message, toolCallId: call.id });
				break;
			}
			case "system":
				if (pending.size || held.length) held.push(message);
				else result.push(message);
				break;
			case "user":
				finish();
				result.push(message);
				break;
			default:
				result.push(message);
		}
	}
	finish();
	return result;
}
