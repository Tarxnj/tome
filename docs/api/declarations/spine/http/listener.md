# packages/spine/src/http/listener.ts

[API index](../../../README.md)

Source: [`packages/spine/src/http/listener.ts`](../../../../../packages/spine/src/http/listener.ts).

## Symbol `ShutdownOptions`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/http/listener.ts#L20).

```ts
export interface ShutdownOptions {
	graceMs?: number;
	sockets?: Iterable<{
		destroy(): void;
	}>;
	upgrades?: {
		close(done: () => void): void;
		clients: Iterable<{
			terminate(): void;
		}>;
	};
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `graceMs` | [Source](../../../../../packages/spine/src/http/listener.ts#L21) |
| `sockets` | [Source](../../../../../packages/spine/src/http/listener.ts#L22) |
| `upgrades` | [Source](../../../../../packages/spine/src/http/listener.ts#L23) |

## Symbol `canSendError`

Kind: function.

[Source declaration](../../../../../packages/spine/src/http/listener.ts#L13).

```ts
export declare function canSendError(res: ServerResponse): boolean;
```

## Symbol `closeHttp`

Kind: function.

[Source declaration](../../../../../packages/spine/src/http/listener.ts#L30).

```ts
export declare function closeHttp(servers: Iterable<Server>, { graceMs, sockets, upgrades }?: ShutdownOptions): Promise<void>;
```

Referenced declarations: [`ShutdownOptions`](listener.md#symbol-shutdownoptions).

## Symbol `listenHttp`

Kind: function.

[Source declaration](../../../../../packages/spine/src/http/listener.ts#L6).

```ts
export declare function listenHttp(server: Server, host?: string, port?: number): Promise<number>;
```
