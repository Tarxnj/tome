import type { TranscriptMessage } from "./contract.js";

export function lastTurnMessage(messages: readonly TranscriptMessage[]) {
	return messages.findLast((message) => !message.isCompaction);
}

export function latestReply(messages: readonly TranscriptMessage[]) {
	const last = lastTurnMessage(messages);
	if (last?.role !== "assistant") return;
	if (last.stopReason === "aborted") return { status: "aborted", error: last.errorMessage } as const;
	if (last.errorMessage || last.stopReason === "error") return { status: "error", error: last.errorMessage } as const;
	if (!last.isToolAnswer && (last.toolCalls?.length || last.stopReason === "toolUse")) return;
	return { status: "done", message: last } as const;
}
