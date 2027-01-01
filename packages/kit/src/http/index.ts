import type { ObjectContract } from "../objects/contract.ts";
import type { ObjectService } from "../objects/service.ts";
import type { Resource, ResourceContract } from "../transport/resources.ts";
import {
	HttpError,
	decodeBody,
	resourceValue,
	objectHandler,
	type ObjectRouteOptions,
	type LiveScope,
} from "./resource.ts";
export { HttpError, type ObjectRouteOptions } from "./resource.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import { trySchema } from "../transport/schema.ts";
import type { TSchema, Static, TOptional } from "typebox";

const MAX_JSON_BODY = 28 * 1024 * 1024;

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
	return decodeBody(await readRequestBody(req, limit));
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
	live?: LiveScope,
) {
	sendJson(res, 200, await resourceValue({ method, url, body: () => readJsonBody(req, limit) }, resource, live));
}

/** Create one endpoint per service. Derive scope from the authenticated caller, never from a cache token. */
export function objectRoute<Principal, C extends ObjectContract>(
	service: ObjectService<Principal, C>,
	options: ObjectRouteOptions,
) {
	const dispatch = objectHandler(service, options);
	return async (request: ApiRequest, principal: Principal, key: Static<C["key"]>, scope: string) => {
		const lifetime = new AbortController();
		const { signal } = lifetime;
		const close = () => lifetime.abort();
		request.res.on("close", close);
		try {
			if (request.res.destroyed) close();
			const result = await dispatch(
				{ ...request, body: () => readJsonBody(request.req, options.limit) },
				signal,
				principal,
				key,
				scope,
			);
			sendJson(request.res, 200, result);
		} finally {
			request.res.off("close", close);
		}
	};
}
export { webMimeTypes, serveWebPage, type WebPage } from "./web-page.ts";
export { listenHttp, canSendError, closeHttp, type ShutdownOptions } from "./listener.ts";
export { fetchListener } from "./fetch-listener.ts";
