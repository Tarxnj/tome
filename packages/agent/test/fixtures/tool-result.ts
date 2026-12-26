import type { EntryRecord } from "../../src/conversations/conversation-records.ts";

export function resultText(entry: EntryRecord | undefined): string {
	if (!entry) throw new Error("Expected a tool result entry");
	const result = entry.model?.find((message) => message.role === "toolResult");
	return (
		result?.content
			.filter((part) => part.type === "text")
			.map((part) => part.text)
			.join("\n") ?? ""
	);
}
