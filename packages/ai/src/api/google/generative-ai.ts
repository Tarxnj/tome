import { GoogleGenAI } from "@google/genai";
import type { SimpleStreamOptions, StreamFunction } from "../../types.ts";
import { providerHeadersToRecord } from "../../utils/headers.ts";
import { getIdentityHeaders } from "../../utils/client-identity.ts";
import { googleSimpleOptions } from "./request.ts";
import { googleStream } from "./stream.ts";
import type { GoogleOptions } from "../shared/options.ts";
export type { GoogleOptions } from "../shared/options.ts";
export const stream: StreamFunction<"google-generative-ai", GoogleOptions> = (model, context, options = {}) =>
	googleStream(model, context, options, (fetch) => {
		const { apiKey, headers, identity } = options;
		if (!apiKey) throw new Error(`No API key for provider: ${model.provider}`);
		return new GoogleGenAI({
			apiKey,
			httpOptions: {
				// Supplying fetch keeps the SDK from overriding dispatcher timeouts.
				fetch,
				...(model.baseUrl ? { baseUrl: model.baseUrl, apiVersion: "" } : {}),
				headers: providerHeadersToRecord(getIdentityHeaders(model, identity), model.headers, headers) ?? {},
			},
		});
	});
export const streamSimple: StreamFunction<"google-generative-ai", SimpleStreamOptions> = (
	model,
	context,
	options = {},
) => {
	const apiKey = options.apiKey;
	if (!apiKey) throw new Error(`No API key for provider: ${model.provider}`);
	return stream(model, context, googleSimpleOptions(model, context, options, apiKey));
};
