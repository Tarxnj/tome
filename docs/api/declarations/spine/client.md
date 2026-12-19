# packages/spine/src/client.ts

[API index](../../README.md)

Source: [`packages/spine/src/client.ts`](../../../../packages/spine/src/client.ts).

## Symbol `ClientOptions`

Kind: interface.

[Source declaration](../../../../packages/spine/src/client.ts#L5).

```ts
export interface ClientOptions {
	readonly origin?: string;
	readonly authorize?: (headers: Headers) => void | Promise<void>;
	readonly unauthorized?: () => void;
	readonly fetch?: typeof fetch;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `origin` | [Source](../../../../packages/spine/src/client.ts#L6) |
| `authorize` | [Source](../../../../packages/spine/src/client.ts#L7) |
| `unauthorized` | [Source](../../../../packages/spine/src/client.ts#L8) |
| `fetch` | [Source](../../../../packages/spine/src/client.ts#L9) |

## Symbol `SocketHandlers`

Kind: interface.

[Source declaration](../../../../packages/spine/src/client.ts#L60).

```ts
export interface SocketHandlers {
	opened(socket: WebSocket, reconnected: boolean): void;
	message(event: MessageEvent): void;
	disconnected(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `opened` | [Source](../../../../packages/spine/src/client.ts#L61) |
| `message` | [Source](../../../../packages/spine/src/client.ts#L62) |
| `disconnected` | [Source](../../../../packages/spine/src/client.ts#L63) |

## Symbol `connectSocket`

Kind: function.

[Source declaration](../../../../packages/spine/src/client.ts#L67).

```ts
export declare function connectSocket(open: (refresh: boolean, signal: AbortSignal) => WebSocket | undefined | Promise<WebSocket | undefined>, handlers: SocketHandlers): () => void;
```

Referenced declarations: [`SocketHandlers`](client.md#symbol-sockethandlers).

## Symbol `createClient`

Kind: function.

[Source declaration](../../../../packages/spine/src/client.ts#L25).

```ts
export declare function createClient(options?: ClientOptions): {
	requestJson: (path: string, init?: RequestInit) => Promise<unknown>;
	requestData: <S extends TSchema>(schema: S, path: string, init?: RequestInit) => Promise<Static<S>>;
};
```

Referenced declarations: [`ClientOptions`](client.md#symbol-clientoptions).
