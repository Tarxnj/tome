import type {
	AssistantMessage,
	FetchFunction,
	ProviderRequestOptions,
	ProviderResponse,
	StreamOptions,
} from "../types.ts";
import { appendAssistantMessageDiagnostic } from "../utils/diagnostics.ts";
import { headersToRecord } from "../utils/headers.ts";
import { cancelStream, raceWithAbortSignal } from "../utils/abort.ts";

export function responseDeadline(
	provider: string,
	timeoutMs: number | undefined,
	...signals: (AbortSignal | null | undefined)[]
) {
	const deadline = new AbortController();
	const signal = AbortSignal.any([deadline.signal, ...signals.filter((item): item is AbortSignal => !!item)]);
	signal.throwIfAborted();
	const timer =
		timeoutMs && timeoutMs > 0
			? setTimeout(
					() => deadline.abort(new Error(`${provider} response headers timed out after ${timeoutMs}ms`)),
					timeoutMs,
				)
			: undefined;
	return { signal, clear: () => clearTimeout(timer) };
}

export async function waitForHeaders(request: Promise<Response>, signal?: AbortSignal): Promise<Response> {
	if (!signal) return request;
	try {
		return await raceWithAbortSignal(request, signal);
	} catch (error) {
		// A custom fetch may still deliver a response after the caller has left.
		if (signal.aborted)
			void request.then(
				(response) => cancelStream(response.body),
				() => undefined,
			);
		throw error;
	}
}

export function readResponseText(response: Response, signal?: AbortSignal): Promise<string> {
	return interruptibleBody(response, signal).text();
}

export function waitForObserver(pending: Promise<void> | void, signal?: AbortSignal) {
	return signal && pending ? raceWithAbortSignal(Promise.resolve(pending), signal) : pending;
}

export function streamObserver(options: StreamOptions): StreamOptions["onProviderStreamEvent"] {
	const { signal, onProviderStreamEvent } = options;
	if (!signal || !onProviderStreamEvent) return onProviderStreamEvent;
	return (event, model) => waitForObserver(onProviderStreamEvent(event, model), signal);
}

export const responseObserverFailure = "response_observer_failure";
export class ResponseObserverError extends Error {
	readonly #diagnostic = { type: responseObserverFailure, timestamp: Date.now() };

	constructor(cause: unknown) {
		super("onResponse failed", { cause });
	}

	static unwrap(error: unknown, output?: AssistantMessage): unknown {
		if (typeof error !== "object" || error === null || !(#diagnostic in error)) return error;
		if (output) appendAssistantMessageDiagnostic(output, error.#diagnostic);
		return error.cause;
	}
}

export async function observeResponse<M>(
	response: Response | ProviderResponse,
	model: M,
	options?: ProviderRequestOptions<M>,
	signal = options?.signal,
): Promise<void> {
	if (!options?.onResponse) return;
	signal?.throwIfAborted();
	const headers = "ok" in response ? headersToRecord(response.headers) : response.headers;
	try {
		await waitForObserver(options.onResponse({ status: response.status, headers }, model), signal);
		signal?.throwIfAborted();
	} catch (cause) {
		if (options.signal?.aborted) throw cause;
		throw new ResponseObserverError(cause);
	}
}

export function interruptibleBody(response: Response, signal?: AbortSignal): Response {
	if (!signal || !response.body) return response;
	// Release the original reader even if the underlying cancel hook never settles.
	const reader = response.body.getReader();
	const release = () => {
		signal.removeEventListener("abort", abort);
		reader.releaseLock();
	};
	const cancel = (reason?: unknown) => {
		cancelStream(reader, reason);
		release();
	};
	const abort = () => cancel(signal.reason);
	signal.addEventListener("abort", abort, { once: true });
	if (signal.aborted) abort();
	const body = new ReadableStream<Uint8Array>(
		{
			async pull(controller) {
				try {
					signal.throwIfAborted();
					const chunk = await reader.read();
					signal.throwIfAborted();
					if (!chunk.done) return controller.enqueue(chunk.value);
					controller.close();
				} catch (error) {
					controller.error(error);
				}
				release();
			},
			cancel,
		},
		{ highWaterMark: 0 },
	);
	return new Response(body, response);
}

export function sdkFetch(fetch?: FetchFunction): FetchFunction | undefined {
	if (!fetch) return;
	return async (input, init) => {
		const signal = init?.signal ?? undefined;
		signal?.throwIfAborted();
		const response = await waitForHeaders(fetch(input, init), signal);
		// The SDK reads failures itself before the adapter can cancel the body.
		return response.ok ? response : interruptibleBody(response, signal);
	};
}
