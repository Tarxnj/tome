import type { Static } from "typebox";
import type { ObjectContract } from "../objects/contract.ts";
import { ObjectUnavailable, type ObjectService } from "../objects/service.ts";
import { notifyObserver } from "../state/observer.ts";
import { decodeBody, HttpError, objectHandler } from "./resource.ts";
export { HttpError } from "./resource.ts";

type RequestScope<P> = { readonly request: Request; readonly url: URL; readonly principal: P };
export type FetchCall<P> = RequestScope<P> & { respond(response: Response): true };
type Answer<T> = T | Promise<T>;
export interface FetchApplication<P> {
	/** Verify the credential and host. Undefined denies the request. */
	authenticate(request: Request): Answer<P | undefined>;
	handle(call: FetchCall<P>): Answer<boolean>;
	/** Wrap authenticated calls only. A request can enter the handler once. */
	wrap?(scope: RequestScope<P>, next: () => Promise<Response>): Answer<Response>;
	onError?(error: unknown): void;
}

function protect(response: Response) {
	const headers = new Headers(response.headers);
	headers.set("x-content-type-options", "nosniff");
	headers.set("referrer-policy", "no-referrer");
	headers.set("x-frame-options", "DENY");
	if (!headers.has("cache-control")) headers.set("cache-control", "no-store");
	return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function discard(response: Response | undefined, error: unknown) {
	void response?.body?.cancel(error).catch(() => undefined);
}

/** Dispatch Web Requests to the same services in a worker or on a Node listener. */
export function createFetchHandler<P>(app: FetchApplication<P>) {
	return async (request: Request): Promise<Response> => {
		let reply: Response | undefined;
		let outgoing: Response | undefined;
		try {
			const url = new URL(request.url);
			const origin = request.headers.get("origin");
			request.signal.throwIfAborted();
			if ((origin !== null && origin !== url.origin) || request.headers.get("sec-fetch-site") === "cross-site")
				throw new HttpError(403, "Cross-site request.");
			const principal = await app.authenticate(request);
			if (principal === undefined) throw new HttpError(401, "Authentication required.");
			const scope = { request, url, principal };
			let active = true;
			const next = async () => {
				if (!active) throw new Error("Request already handled.");
				active = false;
				request.signal.throwIfAborted();
				const accepted = await app.handle({
					...scope,
					respond(value) {
						if (reply) {
							const error = new Error("Duplicate response.");
							discard(value, error);
							throw error;
						}
						reply = value;
						return true;
					},
				});
				if (!accepted && !reply) throw new HttpError(404, "Route not found.");
				if (!accepted || !reply) throw new Error("Handler must send exactly one response.");
				return reply;
			};
			try {
				outgoing = await (app.wrap ? app.wrap(scope, next) : next());
				request.signal.throwIfAborted();
				return protect(outgoing);
			} finally {
				active = false;
			}
		} catch (error) {
			discard(reply, error);
			if (outgoing !== reply) discard(outgoing, error);
			request.signal.throwIfAborted();
			const exposed =
				error instanceof HttpError
					? error
					: error instanceof ObjectUnavailable
						? new HttpError(403, error.message)
						: undefined;
			if (!exposed) notifyObserver(() => app.onError?.(error));
			return protect(
				Response.json({ error: exposed?.message ?? "Request failed." }, { status: exposed?.status ?? 500 }),
			);
		}
	};
}

async function readBody({ body, signal }: Request, limit: number) {
	signal.throwIfAborted();
	const reader = body?.getReader();
	if (!reader) return {};
	const cancel = () => void reader.cancel(signal.reason).catch(() => undefined);
	signal.addEventListener("abort", cancel, { once: true });
	const chunks: Uint8Array[] = [];
	let length = 0;
	try {
		while (true) {
			const fragment = await reader.read();
			signal.throwIfAborted();
			if (fragment.done) break;
			length += fragment.value.length;
			if (length > limit) {
				cancel();
				throw new HttpError(413, "Request payload is too large.");
			}
			chunks.push(fragment.value);
		}
	} finally {
		signal.removeEventListener("abort", cancel);
		reader.releaseLock();
	}
	const bytes = new Uint8Array(length);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.length;
	}
	return decodeBody(bytes);
}

/** Pass a stable scope for one authorized representation. Keys and method arguments are validated by the service. */
export function fetchObject<P, C extends ObjectContract>(service: ObjectService<P, C>, { limit }: { limit: number }) {
	if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError("Invalid request size limit.");
	const dispatch = objectHandler(service);
	return async (request: Request, principal: P, key: Static<C["key"]>, scope: string) => {
		const result = await dispatch(
			{ url: new URL(request.url), method: request.method, body: () => readBody(request, limit) },
			request.signal,
			principal,
			key,
			scope,
		);
		return Response.json(result);
	};
}
