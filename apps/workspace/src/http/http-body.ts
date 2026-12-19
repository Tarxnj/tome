import type { IncomingMessage, ServerResponse } from "node:http";
import { trySchema } from "@tome/shared";
import type { TSchema, Static } from "typebox";

const MAX_JSON_BODY = 28 * 1024 * 1024;

export class HttpError extends Error {
	readonly status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

/** Send an HTTP response with a JSON body and the selected status. */
export function sendJson(
	res: ServerResponse,
	status: number,
	body: unknown,
	extraHeaders?: Record<string, string>,
): void {
	const json = JSON.stringify(body);
	res.writeHead(status, {
		"content-type": "application/json; charset=utf-8",
		"cache-control": "no-store",
		"x-content-type-options": "nosniff",
		...extraHeaders,
	});
	res.end(json);
}

export async function readRequestBody(req: IncomingMessage, limit: number): Promise<Buffer> {
	const chunks: Buffer[] = [];
	let total = 0;
	for await (const chunk of req) {
		const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
		total += buf.length;
		if (total > limit) {
			throw new HttpError(413, "Request payload is too large.");
		}
		chunks.push(buf);
	}
	return Buffer.concat(chunks);
}

/** Decode a bounded request body as JSON. Validate the returned value against the route schema. */
export async function readJsonBody(req: IncomingMessage, limit = MAX_JSON_BODY): Promise<unknown> {
	const body = await readRequestBody(req, limit);
	if (!body.length) return {};
	try {
		return JSON.parse(body.toString("utf8"));
	} catch {
		throw new HttpError(400, "Invalid JSON request body.");
	}
}

export function parseSchema<S extends TSchema>(schema: S, raw: unknown): Static<S> {
	const result = trySchema(schema, raw);
	if (!result.success) throw new HttpError(400, result.error.message);
	return result.data;
}

export function safeDecodeParam(raw: string | undefined): string {
	if (raw === undefined) throw new HttpError(400, "Missing URL parameter.");
	try {
		return decodeURIComponent(raw);
	} catch {
		throw new HttpError(400, "Malformed URL encoding.");
	}
}

/** An incoming workspace HTTP request with its parsed URL and response stream. */
export interface ApiRequest {
	req: IncomingMessage;
	res: ServerResponse;
	method: string;
	url: URL;
}
