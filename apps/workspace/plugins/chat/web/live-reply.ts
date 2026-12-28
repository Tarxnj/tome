import { useMemo } from "react";
import type { ChannelDetail, ChannelSummary, TranscriptMessage } from "@tome/shared";
import { lastTurnMessage } from "../latest-reply.js";
import { matchingToolCalls } from "../live-tools.js";

export function unreadReplyAt(chat: ChannelSummary) {
	if (
		chat.busy ||
		chat.waitingApproval ||
		chat.lastMessageRole !== "assistant" ||
		!chat.lastMessageAt ||
		!chat.lastReadAt
	)
		return;
	return chat.lastMessageAt > chat.lastReadAt ? chat.lastMessageAt : undefined;
}

type ReplySnapshot = Pick<ChannelDetail, "messages" | "streaming">;

export function mergeLiveReply(
	snapshot: ReplySnapshot,
	before: ReplySnapshot | undefined,
	live: ReplySnapshot["streaming"] | undefined,
) {
	if (!live || live === before?.streaming || (!live.active && !snapshot.streaming.active)) return snapshot.streaming;
	const last = lastTurnMessage(snapshot.messages);
	// A completed refresh can have no run ID even as another run starts on the socket.
	const runId = snapshot.streaming.runId ?? before?.streaming.runId;
	if (
		!live.active ||
		(runId && live.runId !== runId) ||
		last?.role !== "assistant" ||
		last.errorMessage ||
		last.stopReason === "error" ||
		last.stopReason === "aborted" ||
		(before && last.id === lastTurnMessage(before.messages)?.id) ||
		snapshot.streaming.text
	)
		return live;

	const saved = live.text ? last.content.startsWith(live.text) : live.thinking && last.thinking === live.thinking;
	if (!saved) return live;
	if (!live.toolCalls.length) return snapshot.streaming;
	// The text is committed, but the tool output may have advanced since the snapshot.
	return snapshot.streaming.active && matchingToolCalls(last, live.toolCalls, live.assistantEntryId)
		? { ...live, text: "", thinking: "", thinkingActive: false }
		: live;
}

export function useLiveTools(latest: TranscriptMessage | undefined, streaming: ChannelDetail["streaming"]) {
	return useMemo(() => {
		const tools = streaming.toolCalls;
		const hiddenCalls = matchingToolCalls(streaming.active ? latest : undefined, tools, streaming.assistantEntryId);
		if (!hiddenCalls) return { liveTools: tools };
		const liveTools = tools.map((live) => {
			const call = hiddenCalls.get(live.id);
			return call &&
				(call.status === "done" ||
					call.status === "denied" ||
					call.status === "error" ||
					call.status === "cancelled")
				? call
				: live;
		});
		return { hiddenCalls, liveTools };
	}, [streaming.active, streaming.toolCalls, streaming.assistantEntryId, latest]);
}
