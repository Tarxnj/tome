import { raceWithAbortSignal } from "../utils/abort.ts";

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

export async function readResponseText(response: Response, signal?: AbortSignal): Promise<string> {
	if (!signal || !response.body) return response.text();
	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	const abort = () => {
		void cancelStream(reader);
	};
	signal.addEventListener("abort", abort, { once: true });
	if (signal.aborted) abort();
	try {
		let text = "";
		for (;;) {
			const chunk = await reader.read();
			signal.throwIfAborted();
			if (chunk.done) return text + decoder.decode();
			text += decoder.decode(chunk.value, { stream: true });
		}
	} finally {
		signal.removeEventListener("abort", abort);
		reader.releaseLock();
	}
}

/** Cleanup after a terminal result. Cancelling an errored stream rejects with its original failure. */
export async function cancelStream(
	stream?: ReadableStream<Uint8Array> | ReadableStreamDefaultReader<Uint8Array> | null,
) {
	if (!stream || ("locked" in stream && stream.locked)) return;
	try {
		await stream.cancel();
	} catch {
		// The read path owns the error. A cleanup rejection must not replace the result or keep the reader locked.
	}
}
