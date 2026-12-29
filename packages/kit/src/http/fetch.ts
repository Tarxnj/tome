import { protectedResponse, readBytes } from "./fetch-body.ts";
import { ResponseChain } from "./middleware.ts";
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

/** Dispatch Web Requests to the same services in a worker or on a Node listener. */
export function createFetchHandler<P>(app: FetchApplication<P>) {
	return async (request: Request): Promise<Response> => {
		const replies = new ResponseChain();
		const head = request.method === "HEAD";
		try {
			const url = new URL(request.url);
			const origin = request.headers.get("origin");
			request.signal.throwIfAborted();
			if ((origin !== null && origin !== url.origin) || request.headers.get("sec-fetch-site") === "cross-site")
				throw new HttpError(403, "Cross-site request.");
			const principal = await app.authenticate(request);
			if (principal === undefined) throw new HttpError(401, "Authentication required.");
			const scope = { request, url, principal };
			const outgoing = await replies.run(scope, app.wrap ? [app.wrap.bind(app)] : [], async () => {
				let reply: Response | undefined;
				const accepted = await app.handle({
					...scope,
					respond(value) {
						replies.add(value);
						if (reply) throw new Error("Duplicate response.");
						reply = value;
						return true;
					},
				});
				if (!accepted && !reply) throw new HttpError(404, "Route not found.");
				if (!accepted || !reply) throw new Error("Handler must send exactly one response.");
				return reply;
			});
			request.signal.throwIfAborted();
			replies.discardUnused(outgoing);
			return protectedResponse(outgoing, undefined, head);
		} catch (error) {
			replies.discardUnused(undefined, error);
			request.signal.throwIfAborted();
			const exposed =
				error instanceof HttpError
					? error
					: error instanceof ObjectUnavailable
						? new HttpError(403, error.message)
						: undefined;
			if (!exposed) notifyObserver(() => app.onError?.(error));
			return protectedResponse(
				Response.json({ error: exposed?.message ?? "Request failed." }, { status: exposed?.status ?? 500 }),
				undefined,
				head,
			);
		}
	};
}

/** Pass a stable scope for one authorized representation. Keys and method arguments are validated by the service. */
export function fetchObject<P, C extends ObjectContract>(service: ObjectService<P, C>, { limit }: { limit: number }) {
	if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError("Invalid request size limit.");
	const dispatch = objectHandler(service);
	return async (request: Request, principal: P, key: Static<C["key"]>, scope: string) => {
		const result = await dispatch(
			{
				url: new URL(request.url),
				method: request.method,
				body: async () => decodeBody(await readBytes(request, limit)),
			},
			request.signal,
			principal,
			key,
			scope,
		);
		return Response.json(result);
	};
}
