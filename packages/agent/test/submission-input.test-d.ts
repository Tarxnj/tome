import type { EntryDraft, SubmissionDraft } from "@tome/agent";

declare const entry: EntryDraft;
const accepted: SubmissionDraft[] = [
	{ type: "input", content: "Hello" },
	{ type: "input", entry },
	{ type: "input", content: "Hello", entry },
	{ type: "continue" },
	// @ts-expect-error Input must supply text, content blocks, or a custom entry.
	{ type: "input" },
];
void accepted;
