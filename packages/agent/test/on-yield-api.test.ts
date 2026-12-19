import { expect, it } from "vitest";
import type { OnYieldResult } from "../src/workflows/index.ts";

// Existing rc.1 consumers construct and read the required boolean directly.
const keepGoing: OnYieldResult = { continueTurn: true };
const stop: OnYieldResult = { continueTurn: false };
const readDecision = (result: OnYieldResult): boolean => result.continueTurn;

it("preserves the rc.1 OnYieldResult source contract", () => {
	expect(readDecision(keepGoing)).toBe(true);
	expect(readDecision(stop)).toBe(false);
});
