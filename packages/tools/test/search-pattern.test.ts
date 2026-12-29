import { BACKGROUND_CONTEXT, withCancel } from "@tome/kit/context";
import { expect, it } from "vitest";
import { createSearchMatcher, SearchPatternTimeout } from "../src/coding/search-pattern.ts";

it("matches numbered lines, keeps regex flags and returns one extra match to detect truncation", async () => {
	const matcher = createSearchMatcher(/marker/i, BACKGROUND_CONTEXT);
	try {
		expect(await matcher.matchLines("skip\nMARKER one\nmarker two\nmarker three", 1)).toEqual([
			{ line: 2, text: "MARKER one" },
			{ line: 3, text: "marker two" },
		]);
		expect(await matcher.matchLines(`marker${"x".repeat(300)}`, 1)).toEqual([
			{ line: 1, text: `marker${"x".repeat(214)}` },
		]);
		expect(await matcher.matchLines("nothing", 1)).toEqual([]);
	} finally {
		await matcher.close();
	}
	await expect(matcher.matchLines("marker", 1)).rejects.toThrow("Search worker stopped");
});

it("terminates an expensive pattern and refuses further work after its deadline", async () => {
	const matcher = createSearchMatcher(/(a|aa)+$/, BACKGROUND_CONTEXT);
	try {
		await expect(matcher.matchLines(`${"a".repeat(100_000)}X`, 1)).rejects.toBeInstanceOf(SearchPatternTimeout);
		await expect(matcher.matchLines("a", 1)).rejects.toBeInstanceOf(SearchPatternTimeout);
	} finally {
		await matcher.close();
	}
});

it("cancels a pattern while it is running and preserves the cancellation reason", async () => {
	const { context, cancel } = withCancel(BACKGROUND_CONTEXT);
	const matcher = createSearchMatcher(/(a|aa)+$/, context);
	const reason = Error("Stopped by the caller");
	const timer = setTimeout(() => cancel(reason), 50);
	try {
		await expect(matcher.matchLines(`${"a".repeat(100_000)}X`, 1)).rejects.toBe(reason);
		await expect(matcher.matchLines("a", 1)).rejects.toBe(reason);
	} finally {
		clearTimeout(timer);
		await matcher.close();
	}
	expect(() => createSearchMatcher(/a/, context)).toThrow(reason);
});

it("propagates worker failures without reporting a successful empty search", async () => {
	class InvalidPattern extends RegExp {
		override get source() {
			return "(";
		}
	}
	const matcher = createSearchMatcher(new InvalidPattern("a"), BACKGROUND_CONTEXT);
	try {
		await expect(matcher.matchLines("a", 1)).rejects.toThrow("Invalid regular expression");
		await expect(matcher.matchLines("a", 1)).rejects.toThrow();
	} finally {
		await matcher.close();
	}
});

it("merges overlapping context around Windows lines and ignores the final line separator", async () => {
	const matcher = createSearchMatcher(/^hit$|^$/i, BACKGROUND_CONTEXT);
	try {
		expect(await matcher.matchLines("start\r\nhit\r\nmid\r\nhit\r\nend\r\n", 2, 1)).toEqual([
			{ line: 1, text: "start", context: true },
			{ line: 2, text: "hit" },
			{ line: 3, text: "mid", context: true },
			{ line: 4, text: "hit" },
			{ line: 5, text: "end", context: true },
		]);
	} finally {
		await matcher.close();
	}
});
