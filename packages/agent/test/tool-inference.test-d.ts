import { Type } from "typebox";
import { defineTool, wrapTool } from "@tome/agent";

const price = defineTool({
	name: "quote",
	description: "Quote the price of a batch.",
	parameters: Type.Object({ units: Type.Integer() }),
	async execute({ units }) {
		return { details: { cents: 350 * units } };
	},
});

wrapTool(price, (original) => ({
	...original,
	async execute(args, api, context) {
		const units: number = args.units;
		// @ts-expect-error A wrapper receives the original tool's numeric parameter.
		args.units.trim();
		return original.execute({ units }, api, context);
	},
}));
wrapTool("quote", (original) => ({ ...original, description: "Estimate a batch price." }));

defineTool({
	name: "invalid",
	description: "Invalid durable metadata",
	parameters: price.parameters,
	// @ts-expect-error A Date would be lost when a tool result is stored.
	async execute() {
		return { details: { issued: new Date() } };
	},
});

const totals = Type.Object({ count: Type.Integer() });
const total = defineTool({
	name: "total",
	description: "Count rows.",
	parameters: Type.Object({}),
	structuredOutputSchema: totals,
	async execute() {
		return { structuredOutput: { count: 7 } };
	},
});
export type TotalsTool = typeof total;
defineTool({
	name: "bad_count",
	description: "Returns an incorrectly typed result.",
	parameters: Type.Object({}),
	structuredOutputSchema: totals,
	// @ts-expect-error The declared result schema requires a number.
	async execute() {
		return { structuredOutput: { count: "seven" } };
	},
});
