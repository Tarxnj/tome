# packages/kit/src/client/index.ts

[API index](../../../README.md)

Source: [`packages/kit/src/client/index.ts`](../../../../../packages/kit/src/client/index.ts).

## Symbol `ClientOptions`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/index.ts#L24).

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
| `origin` | [Source](../../../../../packages/kit/src/client/index.ts#L25) |
| `authorize` | [Source](../../../../../packages/kit/src/client/index.ts#L26) |
| `unauthorized` | [Source](../../../../../packages/kit/src/client/index.ts#L27) |
| `fetch` | [Source](../../../../../packages/kit/src/client/index.ts#L28) |

## Symbol `ResponseError`

Kind: class.

[Source declaration](../../../../../packages/kit/src/client/index.ts#L32).

```ts
export declare class ResponseError extends Error {
	readonly status: number;
	constructor(status: number, message: string);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `status` | [Source](../../../../../packages/kit/src/client/index.ts#L33) |
| `constructor` | [Source](../../../../../packages/kit/src/client/index.ts#L34) |

## Symbol `SocketHandlers`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/index.ts#L105).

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
| `opened` | [Source](../../../../../packages/kit/src/client/index.ts#L106) |
| `message` | [Source](../../../../../packages/kit/src/client/index.ts#L107) |
| `disconnected` | [Source](../../../../../packages/kit/src/client/index.ts#L108) |

## Symbol `connectSocket`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/index.ts#L152).

```ts
export declare function connectSocket(open: (refresh: boolean, signal: AbortSignal) => WebSocket | undefined | Promise<WebSocket | undefined>, handlers: SocketHandlers, options?: {
	heartbeat?: boolean;
}): () => void;
```

Referenced declarations: [`SocketHandlers`](index.md#symbol-sockethandlers).

## Symbol `createClient`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/index.ts#L54).

```ts
export declare function createClient(options?: ClientOptions): {
	requestJson: (path: string, init?: RequestInit) => Promise<unknown>;
	requestData: <S extends TSchema>(schema: S, path: string, init?: RequestInit) => Promise<Static<S>>;
};
```

Referenced declarations: [`ClientOptions`](index.md#symbol-clientoptions).

## Symbol `createEventSubscription`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/index.ts#L112).

```ts
export declare function createEventSubscription<S extends TSchema>(schema: S, handlers: {
	apply(event: Static<S>): void;
	refresh(reason: "initial" | "reconnect" | "gap"): void;
	disconnected(): void;
}): SocketHandlers;
```

Referenced declarations: [`SocketHandlers`](index.md#symbol-sockethandlers).
