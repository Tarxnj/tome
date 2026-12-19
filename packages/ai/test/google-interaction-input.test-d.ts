import type { interactionRequest } from "../src/api/google/interaction-request.ts";

type Step = ReturnType<typeof interactionRequest>["input"][number];
type Call = Extract<Step, { type: "function_call" }>;
export function inspectToolArguments(call: Call) {
	const quantity = call.arguments.quantity;
	// @ts-expect-error Tool arguments must be narrowed before arithmetic.
	quantity.toFixed(2);
	if (typeof quantity === "number") return quantity.toFixed(2);
	return undefined;
}
