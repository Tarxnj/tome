import type { AssistantMessage, TextContent, ThinkingContent } from "../../types.ts";
import type { AssistantMessageEventStream } from "../../utils/event-stream.ts";
import { sanitizeSurrogates } from "../../utils/sanitize-unicode.ts";

type Kind = "text" | "thinking";

/** Finish before publishing a tool call. A UTF-16 pair can straddle two deltas of the same kind. */
export function textBlocks(output: AssistantMessage, events: AssistantMessageEventStream) {
	let current: TextContent | ThinkingContent | undefined;
	let pending: { type: Kind; high: string } | undefined;
	let contentIndex = 0;
	function endBlock() {
		pending = undefined;
		if (current?.type === "text")
			events.push({ type: "text_end", contentIndex, content: current.text, partial: output });
		else if (current?.type === "thinking")
			events.push({ type: "thinking_end", contentIndex, content: current.thinking, partial: output });
		current = undefined;
	}

	function append(type: Kind, text: string, incoming?: string) {
		const signature = typeof incoming === "string" ? incoming : undefined;
		if (!text && !signature) return;
		if (current && current.type !== type) endBlock();
		if (pending?.type === type) text = pending.high + text;
		const last = text.charCodeAt(text.length - 1);
		pending = last >= 0xd800 && last <= 0xdbff ? { type, high: text.slice(-1) } : undefined;
		const delta = sanitizeSurrogates(pending ? text.slice(0, -1) : text);
		if (!delta && !signature) return;
		if (!current) {
			current = type === "text" ? { type: "text", text: "" } : { type: "thinking", thinking: "" };
			contentIndex = output.content.push(current) - 1;
			events.push({ type: type === "text" ? "text_start" : "thinking_start", contentIndex, partial: output });
		}
		if (current.type === "text") {
			current.text += delta;
			if (signature) current.textSignature = signature;
			events.push({ type: "text_delta", contentIndex, delta, partial: output });
		} else {
			current.thinking += delta;
			if (signature) current.thinkingSignature = signature;
			events.push({ type: "thinking_delta", contentIndex, delta, partial: output });
		}
	}
	return { append, endBlock };
}
