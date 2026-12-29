import { createModels, fauxAssistantMessage, fauxProvider, getSystemMessageText } from "@tome/ai";
import { builtinModels } from "@tome/ai/providers/all";
import { it, expect, vi } from "vitest";
import { runEvaluation, parseEvaluationPlan } from "../src/index.ts";

function fixture() {
	const faux = fauxProvider();
	const models = createModels();
	models.setProvider(faux.provider);
	const { provider, id: model } = faux.getModel();
	const plan = {
		id: "docs-1",
		repeats: 2,
		budget: { maxTrials: 4, maxTurns: 1, maxTokens: 128, timeoutMs: 2000 },
		cases: [{ id: "color", prompt: "Which colour?", expected: "teal" }],
		variants: [
			{ id: "base", provider, model },
			{ id: "manual", provider, model, instructions: "Choose teal." },
		],
	};
	return { faux, plan, models };
}
it("runs independent trials in paired order and grades the effect of a manual", async () => {
	const { faux, plan, models } = fixture();
	const calls: string[] = [];
	faux.setResponses(
		Array.from({ length: 4 }, () => (context, options) => {
			expect(options?.maxTokens).toBe(128);
			expect(context.messages.filter((m) => m.role === "user")).toHaveLength(1);
			const choice = context.messages.some(
				(m) => m.role === "system" && getSystemMessageText(m).includes("Choose teal."),
			)
				? "teal"
				: "red";
			calls.push(choice);
			return fauxAssistantMessage(choice);
		}),
	);
	const result = await runEvaluation(plan, { models });
	expect(calls).toEqual(["red", "teal", "teal", "red"]);
	expect(result.trials.map((t) => t.variant)).toEqual(["base", "manual", "manual", "base"]);
	expect(result.comparisons).toEqual([
		{ baseline: "base", variant: "manual", wins: 2, ties: 0, losses: 0, incomplete: 0, meanDelta: 1 },
	]);
	expect(result.plan).toEqual(plan);
	expect(result.digest).toMatch(/^[a-f0-9]{64}$/);
	expect(result.trials[0]).not.toHaveProperty("answer");
});
it("accounts for provider failures without persisting provider secrets or crediting a failed pair", async () => {
	const { faux, plan, models } = fixture();
	faux.setResponses([
		fauxAssistantMessage("teal"),
		fauxAssistantMessage("", { stopReason: "error", errorMessage: "SENSITIVE-VALUE" }),
	]);
	const result = await runEvaluation({ ...plan, repeats: 1 }, { models, recordAnswers: true });
	expect(result.comparisons[0]).toMatchObject({ incomplete: 1, meanDelta: null });
	expect(result.trials[0]).toMatchObject({ answer: "teal", score: 1 });
	expect(result.trials[1]).toMatchObject({ failure: "model" });
	expect(JSON.stringify(result)).not.toContain("SENSITIVE-VALUE");
});
it("checks budgets, model names and duplicates before contacting a provider", async () => {
	const { faux, plan, models } = fixture();
	expect(parseEvaluationPlan(plan)).toEqual(plan);
	expect(() => parseEvaluationPlan({ ...plan, repeats: 3 })).toThrow(/budget/i);
	expect(() => parseEvaluationPlan({ ...plan, cases: plan.cases.concat(plan.cases), repeats: 1 })).toThrow(
		/duplicate/i,
	);
	expect(() => parseEvaluationPlan({ ...plan, rawKey: "x" })).toThrow(/invalid/i);
	const variant = plan.variants[1];
	if (!variant) throw Error();
	await expect(
		runEvaluation(
			{ ...plan, variants: [...plan.variants.slice(0, 1), { ...variant, model: "unknown" }] },
			{ models },
		),
	).rejects.toThrow(/unknown/i);
	expect(faux.state.callCount).toBe(0);
});
it("accepts every installed chat model ID and can check the selection offline", () => {
	const { plan } = fixture();
	const models = builtinModels();
	for (const { provider, id: model } of models.getModels()) {
		const variant = { id: "selected", provider, model };
		expect(parseEvaluationPlan({ ...plan, variants: [variant] }, models).variants).toEqual([variant]);
	}
	expect(() => parseEvaluationPlan(plan, models)).toThrow(/unknown model/i);
});
it("bounds a stalled model, disposes fixtures, and preserves grading failures", async () => {
	const { plan, models, faux } = fixture();
	const dispose = vi.fn();
	faux.setResponses([async () => new Promise(() => {}), fauxAssistantMessage("teal")]);
	const result = await runEvaluation(
		{ ...plan, repeats: 1, budget: { ...plan.budget, timeoutMs: 180 } },
		{ models, prepare: () => ({ dispose, grade: () => Number.NaN }) },
	);
	expect(result.trials.map((t) => t.failure)).toEqual(["timeout", "grade"]);
	expect(dispose).toHaveBeenCalledTimes(2);
});
it("halts on cancellation and does not bill for the rest of a suite", async () => {
	const { plan, models, faux } = fixture();
	const ctrl = new AbortController();
	faux.setResponses([
		() => {
			ctrl.abort();
			return fauxAssistantMessage("teal");
		},
	]);
	await expect(runEvaluation(plan, { models, signal: ctrl.signal })).rejects.toMatchObject({ name: "AbortError" });
	expect(faux.state.callCount).toBe(1);
});

it("matches fractional outcomes against the right repeat despite rotated order", async () => {
	const { plan, models, faux } = fixture();
	faux.setResponses(Array.from({ length: 4 }, () => fauxAssistantMessage("teal")));
	const report = await runEvaluation(plan, {
		models,
		prepare: ({ variant, repeat }) => ({
			env: () => undefined,
			extensions: [],
			grade: () => (variant.id === "manual" && repeat === 1 ? 0.25 : 0.75),
		}),
	});
	expect(report.comparisons).toEqual([
		{ baseline: "base", variant: "manual", wins: 0, losses: 1, ties: 1, incomplete: 0, meanDelta: -0.25 },
	]);
});

it("invalidates a grade on cleanup failure and keeps fixture errors out of the report", async () => {
	const { plan, models, faux } = fixture();
	faux.setResponses([fauxAssistantMessage("teal")]);
	const dispose = vi.fn(async () => {
		throw new Error("private fixture failure");
	});
	const report = await runEvaluation(
		{ ...plan, repeats: 1 },
		{
			models,
			prepare: ({ variant }) => {
				if (variant.id === "manual") throw new Error("private setup failure");
				return { dispose };
			},
		},
	);
	expect(dispose).toHaveBeenCalledOnce();
	expect(faux.state.callCount).toBe(1);
	expect(report.trials).toMatchObject([
		{ failure: "cleanup", score: null },
		{ failure: "prepare", score: null },
	]);
	expect(JSON.stringify(report)).not.toContain("private");
	expect(report.comparisons[0]).toMatchObject({ incomplete: 1, meanDelta: null });
});

it("checks elapsed time before dispatch and before scoring when callbacks delay the timer", async () => {
	const { plan, models, faux } = fixture();
	faux.setResponses([fauxAssistantMessage("teal"), fauxAssistantMessage("teal")]);
	let now = performance.now();
	const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
	const dispose = vi.fn();
	try {
		const report = await runEvaluation(
			{ ...plan, repeats: 1 },
			{
				models,
				prepare: ({ variant }) => {
					if (variant.id === "base") now += 2500;
					return {
						dispose,
						grade: () => {
							now += 2500;
							return 1;
						},
					};
				},
			},
		);
		expect(faux.state.callCount).toBe(1);
		expect(dispose).toHaveBeenCalledTimes(2);
		expect(report.trials.map((row) => row.failure)).toEqual(["timeout", "timeout"]);
		expect(report.comparisons[0]).toMatchObject({ incomplete: 1, meanDelta: null });
	} finally {
		clock.mockRestore();
	}
});

it("records a single configuration without comparing it against itself", async () => {
	const { plan, models, faux } = fixture();
	const input = { ...plan, variants: plan.variants.slice(0, 1), repeats: 1 };
	faux.setResponses([fauxAssistantMessage("teal"), fauxAssistantMessage("teal")]);
	const first = await runEvaluation(input, { models });
	expect(first.comparisons).toEqual([]);
	expect(first.trials[0]?.score).toBe(1);
	const { budget, cases, ...rest } = input;
	const next = await runEvaluation({ cases, ...rest, budget }, { models });
	expect(next.digest).toBe(first.digest);
});
