import { requiredNumber } from "../api/shared/classifier-http.ts";
import type { ClassifierAnswer, ClassifierQuestion } from "../types.ts";
import { isRecord } from "./is-record.ts";

function bounded(label: string, value: unknown, field: string, maximum = 1): number {
	const number = requiredNumber(label, value, field);
	if (number < 0 || number > maximum) throw new Error(`${label} returned out-of-range ${field}: ${number}`);
	return number;
}

export function parseClassifierAnswer(
	label: string,
	id: string,
	question: ClassifierQuestion,
	data: Record<string, unknown>,
): ClassifierAnswer {
	if (data.type !== question.type) throw new Error(`${label} did not return a ${question.type} answer for ${id}`);
	switch (question.type) {
		case "bool":
			return { type: "bool", probability: bounded(label, data.probability, `probability for ${id}`) };
		case "score":
			return {
				type: "score",
				score: bounded(label, data.score, `score for ${id}`, Math.max(0, question.criteria.length - 1)),
				confidence: bounded(label, data.confidence, `confidence for ${id}`),
			};
		case "choice": {
			const choice = data.choice;
			if (typeof choice !== "string") throw new Error(`${label} did not return a choice answer for ${id}`);
			if (!Object.hasOwn(question.criteria, choice))
				throw new Error(`${label} returned unknown choice "${choice}" for ${id}`);
			const raw = data.probabilities;
			if (!isRecord(raw)) throw new Error(`${label} returned invalid probabilities for ${id}`);
			const probabilities = Object.fromEntries(
				Object.entries(raw).map(([key, value]) => {
					if (!Object.hasOwn(question.criteria, key))
						throw new Error(`${label} returned unknown choice "${key}" in probabilities for ${id}`);
					return [key, bounded(label, value, `probability for ${id}.${key}`)];
				}),
			);
			return {
				type: "choice",
				choice,
				probabilities,
				confidence: bounded(label, data.confidence, `confidence for ${id}`),
			};
		}
		default:
			throw new Error(`${label} encountered an unsupported question type for ${id}`);
	}
}
