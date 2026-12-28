import { FILE_HEADERS_ONLY, formatPatch, type Change, type StructuredPatchHunk } from "diff";
import { edgeDiffLines, splitDiffLines } from "./edit-diff-lines.ts";

const normalizeToLF = (text: string): string => text.replace(/\r\n?/g, "\n");
export function stripBom(text: string): { bom: string; text: string } {
	return text.startsWith("\ufeff") ? { bom: "\ufeff", text: text.slice(1) } : { bom: "", text };
}
function normalizeFuzzyPiece(text: string): string {
	return text
		.normalize("NFKC")
		.replace(/[\u2018-\u201b]/g, "'")
		.replace(/[\u201c-\u201f]/g, '"')
		.replace(/[\u2010-\u2015\u2212]/g, "-")
		.replace(/[\u00a0\u2002-\u200a\u202f\u205f\u3000]/g, " ");
}
function normalizeForFuzzyMatch(text: string): string {
	return normalizeToLF(text)
		.split("\n")
		.map((line) => normalizeFuzzyPiece(line.trimEnd()))
		.join("\n");
}
const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

interface TextEdit {
	oldText: string;
	newText: string;
}
interface IndexedText {
	readonly text: string;
	start(at: number): number;
	end(before: number): number;
}

// Most characters keep their original offsets. Record only boundaries where
// the offset changes or splitting a normalized grapheme would be ambiguous.
function indexText(content: string, fuzzy: boolean): IndexedText {
	type Span = { at: number; after: number; from: number; to: number };
	const spans: Span[] = [];
	const chunks: string[] = [];
	let pieces: string[] = [];
	let copied = 0;
	let shift = 0;
	const replace = (from: number, to: number, value: string) => {
		const at = from + shift;
		if (to - from !== 1 || value.length !== 1) spans.push({ at, after: at + value.length, from, to });
		if (value === content.slice(from, to)) return;
		pieces.push(content.slice(copied, from), value);
		copied = to;
		shift += value.length - (to - from);
		// Join batches rather than retaining a string slice for every line of a large file.
		if (pieces.length >= 4096) {
			chunks.push(pieces.join(""));
			pieces = [];
		}
	};
	let line = 0;
	const normalizeLine = (end: number) => {
		const trimmed = content.slice(line, end).trimEnd();
		if (/\P{ASCII}/u.test(trimmed)) {
			for (const { segment, index } of graphemeSegmenter.segment(trimmed)) {
				const from = line + index;
				replace(from, from + segment.length, normalizeFuzzyPiece(segment));
			}
		}
		if (line + trimmed.length < end) replace(line + trimmed.length, end, "");
	};
	for (const { 0: eol, index } of content.matchAll(/\r\n?|\n/g)) {
		if (fuzzy) normalizeLine(index);
		line = index + eol.length;
		if (eol !== "\n") replace(index, line, "\n");
	}
	if (fuzzy) normalizeLine(content.length);
	pieces.push(content.slice(copied));
	chunks.push(pieces.join(""));

	// A match starting at a trimmed gap uses its right edge. A match ending
	// there uses its left edge. Interior grapheme offsets overlap by design.
	const locate = (offset: number, end: boolean) => {
		let low = 0;
		let high = spans.length;
		const target = end ? offset - 1 : offset;
		let previous: Span | undefined;
		while (low < high) {
			const mid = (low + high) >>> 1;
			const span = spans[mid];
			if (span && span.at <= target) {
				previous = span;
				low = mid + 1;
			} else high = mid;
		}
		if (!previous) return offset;
		if (offset < previous.after) return end ? previous.to : previous.from;
		return previous.to + offset - previous.after;
	};
	return { text: chunks.join(""), start: (at) => locate(at, false), end: (before) => locate(before, true) };
}

function findUniqueIndexedMatch(
	indexed: IndexedText,
	needle: string,
	checkBoundaries: boolean,
	accept?: (at: number, after: number) => boolean,
	span?: (at: number, after: number) => { start: number; end: number },
): { readonly count: number; readonly start: number; readonly end: number } {
	if (needle.length === 0) return { count: 0, start: -1, end: -1 };
	let count = 0;
	let firstStart = -1;
	let firstEnd = -1;
	for (let at = indexed.text.indexOf(needle); at >= 0; at = indexed.text.indexOf(needle, at + 1)) {
		const after = at + needle.length;
		if (checkBoundaries) {
			if (indexed.end(at) > indexed.start(at) || indexed.end(after) > indexed.start(after)) continue;
		}
		if (accept !== undefined && !accept(at, after)) continue;
		count++;
		if (count === 1) {
			const bounds = span ? span(at, after) : { start: indexed.start(at), end: indexed.end(after) };
			firstStart = bounds.start;
			firstEnd = bounds.end;
		}
	}
	return { count, start: firstStart, end: firstEnd };
}

function findFuzzyMatch(
	indexed: IndexedText,
	content: string,
	oldText: string,
): { readonly count: number; readonly start: number; readonly end: number } {
	const lf = normalizeToLF(oldText);
	const lastStart = lf.lastIndexOf("\n") + 1;
	const firstLine = lastStart === 0 ? lf : lf.slice(0, lf.indexOf("\n"));
	const firstTrimmedToEmpty = firstLine.length > 0 && firstLine.trimEnd().length === 0;
	const lastLine = lf.slice(lastStart);
	const lastTrimmedLength = lastLine.trimEnd().length;
	const lastHasTrailingSpace = lastLine.length > 0 && lastTrimmedLength < lastLine.length;
	const lastTrimmedToEmpty = lastStart > 0 && lastLine.length > 0 && lastTrimmedLength === 0;
	const solCheck = (at: number) => !firstTrimmedToEmpty || at === 0 || indexed.text[at - 1] === "\n";
	const startFor = (at: number) => (firstTrimmedToEmpty ? indexed.end(at) : indexed.start(at));
	const endForTrimmed = (after: number) => (lastTrimmedToEmpty ? indexed.start(after) : indexed.end(after));
	const trimmedNeedle = normalizeForFuzzyMatch(oldText);
	if (lastHasTrailingSpace) {
		const exactTailNeedle = normalizeForFuzzyMatch(lf.slice(0, lastStart)) + normalizeFuzzyPiece(lastLine);
		const exactTail = findUniqueIndexedMatch(
			indexed,
			exactTailNeedle,
			true,
			(at) => solCheck(at),
			(at, after) => ({ start: startFor(at), end: indexed.end(after) }),
		);
		if (exactTail.count > 0) {
			const expectedTrailing = normalizeFuzzyPiece(lastLine.slice(lastTrimmedLength));
			const eolWithSpace = findUniqueIndexedMatch(indexed, trimmedNeedle, true, (at, after) => {
				if (!solCheck(at) || (after < indexed.text.length && indexed.text[after] !== "\n")) return false;
				const matchEnd = indexed.end(after);
				const lineBodyEnd = indexed.start(after);
				return (
					lineBodyEnd > matchEnd &&
					normalizeFuzzyPiece(content.slice(matchEnd, lineBodyEnd)).startsWith(expectedTrailing)
				);
			});
			if (eolWithSpace.count > 0) {
				return { count: exactTail.count + eolWithSpace.count, start: exactTail.start, end: exactTail.end };
			}
			return exactTail;
		}
	}
	return findUniqueIndexedMatch(
		indexed,
		trimmedNeedle,
		true,
		(at, after) =>
			solCheck(at) && (!lastHasTrailingSpace || after === indexed.text.length || indexed.text[after] === "\n"),
		(at, after) => ({ start: startFor(at), end: endForTrimmed(after) }),
	);
}

function firstLineEndingInSlice(text: string, from: number, to: number): "\r\n" | "\n" | "\r" | undefined {
	for (let i = from; i < to; i++) {
		const ch = text[i];
		if (ch === "\r") return text[i + 1] === "\n" ? "\r\n" : "\r";
		if (ch === "\n") return "\n";
	}
	return undefined;
}

function localLineEnding(content: string, matchStart: number, matchEnd: number): "\r\n" | "\n" | "\r" {
	const within = firstLineEndingInSlice(content, matchStart, matchEnd);
	if (within !== undefined) return within;
	const after = firstLineEndingInSlice(content, matchEnd, content.length);
	if (after !== undefined) return after;
	for (let i = matchStart - 1; i >= 0; i--) {
		const ch = content[i];
		if (ch === "\n") return i > 0 && content[i - 1] === "\r" ? "\r\n" : "\n";
		if (ch === "\r") return "\r";
	}
	return "\n";
}

function adaptReplacementLineEndings(
	oldText: string,
	newText: string,
	content: string,
	matchStart: number,
	matchEnd: number,
): string {
	if (oldText.includes("\r") || newText.includes("\r") || !newText.includes("\n")) return newText;
	const ending = localLineEnding(content, matchStart, matchEnd);
	return ending === "\n" ? newText : newText.replace(/\n/g, ending);
}

export function applyEdits(content: string, edits: readonly TextEdit[], path: string): string {
	for (const [index, edit] of edits.entries()) {
		if (!edit.oldText.isWellFormed() || !edit.newText.isWellFormed())
			throw new Error(`edits[${index}] must contain valid Unicode text in ${path}.`);
		if (edit.oldText.length === 0)
			throw new Error(
				edits.length === 1
					? `oldText must not be empty in ${path}.`
					: `edits[${index}].oldText must not be empty in ${path}.`,
			);
	}
	let lfIndex: IndexedText | undefined;
	let fuzzyIndex: IndexedText | undefined;
	const contentHasCr = content.includes("\r");
	const target = (index: number) => (edits.length === 1 ? "oldText" : `edits[${index}].oldText`);
	const duplicateError = (count: number, index: number) =>
		new Error(
			`Found ${count} occurrences of ${target(index)} in ${path}. Include adjacent lines so only one location matches.`,
		);
	const missingError = (index: number) =>
		new Error(
			`Could not find ${target(index)} in ${path}. Read that section again and check the spacing and line breaks.`,
		);

	const matches = edits
		.map((edit, index) => {
			let exactCount = 0;
			let exactStart = -1;
			for (let at = content.indexOf(edit.oldText); at >= 0; at = content.indexOf(edit.oldText, at + 1)) {
				exactCount++;
				if (exactCount === 1) exactStart = at;
			}
			if (exactCount > 1) throw duplicateError(exactCount, index);
			if (exactCount === 1) {
				const origEnd = exactStart + edit.oldText.length;
				// A leading LF can match the second byte of a CRLF. Replace the complete line break.
				if (edit.oldText.startsWith("\n") && content[exactStart - 1] === "\r") exactStart--;
				return {
					index,
					matchIndex: exactStart,
					matchLength: origEnd - exactStart,
					newText: adaptReplacementLineEndings(edit.oldText, edit.newText, content, exactStart, origEnd),
				};
			}

			if (contentHasCr || edit.oldText.includes("\r")) {
				lfIndex ??= indexText(content, false);
				const lfMatch = findUniqueIndexedMatch(lfIndex, normalizeToLF(edit.oldText), false);
				if (lfMatch.count > 1) throw duplicateError(lfMatch.count, index);
				if (lfMatch.count === 1) {
					return {
						index,
						matchIndex: lfMatch.start,
						matchLength: lfMatch.end - lfMatch.start,
						newText: adaptReplacementLineEndings(edit.oldText, edit.newText, content, lfMatch.start, lfMatch.end),
					};
				}
			}

			fuzzyIndex ??= indexText(content, true);
			const fuzzyMatch = findFuzzyMatch(fuzzyIndex, content, edit.oldText);
			if (fuzzyMatch.count > 1) throw duplicateError(fuzzyMatch.count, index);
			if (fuzzyMatch.count === 1) {
				return {
					index,
					matchIndex: fuzzyMatch.start,
					matchLength: fuzzyMatch.end - fuzzyMatch.start,
					newText: adaptReplacementLineEndings(
						edit.oldText,
						edit.newText,
						content,
						fuzzyMatch.start,
						fuzzyMatch.end,
					),
				};
			}
			throw missingError(index);
		})
		.sort((a, b) => a.matchIndex - b.matchIndex);

	const parts: string[] = [];
	let endsWithLoneCr = false;
	const append = (text: string, explicitCr = false) => {
		if (!text) return;
		if (endsWithLoneCr && text.startsWith("\n")) parts.push("\n");
		parts.push(text);
		endsWithLoneCr = !explicitCr && text.endsWith("\r");
	};
	let cursor = 0;
	let left: (typeof matches)[number] | undefined;
	for (const right of matches) {
		if (left && cursor > right.matchIndex)
			throw new Error(
				`edits[${left.index}] and edits[${right.index}] overlap in ${path}. Merge them into one edit or target disjoint regions.`,
			);
		append(content.slice(cursor, right.matchIndex));
		append(right.newText, edits[right.index]?.newText.endsWith("\r"));
		cursor = right.matchIndex + right.matchLength;
		left = right;
	}
	append(content.slice(cursor));
	const newContent = parts.join("");
	if (newContent === content) throw new Error(`No changes made to ${path}. The edits produced identical content.`);
	return newContent;
}

export function generateUnifiedPatch(path: string, parts: readonly Change[], contextLines = 4): string {
	const hunks: StructuredPatchHunk[] = [];
	let active: StructuredPatchHunk | undefined;
	let oldLine = 1;
	let newLine = 1;
	const append = (hunk: StructuredPatchHunk, prefix: string, lines: readonly string[], terminated: boolean) => {
		if (lines.length === 0) return;
		for (const line of lines) hunk.lines.push(prefix + line);
		if (!terminated) hunk.lines.push("\\ No newline at end of file");
		if (prefix !== "+") hunk.oldLines += lines.length;
		if (prefix !== "-") hunk.newLines += lines.length;
	};
	for (const [index, part] of parts.entries()) {
		if (part.added || part.removed) {
			if (!active) {
				const previous = parts[index - 1]?.value ?? "";
				const leading = edgeDiffLines(previous, contextLines, true);
				active = {
					oldStart: oldLine - leading.length,
					newStart: newLine - leading.length,
					oldLines: 0,
					newLines: 0,
					lines: [],
				};
				append(active, " ", leading, previous.endsWith("\n"));
			}
			append(active, part.added ? "+" : "-", splitDiffLines(part.value), part.value.endsWith("\n"));
			if (part.removed) oldLine += part.count;
			else newLine += part.count;
		} else {
			if (active) {
				if (part.count <= contextLines * 2 && index < parts.length - 1)
					append(active, " ", splitDiffLines(part.value), part.value.endsWith("\n"));
				else {
					append(
						active,
						" ",
						edgeDiffLines(part.value, contextLines, false),
						part.count > contextLines || part.value.endsWith("\n"),
					);
					hunks.push(active);
					active = undefined;
				}
			}
			oldLine += part.count;
			newLine += part.count;
		}
	}
	if (active) hunks.push(active);
	return formatPatch(
		{ oldFileName: path, newFileName: path, oldHeader: undefined, newHeader: undefined, hunks },
		FILE_HEADERS_ONLY,
	);
}

export function generateDiffString(
	parts: readonly Change[],
	contextLines = 4,
): { diff: string; firstChangedLine?: number } {
	let oldLines = 1;
	let newLines = 1;
	for (const part of parts) {
		const breaks = part.count - Number(!part.value.endsWith("\n"));
		if (!part.added) oldLines += breaks;
		if (!part.removed) newLines += breaks;
	}
	const width = String(Math.max(oldLines, newLines)).length;
	const result: string[] = [];
	let oldLine = 1;
	let newLine = 1;
	let firstChangedLine: number | undefined;
	const ellipsis = () => result.push(` ${" ".repeat(width)} ...`);
	const context = (lines: readonly string[]) => {
		for (const line of lines) {
			result.push(` ${String(oldLine++).padStart(width, " ")} ${line}`);
			newLine++;
		}
	};
	for (const [index, part] of parts.entries()) {
		if (part.added || part.removed) {
			firstChangedLine ??= newLine;
			for (const line of splitDiffLines(part.value))
				result.push(
					`${part.added ? "+" : "-"}${String(part.added ? newLine++ : oldLine++).padStart(width, " ")} ${line}`,
				);
			continue;
		}
		const before = !!(parts[index - 1]?.added || parts[index - 1]?.removed);
		const after = !!(parts[index + 1]?.added || parts[index + 1]?.removed);
		if (before && after && part.count <= contextLines * 2) {
			context(splitDiffLines(part.value));
			continue;
		}
		const leading = before ? edgeDiffLines(part.value, contextLines, false) : [];
		const trailing = after ? edgeDiffLines(part.value, contextLines, true) : [];
		const skipped = before ? part.count - leading.length - trailing.length : Math.max(0, part.count - contextLines);
		context(leading);
		if ((before && after) || skipped > 0) {
			ellipsis();
			oldLine += skipped;
			newLine += skipped;
		}
		context(trailing);
	}
	return firstChangedLine === undefined ? { diff: "" } : { diff: result.join("\n"), firstChangedLine };
}
