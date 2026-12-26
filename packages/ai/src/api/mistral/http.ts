import { Type, type TSchema } from "typebox";
import { Check } from "typebox/value";
import { retryProviderRequest } from "../../utils/provider-retry.ts";
import { cancelStream } from "../../utils/abort.ts";
import { observeResponse, readResponseText, waitForHeaders } from "../../internal/stream-cleanup.ts";
import { readSseFrames } from "../../utils/sse.ts";
import type { Model, ProviderHeaders } from "../../types.ts";
import { combineAbortSignals } from "../../utils/abort-signals.ts";
import { formatProviderError, normalizeProviderError } from "../../utils/error-body.ts";
import { getIdentityHeaders } from "../../utils/client-identity.ts";
import type { MistralOptions } from "../shared/options.ts";
import { type MistralPayload, mistralWirePayload } from "./request.ts";
const optional = <T extends TSchema>(field: T) => Type.Optional(Type.Union([field, Type.Null()]));
const text = Type.String();
const part = Type.Object({
	type: text,
	text: optional(text),
	thinking: optional(Type.Array(Type.Object({ text: optional(text) }))),
});
const call = Type.Object({
	id: optional(text),
	index: optional(Type.Integer({ minimum: 0 })),
	function: Type.Object({ name: optional(text), arguments: Type.Optional(Type.Unknown()) }),
});
const delta = Type.Object({
	content: optional(Type.Union([text, Type.Array(Type.Union([text, part]))])),
	tool_calls: optional(Type.Array(call)),
});
const chunk = Type.Object({
	id: optional(text),
	usage: optional(Type.Record(text, Type.Unknown())),
	choices: Type.Array(Type.Object({ finish_reason: optional(text), delta: optional(delta) })),
});
export type MistralChunk = Type.Static<typeof chunk>;
export function mistralError(error: unknown): string {
	return formatProviderError(normalizeProviderError(error), "Mistral API error");
}
function apply(headers: Headers, values?: ProviderHeaders): void {
	for (const [name, value] of Object.entries(values ?? {})) {
		if (value === null) headers.delete(name);
		else headers.set(name, value);
	}
}
export async function mistralHttp(
	model: Model<"mistral-conversations">,
	payload: MistralPayload,
	apiKey: string,
	options: MistralOptions,
): Promise<AsyncIterable<MistralChunk>> {
	options.signal?.throwIfAborted();
	const base = new URL(model.baseUrl);
	base.pathname = `${base.pathname.replace(/\/+$/u, "")}/`;
	const headers = new Headers({
		...getIdentityHeaders(model, options.identity),
		accept: "text/event-stream",
		authorization: `Bearer ${apiKey}`,
		"content-type": "application/json",
	});
	apply(headers, model.headers);
	apply(headers, options.headers);
	const affinity = [model.headers, options.headers].some((values) =>
		Object.keys(values ?? {}).some((name) => name.toLowerCase() === "x-affinity"),
	);
	if (options.sessionId && options.cacheRetention !== "none" && !affinity)
		headers.set("x-affinity", options.sessionId);
	const url = new URL("v1/chat/completions", base);
	const body = JSON.stringify(mistralWirePayload(payload));
	try {
		return await retryProviderRequest(() => openStream(model, options, url, headers, body), options);
	} catch (error) {
		options.signal?.throwIfAborted();
		throw error;
	}
}

async function openStream(
	model: Model<"mistral-conversations">,
	options: MistralOptions,
	url: URL,
	headers: Headers,
	body: string,
): Promise<AsyncIterable<MistralChunk>> {
	const timeoutMs = options.timeoutMs ?? 60000,
		timeout = AbortSignal.timeout(timeoutMs),
		combined = combineAbortSignals([options.signal, timeout]);
	let response: Response;
	try {
		const pending = (options.fetch ?? globalThis.fetch)(url, {
			method: "POST",
			headers,
			body,
			signal: combined.signal ?? null,
		});
		response = await waitForHeaders(pending, combined.signal);
	} catch (error) {
		combined.cleanup();
		if (timeout.aborted && !options.signal?.aborted)
			throw new Error(`Mistral response headers timed out after ${timeoutMs}ms`);
		throw error;
	}
	try {
		await observeResponse(response, model, options, combined.signal);
		if (options.signal?.aborted) throw options.signal.reason ?? new Error("Request aborted");
		if (timeout.aborted) throw new Error(`Mistral response headers timed out after ${timeoutMs}ms`);
		if (!response.ok) {
			const bodyText = await readResponseText(response, combined.signal).catch((error: unknown) => {
				if (timeout.aborted && !options.signal?.aborted)
					throw new Error(`Mistral error response body timed out after ${timeoutMs}ms`);
				throw error;
			});
			throw Object.assign(new Error(response.statusText || `Request failed with status ${response.status}`), {
				name: "MistralHttpError",
				status: response.status,
				headers: response.headers,
				body: bodyText,
			});
		}
		if (!response.body) throw new Error("Mistral response has no body");
		combined.cleanup();
		return events(response.body, options.signal);
	} catch (error) {
		combined.cleanup();
		cancelStream(response.body);
		throw error;
	}
}
const doneFrame = Symbol();
function parseFrame(data: string): MistralChunk | typeof doneFrame | undefined {
	data = data.trim();
	if (!data) return undefined;
	if (data === "[DONE]") return doneFrame;
	const parsed: unknown = JSON.parse(data);
	if (!Check(chunk, parsed)) throw new Error("Invalid Mistral streaming event");
	return parsed;
}
async function* events(body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<MistralChunk> {
	try {
		for await (const frame of readSseFrames(body, signal)) {
			const event = parseFrame(frame.data);
			if (event === doneFrame) return;
			if (event) yield event;
		}
	} catch (error) {
		if (signal?.aborted && !(signal.reason instanceof DOMException && signal.reason.name === "AbortError"))
			throw signal.reason;
		throw error;
	}
}
