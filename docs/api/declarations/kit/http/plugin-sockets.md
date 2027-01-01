# packages/kit/src/http/plugin-sockets.ts

[API index](../../../README.md)

Source: [`packages/kit/src/http/plugin-sockets.ts`](../../../../../packages/kit/src/http/plugin-sockets.ts).

## Symbol `HttpSocket`

Kind: type.

[Source declaration](../../../../../packages/kit/src/http/plugin-sockets.ts#L9).

```ts
export type HttpSocket = ObjectSocket;
```

Referenced declarations: [`ObjectSocket`](../objects/socket.md#symbol-objectsocket).

## Symbol `HttpSocketRoute`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/http/plugin-sockets.ts#L12).

```ts
export interface HttpSocketRoute<P> {
	readonly id: string;
	readonly path: string;
	/** Further restrict access after the host has authenticated this request. */
	readonly authorize?: (call: SocketCall<P>) => HttpAnswer<boolean>;
	/** Attach handlers to the open socket. Cleanup runs on disconnect or service retirement. */
	readonly open: (call: SocketCall<P> & {
		readonly socket: HttpSocket;
	}) => HttpAnswer<void | (() => HttpAnswer<void>)>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `id` | [Source](../../../../../packages/kit/src/http/plugin-sockets.ts#L13) |
| `path` | [Source](../../../../../packages/kit/src/http/plugin-sockets.ts#L14) |
| `authorize` | [Source](../../../../../packages/kit/src/http/plugin-sockets.ts#L16) |
| `open` | [Source](../../../../../packages/kit/src/http/plugin-sockets.ts#L18) |

Referenced declarations: [`HttpAnswer`](plugins.md#symbol-httpanswer), [`HttpSocket`](plugin-sockets.md#symbol-httpsocket), [`SocketCall`](plugin-sockets.md#symbol-socketcall).

## Symbol `PluginSocketOptions`

Kind: type.

[Source declaration](../../../../../packages/kit/src/http/plugin-sockets.ts#L22).

```ts
export type PluginSocketOptions<P> = Pick<PluginHttpOptions<P>, "origin" | "authenticate" | "retryAuthentication" | "onError">;
```

Referenced declarations: [`PluginHttpOptions`](plugins.md#symbol-pluginhttpoptions).

## Symbol `SocketCall`

Kind: type.

[Source declaration](../../../../../packages/kit/src/http/plugin-sockets.ts#L10).

```ts
type SocketCall<P> = AuthenticatedHttpCall<P> & {
	readonly signal: AbortSignal;
};
```

Referenced declarations: [`AuthenticatedHttpCall`](plugins.md#symbol-authenticatedhttpcall).

## Symbol `createPluginSocketHandler`

Kind: function.

[Source declaration](../../../../../packages/kit/src/http/plugin-sockets.ts#L28).

```ts
export declare function createPluginSocketHandler<P>(options: PluginSocketOptions<P>, selection: PluginHttpRouter<P> | (() => PluginHttpRouter<P>)): (request: Request, accept: (signal: AbortSignal) => HttpAnswer<HttpSocket>) => Promise<Response | undefined>;
```

Referenced declarations: [`HttpAnswer`](plugins.md#symbol-httpanswer), [`HttpSocket`](plugin-sockets.md#symbol-httpsocket), [`PluginHttpRouter`](plugins.md#symbol-pluginhttprouter), [`PluginSocketOptions`](plugin-sockets.md#symbol-pluginsocketoptions).
