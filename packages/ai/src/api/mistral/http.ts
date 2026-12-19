import { cancelStream, readResponseText, waitForHeaders } from "../../internal/stream-cleanup.ts";
import { readSseFrames } from "../../utils/sse.ts";
import type { Model, ProviderHeaders } from "../../types.ts";
import { combineAbortSignals } from "../../utils/abort-signals.ts";
import { headersToRecord } from "../../utils/headers.ts";
import { getIdentityHeaders } from "../../utils/client-identity.ts";
import type { MistralOptions } from "../shared/options.ts";
import { type MistralPayload, mistralWirePayload } from "./request.ts";
export interface MistralChunk {
	id?: string;
	usage?: Record<string, unknown> & { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
	choices: {
		finish_reason?: string | null;
		delta: {
			content?: string | { type: string; text?: string; thinking?: { text?: string }[] }[] | null;
			tool_calls?:
				| { id?: string; index?: number; function: { name: string; arguments: string | Record<string, unknown> } }[]
				| null;
		};
	}[];
}
class HttpError extends Error {
	readonly statusCode: number;
	readonly body: string;
	constructor(statusCode: number, body: string, statusText: string) {
		super(statusText || `Request failed with status ${statusCode}`);
		this.name = "MistralHttpError";
		this.statusCode = statusCode;
		this.body = body;
	}
}
export function mistralError(error: unknown): string {
	if (error instanceof Error) {
		const status = "statusCode" in error && typeof error.statusCode === "number" ? error.statusCode : undefined;
		const body = "body" in error && typeof error.body === "string" ? error.body.trim() : undefined;
		return status !== undefined
			? `Mistral API error (${status}): ${body ? (body.length <= 4000 ? body : `${body.slice(0, 4000)}... [truncated ${body.length - 4000} chars]`) : error.message}`
			: error.message;
	}
	try {
		return JSON.stringify(error) ?? String(error);
	} catch {
		return String(error);
	}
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
	const timeoutMs = options.timeoutMs ?? 60000,
		timeout = AbortSignal.timeout(timeoutMs),
		combined = combineAbortSignals([options.signal, timeout]);
	let response: Response;
	try {
		const pending = (options.fetch ?? globalThis.fetch)(new URL("v1/chat/completions", base), {
			method: "POST",
			headers,
			body: JSON.stringify(mistralWirePayload(payload)),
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
		await options.onResponse?.({ status: response.status, headers: headersToRecord(response.headers) }, model);
		if (options.signal?.aborted) throw options.signal.reason ?? new Error("Request aborted");
		if (timeout.aborted) throw new Error(`Mistral response headers timed out after ${timeoutMs}ms`);
		if (!response.ok) {
			const bodyText = await readResponseText(response, combined.signal).catch((error: unknown) => {
				if (timeout.aborted && !options.signal?.aborted)
					throw new Error(`Mistral error response body timed out after ${timeoutMs}ms`);
				throw error;
			});
			throw new HttpError(response.status, bodyText, response.statusText);
		}
		if (!response.body) throw new Error("Mistral response has no body");
		combined.cleanup();
		return events(response.body, options.signal);
	} catch (error) {
		combined.cleanup();
		await cancelStream(response.body);
		throw error;
	}
}
const doneFrame = Symbol();
function parseFrame(data: string): MistralChunk | typeof doneFrame | undefined {
	data = data.trim();
	if (!data) return undefined;
	if (data === "[DONE]") return doneFrame;
	const parsed: unknown = JSON.parse(data);
	if (!parsed || typeof parsed !== "object" || !("choices" in parsed) || !Array.isArray(parsed.choices))
		throw new Error("Invalid Mistral streaming event");
	return parsed as MistralChunk;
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
