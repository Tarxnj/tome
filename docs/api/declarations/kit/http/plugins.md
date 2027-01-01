# packages/kit/src/http/plugins.ts

[API index](../../../README.md)

Source: [`packages/kit/src/http/plugins.ts`](../../../../../packages/kit/src/http/plugins.ts).

## Symbol `AuthenticatedHttpCall`

Kind: type.

[Source declaration](../../../../../packages/kit/src/http/plugins.ts#L26).

```ts
export type AuthenticatedHttpCall<P> = HttpCall & {
	readonly principal: P;
};
```

Referenced declarations: [`HttpCall`](plugins.md#symbol-httpcall).

## Symbol `HttpAnswer`

Kind: type.

[Source declaration](../../../../../packages/kit/src/http/plugins.ts#L17).

```ts
export type HttpAnswer<T> = T | Promise<T>;
```

## Symbol `HttpCall`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/http/plugins.ts#L18).

```ts
export interface HttpCall {
	readonly request: Request;
	readonly url: URL;
	readonly params: Readonly<Record<string, string>>;
	readonly plugin: string;
	readonly revision: number;
	readonly route: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `request` | [Source](../../../../../packages/kit/src/http/plugins.ts#L19) |
| `url` | [Source](../../../../../packages/kit/src/http/plugins.ts#L20) |
| `params` | [Source](../../../../../packages/kit/src/http/plugins.ts#L21) |
| `plugin` | [Source](../../../../../packages/kit/src/http/plugins.ts#L22) |
| `revision` | [Source](../../../../../packages/kit/src/http/plugins.ts#L23) |
| `route` | [Source](../../../../../packages/kit/src/http/plugins.ts#L24) |

## Symbol `HttpCrossOrigin`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/http/plugins.ts#L29).

```ts
export interface HttpCrossOrigin {
	readonly origins: readonly string[];
	readonly headers?: readonly string[];
	readonly credentials?: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `origins` | [Source](../../../../../packages/kit/src/http/plugins.ts#L30) |
| `headers` | [Source](../../../../../packages/kit/src/http/plugins.ts#L31) |
| `credentials` | [Source](../../../../../packages/kit/src/http/plugins.ts#L32) |

## Symbol `HttpLayers`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/http/plugins.ts#L54).

```ts
export interface HttpLayers<P> {
	readonly before?: readonly HttpMiddleware[];
	readonly authenticated?: readonly HttpMiddleware<AuthenticatedHttpCall<P>>[];
	readonly responseHeaders?: (call: HttpCall, status: number) => HeadersInit | undefined;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `before` | [Source](../../../../../packages/kit/src/http/plugins.ts#L55) |
| `authenticated` | [Source](../../../../../packages/kit/src/http/plugins.ts#L56) |
| `responseHeaders` | [Source](../../../../../packages/kit/src/http/plugins.ts#L57) |

Referenced declarations: [`AuthenticatedHttpCall`](plugins.md#symbol-authenticatedhttpcall), [`HttpCall`](plugins.md#symbol-httpcall), [`HttpMiddleware`](plugins.md#symbol-httpmiddleware).

## Symbol `HttpMiddleware`

Kind: type.

[Source declaration](../../../../../packages/kit/src/http/plugins.ts#L27).

```ts
export type HttpMiddleware<Call extends HttpCall = HttpCall> = Middleware<Call>;
```

Referenced declarations: [`HttpCall`](plugins.md#symbol-httpcall), [`Middleware`](middleware.md#symbol-middleware).

## Symbol `HttpRoute`

Kind: type.

[Source declaration](../../../../../packages/kit/src/http/plugins.ts#L41).

```ts
export type HttpRoute<P> = RouteIdentity & ({
	readonly access: "public";
	readonly handle: (call: HttpCall) => HttpAnswer<Response>;
	readonly middleware?: readonly HttpMiddleware[];
} | {
	readonly access: "authenticated";
	readonly handle: (call: AuthenticatedHttpCall<P>) => HttpAnswer<Response>;
	readonly middleware?: readonly HttpMiddleware<AuthenticatedHttpCall<P>>[];
});
```

Referenced declarations: [`AuthenticatedHttpCall`](plugins.md#symbol-authenticatedhttpcall), [`HttpAnswer`](plugins.md#symbol-httpanswer), [`HttpCall`](plugins.md#symbol-httpcall), [`HttpMiddleware`](plugins.md#symbol-httpmiddleware), [`RouteIdentity`](plugins.md#symbol-routeidentity).

## Symbol `PluginHttpOptions`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/http/plugins.ts#L80).

```ts
export interface PluginHttpOptions<P> {
	/** The configured destination origin. Never derive this value from the request. */
	readonly origin: string;
	/** Return the host principal or ask selected plugins in order. Undefined denies access. */
	authenticate(request: Request, use: <S extends TSchema>(schema: S, ...plugins: string[]) => Promise<Static<S> | undefined>): HttpAnswer<P | undefined>;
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
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `origin` | [Source](../../../../../packages/kit/src/http/plugins.ts#L82) |
| `authenticate` | [Source](../../../../../packages/kit/src/http/plugins.ts#L84) |
| `retryAuthentication` | [Source](../../../../../packages/kit/src/http/plugins.ts#L89) |
| `middlewarePlugins` | [Source](../../../../../packages/kit/src/http/plugins.ts#L91) |
| `responseHeaders` | [Source](../../../../../packages/kit/src/http/plugins.ts#L93) |
| `before` | [Source](../../../../../packages/kit/src/http/plugins.ts#L94) |
| `authenticated` | [Source](../../../../../packages/kit/src/http/plugins.ts#L95) |
| `onError` | [Source](../../../../../packages/kit/src/http/plugins.ts#L96) |

Referenced declarations: [`AuthenticatedHttpCall`](plugins.md#symbol-authenticatedhttpcall), [`HttpAnswer`](plugins.md#symbol-httpanswer), [`HttpMiddleware`](plugins.md#symbol-httpmiddleware).

## Symbol `PluginHttpOwner`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/http/plugins.ts#L70).

```ts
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
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `basePath` | [Source](../../../../../packages/kit/src/http/plugins.ts#L71) |
| `plugin` | [Source](../../../../../packages/kit/src/http/plugins.ts#L72) |
| `revision` | [Source](../../../../../packages/kit/src/http/plugins.ts#L73) |
| `http` | [Source](../../../../../packages/kit/src/http/plugins.ts#L74) |
| `signal` | [Source](../../../../../packages/kit/src/http/plugins.ts#L76) |
| `invoke` | [Source](../../../../../packages/kit/src/http/plugins.ts#L78) |

Referenced declarations: [`PluginHttpRoutes`](plugins.md#symbol-pluginhttproutes).

## Symbol `PluginHttpRouter`

Kind: class.

[Source declaration](../../../../../packages/kit/src/http/plugins.ts#L139).

```ts
export declare class PluginHttpRouter<P> {
	constructor(owners?: readonly PluginHttpOwner<P>[]);
	withMiddleware<T>(owner: PluginHttpOwner<P>, names: readonly string[], run: (layers: readonly HttpLayers<P>[]) => Promise<T>): Promise<T>;
	authenticate(request: Request, options: Pick<PluginHttpOptions<P>, "authenticate" | "retryAuthentication">): Promise<P>;
	matchSocket(path: string): {
		mounted: {
			owner: PluginHttpOwner<P>;
			route: HttpSocketRoute<P>;
			segments: readonly ({
				literal: string;
			} | {
				parameter: string;
			})[];
		};
		params: Readonly<Record<string, string>>;
	} | undefined;
	match(path: string, method: string): {
		selected: {
			mounted: {
				owner: PluginHttpOwner<P>;
				route: HttpRoute<P>;
				segments: readonly ({
					literal: string;
				} | {
					parameter: string;
				})[];
			};
			params: Readonly<Record<string, string>>;
		} | undefined;
		allowed: string[];
	};
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/kit/src/http/plugins.ts#L144) |
| `withMiddleware` | [Source](../../../../../packages/kit/src/http/plugins.ts#L216) |
| `authenticate` | [Source](../../../../../packages/kit/src/http/plugins.ts#L235) |
| `matchSocket` | [Source](../../../../../packages/kit/src/http/plugins.ts#L262) |
| `match` | [Source](../../../../../packages/kit/src/http/plugins.ts#L265) |

Referenced declarations: [`HttpLayers`](plugins.md#symbol-httplayers), [`HttpRoute`](plugins.md#symbol-httproute), [`HttpSocketRoute`](plugin-sockets.md#symbol-httpsocketroute), [`PluginHttpOptions`](plugins.md#symbol-pluginhttpoptions), [`PluginHttpOwner`](plugins.md#symbol-pluginhttpowner).

## Symbol `PluginHttpRoutes`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/http/plugins.ts#L59).

```ts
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
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `routes` | [Source](../../../../../packages/kit/src/http/plugins.ts#L60) |
| `preferLiteral` | [Source](../../../../../packages/kit/src/http/plugins.ts#L62) |
| `authenticate` | [Source](../../../../../packages/kit/src/http/plugins.ts#L64) |
| `shared` | [Source](../../../../../packages/kit/src/http/plugins.ts#L66) |
| `sockets` | [Source](../../../../../packages/kit/src/http/plugins.ts#L68) |

Referenced declarations: [`HttpLayers`](plugins.md#symbol-httplayers), [`HttpRoute`](plugins.md#symbol-httproute), [`HttpSocketRoute`](plugin-sockets.md#symbol-httpsocketroute).

## Symbol `RouteIdentity`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/http/plugins.ts#L34).

```ts
interface RouteIdentity {
	readonly id: string;
	readonly method: string;
	/** Literal and :parameter components, with an optional final * for the remaining path. */
	readonly path: string;
	readonly crossOrigin?: HttpCrossOrigin;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `id` | [Source](../../../../../packages/kit/src/http/plugins.ts#L35) |
| `method` | [Source](../../../../../packages/kit/src/http/plugins.ts#L36) |
| `path` | [Source](../../../../../packages/kit/src/http/plugins.ts#L38) |
| `crossOrigin` | [Source](../../../../../packages/kit/src/http/plugins.ts#L39) |

Referenced declarations: [`HttpCrossOrigin`](plugins.md#symbol-httpcrossorigin).

## Symbol `createPluginHttpHandler`

Kind: function.

[Source declaration](../../../../../packages/kit/src/http/plugins.ts#L275).

```ts
export declare function createPluginHttpHandler<P>(options: PluginHttpOptions<P>, selection: PluginHttpRouter<P> | (() => PluginHttpRouter<P>)): (request: Request) => Promise<Response>;
```

Referenced declarations: [`PluginHttpOptions`](plugins.md#symbol-pluginhttpoptions), [`PluginHttpRouter`](plugins.md#symbol-pluginhttprouter).

## Symbol `defineHttpRoute`

Kind: function.

[Source declaration](../../../../../packages/kit/src/http/plugins.ts#L134).

```ts
export declare function defineHttpRoute<P = unknown>(route: HttpRoute<P>): HttpRoute<P>;
```

Referenced declarations: [`HttpRoute`](plugins.md#symbol-httproute).
