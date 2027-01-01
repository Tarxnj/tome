import type { ObjectSocket } from "../objects/socket.ts";
import { notifyObserver } from "../state/observer.ts";
import { protectedResponse } from "./fetch-body.ts";
import { configuredOrigin, destination } from "./plugin-routes.ts";
import type { AuthenticatedHttpCall, HttpAnswer, PluginHttpOptions, PluginHttpRouter } from "./plugins.ts";
import { HttpError } from "./resource.ts";

/** An accepted WebSocket. The listener owns handshake validation and payload limits. */
export type HttpSocket = ObjectSocket;
type SocketCall<P> = AuthenticatedHttpCall<P> & { readonly signal: AbortSignal };

export interface HttpSocketRoute<P> {
	readonly id: string;
	readonly path: string;
	/** Further restrict access after the host has authenticated this request. */
	readonly authorize?: (call: SocketCall<P>) => HttpAnswer<boolean>;
	/** Attach handlers to the open socket. Cleanup runs on disconnect or service retirement. */
	readonly open: (
		call: SocketCall<P> & { readonly socket: HttpSocket },
	) => HttpAnswer<void | (() => HttpAnswer<void>)>;
}
export type PluginSocketOptions<P> = Pick<
	PluginHttpOptions<P>,
	"origin" | "authenticate" | "retryAuthentication" | "onError"
>;

/** Return a rejection before upgrading, or settle without a response after the accepted socket closes. */
export function createPluginSocketHandler<P>(
	options: PluginSocketOptions<P>,
	selection: PluginHttpRouter<P> | (() => PluginHttpRouter<P>),
) {
	const expectedOrigin = configuredOrigin(options);
	return async (
		request: Request,
		accept: (signal: AbortSignal) => HttpAnswer<HttpSocket>,
	): Promise<Response | undefined> => {
		let upgraded = false;
		let retirement: AbortSignal | undefined;
		try {
			const url = destination(request, expectedOrigin);
			if (request.method !== "GET") throw new HttpError(405, "Method not allowed.");
			const source = request.headers.get("origin");
			if ((source !== null && source !== expectedOrigin) || request.headers.get("sec-fetch-site") === "cross-site")
				throw new HttpError(403, "Cross-site request.");
			const router = typeof selection === "function" ? selection() : selection;
			const selected = router.matchSocket(url.pathname);
			if (!selected) throw new HttpError(404, "Route not found.");
			const { owner, route } = selected.mounted;
			retirement = owner.signal;
			await owner.invoke(async () => {
				const peer = new AbortController();
				const signal = AbortSignal.any([request.signal, peer.signal, ...(owner.signal ? [owner.signal] : [])]);
				signal.throwIfAborted();
				const scoped = new Request(request, { signal });
				const principal = await router.authenticate(scoped, options);
				const call = Object.freeze({
					request: scoped,
					url,
					principal,
					signal,
					params: selected.params,
					plugin: owner.plugin,
					revision: owner.revision,
					route: route.id,
				});
				if (route.authorize && (await route.authorize(call)) !== true)
					throw new HttpError(403, "WebSocket access denied.");
				signal.throwIfAborted();
				const socket = await accept(signal);
				upgraded = true;
				const ended = Promise.withResolvers<void>();
				const stop = () => peer.abort();
				const close = () => {
					ended.resolve();
					if (socket.readyState === 1) notifyObserver(() => socket.close());
				};
				socket.addEventListener("close", stop);
				socket.addEventListener("error", stop);
				signal.addEventListener("abort", close, { once: true });
				try {
					if (signal.aborted || socket.readyState !== 1) {
						close();
						return;
					}
					const cleanup = await route.open({ ...call, socket });
					await ended.promise;
					await cleanup?.();
				} finally {
					stop();
					signal.removeEventListener("abort", close);
					socket.removeEventListener("close", stop);
					socket.removeEventListener("error", stop);
				}
			});
			return undefined;
		} catch (failure) {
			if (!upgraded) request.signal.throwIfAborted();
			const error = !upgraded && retirement?.aborted ? new HttpError(503, "Service unavailable.") : failure;
			if (upgraded || !(error instanceof HttpError)) notifyObserver(() => options.onError?.(error));
			if (upgraded) return undefined;
			return protectedResponse(
				Response.json(
					{ error: error instanceof HttpError ? error.message : "Request failed." },
					{ status: error instanceof HttpError ? error.status : 500 },
				),
			);
		}
	};
}
