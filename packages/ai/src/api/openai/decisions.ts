import { formatThrownValue } from "../../utils/diagnostics.ts";
import { parseClassifierAnswer } from "../../internal/classifier-answer.ts";
import type {
	ClassifierAnswer,
	ClassifierContext,
	ClassifierFunction,
	ClassifierQuestion,
	ClassifierResult,
} from "../../types.ts";
import { formatProviderError, normalizeProviderError } from "../../utils/error-body.ts";
import { assertClassifierInputSupported } from "../../utils/model-operations.ts";
import { isRecord, parseClassifierUsage, postClassifierRequest } from "../shared/classifier-http.ts";
const label = "OpenAI Decisions";
const maximumImages = 128;
function input(context: ClassifierContext, modelLimit = maximumImages): unknown {
	const text = JSON.stringify(context.state),
		images = context.images ?? [];
	if (!images.length) return text;
	const limit = Math.min(modelLimit, maximumImages);
	if (images.length > limit) throw new Error(`${label} accepts at most ${limit} images, got ${images.length}`);
	return [
		{
			role: "user",
			content: [
				{ type: "input_text", text },
				...images.map((image) => ({
					type: "input_image",
					image_url: `data:${image.mimeType};base64,${image.data}`,
				})),
			],
		},
	];
}
function question(name: string, item: ClassifierQuestion): object {
	switch (item.type) {
		case "choice":
			return {
				type: "choice",
				name,
				instructions: item.instructions,
				choices: Object.entries(item.criteria).map(([value, description]) => ({
					value,
					...(description ? { description } : {}),
				})),
			};
		case "score":
			return {
				type: "score",
				name,
				instructions: item.instructions,
				levels: item.criteria.map((label) => ({ label })),
			};
		case "bool": {
			const meanings = [
				item.criteria.true ? `True means: ${item.criteria.true}` : "",
				item.criteria.false ? `False means: ${item.criteria.false}` : "",
			].filter(Boolean);
			return {
				type: "predicate",
				name,
				instructions: meanings.length ? `${item.instructions}\n\n${meanings.join("\n")}` : item.instructions,
			};
		}
	}
}
function answer(id: string, item: ClassifierQuestion, value: Record<string, unknown>): ClassifierAnswer {
	if (value.type === "refusal") throw new Error(`${label} refused to answer ${id}`);
	if (item.type === "bool") {
		if (value.type !== "predicate") throw new Error(`${label} did not return a predicate answer for ${id}`);
		return parseClassifierAnswer(label, id, item, { type: "bool", probability: value.probability });
	}
	if (item.type === "choice" && value.type === "choice") {
		if (!Array.isArray(value.probabilities)) throw new Error(`${label} returned invalid probabilities for ${id}`);
		const probabilities = new Map<string, unknown>();
		for (const entry of value.probabilities) {
			if (!isRecord(entry) || typeof entry.value !== "string")
				throw new Error(`${label} returned invalid probabilities for ${id}`);
			if (probabilities.has(entry.value)) throw new Error(`${label} returned a duplicate probability for ${id}`);
			probabilities.set(entry.value, entry.probability);
		}
		return parseClassifierAnswer(label, id, item, { ...value, probabilities: Object.fromEntries(probabilities) });
	}
	return parseClassifierAnswer(label, id, item, value);
}
function failureMessage(error: unknown): string {
	if (error == null) return `${label} failed without a reason.`;
	try {
		if ((typeof error === "object" || typeof error === "function") && "status" in error && error.status === 504) {
			return `${label} error (504): the request timed out at the gateway. Retry with less input or fewer questions.`;
		}
	} catch {
		// A disposed response can have a throwing status getter. Keep the request failure.
		return formatThrownValue(error);
	}
	return formatProviderError(normalizeProviderError(error), `${label} error`);
}
export const classify: ClassifierFunction = async (model, context, options) => {
	const result: ClassifierResult = {
		api: model.api,
		provider: model.provider,
		model: model.id,
		answers: {},
		stopReason: "stop",
		timestamp: Date.now(),
	};
	try {
		if (model.api !== "openai-decisions") throw new Error(`Unsupported classifier API: ${model.api}`);
		assertClassifierInputSupported(model, context);
		const body = await postClassifierRequest(
			label,
			new URL("decisions", `${model.baseUrl.replace(/\/+$/u, "")}/`),
			model,
			{
				model: model.id,
				input: input(context, model.inputLimits?.images?.maxPerRequest),
				questions: Object.entries(context.questions).map(([name, item]) => question(name, item)),
			},
			options,
			[504],
		);
		if (!isRecord(body)) throw new Error(`${label} returned an unexpected response`);
		const usage = parseClassifierUsage(body.usage, model);
		if (usage) result.usage = usage;
		if (!Array.isArray(body.answers)) throw new Error(`${label} returned an unexpected response`);
		const named = new Map<string, Record<string, unknown>>();
		for (const entry of body.answers) {
			if (!isRecord(entry) || typeof entry.name !== "string") continue;
			if (named.has(entry.name)) throw new Error(`${label} returned a duplicate answer for ${entry.name}`);
			named.set(entry.name, entry);
		}
		result.answers = Object.fromEntries(
			Object.entries(context.questions).map(([id, item]) => {
				const value = named.get(id);
				if (!value) throw new Error(`${label} did not return an answer for ${id}`);
				return [id, answer(id, item, value)];
			}),
		);
	} catch (error) {
		result.answers = {};
		result.stopReason = options?.signal?.aborted ? "aborted" : "error";
		result.errorMessage = failureMessage(error);
	}
	return result;
};
