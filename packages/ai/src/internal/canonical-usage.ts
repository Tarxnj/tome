import { calculateCost } from "../model-registry.ts";
import type { AnyModel, Usage } from "../types.ts";
import { isRecord } from "./is-record.ts";

const nonNegative = (value: unknown): number =>
	typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;

export function parseCanonicalUsage(value: unknown, model: AnyModel): Usage | undefined {
	if (!isRecord(value)) return;
	const cost = isRecord(value.cost) ? value.cost : undefined;
	const validCount = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
	if (
		!validCount(value.input) &&
		!validCount(value.output) &&
		!(cost && typeof cost.total === "number" && Number.isFinite(cost.total))
	)
		return;
	const input = nonNegative(value.input);
	const output = nonNegative(value.output);
	const cacheRead = nonNegative(value.cacheRead);
	const cacheWrite = nonNegative(value.cacheWrite);
	const result: Usage = {
		input,
		output,
		cacheRead,
		cacheWrite,
		totalTokens:
			typeof value.totalTokens === "number" && Number.isFinite(value.totalTokens) && value.totalTokens >= 0
				? value.totalTokens
				: input + output + cacheRead + cacheWrite,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
	for (const field of ["reasoning", "imageOutput"] as const) {
		const count = value[field];
		if (typeof count === "number" && Number.isFinite(count) && count >= 0) result[field] = count;
	}
	if (typeof value.cacheWrite1h === "number" && Number.isFinite(value.cacheWrite1h) && value.cacheWrite1h >= 0)
		result.cacheWrite1h = Math.min(cacheWrite, value.cacheWrite1h);
	if (isRecord(cost) && typeof cost.total === "number" && Number.isFinite(cost.total)) {
		result.cost = {
			input: nonNegative(cost.input),
			output: nonNegative(cost.output),
			cacheRead: nonNegative(cost.cacheRead),
			cacheWrite: nonNegative(cost.cacheWrite),
			total: nonNegative(cost.total),
			...(typeof cost.totalFromProvider === "boolean" ? { totalFromProvider: cost.totalFromProvider } : {}),
		};
	} else calculateCost(model, result);
	return result;
}
