import { expandPositionalPrompt, parsePromptArguments, previewPromptTemplate } from "@tome/agent/prompts";
import { mentionLabel, type ContextMention, type SendMessageInput } from "@tome/shared";
import { fileMentionRanges, maxFileMentions } from "../coding/file-mentions.js";

/** Keep selected labels intact in both the preview and the model request. */
export function renderMessagePrompt(
	template: string,
	text: string,
	mentions: readonly ContextMention[] = [],
	extras?: SendMessageInput["templateExtras"],
	syntax?: "positional" | "skill",
) {
	if (syntax === "skill") return { text: text ? `${template}\n\n${text}` : template, unused: [] };
	const selections = mentions.map((ref) => ({ start: ref.start, text: mentionLabel(ref) }));
	const input = mentions.length ? text.trim() : text;
	if (input.includes("@")) {
		let files = 0;
		for (const { start, text } of fileMentionRanges(input)) {
			if (++files > maxFileMentions) break;
			selections.push({ start, text });
		}
		selections.sort((a, b) => a.start - b.start);
	}
	if (syntax === "positional") return { text: expandPositionalPrompt(template, input, selections).text, unused: [] };
	return previewPromptTemplate(template, parsePromptArguments(input, selections), extras);
}
