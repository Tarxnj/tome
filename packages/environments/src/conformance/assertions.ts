import type { EnvConformanceAssertions } from "./contract.ts";

export type ExpectLike = (actual: unknown, message?: string) => Match;
type Match = {
	toBe(value: unknown): unknown;
	toBeGreaterThan(value: number): unknown;
	toEqual(value: unknown): unknown;
	toMatchObject(value: unknown): unknown;
	toBeTruthy(): unknown;
	readonly rejects: { toThrow(value?: string | RegExp): unknown };
};
export function createExpectAssertions(expect: ExpectLike): EnvConformanceAssertions {
	return {
		ok: (value, message) => {
			expect(value, message).toBeTruthy();
		},
		strictEqual: (actual, expected) => {
			expect(actual).toBe(expected);
		},
		deepEqual: (actual, expected) => {
			expect(actual).toEqual(expected);
		},
		partialDeepEqual: (actual, expected) => {
			expect(actual).toMatchObject(expected);
		},
		greaterThan: (actual, expected) => {
			expect(actual).toBeGreaterThan(expected);
		},
		rejects: async (operation, message) => {
			await expect(operation).rejects.toThrow(message);
		},
	};
}
