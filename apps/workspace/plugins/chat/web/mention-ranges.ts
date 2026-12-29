import { mentionLabel, type ContextMention } from "@tome/shared";

/** A text edit may move a reference. Editing its label turns it back into plain text. */
export function editMentions(before: string, after: string, items: ContextMention[] = []): ContextMention[] {
	if (before === after || !items.length) return items;
	let prefix = 0;
	while (prefix < before.length && before[prefix] === after[prefix]) prefix++;
	let suffix = 0;
	while (
		suffix < Math.min(before.length, after.length) - prefix &&
		before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
	)
		suffix++;
	const delta = after.length - before.length;
	const kept: ContextMention[] = [];
	for (const item of items) {
		if (item.start + mentionLabel(item).length <= prefix) kept.push(item);
		else if (item.start >= before.length - suffix) kept.push({ ...item, start: item.start + delta });
	}
	return kept;
}

export function shiftMentions(items: ContextMention[], offset: number) {
	return items.map((item) => ({ ...item, start: item.start + offset }));
}
