import type { LivePublisher } from "../transport/live.ts";
import { InvalidChange, type Resource, type ResourceContract } from "../transport/resources.ts";
import { parseJson } from "../json.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import { trySchema } from "../transport/schema.ts";
import type { TSchema, Static, TOptional } from "typebox";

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
	if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError("Invalid request size limit.");
	const chunks: Buffer[] = [];
	let total = 0;
	try {
		for await (const chunk of req) {
			const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
			total += buf.length;
			if (total > limit) throw new HttpError(413, "Request payload is too large.");
			chunks.push(buf);
		}
	} catch (error) {
		if (req.readableAborted && !(error instanceof HttpError)) throw new HttpError(400, "Incomplete request body.");
		throw error;
	}
	return Buffer.concat(chunks);
}

/** Decode a bounded request body as JSON. Validate the returned value against the route schema. */
export async function readJsonBody(req: IncomingMessage, limit = MAX_JSON_BODY): Promise<unknown> {
	const body = await readRequestBody(req, limit);
	if (!body.length) return {};
	try {
		return parseJson(new TextDecoder("utf-8", { fatal: true }).decode(body));
	} catch {
		throw new HttpError(400, "Invalid JSON request body.");
	}
}

export function parseSchema<S extends TSchema>(schema: TOptional<S>, raw: unknown): Static<S> | undefined;
export function parseSchema<S extends TSchema>(schema: S, raw: unknown): Static<S>;
export function parseSchema(schema: TSchema, raw: unknown): unknown {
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

/** An incoming HTTP request with its parsed URL and response stream. */
export interface ApiRequest {
	req: IncomingMessage;
	res: ServerResponse;
	method: string;
	url: URL;
}

/** Dispatch an authenticated resource route. The resource validates the change on the host. */
export async function serveResource(
	{ req, res, method, url }: ApiRequest,
	resource: Resource<ResourceContract>,
	limit: number,
	live?: { publisher: LivePublisher; scope: string },
) {
	if (method === "GET") {
		const value = await resource.read();
		const after = url.searchParams.get("live");
		return sendJson(
			res,
			200,
			live && after !== null
				? live.publisher.frame(live.scope, value, after, { text: url.searchParams.get("textEdits") === "1" })
				: value,
		);
	}
	if (method !== "POST") throw new HttpError(405, "Method not allowed.");
	const input = await readJsonBody(req, limit);
	try {
		sendJson(res, 200, await resource.change(input));
	} catch (error) {
		if (error instanceof InvalidChange) throw new HttpError(400, error.message);
		throw error;
	}
}
