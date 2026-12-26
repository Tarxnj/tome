import type { ToolResultMessage } from "@tome/ai";

export function extractTextFromToolOutput(output: ToolResultMessage["content"] | undefined): string {
	if (!output) return "";
	if (typeof output === "string") return output;
	return output
		.map((part) => (part.type === "text" ? part.text : `[${part.type}]`))
		.join("\n")
		.trim();
}
