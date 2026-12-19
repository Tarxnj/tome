import type { ChannelDetail, ChannelSummary, TranscriptPage } from "@tome/shared";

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

type ExpandedChat = ChannelDetail & { loadedEarlier?: boolean };

export function prependHistory(recent: ChannelDetail, page: TranscriptPage): ExpandedChat {
	const { earlierThrough: _, ...current } = recent;
	return { ...current, ...page, messages: page.messages.concat(current.messages), loadedEarlier: true };
}

export function refreshHistory(recent: ChannelDetail, cached?: ExpandedChat): ChannelDetail {
	if (!cached?.loadedEarlier || recent.earlierThrough === undefined) return recent;
	const first = recent.messages[0]?.id;
	const overlap = cached.messages.findIndex((message) => message.id === first);
	if (overlap <= 0) return recent;
	return prependHistory(recent, {
		messages: cached.messages.slice(0, overlap),
		...(cached.earlierThrough !== undefined && { earlierThrough: cached.earlierThrough }),
	});
}

type ReplySnapshot = Pick<ChannelDetail, "messages" | "streaming">;

export function mergeLiveReply(
	snapshot: ReplySnapshot,
	before: ReplySnapshot | undefined,
	live: ReplySnapshot["streaming"] | undefined,
) {
	if (!live || live === before?.streaming) return snapshot.streaming;
	const last = snapshot.messages.at(-1);
	// An HTTP refresh may already contain the answer whose last delta arrived over the socket.
	if (
		live.active &&
		last?.role === "assistant" &&
		last.id !== before?.messages.at(-1)?.id &&
		(!snapshot.streaming.runId || live.runId === snapshot.streaming.runId) &&
		(live.text
			? last.content.startsWith(live.text)
			: live.thinking && last.thinking === live.thinking && !live.toolCalls.length) &&
		!snapshot.streaming.text
	)
		return snapshot.streaming;
	return live;
}
