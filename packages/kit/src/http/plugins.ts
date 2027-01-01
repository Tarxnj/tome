import { configuredOrigin, destination, RouteIndex, origin, segments } from "./plugin-routes.ts";
import type { HttpSocketRoute } from "./plugin-sockets.ts";
import type { TSchema, Static } from "typebox";
import { Check } from "typebox/value";
export {
	createPluginSocketHandler,
	type HttpSocket,
	type HttpSocketRoute,
	type PluginSocketOptions,
} from "./plugin-sockets.ts";
import { discard, protectedResponse } from "./fetch-body.ts";
import { ResponseChain, type Middleware } from "./middleware.ts";
import { notifyObserver } from "../state/observer.ts";
import { isPluginName } from "../host/plugins.ts";
import { HttpError } from "./resource.ts";

export type HttpAnswer<T> = T | Promise<T>;
export interface HttpCall {
	readonly request: Request;
	readonly url: URL;
	readonly params: Readonly<Record<string, string>>;
	readonly plugin: string;
	readonly revision: number;
	readonly route: string;
}
export type AuthenticatedHttpCall<P> = HttpCall & { readonly principal: P };
export type HttpMiddleware<Call extends HttpCall = HttpCall> = Middleware<Call>;

export interface HttpCrossOrigin {
	readonly origins: readonly string[];
	readonly headers?: readonly string[];
	readonly credentials?: boolean;
}
interface RouteIdentity {
	readonly id: string;
	readonly method: string;
	/** Literal and :parameter components, with an optional final * for the remaining path. */
	readonly path: string;
	readonly crossOrigin?: HttpCrossOrigin;
}
export type HttpRoute<P> = RouteIdentity &
	(
		| {
				readonly access: "public";
				readonly handle: (call: HttpCall) => HttpAnswer<Response>;
				readonly middleware?: readonly HttpMiddleware[];
		  }
		| {
				readonly access: "authenticated";
				readonly handle: (call: AuthenticatedHttpCall<P>) => HttpAnswer<Response>;
				readonly middleware?: readonly HttpMiddleware<AuthenticatedHttpCall<P>>[];
		  }
	);
export interface HttpLayers<P> {
	readonly before?: readonly HttpMiddleware[];
	readonly authenticated?: readonly HttpMiddleware<AuthenticatedHttpCall<P>>[];
	readonly responseHeaders?: (call: HttpCall, status: number) => HeadersInit | undefined;
}
export interface PluginHttpRoutes<P> extends HttpLayers<P> {
	readonly routes: readonly HttpRoute<P>[];
	/** Permit overlapping patterns in this declaration when a more specific match exists. */
	readonly preferLiteral?: boolean;
	/** Offer a named authentication provider. Only the host can choose who handles a request. */
	readonly authenticate?: (request: Request) => unknown;
	/** Offer middleware to other services. The host must explicitly name this provider. */
	readonly shared?: HttpLayers<P>;
	/** Authenticated upgrade endpoints below the same base path as the HTTP routes. */
	readonly sockets?: readonly HttpSocketRoute<P>[];
}
export interface PluginHttpOwner<P> {
	readonly basePath?: string;
	readonly plugin: string;
	readonly revision: number;
	readonly http: PluginHttpRoutes<P>;
	/** Abort open sockets before draining the service. */
	readonly signal?: AbortSignal;
	/** The host uses this to drain a route with its producing revision. */
	invoke<T>(use: () => Promise<T>): Promise<T>;
}
export interface PluginHttpOptions<P> {
	/** The configured destination origin. Never derive this value from the request. */
	readonly origin: string;
	/** Return the host principal or ask selected plugins in order. Undefined denies access. */
	authenticate(
		request: Request,
		use: <S extends TSchema>(schema: S, ...plugins: string[]) => Promise<Static<S> | undefined>,
	): HttpAnswer<P | undefined>;
	/** Try the next selected provider on an outage. Denials and malformed identities always stop. */
	readonly retryAuthentication?: (plugin: string, cause: unknown) => boolean;
	/** Apply only these services' shared middleware, in order. Missing services fail closed. */
	readonly middlewarePlugins?: readonly string[];
	/** Applies to HTTP responses including errors and preflight. Protected headers take precedence. */
	readonly responseHeaders?: (request: Request, status: number) => HeadersInit | undefined;
	readonly before?: readonly HttpMiddleware[];
	readonly authenticated?: readonly HttpMiddleware<AuthenticatedHttpCall<P>>[];
	onError?(error: unknown): void;
}

const methods = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);
function validId(id: string, ids: ReadonlySet<string>) {
	return typeof id === "string" && /^[a-z][a-z0-9._-]{0,127}$/.test(id) && !ids.has(id);
}

function wrappers(value: readonly unknown[] | undefined) {
	if (value !== undefined && (!Array.isArray(value) || [...value].some((item) => typeof item !== "function")))
		throw new TypeError("Invalid HTTP middleware.");
}
function freezeLayers<P>(layers: HttpLayers<P>): HttpLayers<P> {
	if (!layers || (layers.responseHeaders !== undefined && typeof layers.responseHeaders !== "function"))
		throw new TypeError("Invalid HTTP response headers callback.");
	wrappers(layers.before);
	wrappers(layers.authenticated);
	return Object.freeze({
		...(layers.before && { before: Object.freeze([...layers.before]) }),
		...(layers.authenticated && { authenticated: Object.freeze([...layers.authenticated]) }),
		...(layers.responseHeaders && { responseHeaders: layers.responseHeaders }),
	});
}
function cors(config: HttpCrossOrigin | undefined) {
	if (config === undefined) return;
	if (!Array.isArray(config.origins) || !config.origins.length) throw new TypeError("Expected cross-origin origins.");
	for (const value of config.origins) origin(value);
	if (
		config.headers !== undefined &&
		(!Array.isArray(config.headers) ||
			[...config.headers].some((name) => typeof name !== "string" || !/^[a-zA-Z0-9-]+$/.test(name)))
	)
		throw new TypeError("Invalid cross-origin header name.");
	if (config.credentials !== undefined && typeof config.credentials !== "boolean")
		throw new TypeError("Invalid cross-origin credentials setting.");
}

/** Preserve the discriminant and callback context when declaring one route. */
export function defineHttpRoute<P = unknown>(route: HttpRoute<P>): HttpRoute<P> {
	return route;
}

/** Validate one complete route selection before the host publishes any of it. */
export class PluginHttpRouter<P> {
	readonly #routes = new RouteIndex<P, HttpRoute<P>>();
	readonly #sockets = new RouteIndex<P, HttpSocketRoute<P>>();
	readonly #providers = new Map<string, PluginHttpOwner<P>>();
	readonly #shared = new Map<string, { owner: PluginHttpOwner<P>; layers: HttpLayers<P> }>();
	constructor(owners: readonly PluginHttpOwner<P>[] = []) {
		for (const candidate of owners) {
			if (
				!isPluginName(candidate.plugin) ||
				!Number.isSafeInteger(candidate.revision) ||
				candidate.revision < 1 ||
				typeof candidate.invoke !== "function"
			)
				throw new TypeError("Invalid HTTP route owner.");
			if (!candidate.http || !Array.isArray(candidate.http.routes)) throw new TypeError("Invalid HTTP routes.");
			if (candidate.http.preferLiteral !== undefined && typeof candidate.http.preferLiteral !== "boolean")
				throw new TypeError("Invalid route preference.");
			if (candidate.http.sockets !== undefined && !Array.isArray(candidate.http.sockets))
				throw new TypeError("Invalid WebSocket routes.");
			const shared = candidate.http.shared === undefined ? undefined : freezeLayers(candidate.http.shared);
			const owner = Object.freeze({
				...candidate,
				http: Object.freeze({ ...candidate.http, ...freezeLayers(candidate.http), ...(shared && { shared }) }),
			});
			if (shared) {
				if (this.#shared.has(owner.plugin)) throw new TypeError("Duplicate HTTP middleware provider.");
				this.#shared.set(owner.plugin, { owner, layers: shared });
			}
			const base = segments(candidate.basePath ?? "/");
			if (base.some((part) => "parameter" in part)) throw new TypeError("Plugin base paths must be literal.");
			if (owner.http.authenticate !== undefined) {
				if (typeof owner.http.authenticate !== "function" || this.#providers.has(owner.plugin))
					throw new TypeError("Invalid or duplicate authentication provider.");
				this.#providers.set(owner.plugin, owner);
			}
			const ids = new Set<string>();
			const declared: readonly HttpRoute<P>[] = candidate.http.routes;
			for (const input of declared) {
				if (
					!input ||
					!validId(input.id, ids) ||
					!methods.has(input.method) ||
					!["public", "authenticated"].includes(input.access) ||
					typeof input.handle !== "function"
				)
					throw new TypeError("Invalid or duplicate HTTP route.");
				ids.add(input.id);
				wrappers(input.middleware);
				cors(input.crossOrigin);
				const route: HttpRoute<P> = Object.freeze(
					Object.assign({}, input, {
						...(input.middleware && { middleware: Object.freeze([...input.middleware]) }),
						...(input.crossOrigin && {
							crossOrigin: Object.freeze({
								...input.crossOrigin,
								origins: Object.freeze([...input.crossOrigin.origins]),
								headers: Object.freeze([...(input.crossOrigin.headers ?? [])]),
							}),
						}),
					}),
				);
				this.#routes.mount(owner, base, route);
			}
			for (const socket of owner.http.sockets ?? []) {
				if (
					!socket ||
					!validId(socket.id, ids) ||
					"method" in socket ||
					typeof socket.open !== "function" ||
					(socket.authorize !== undefined && typeof socket.authorize !== "function")
				)
					throw new TypeError("Invalid or duplicate WebSocket route.");
				ids.add(socket.id);
				this.#sockets.mount(owner, base, Object.freeze({ ...socket }));
			}
		}
	}
	withMiddleware<T>(
		owner: PluginHttpOwner<P>,
		names: readonly string[],
		run: (layers: readonly HttpLayers<P>[]) => Promise<T>,
	): Promise<T> {
		const layers: HttpLayers<P>[] = [];
		const enter = (index: number): Promise<T> => {
			const name = names[index];
			if (name === undefined) {
				layers.push(owner.http);
				return owner.invoke(() => run(layers));
			}
			const provider = this.#shared.get(name);
			if (!provider) throw new HttpError(503, "Required middleware unavailable.");
			layers.push(provider.layers);
			return provider.owner === owner ? enter(index + 1) : provider.owner.invoke(() => enter(index + 1));
		};
		return enter(0);
	}
	async authenticate(
		request: Request,
		options: Pick<PluginHttpOptions<P>, "authenticate" | "retryAuthentication">,
	): Promise<P> {
		const principal = await options.authenticate(request, async (schema, ...plugins) => {
			for (const name of plugins) {
				request.signal.throwIfAborted();
				const provider = this.#providers.get(name);
				if (!provider) continue;
				let identity: unknown;
				try {
					identity = await provider.invoke(async () => provider.http.authenticate?.(request));
				} catch (cause) {
					request.signal.throwIfAborted();
					if (cause instanceof HttpError || options.retryAuthentication?.(name, cause) !== true) throw cause;
					continue;
				}
				if (identity === undefined) continue;
				if (!Check(schema, identity)) throw new HttpError(401, "Invalid authentication response.");
				return identity;
			}
			return undefined;
		});
		request.signal.throwIfAborted();
		if (principal === undefined) throw new HttpError(401, "Authentication required.");
		return principal;
	}
	matchSocket(path: string) {
		return this.#sockets.match(path)[0];
	}
	match(path: string, method: string) {
		const matched = this.#routes.match(path);
		return {
			selected: matched.find(({ mounted }) => mounted.route.method === method),
			allowed: matched.map(({ mounted }) => mounted.route.method),
		};
	}
}

/** Dispatch a current route selection with explicit authentication and cross-origin policy. */
export function createPluginHttpHandler<P>(
	options: PluginHttpOptions<P>,
	selection: PluginHttpRouter<P> | (() => PluginHttpRouter<P>),
) {
	const expectedOrigin = configuredOrigin(options);
	if (options.responseHeaders !== undefined && typeof options.responseHeaders !== "function")
		throw new TypeError("Invalid HTTP response headers callback.");
	wrappers(options.before);
	wrappers(options.authenticated);
	const names = [...(options.middlewarePlugins ?? [])];
	if (names.some((name) => !isPluginName(name)) || new Set(names).size !== names.length)
		throw new TypeError("Invalid or duplicate HTTP middleware provider.");
	const before = [...(options.before ?? [])];
	const authenticated = [...(options.authenticated ?? [])];
	return async (request: Request): Promise<Response> => {
		request.signal.throwIfAborted();
		const replies = new ResponseChain();
		const extra = new Headers();
		const finish = (response: Response, headers: readonly (Headers | undefined)[] = []) => {
			const head = request.method === "HEAD";
			try {
				const host = options.responseHeaders?.(request, response.status);
				const additions = [...headers, host && new Headers(host)];
				request.signal.throwIfAborted();
				return protectedResponse(response, extra, head, additions);
			} catch (error) {
				discard(response, error);
				request.signal.throwIfAborted();
				notifyObserver(() => options.onError?.(error));
				return protectedResponse(Response.json({ error: "Request failed." }, { status: 500 }), extra, head);
			}
		};
		try {
			const url = destination(request, expectedOrigin);
			const router = typeof selection === "function" ? selection() : selection;
			const requestedMethod =
				request.method === "OPTIONS" ? request.headers.get("access-control-request-method") : null;
			const { selected, allowed } = router.match(url.pathname, requestedMethod ?? request.method);
			if (!selected) {
				if (allowed.length) {
					extra.set("allow", [...new Set(allowed)].join(", "));
					throw new HttpError(405, "Method not allowed.");
				}
				throw new HttpError(404, "Route not found.");
			}
			const { owner, route } = selected.mounted;
			const sourceOrigin = request.headers.get("origin");
			const crossSite = sourceOrigin !== null && sourceOrigin !== expectedOrigin;
			const policy = route.crossOrigin;
			if (
				(crossSite &&
					(!policy?.origins.includes(sourceOrigin) || (!policy.credentials && request.headers.has("cookie")))) ||
				(sourceOrigin === null && request.headers.get("sec-fetch-site") === "cross-site")
			)
				throw new HttpError(403, "Cross-site request.");
			if (policy) extra.set("vary", "Origin");
			if (crossSite) {
				extra.set("access-control-allow-origin", sourceOrigin);
				if (policy?.credentials) extra.set("access-control-allow-credentials", "true");
			}
			if (requestedMethod !== null) {
				if (!sourceOrigin || !policy?.origins.includes(sourceOrigin))
					throw new HttpError(403, "Preflight not allowed.");
				const requested = (request.headers.get("access-control-request-headers") ?? "")
					.split(",")
					.map((name) => name.trim().toLowerCase())
					.filter(Boolean);
				if (requested.some((name) => !policy.headers?.some((allowed) => allowed.toLowerCase() === name)))
					throw new HttpError(403, "Cross-origin header not allowed.");
				extra.set("access-control-allow-methods", route.method);
				if (requested.length) extra.set("access-control-allow-headers", requested.join(", "));
				return finish(new Response(null, { status: 204 }));
			}
			const call: HttpCall = Object.freeze({
				request,
				url,
				params: selected.params,
				plugin: owner.plugin,
				revision: owner.revision,
				route: route.id,
			});
			const { response, headers } = await router.withMiddleware(owner, names, async (layers) => {
				const response = await replies.run(
					call,
					[...before, ...layers.flatMap((layer) => layer.before ?? [])],
					async () => {
						if (route.access === "public")
							return replies.run(call, route.middleware ?? [], () => route.handle(call));
						const principal = await router.authenticate(request, options);
						const authorized = Object.freeze({ ...call, principal });
						return replies.run(
							authorized,
							[
								...authenticated,
								...layers.flatMap((layer) => layer.authenticated ?? []),
								...(route.middleware ?? []),
							],
							() => route.handle(authorized),
						);
					},
				);
				request.signal.throwIfAborted();
				const headers = layers.map((layer) => {
					request.signal.throwIfAborted();
					const fields = layer.responseHeaders?.(call, response.status);
					return fields && new Headers(fields);
				});
				return { response, headers };
			});
			request.signal.throwIfAborted();
			replies.discardUnused(response);
			return finish(response, headers);
		} catch (error) {
			replies.discardUnused(undefined, error);
			request.signal.throwIfAborted();
			if (!(error instanceof HttpError)) notifyObserver(() => options.onError?.(error));
			return finish(
				Response.json(
					{ error: error instanceof HttpError ? error.message : "Request failed." },
					{ status: error instanceof HttpError ? error.status : 500 },
				),
			);
		}
	};
}
