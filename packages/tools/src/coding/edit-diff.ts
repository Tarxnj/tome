import { createTwoFilesPatch, diffLines, FILE_HEADERS_ONLY } from "diff";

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
	readonly starts: readonly number[];
	readonly ends: readonly number[];
}
type Replacement = { matchIndex: number; matchLength: number; newText: string };

function buildLfIndex(content: string): IndexedText {
	const chars: string[] = [];
	const starts: number[] = [];
	const ends: number[] = [];
	for (let i = 0; i < content.length; ) {
		const ch = content.charAt(i);
		if (ch === "\r") {
			const end = content[i + 1] === "\n" ? i + 2 : i + 1;
			chars.push("\n");
			starts.push(i);
			ends.push(end);
			i = end;
			continue;
		}
		chars.push(ch);
		starts.push(i);
		ends.push(i + 1);
		i++;
	}
	return { text: chars.join(""), starts, ends };
}

function buildFuzzyIndex(content: string): IndexedText {
	const chars: string[] = [];
	const starts: number[] = [];
	const ends: number[] = [];
	let i = 0;
	while (i < content.length) {
		const lineStart = i;
		while (i < content.length && content[i] !== "\n" && content[i] !== "\r") i++;
		const bodyEnd = i;
		const trimmed = content.slice(lineStart, bodyEnd).trimEnd();
		for (const { segment, index } of graphemeSegmenter.segment(trimmed)) {
			const origStart = lineStart + index;
			const origEnd = origStart + segment.length;
			const normalized = normalizeFuzzyPiece(segment);
			for (let k = 0; k < normalized.length; k++) {
				chars.push(normalized.charAt(k));
				starts.push(origStart);
				ends.push(origEnd);
			}
		}
		if (i < content.length) {
			const eolEnd = content[i] === "\r" && content[i + 1] === "\n" ? i + 2 : i + 1;
			chars.push("\n");
			starts.push(bodyEnd);
			ends.push(eolEnd);
			i = eolEnd;
		}
	}
	return { text: chars.join(""), starts, ends };
}

function offsetAt(offsets: readonly number[], index: number): number {
	const value = offsets[index];
	if (value === undefined) throw new RangeError("Match falls outside the original text");
	return value;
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
			if (at > 0 && offsetAt(indexed.ends, at - 1) > offsetAt(indexed.starts, at)) continue;
			if (after < indexed.text.length && offsetAt(indexed.ends, after - 1) > offsetAt(indexed.starts, after))
				continue;
		}
		if (accept !== undefined && !accept(at, after)) continue;
		count++;
		if (count === 1) {
			const bounds = span
				? span(at, after)
				: { start: offsetAt(indexed.starts, at), end: offsetAt(indexed.ends, after - 1) };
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
	const rawLines = lf.split("\n");
	const lastIndex = rawLines.length - 1;
	const firstLine = rawLines[0] ?? "";
	const firstTrimmedToEmpty = firstLine.length > 0 && firstLine.trimEnd().length === 0;
	const lastLine = rawLines[lastIndex] ?? "";
	const lastTrimmedLength = lastLine.trimEnd().length;
	const lastHasTrailingSpace = lastLine.length > 0 && lastTrimmedLength < lastLine.length;
	const lastTrimmedToEmpty = rawLines.length > 1 && lastLine.length > 0 && lastTrimmedLength === 0;
	const solCheck = (at: number) => !firstTrimmedToEmpty || at === 0 || indexed.text[at - 1] === "\n";
	const startFor = (at: number) =>
		firstTrimmedToEmpty ? (at === 0 ? 0 : offsetAt(indexed.ends, at - 1)) : offsetAt(indexed.starts, at);
	const endForTrimmed = (after: number) =>
		lastTrimmedToEmpty
			? after < indexed.text.length
				? offsetAt(indexed.starts, after)
				: content.length
			: offsetAt(indexed.ends, after - 1);
	const trimmedNeedle = normalizeForFuzzyMatch(oldText);
	if (lastHasTrailingSpace) {
		const exactTailNeedle = rawLines
			.map((line, i) => normalizeFuzzyPiece(i === lastIndex ? line : line.trimEnd()))
			.join("\n");
		const exactTail = findUniqueIndexedMatch(
			indexed,
			exactTailNeedle,
			true,
			(at) => solCheck(at),
			(at, after) => ({ start: startFor(at), end: offsetAt(indexed.ends, after - 1) }),
		);
		if (exactTail.count > 0) {
			const expectedTrailing = normalizeFuzzyPiece(lastLine.slice(lastTrimmedLength));
			const eolWithSpace = findUniqueIndexedMatch(indexed, trimmedNeedle, true, (at, after) => {
				if (!solCheck(at) || (after < indexed.text.length && indexed.text[after] !== "\n")) return false;
				const matchEnd = offsetAt(indexed.ends, after - 1);
				const lineBodyEnd = after < indexed.text.length ? offsetAt(indexed.starts, after) : content.length;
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

function replaceRanges(content: string, replacements: readonly Replacement[]): string {
	let result = content;
	for (const replacement of [...replacements].reverse()) {
		const start = replacement.matchIndex;
		result = result.substring(0, start) + replacement.newText + result.substring(start + replacement.matchLength);
	}
	return result;
}

export function applyEdits(content: string, edits: readonly TextEdit[], path: string): string {
	for (const [index, edit] of edits.entries()) {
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
	const duplicateError = (count: number, index: number) =>
		new Error(
			edits.length === 1
				? `Found ${count} occurrences of the text in ${path}. The text must be unique. Please provide more context to make it unique.`
				: `Found ${count} occurrences of edits[${index}] in ${path}. Each oldText must be unique. Please provide more context to make it unique.`,
		);
	const missingError = (index: number) =>
		new Error(
			edits.length === 1
				? `Could not find the exact text in ${path}. The old text must match exactly including all whitespace and newlines.`
				: `Could not find edits[${index}] in ${path}. The oldText must match exactly including all whitespace and newlines.`,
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
				return {
					index,
					matchIndex: exactStart,
					matchLength: edit.oldText.length,
					newText: adaptReplacementLineEndings(edit.oldText, edit.newText, content, exactStart, origEnd),
				};
			}

			if (contentHasCr || edit.oldText.includes("\r")) {
				lfIndex ??= buildLfIndex(content);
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

			fuzzyIndex ??= buildFuzzyIndex(content);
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

	let left: (typeof matches)[number] | undefined;
	for (const right of matches) {
		if (left && left.matchIndex + left.matchLength > right.matchIndex)
			throw new Error(
				`edits[${left.index}] and edits[${right.index}] overlap in ${path}. Merge them into one edit or target disjoint regions.`,
			);
		left = right;
	}
	const newContent = replaceRanges(content, matches);
	if (newContent === content)
		throw new Error(
			edits.length === 1
				? `No changes made to ${path}. The replacement produced identical content. This might indicate an issue with special characters or the text not existing as expected.`
				: `No changes made to ${path}. The replacements produced identical content.`,
		);
	return newContent;
}

export function generateUnifiedPatch(path: string, oldContent: string, newContent: string, contextLines = 4): string {
	return createTwoFilesPatch(path, path, oldContent, newContent, undefined, undefined, {
		context: contextLines,
		headerOptions: FILE_HEADERS_ONLY,
	});
}

export function generateDiffString(
	oldContent: string,
	newContent: string,
	contextLines = 4,
): { diff: string; firstChangedLine: number | undefined } {
	const parts = diffLines(oldContent, newContent);
	const width = String(Math.max(oldContent.split("\n").length, newContent.split("\n").length)).length;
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
		const lines = part.value.split("\n");
		if (lines.at(-1) === "") lines.pop();
		if (part.added || part.removed) {
			firstChangedLine ??= newLine;
			for (const line of lines)
				result.push(
					`${part.added ? "+" : "-"}${String(part.added ? newLine++ : oldLine++).padStart(width, " ")} ${line}`,
				);
			continue;
		}
		const before = !!(parts[index - 1]?.added || parts[index - 1]?.removed);
		const after = !!(parts[index + 1]?.added || parts[index + 1]?.removed);
		if (!before && !after) {
			oldLine += lines.length;
			newLine += lines.length;
			continue;
		}
		if (before && after && lines.length <= contextLines * 2) {
			context(lines);
			continue;
		}
		const leading = before ? lines.slice(0, contextLines) : [];
		const skipped = before
			? lines.length - leading.length - (after ? lines.slice(lines.length - contextLines).length : 0)
			: Math.max(0, lines.length - contextLines);
		const trailing = after ? lines.slice(before ? lines.length - contextLines : skipped) : [];
		context(leading);
		if ((before && after) || skipped > 0) {
			ellipsis();
			oldLine += skipped;
			newLine += skipped;
		}
		context(trailing);
	}
	return { diff: result.join("\n"), firstChangedLine };
}
