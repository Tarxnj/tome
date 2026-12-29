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

[Source declaration](../../../../../packages/kit/src/http/plugins.ts#L77).

```ts
export interface PluginHttpOptions<P> {
	/** The configured destination origin. Never derive this value from the request. */
	readonly origin: string;
	/** Return the host principal or ask selected plugins in order. Undefined denies access. */
	authenticate(request: Request, use: <S extends TSchema>(schema: S, ...plugins: string[]) => Promise<Static<S> | undefined>): HttpAnswer<P | undefined>;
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
| `origin` | [Source](../../../../../packages/kit/src/http/plugins.ts#L79) |
| `authenticate` | [Source](../../../../../packages/kit/src/http/plugins.ts#L81) |
| `responseHeaders` | [Source](../../../../../packages/kit/src/http/plugins.ts#L86) |
| `before` | [Source](../../../../../packages/kit/src/http/plugins.ts#L87) |
| `authenticated` | [Source](../../../../../packages/kit/src/http/plugins.ts#L88) |
| `onError` | [Source](../../../../../packages/kit/src/http/plugins.ts#L89) |

Referenced declarations: [`AuthenticatedHttpCall`](plugins.md#symbol-authenticatedhttpcall), [`HttpAnswer`](plugins.md#symbol-httpanswer), [`HttpMiddleware`](plugins.md#symbol-httpmiddleware).

## Symbol `PluginHttpOwner`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/http/plugins.ts#L67).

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
| `basePath` | [Source](../../../../../packages/kit/src/http/plugins.ts#L68) |
| `plugin` | [Source](../../../../../packages/kit/src/http/plugins.ts#L69) |
| `revision` | [Source](../../../../../packages/kit/src/http/plugins.ts#L70) |
| `http` | [Source](../../../../../packages/kit/src/http/plugins.ts#L71) |
| `signal` | [Source](../../../../../packages/kit/src/http/plugins.ts#L73) |
| `invoke` | [Source](../../../../../packages/kit/src/http/plugins.ts#L75) |

Referenced declarations: [`PluginHttpRoutes`](plugins.md#symbol-pluginhttproutes).

## Symbol `PluginHttpRouter`

Kind: class.

[Source declaration](../../../../../packages/kit/src/http/plugins.ts#L121).

```ts
export declare class PluginHttpRouter<P> {
	constructor(owners?: readonly PluginHttpOwner<P>[]);
	authenticate(request: Request, options: Pick<PluginHttpOptions<P>, "authenticate">): Promise<P>;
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
| `constructor` | [Source](../../../../../packages/kit/src/http/plugins.ts#L125) |
| `authenticate` | [Source](../../../../../packages/kit/src/http/plugins.ts#L198) |
| `matchSocket` | [Source](../../../../../packages/kit/src/http/plugins.ts#L215) |
| `match` | [Source](../../../../../packages/kit/src/http/plugins.ts#L218) |

Referenced declarations: [`HttpRoute`](plugins.md#symbol-httproute), [`HttpSocketRoute`](plugin-sockets.md#symbol-httpsocketroute), [`PluginHttpOptions`](plugins.md#symbol-pluginhttpoptions), [`PluginHttpOwner`](plugins.md#symbol-pluginhttpowner).

## Symbol `PluginHttpRoutes`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/http/plugins.ts#L54).

```ts
export interface PluginHttpRoutes<P> {
	readonly routes: readonly HttpRoute<P>[];
	/** Offer a named authentication provider. Only the host can choose who handles a request. */
	readonly authenticate?: (request: Request) => unknown;
	/** Add headers to this plugin's completed HTTP replies, before host policy. */
	readonly responseHeaders?: (call: HttpCall, status: number) => HeadersInit | undefined;
	/** Authenticated upgrade endpoints below the same base path as the HTTP routes. */
	readonly sockets?: readonly HttpSocketRoute<P>[];
	/** Run for this plugin's matched routes before authentication. */
	readonly before?: readonly HttpMiddleware[];
	/** Run for this plugin's authenticated routes after authentication. */
	readonly authenticated?: readonly HttpMiddleware<AuthenticatedHttpCall<P>>[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `routes` | [Source](../../../../../packages/kit/src/http/plugins.ts#L55) |
| `authenticate` | [Source](../../../../../packages/kit/src/http/plugins.ts#L57) |
| `responseHeaders` | [Source](../../../../../packages/kit/src/http/plugins.ts#L59) |
| `sockets` | [Source](../../../../../packages/kit/src/http/plugins.ts#L61) |
| `before` | [Source](../../../../../packages/kit/src/http/plugins.ts#L63) |
| `authenticated` | [Source](../../../../../packages/kit/src/http/plugins.ts#L65) |

Referenced declarations: [`AuthenticatedHttpCall`](plugins.md#symbol-authenticatedhttpcall), [`HttpCall`](plugins.md#symbol-httpcall), [`HttpMiddleware`](plugins.md#symbol-httpmiddleware), [`HttpRoute`](plugins.md#symbol-httproute), [`HttpSocketRoute`](plugin-sockets.md#symbol-httpsocketroute).

## Symbol `RouteIdentity`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/http/plugins.ts#L34).

```ts
interface RouteIdentity {
	readonly id: string;
	readonly method: string;
	/** Literal path components and :parameter components. Overlapping routes are rejected. */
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

[Source declaration](../../../../../packages/kit/src/http/plugins.ts#L228).

```ts
export declare function createPluginHttpHandler<P>(options: PluginHttpOptions<P>, selection: PluginHttpRouter<P> | (() => PluginHttpRouter<P>)): (request: Request) => Promise<Response>;
```

Referenced declarations: [`PluginHttpOptions`](plugins.md#symbol-pluginhttpoptions), [`PluginHttpRouter`](plugins.md#symbol-pluginhttprouter).

## Symbol `defineHttpRoute`

Kind: function.

[Source declaration](../../../../../packages/kit/src/http/plugins.ts#L116).

```ts
export declare function defineHttpRoute<P = unknown>(route: HttpRoute<P>): HttpRoute<P>;
```

Referenced declarations: [`HttpRoute`](plugins.md#symbol-httproute).
