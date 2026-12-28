import type { TranscriptMessage } from "@tome/shared";
import { useMemo, useState } from "react";

type Turn = { id: string; label: string; events: TranscriptMessage[] };

// A correction after a tool belongs to the unfinished reply. A new request
// after the answer starts another group, even when it was queued earlier.
function groupReplies(messages: readonly TranscriptMessage[]) {
	const turns: Turn[] = [];
	const answers = new Set<string>();
	let current: Turn | undefined;
	let answered = false;
	let hasSteps = false;
	for (const message of messages) {
		const user = message.role === "user";
		if (!current || (user && answered)) {
			current = { id: message.id, label: "", events: [] };
			turns.push(current);
			answered = false;
		}
		if (user) {
			if (!current.label)
				current.label =
					message.content.trim().slice(0, 100) || message.skillTitle || message.attachments?.[0]?.filename || "";
			current.events.push(message);
			continue;
		}
		if (message.thinking || message.toolCalls?.length || message.isCompaction || message.errorMessage) {
			current.events.push(message);
			hasSteps = true;
		}
		if (message.isCompaction) continue;
		answered =
			!!message.errorMessage ||
			!!message.isToolAnswer ||
			(!message.toolCalls?.length && message.stopReason !== "toolUse");
		// A saved answer remains a stable target even when paging adds the start of its run.
		if (answered) {
			current.id = message.id;
			if (message.content && current.events.some((event) => event.role === "assistant")) answers.add(message.id);
		}
	}
	return { turns, answers, hasSteps };
}

export function useReplySteps(messages: readonly TranscriptMessage[] | undefined) {
	const history = useMemo(() => groupReplies(messages ?? []), [messages]);
	const [selected, setSelected] = useState("");
	const latest = history.turns.at(-1);
	const turn = (selected && history.turns.find((item) => item.id === selected)) || latest;
	// The menu shows "Latest reply" even when opened from the last saved answer.
	const select = (id: string) => setSelected(id === latest?.id ? "" : id);
	return { ...history, turn, current: turn === latest, select };
}
