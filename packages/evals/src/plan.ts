import { createHash } from "node:crypto";
import { stringifyOrderedJson } from "@tome/kit/json";
import type { Models } from "@tome/ai";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";

const name = Type.String({ pattern: "^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,127}$" });
const modelId = Type.String({ pattern: "^[a-zA-Z0-9@~][a-zA-Z0-9_.:/@~-]{0,127}$" });
const text = Type.String({ minLength: 1, maxLength: 262144 });
const closed = { additionalProperties: false };
const schema = Type.Object(
	{
		id: name,
		repeats: Type.Integer({ minimum: 1, maximum: 1000 }),
		budget: Type.Object(
			{
				maxTrials: Type.Integer({ minimum: 1, maximum: 10000 }),
				maxTurns: Type.Integer({ minimum: 1, maximum: 128 }),
				maxTokens: Type.Integer({ minimum: 1, maximum: 1_000_000 }),
				timeoutMs: Type.Integer({ minimum: 1, maximum: 3_600_000 }),
			},
			closed,
		),
		cases: Type.Array(Type.Object({ id: name, prompt: text, expected: text }, closed), {
			minItems: 1,
			maxItems: 10000,
		}),
		variants: Type.Array(
			Type.Object({ id: name, provider: name, model: modelId, instructions: Type.Optional(text) }, closed),
			{ minItems: 1, maxItems: 128 },
		),
	},
	closed,
);

/** A versioned, reproducible set of prompts, controls, model variants and per-trial bounds. */
export type EvaluationPlan = Static<typeof schema>;
export type EvaluationCase = EvaluationPlan["cases"][number];
export type EvaluationVariant = EvaluationPlan["variants"][number];

/** Supply a model collection to check chat model IDs without contacting a provider. */
export function parseEvaluationPlan(value: unknown, models?: Pick<Models, "getModel">): EvaluationPlan {
	if (!Value.Check(schema, value))
		throw new Error("Invalid evaluation plan. Supply cases, variants, repeats and a budget.");
	for (const group of [value.cases, value.variants]) {
		if (new Set(group.map((entry) => entry.id)).size !== group.length)
			throw new Error("Duplicate case or variant id.");
	}
	if (value.repeats * value.cases.length * value.variants.length > value.budget.maxTrials)
		throw new Error("Evaluation exceeds the trial budget.");
	if (models) {
		for (const { provider, model } of value.variants)
			if (!models.getModel(provider, model)) throw new Error(`Unknown model ${provider}/${model}.`);
	}
	return structuredClone(value);
}

export function planDigest(plan: EvaluationPlan): string {
	return createHash("sha256")
		.update(stringifyOrderedJson(plan, { omitUndefinedProperties: true }))
		.digest("hex");
}
