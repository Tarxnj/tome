import { AssistantEntry, type AgentStreamEvent } from "@tome/agent";
import type { ChannelDetail, TranscriptToolCall } from "@tome/shared";
import type { EventHub } from "../../../src/http/websocket-events.js";
import { channelPreview } from "./channel-lifecycle.js";
import { fileDraft, liveTarget } from "./tool-draft.js";
import { messageText, toolResultStatus, visibleThinking } from "./transcript.js";

type StreamUpdate =
	| { type: "thinking_start" }
	| { type: "text_delta" | "thinking_delta"; delta: string }
	| { type: "thinking_end" | "text_end"; content: string }
	| { type: "preparing"; complete?: boolean; tool: TranscriptToolCall };

export type ChatStreamEvent =
	| Omit<Extract<AgentStreamEvent, { type: "retry_scheduled" }>, "error">
	| {
			type: "assistant_saved";
			conversationId: AgentStreamEvent["conversationId"];
			runId: string;
			entryId: number;
			preview: string;
	  }
	| Extract<
			AgentStreamEvent,
			{
				type:
					| "run_start"
					| "run_end"
					| "turn_start"
					| "tool_start"
					| "tool_progress"
					| "tool_parked"
					| "tool_end"
					| "compaction_start"
					| "compaction_retry"
					| "compaction_end";
			}
	  >
	| (Pick<Extract<AgentStreamEvent, { type: "assistant_event" }>, "conversationId" | "runId" | "type"> & {
			event: StreamUpdate;
	  });

export function liveToolId({ callId, parentCallId }: { callId: string; parentCallId?: string }) {
	return parentCallId === undefined ? callId : `${parentCallId}/${callId}`;
}

// Avoid queueing the full model response and tool history with each new token.
export function chatStreamEvent(message: AgentStreamEvent): ChatStreamEvent | undefined {
	switch (message.type) {
		case "entry_appended": {
			const { conversationId, runId } = message;
			if (runId === undefined) return;
			const entry = message.entries.findLast((item) => AssistantEntry.is(item));
			if (!entry) return;
			const preview = channelPreview(messageText(entry.model?.[0]));
			return { type: "assistant_saved", conversationId, runId, entryId: entry.id, preview };
		}
		case "retry_scheduled": {
			const { type, conversationId, runId, retryAt, attempt } = message;
			return { type, conversationId, runId, retryAt, attempt };
		}
		case "run_start":
		case "run_end":
		case "compaction_start":
		case "compaction_retry":
		case "compaction_end":
		case "turn_start":
			return message;
		case "tool_start":
		case "tool_parked":
		case "tool_end":
		case "tool_progress":
			return message.parentCallId === undefined
				? message
				: {
						...message,
						runId: message.conversationRunId ?? message.parentRunId ?? message.runId,
						callId: liveToolId(message),
					};
		case "assistant_event": {
			const { type, conversationId, runId, event } = message;
			if (event.type === "thinking_start" || event.type === "thinking_delta") {
				const block = event.partial.content[event.contentIndex];
				if (block?.type === "thinking" && block.redacted) return;
				if (event.type === "thinking_start") return { type, conversationId, runId, event: { type: event.type } };
			}
			if (event.type === "thinking_end" || event.type === "text_end") {
				// Providers can supply or correct an entire block at completion.
				const content =
					event.type === "thinking_end"
						? visibleThinking(event.partial.content)
						: event.partial.content.map((block) => (block.type === "text" ? block.text : "")).join("");
				return { type, conversationId, runId, event: { type: event.type, content } };
			}
			if (event.type === "text_delta" || event.type === "thinking_delta")
				return { type, conversationId, runId, event: { type: event.type, delta: event.delta } };
			if (event.type !== "toolcall_start" && event.type !== "toolcall_delta" && event.type !== "toolcall_end")
				return;
			const call = event.type === "toolcall_end" ? event.toolCall : event.partial.content[event.contentIndex];
			if (call?.type !== "toolCall" || !call.id || !call.name) return;
			const target = liveTarget(call.name, call.arguments);
			const draft = fileDraft(call.name, call.arguments);
			if (event.type === "toolcall_delta" && !draft && !Object.keys(target).length) return;
			return {
				type,
				conversationId,
				runId,
				event: {
					type: "preparing",
					complete: event.type === "toolcall_end",
					tool: {
						...(draft && { draft }),
						id: call.id,
						name: call.name,
						arguments: event.type === "toolcall_end" ? call.arguments : target,
						status: "preparing",
					},
				},
			};
		}
	}
	return undefined;
}

export interface LiveRunBuffer {
	channelId: string;
	runId: string;
	text: string;
	thinking: string;
	thinkingActive?: boolean;
	retry?: NonNullable<ChannelDetail["streaming"]["retry"]>;
	savedEntryId?: number;
	savedPreview?: string;
	toolCalls: Map<string, TranscriptToolCall>;
	lastDraftAt?: Map<string, number>;
}

export function progressOutput({
	output,
	droppedBytes,
	droppedLines,
}: {
	output: string;
	droppedBytes: number;
	droppedLines: number;
}) {
	return {
		result: output,
		...(droppedBytes || droppedLines ? { omitted: { bytes: droppedBytes, lines: droppedLines } } : {}),
	};
}

function finished(call: TranscriptToolCall | undefined) {
	return (
		call !== undefined &&
		call.status !== "preparing" &&
		call.status !== "running" &&
		call.status !== "waiting_approval"
	);
}

export function forwardTurnEvent(
	event: Exclude<
		ChatStreamEvent,
		{ type: "run_start" | "run_end" | "assistant_saved" | "compaction_start" | "compaction_retry" | "compaction_end" }
	>,
	channelId: string,
	buf: LiveRunBuffer | undefined,
	events: EventHub,
): void {
	if (buf && event.runId !== buf.runId) return;
	if (event.type === "turn_start" || event.type === "retry_scheduled") {
		const retry = event.type === "retry_scheduled" ? { attempt: event.attempt, retryAt: event.retryAt } : undefined;
		if (buf) {
			if (retry) buf.retry = retry;
			else delete buf.retry;
			buf.text = "";
			buf.thinking = "";
			buf.thinkingActive = false;
			buf.toolCalls.clear();
			buf.lastDraftAt?.clear();
			delete buf.savedEntryId;
			delete buf.savedPreview;
		}
		if (retry) events.emit({ type: "stream.retry_scheduled", channelId, runId: event.runId, retry });
		else events.emit({ type: "stream.turn_start", channelId, runId: event.runId });
		return;
	}

	if (buf?.retry) delete buf.retry;
	if (event.type === "assistant_event") {
		const inner = event.event;
		if (inner.type === "text_delta") {
			if (buf) buf.text += inner.delta;
			events.emit({ type: "stream.text_delta", channelId, runId: event.runId, delta: inner.delta });
		} else if (inner.type === "text_end") {
			if (buf?.text === inner.content) return;
			if (buf) buf.text = inner.content;
			events.emit({ type: "stream.text_end", channelId, runId: event.runId, content: inner.content });
		} else if (inner.type === "thinking_start") {
			if (buf) {
				if (buf.thinking) buf.thinking += "\n";
				buf.thinkingActive = true;
			}
			events.emit({ type: "stream.thinking_start", channelId, runId: event.runId });
		} else if (inner.type === "thinking_delta") {
			if (buf) {
				buf.thinkingActive = true;
				buf.thinking += inner.delta;
			}
			events.emit({ type: "stream.thinking_delta", channelId, runId: event.runId, delta: inner.delta });
		} else if (inner.type === "thinking_end") {
			if (buf) {
				buf.thinkingActive = false;
				buf.thinking = inner.content;
			}
			events.emit({ type: "stream.thinking_end", channelId, runId: event.runId, content: inner.content });
		} else if (inner.type === "preparing") {
			const tc = inner.tool;
			const previous = buf?.toolCalls.get(tc.id);
			if (previous && previous.status !== "preparing") return;
			const target = inner.complete ? liveTarget(tc.name, tc.arguments) : tc.arguments;
			const now = performance.now();
			if (previous) {
				const old = previous.arguments;
				const sameTarget =
					old.path === target.path &&
					old.command === target.command &&
					old.offset === target.offset &&
					old.limit === target.limit;
				const sameDraft =
					previous.draft?.before === tc.draft?.before &&
					previous.draft?.after === tc.draft?.after &&
					previous.draft?.beforeContext === tc.draft?.beforeContext &&
					previous.draft?.afterContext === tc.draft?.afterContext &&
					previous.draft?.change === tc.draft?.change;
				if (sameTarget && sameDraft) {
					if (inner.complete) buf?.toolCalls.set(tc.id, tc);
					return;
				}
				if (
					!inner.complete &&
					now - (buf?.lastDraftAt?.get(tc.id) ?? -Infinity) < 80 &&
					(old.path || old.command || previous.draft)
				)
					return;
			}
			if (buf) {
				buf.toolCalls.set(tc.id, tc);
				buf.lastDraftAt ??= new Map();
				buf.lastDraftAt.set(tc.id, now);
			}
			events.emit({
				type: "stream.tool_preparing",
				channelId,
				runId: event.runId,
				toolCall: { ...tc, arguments: target },
			});
		}
		return;
	}

	if (event.type === "tool_parked") {
		const existing = buf?.toolCalls.get(event.callId);
		if (!existing || finished(existing)) return;
		const toolCall = { ...existing, parked: event.kind };
		buf?.toolCalls.set(event.callId, toolCall);
		events.emit({ type: "stream.tool_parked", channelId, runId: event.runId, toolCall });
		return;
	}

	if (event.type === "tool_start") {
		buf?.lastDraftAt?.delete(event.callId);
		const existing = buf?.toolCalls.get(event.callId);
		if (finished(existing)) return;
		const tc: TranscriptToolCall = existing
			? { ...existing, status: "running", executionStarted: true }
			: { id: event.callId, name: event.name, arguments: {}, status: "running", executionStarted: true };
		delete tc.parked;
		if (event.parentCallId) tc.parentCallId = event.parentCallId;
		buf?.toolCalls.set(event.callId, tc);
		events.emit({ type: "stream.tool_start", channelId, runId: event.runId, toolCall: tc });
		return;
	}

	if (event.type === "tool_progress") {
		const existing = buf?.toolCalls.get(event.callId);
		if (finished(existing)) return;
		const name = existing?.name ?? "tool";
		const snapshot = progressOutput(event);
		const tc: TranscriptToolCall = {
			...(existing ?? { id: event.callId, name, arguments: {} }),
			status: existing?.status === "waiting_approval" ? "waiting_approval" : "running",
			...snapshot,
		};
		delete tc.parked;
		if (!snapshot.omitted) delete tc.omitted;
		buf?.toolCalls.set(event.callId, tc);
		events.emit({
			type: "stream.tool_progress",
			channelId,
			runId: event.runId,
			callId: event.callId,
			name,
			output: event.output,
			...(snapshot.omitted && { omitted: snapshot.omitted }),
		});
		return;
	}

	if (event.type === "tool_end") {
		buf?.lastDraftAt?.delete(event.callId);
		const existing = buf?.toolCalls.get(event.callId);
		if (finished(existing)) return;
		const tc: TranscriptToolCall = {
			...existing,
			id: event.callId,
			...(event.parentCallId !== undefined && { parentCallId: event.parentCallId }),
			name: event.name,
			arguments: existing?.arguments ?? {},
			status: toolResultStatus(event.isError, event.diagnostics),
			isError: event.isError,
		};
		delete tc.parked;
		delete tc.draft;
		buf?.toolCalls.set(event.callId, tc);
		events.emit({
			type: "stream.tool_end",
			channelId,
			runId: event.runId,
			...(event.assistantEntryId !== undefined && { assistantEntryId: event.assistantEntryId }),
			toolCall: tc,
		});
		return;
	}
}
