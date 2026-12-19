import type { TranscriptPage } from "@tome/shared";
import { api } from "@/lib/workspace-api";

// Read from the current boundary so a new reply cannot shift the export or retry target.
async function* pages(id: string, page: TranscriptPage) {
	yield page;
	while (page.earlierThrough !== undefined) {
		const through = page.earlierThrough;
		page = await api.getEarlierMessages(id, through);
		if (page.earlierThrough !== undefined && page.earlierThrough >= through)
			throw new Error("Could not load earlier messages. Reopen the conversation and try again.");
		yield page;
	}
}

export async function previousInput(id: string, current: TranscriptPage, before: number) {
	for await (const page of pages(id, current)) {
		const index = page.messages.findLastIndex((message, i) => i < before && message.role === "user");
		const message = page.messages[index];
		if (message) return { message, boundary: index ? page.messages[index - 1]?.forkEntryId : page.earlierThrough };
		before = Infinity;
	}
	throw new Error("This conversation has no earlier request to retry.");
}

export async function exportTranscript(id: string, current: TranscriptPage, title: string, agent: string) {
	const parts: string[] = [];
	for await (const page of pages(id, current)) {
		const lines: string[] = [];
		for (const msg of page.messages) {
			lines.push(`## ${msg.role === "user" ? "User" : agent}`);
			if (msg.content) lines.push("", msg.content);
			if (msg.toolCalls?.length) {
				lines.push("", ...msg.toolCalls.map((tc) => `- Tool \`${tc.name}\` (${tc.status})`));
			}
			lines.push("");
		}
		if (lines.length) parts.push(lines.join("\n"));
	}
	const body = [`# ${title}`, "", `Agent: ${agent}`, "", ...parts.reverse()].join("\n");
	const url = URL.createObjectURL(new Blob([body], { type: "text/markdown;charset=utf-8" }));
	const link = document.createElement("a");
	link.href = url;
	link.download = `${
		title
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.slice(0, 40) || "conversation"
	}.md`;
	document.body.appendChild(link);
	link.click();
	link.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
