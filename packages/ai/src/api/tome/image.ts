import type {
	AssistantImages,
	ImagesContext,
	ImagesFunction,
	ImagesOptions,
	ImagesOutputContent,
	Usage,
} from "../../types.ts";
import { requestProviderJson } from "../../internal/provider-json-request.ts";
import { parseCanonicalUsage } from "../../internal/canonical-usage.ts";
import { formatProviderError, normalizeProviderError } from "../../utils/error-body.ts";
import { isRecord } from "../../internal/is-record.ts";

export interface TomeImageOptions extends ImagesOptions {
	sessionId?: string;
}
export type TomeImageRequest = {
	model: string;
	context: ImagesContext;
	options?: Pick<TomeImageOptions, "aspectRatio" | "size" | "sessionId" | "metadata">;
};
export type TomeImageResponse = { output: ImagesOutputContent[]; usage?: Usage; responseId?: string };

function outputBlocks(value: unknown): ImagesOutputContent[] {
	if (!Array.isArray(value)) throw new Error("tome Image returned an unexpected response");
	const blocks: ImagesOutputContent[] = [];
	for (const [index, block] of value.entries()) {
		if (!isRecord(block)) throw new Error(`tome Image returned an invalid output block at index ${index}`);
		switch (block.type) {
			case "text":
				if (typeof block.text !== "string")
					throw new Error(`tome Image returned an invalid text block at index ${index}`);
				blocks.push({ type: "text", text: block.text });
				break;
			case "image":
				if (typeof block.data !== "string" || !block.data || typeof block.mimeType !== "string" || !block.mimeType)
					throw new Error(`tome Image returned an invalid image block at index ${index}`);
				blocks.push({ type: "image", data: block.data, mimeType: block.mimeType });
				break;
			default:
				throw new Error(`tome Image returned an unknown output block type at index ${index}`);
		}
	}
	return blocks;
}

export const generateImages: ImagesFunction<TomeImageOptions> = async (model, context, options) => {
	const result: AssistantImages = {
		api: model.api,
		provider: model.provider,
		model: model.id,
		output: [],
		stopReason: "stop",
		timestamp: Date.now(),
	};
	try {
		if (model.api !== "tome-image") throw new Error(`Unsupported image API: ${model.api}`);
		if (context.input.some((block) => block.type === "image") && !model.input.includes("image"))
			throw new Error(`tome Image model ${model.id} does not support image input`);
		const url = new URL("image", `${model.baseUrl.replace(/\/+$/u, "")}/`);
		const wireOptions: NonNullable<TomeImageRequest["options"]> = {};
		for (const key of ["aspectRatio", "size", "sessionId"] as const)
			if (options?.[key] !== undefined) wireOptions[key] = options[key];
		if (options?.metadata !== undefined) wireOptions.metadata = options.metadata;
		const request: TomeImageRequest = {
			model: model.id,
			context: { input: context.input },
			...(Object.keys(wireOptions).length ? { options: wireOptions } : {}),
		};
		if (!options?.apiKey) throw new Error(`No API key for provider: ${model.provider}`);
		const apiKey = options.apiKey;
		const body = await requestProviderJson({
			label: "tome Image",
			url,
			model,
			body: request,
			options,
			apiKey,
			observe: true,
		});
		if (!isRecord(body)) throw new Error("tome Image returned an unexpected response");
		if (typeof body.responseId === "string" && body.responseId) result.responseId = body.responseId;
		const usage = parseCanonicalUsage(body.usage, model);
		if (usage) result.usage = usage;
		result.output = outputBlocks(body.output);
	} catch (error) {
		result.stopReason = options?.signal?.aborted ? "aborted" : "error";
		result.errorMessage = formatProviderError(normalizeProviderError(error), "tome Image error");
	}
	return result;
};
