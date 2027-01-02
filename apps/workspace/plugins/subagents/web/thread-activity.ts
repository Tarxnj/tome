import type { ChannelSummary } from "@tome/shared";

export function helperParent(chat: ChannelSummary) {
	return chat.startedBy === "subagent" ? chat.parentChannelId : null;
}

export function threadActivity(chats: ChannelSummary[], current: string) {
	const byId = new Map(chats.map((c) => [c.id, c]));
	let selected = current;
	for (const chat of chats) {
		if (!helperParent(chat)) continue;
		if (!chat.busy && !chat.waitingApproval && chat.id !== current) continue;
		let node = chat;
		const visited = new Set<string>();
		while (!visited.has(node.id)) {
			const parentId = helperParent(node);
			if (!parentId) break;
			visited.add(node.id);
			const parent = byId.get(parentId);
			if (!parent) break;
			node = parent;
		}
		if (chat.id === current) selected = node.id;
		if (chat.busy || chat.waitingApproval) {
			byId.set(node.id, {
				...node,
				busy: node.busy || chat.busy,
				waitingApproval: node.waitingApproval || chat.waitingApproval,
			});
		}
	}
	const roots = Array.from(byId.values()).filter((chat) => !helperParent(chat));
	return { roots, selected };
}
