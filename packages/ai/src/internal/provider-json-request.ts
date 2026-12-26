import { requestPayload } from "./request-payload.ts";
import { cancelStream } from "../utils/abort.ts";
import { observeResponse, readResponseText, ResponseObserverError, waitForHeaders } from "./stream-cleanup.ts";
import { getIdentityHeaders } from "../utils/client-identity.ts";
import type { AnyModel, ProviderRequestOptions } from "../types.ts";
import { providerHeadersToRecord } from "../utils/headers.ts";
import { retryProviderRequest } from "../utils/provider-retry.ts";

export async function requestProviderJson<T extends AnyModel>({
	label,
	url,
	model,
	body,
	options,
	apiKey,
	observe,
	noRetryStatuses,
}: {
	label: string;
	url: URL | string;
	model: T;
	body: unknown;
	options?: ProviderRequestOptions<T>;
	apiKey?: string;
	observe: boolean;
	noRetryStatuses?: readonly number[];
}): Promise<unknown> {
	const payload = observe ? await requestPayload(options, model, body) : body;
	const fetch = options?.fetch ?? globalThis.fetch;
	const key = apiKey ?? options?.apiKey;
	const requestHeaders = () =>
		providerHeadersToRecord(
			getIdentityHeaders(model, options?.identity),
			{ "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
			model.headers,
			options?.headers,
		) ?? {};
	// A llama.cpp retry must retain the headers selected for its first attempt.
	const headers = model.api === "llama-cpp-classify" ? requestHeaders() : undefined;
	return retryProviderRequest(
		async () => {
			const timeout = options?.timeoutMs !== undefined ? AbortSignal.timeout(options.timeoutMs) : undefined;
			const signal =
				timeout && options?.signal ? AbortSignal.any([options.signal, timeout]) : (options?.signal ?? timeout);
			let response: Response | undefined;
			try {
				const pending = fetch(url, {
					method: "POST",
					headers: headers ?? requestHeaders(),
					body: JSON.stringify(payload),
					signal: signal ?? null,
				});
				response = await waitForHeaders(pending, signal);
				// Report receipt even if reading the response body fails.
				if (observe) await observeResponse(response, model, options, signal);
				if (!response.ok)
					throw Object.assign(new Error(`${label} returned ${response.status}`), {
						status: response.status,
						headers: response.headers,
						body: await readResponseText(response, signal),
					});
				const data: unknown = JSON.parse(await readResponseText(response, signal));
				return data;
			} catch (error) {
				if (timeout?.aborted && options && !options.signal?.aborted) {
					const failure = Object.assign(new Error(`Request timed out after ${options.timeoutMs}ms`), {
						name: "TimeoutError",
						status: undefined,
						headers: undefined,
						body: "",
					});
					if (error instanceof ResponseObserverError) throw new ResponseObserverError(failure);
					throw failure;
				}
				throw error;
			} finally {
				cancelStream(response?.body);
			}
		},
		{
			maxRetries: options?.maxRetries ?? (model.type === "image" ? 0 : 2),
			maxRetryDelayMs: options?.maxRetryDelayMs,
			signal: options?.signal,
			...(noRetryStatuses && { noRetryStatuses }),
		},
	).catch((error: unknown) => {
		throw ResponseObserverError.unwrap(error);
	});
}
