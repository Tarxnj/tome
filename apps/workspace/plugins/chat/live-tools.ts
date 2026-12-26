import type { TranscriptMessage, TranscriptToolCall } from "./contract.js";

export function matchingToolCalls(
	latest: TranscriptMessage | undefined,
	live: readonly TranscriptToolCall[] | undefined,
	assistantEntryId?: number,
): ReadonlyMap<string, TranscriptToolCall> | undefined {
	if (!live?.length || !latest?.toolCalls?.length) return;
	if (assistantEntryId !== undefined && latest.id !== `entry-${assistantEntryId}`) return;

	const names = new Map(live.map((call) => [call.id, call.name]));
	const matches = new Map<string, TranscriptToolCall>();
	let sameEntry = assistantEntryId !== undefined;
	for (const call of latest.toolCalls) {
		if (names.get(call.id) !== call.name) continue;
		if (call.status === "running" || call.status === "waiting_approval") sameEntry = true;
		matches.set(call.id, call);
	}
	return sameEntry && matches.size ? matches : undefined;
}
