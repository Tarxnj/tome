import type { ChannelSummary } from "@tome/shared";
export function threadActivity(chats: ChannelSummary[], current: string) {
	const byId = new Map(chats.map((c) => [c.id, c]));
	const children = new Set<string>();
	const working = new Set<string>(),
		waiting = new Set<string>();
	let selected = current;
	for (const chat of chats) {
		if (chat.startedBy !== "subagent" || !chat.parentChannelId || !byId.has(chat.parentChannelId)) continue;
		children.add(chat.id);
		if (!chat.busy && !chat.waitingApproval && chat.id !== current) continue;
		let node: ChannelSummary | undefined = chat;
		const visited = new Set<string>();
		while (node && !visited.has(node.id)) {
			visited.add(node.id);
			if (chat.waitingApproval) waiting.add(node.id);
			if (chat.busy) working.add(node.id);
			if (chat.id === current) selected = node.id;
			node = node.startedBy === "subagent" && node.parentChannelId ? byId.get(node.parentChannelId) : undefined;
		}
	}
	return { children, working, waiting, selected };
}
