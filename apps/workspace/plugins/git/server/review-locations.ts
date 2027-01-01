import type { ReviewAnchor, ReviewSuggestion } from "../review-contract.js";
import { patchHunks } from "../../coding/patch-hunks.js";
import type { ReviewCapture } from "./review-revisions.js";

type Location = Pick<ReviewSuggestion, "review" | "selection" | "path" | "anchor" | "quote">;
type Block = { start: number; text: string[]; raw: string[] };
type Position = { block: Block; index: number };
type Side = ReviewAnchor["side"];

function patchLines(patch: string) {
	const sides = new Map<Side, Block[]>();
	const hunks = patchHunks(patch);
	return (side: Side) => {
		let blocks = sides.get(side);
		if (!blocks) {
			const sign = side === "old" ? "-" : "+";
			blocks = hunks.map((hunk) => {
				const raw = hunk.lines.filter((line) => line[0] === " " || line[0] === sign).map((line) => line.slice(1));
				return { start: side === "old" ? hunk.oldStart : hunk.newStart, raw, text: raw.map((line) => line.trim()) };
			});
			sides.set(side, blocks);
		}
		return blocks;
	};
}

function indexLines(blocks: Block[]) {
	const positions = new Map<string, Position[]>();
	for (const block of blocks) {
		block.text.forEach((value, index) => {
			if (!value) return;
			const found = positions.get(value);
			if (found) found.push({ block, index });
			else positions.set(value, [{ block, index }]);
		});
	}
	return positions;
}

function matchingLines(range: string[], positions: Map<string, Position[]>) {
	// Start with the rarest quoted line so common delimiters do not trigger a full scan.
	let candidates: Position[] | undefined;
	let offset = 0;
	for (const [i, value] of range.entries()) {
		if (!value) continue;
		const matches = positions.get(value);
		if (!matches) return [];
		if (!candidates || matches.length < candidates.length) {
			candidates = matches;
			offset = i;
		}
	}
	const lines = [];
	for (const { block, index } of candidates ?? []) {
		const start = index - offset;
		if (start < 0 || start + range.length > block.text.length) continue;
		if (range.every((text, i) => text === block.text[start + i])) lines.push({ block, start });
	}
	return lines;
}

// A marker opens the original discussion. Only the stricter context check below can authorize a move.
function previousLine(anchor: ReviewAnchor, quote: string, blocks: Block[], positions: Map<string, Position[]>) {
	const end = anchor.endLine ?? anchor.line;
	const lines = quote.split("\n");
	const at = blocks.find((block) => end >= block.start && end < block.start + block.raw.length);
	if (at && at.raw[end - at.start] === lines.at(-1)) return end;
	for (const { block, start } of matchingLines(
		lines.map((value) => value.trim()),
		positions,
	))
		if (lines.every((value, i) => block.raw[start + i] === value)) return block.start + start + lines.length - 1;
	return undefined;
}

export function reviewLocations(
	target: ReviewCapture & { added: boolean },
	load: (id: string) => Promise<string | undefined>,
) {
	const indexes = new Map<Side, ReturnType<typeof indexLines>>();
	let destination: ReturnType<typeof patchLines> | undefined;
	let source: { id: string; lines: ReturnType<typeof patchLines> } | undefined;
	return async function find(location: Location, mode: "move" | "marker" = "move"): Promise<ReviewAnchor[]> {
		const { review, path, selection, anchor, quote } = location;
		const next = target.selection;
		if (path !== target.path && (mode === "marker" || !target.added)) return [];
		if (selection.kind === "working") {
			if (next.kind !== "working" || next.staged !== selection.staged || next.snapshot === selection.snapshot)
				return [];
		} else if (
			next.kind === "working" ||
			next.base !== selection.base ||
			(next.kind === "commits" && selection.kind === "commits" && next.head === selection.head) ||
			(next.kind === "worktree" && selection.kind === "worktree" && next.snapshot === selection.snapshot)
		)
			return [];

		const { side, line } = anchor;
		destination ??= patchLines(target.patch);
		const blocks = destination(side);
		let positions = indexes.get(side);
		if (!positions) {
			positions = indexLines(blocks);
			indexes.set(side, positions);
		}
		if (mode === "marker") {
			const line = previousLine(anchor, quote, blocks, positions);
			return line === undefined ? [] : [{ side, line }];
		}
		const range = quote.split("\n").map((text) => text.trim());
		const matches = matchingLines(range, positions);
		if (!matches.length) return [];
		if (source?.id !== review) {
			const patch = await load(review);
			if (!patch) return [];
			source = { id: review, lines: patchLines(patch) };
		}
		const original = source
			.lines(side)
			.find((block) => line >= block.start && line < block.start + block.text.length);
		if (!original) return [];
		const before = original.text[line - original.start - 1];
		const after = original.text[line - original.start + range.length];
		const meaningful = (text?: string) => !!text && /[\p{L}\p{N}]/u.test(text);
		const hasContext = meaningful(before) || meaningful(after);
		if (!hasContext && !range.some(meaningful)) return [];
		const choices: ReviewAnchor[] = [];
		for (const { block, start } of matches) {
			if (
				hasContext &&
				!(meaningful(before) && before === block.text[start - 1]) &&
				!(meaningful(after) && after === block.text[start + range.length])
			)
				continue;
			const line = block.start + start;
			choices.push({ side, line, ...(range.length > 1 && { endLine: line + range.length - 1 }) });
		}
		return choices;
	};
}
