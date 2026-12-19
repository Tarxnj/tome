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
function disambiguateToolCallId(rawId: string, candidate: string, owners: ReadonlyMap<string, string>): string {
	const available = (id: string) => {
		const owner = owners.get(id);
		return owner === undefined || owner === rawId;
	};
	if (available(candidate)) return candidate;
	const pipe = candidate.indexOf("|");
	if (pipe !== -1) {
		const left = candidate.slice(0, pipe);
		const right = candidate.slice(pipe);
		const limit = Math.max(left.length, 40);
		for (let n = 2; ; n++) {
			const suffix = `_${n}`;
			const nextLeft =
				left.length + suffix.length <= limit
					? `${left}${suffix}`
					: `${left.slice(0, Math.max(1, limit - suffix.length))}${suffix}`;
			const next = `${nextLeft}${right}`;
			if (available(next)) return next;
		}
	}
	if (candidate.length === 9 && /^[a-zA-Z0-9]{9}$/.test(candidate)) {
		for (let n = 2; ; n++) {
			const suffix = n.toString(36);
			const next = `${candidate.slice(0, Math.max(1, 9 - suffix.length))}${suffix}`.slice(0, 9);
			if (available(next)) return next;
		}
	}
	const limit = candidate.length > 40 ? 64 : 40;
	for (let n = 2; ; n++) {
		const suffix = `_${n}`;
		const next =
			candidate.length + suffix.length <= limit
				? `${candidate}${suffix}`
				: `${candidate.slice(0, Math.max(1, limit - suffix.length))}${suffix}`;
		if (available(next)) return next;
	}
}
export function transformMessages<A extends Api>(
	messages: Message[],
	model: Model<A>,
	normalizeToolCallId?: (id: string, model: Model<A>, source: AssistantMessage) => string,
): Message[] {
	const ids = new Map<string, string>();
	const owners = new Map<string, string>();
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
			if (input.role !== "assistant") continue;
			const same = input.provider === model.provider && input.api === model.api && input.model === model.id;
			if (!same) continue;
			for (const block of input.content) {
				if (block.type === "toolCall") owners.set(block.id, block.id);
			}
		}
	}
	const normalized: Message[] = imageAware.map((input) => {
		if (input.role === "toolResult") {
			const id = ids.get(input.toolCallId);
			return id && id !== input.toolCallId ? { ...input, toolCallId: id } : input;
		}
		if (input.role !== "assistant") return input;
		const same = input.provider === model.provider && input.api === model.api && input.model === model.id;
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
					const normalizedId = disambiguateToolCallId(
						block.id,
						normalizeToolCallId(block.id, model, input),
						owners,
					);
					owners.set(normalizedId, block.id);
					if (normalizedId !== block.id) {
						ids.set(block.id, normalizedId);
						call = { ...call, id: normalizedId };
					} else {
						ids.delete(block.id);
					}
				} else {
					owners.set(block.id, block.id);
					ids.delete(block.id);
				}
				content.push(call);
			} else {
				// Imported histories can contain provider-specific blocks outside the typed union.
				content.push(block);
			}
		}
		return { ...input, content };
	});
	// Defer system messages until pending calls have real or synthetic results.
	const result: Message[] = [],
		held: Message[] = [];
	let pending: ToolCall[] = [],
		answered = new Set<string>();
	const finish = () => {
		for (const call of pending)
			if (!answered.has(call.id))
				result.push({
					role: "toolResult",
					toolCallId: call.id,
					toolName: call.name,
					content: [{ type: "text", text: "No result provided" }],
					isError: true,
					timestamp: Date.now(),
				});
		pending = [];
		answered = new Set();
		result.push(...held);
		held.length = 0;
	};
	for (const message of normalized) {
		switch (message.role) {
			case "assistant":
				finish();
				if (message.stopReason === "error" || message.stopReason === "aborted") break;
				pending = message.content.filter((block): block is ToolCall => block.type === "toolCall");
				result.push(message);
				break;
			case "toolResult":
				if (pending.some((call) => call.id === message.toolCallId) && !answered.has(message.toolCallId)) {
					answered.add(message.toolCallId);
					result.push(message);
				}
				break;
			case "system":
				if (pending.length) held.push(message);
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
