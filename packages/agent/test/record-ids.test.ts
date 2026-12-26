import { describe, expect, it } from "vitest";
import { conversationId, entryId, submissionId } from "../src/index.ts";

describe.each([conversationId, entryId, submissionId])("record ID %s", (parse) => {
	it("preserves the complete non-negative safe integer range", () => {
		for (const id of [0, 1, Number.MAX_SAFE_INTEGER]) expect(parse(id)).toBe(id);
	});
	it("rejects fractional, negative, unsafe and non-finite numbers", () => {
		for (const id of [0.5, -1, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity])
			expect(() => parse(id)).toThrow(RangeError);
	});
});
