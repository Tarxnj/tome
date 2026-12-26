# packages/tunnel/src/gateway.ts

[API index](../../README.md)

Source: [`packages/tunnel/src/gateway.ts`](../../../../packages/tunnel/src/gateway.ts).

## Symbol `RelayOptions`

Kind: interface.

[Source declaration](../../../../packages/tunnel/src/gateway.ts#L20).

```ts
export interface RelayOptions {
	dir: string;
	cert: string;
	key: string;
	bind: string;
	port: number;
	control: number;
	passthrough?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `dir` | [Source](../../../../packages/tunnel/src/gateway.ts#L21) |
| `cert` | [Source](../../../../packages/tunnel/src/gateway.ts#L22) |
| `key` | [Source](../../../../packages/tunnel/src/gateway.ts#L23) |
| `bind` | [Source](../../../../packages/tunnel/src/gateway.ts#L24) |
| `port` | [Source](../../../../packages/tunnel/src/gateway.ts#L25) |
| `control` | [Source](../../../../packages/tunnel/src/gateway.ts#L26) |
| `passthrough` | [Source](../../../../packages/tunnel/src/gateway.ts#L27) |

## Symbol `RelayServer`

Kind: interface.

[Source declaration](../../../../packages/tunnel/src/gateway.ts#L30).

```ts
export interface RelayServer {
	readonly port: number;
	readonly control: number;
	refresh(): void;
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `port` | [Source](../../../../packages/tunnel/src/gateway.ts#L31) |
| `control` | [Source](../../../../packages/tunnel/src/gateway.ts#L32) |
| `refresh` | [Source](../../../../packages/tunnel/src/gateway.ts#L33) |
| `close` | [Source](../../../../packages/tunnel/src/gateway.ts#L34) |

## Symbol `serveRelay`

Kind: function.

[Source declaration](../../../../packages/tunnel/src/gateway.ts#L37).

```ts
export declare function serveRelay(options: RelayOptions): Promise<RelayServer>;
```

Referenced declarations: [`RelayOptions`](gateway.md#symbol-relayoptions), [`RelayServer`](gateway.md#symbol-relayserver).
