import { parseClassifierAnswer } from "../../internal/classifier-answer.ts";
import { parseCanonicalUsage } from "../../internal/canonical-usage.ts";
import type {
	ClassifierAnswer,
	ClassifierContext,
	ClassifierFunction,
	ClassifierOptions,
	ClassifierResult,
	Usage,
} from "../../types.ts";
import { formatProviderError, normalizeProviderError } from "../../utils/error-body.ts";
import { isRecord, postClassifierRequest } from "../shared/classifier-http.ts";

export interface TomeDecisionOptions extends ClassifierOptions {
	sessionId?: string;
}
export type TomeDecisionRequest = {
	model: string;
	context: ClassifierContext;
	options?: { sessionId?: string };
};
export type TomeDecisionResponse = {
	answers: Record<string, ClassifierAnswer>;
	usage?: Usage;
	responseId?: string;
};

const label = "tome Decision";

function object(value: unknown, failure: string): Record<string, unknown> {
	if (!isRecord(value)) throw new Error(`${label} ${failure}`);
	return value;
}

export const classify: ClassifierFunction<TomeDecisionOptions> = async (model, context, options) => {
	const result: ClassifierResult = {
		api: model.api,
		provider: model.provider,
		model: model.id,
		timestamp: Date.now(),
		answers: {},
		stopReason: "stop",
	};
	try {
		if (model.api !== "tome-decision") throw new Error(`Unsupported classifier API: ${model.api}`);
		const images = context.images ?? [];
		if (images.length && !model.input.includes("image"))
			throw new Error(`${label} model ${model.id} does not support image input`);
		const request: TomeDecisionRequest = {
			model: model.id,
			context: { state: context.state, questions: context.questions, ...(images.length ? { images } : {}) },
			...(options?.sessionId === undefined ? {} : { options: { sessionId: options.sessionId } }),
		};
		const url = new URL("decision", `${model.baseUrl.replace(/\/+$/u, "")}/`);
		const body = object(
			await postClassifierRequest(label, url, model, request, options),
			"returned an unexpected response",
		);
		if (typeof body.responseId === "string" && body.responseId) result.responseId = body.responseId;
		const billed = parseCanonicalUsage(body.usage, model);
		if (billed) result.usage = billed;
		const data = object(body.answers, "returned an unexpected response");
		result.answers = Object.fromEntries(
			Object.entries(context.questions).map(([id, question]) => {
				if (!Object.hasOwn(data, id)) throw new Error(`${label} did not return an answer for ${id}`);
				const value = object(data[id], `returned an invalid answer for ${id}`);
				return [id, parseClassifierAnswer(label, id, question, value)];
			}),
		);
	} catch (error) {
		result.stopReason = options?.signal?.aborted ? "aborted" : "error";
		result.errorMessage = formatProviderError(normalizeProviderError(error), `${label} error`);
	}
	return result;
};
