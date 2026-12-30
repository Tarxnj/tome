# packages/tunnel/src/host.ts

[API index](../../README.md)

Source: [`packages/tunnel/src/host.ts`](../../../../packages/tunnel/src/host.ts).

## Symbol `Grant`

Kind: value.

[Source declaration](../../../../packages/tunnel/src/host.ts#L10).

```ts
declare const Grant: Type.TObject<{
	origin: Type.TString;
	gateway: Type.TOptional<Type.TString>;
	machine: Type.TOptional<Type.TString>;
	control: Type.TInteger;
	token: Type.TString;
}>;
```

## Symbol `RelayConnection`

Kind: interface.

[Source declaration](../../../../packages/tunnel/src/host.ts#L122).

```ts
export interface RelayConnection {
	readonly status: "connecting" | "connected" | "reconnecting" | "closed";
	/** The gateway confirmed a second connection to this address. */
	readonly addressInUse?: boolean;
	close(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `status` | [Source](../../../../packages/tunnel/src/host.ts#L123) |
| `addressInUse` | [Source](../../../../packages/tunnel/src/host.ts#L125) |
| `close` | [Source](../../../../packages/tunnel/src/host.ts#L126) |

## Symbol `RelayConnectionOptions`

Kind: interface.

[Source declaration](../../../../packages/tunnel/src/host.ts#L114).

```ts
export interface RelayConnectionOptions {
	grant: RelayGrant;
	/** Port of the application listener on 127.0.0.1. */
	port: number;
	/** Certificate authority for the relay control channel. */
	ca?: Buffer;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `grant` | [Source](../../../../packages/tunnel/src/host.ts#L115) |
| `port` | [Source](../../../../packages/tunnel/src/host.ts#L117) |
| `ca` | [Source](../../../../packages/tunnel/src/host.ts#L119) |

Referenced declarations: [`RelayGrant`](host.md#symbol-relaygrant).

## Symbol `RelayGrant`

Kind: type.

[Source declaration](../../../../packages/tunnel/src/host.ts#L20).

```ts
export type RelayGrant = Static<typeof Grant>;
```

Referenced declarations: [`Grant`](host.md#symbol-grant).

## Symbol `connectRelay`

Kind: function.

[Source declaration](../../../../packages/tunnel/src/host.ts#L136).

```ts
export declare function connectRelay({ grant, port, ca }: RelayConnectionOptions): RelayConnection;
```

Referenced declarations: [`RelayConnection`](host.md#symbol-relayconnection), [`RelayConnectionOptions`](host.md#symbol-relayconnectionoptions).

## Symbol `enrollHost`

Kind: function.

[Source declaration](../../../../packages/tunnel/src/host.ts#L52).

```ts
export declare function enrollHost(invitation: string, file: string, ca?: Buffer, machine?: boolean): Promise<void>;
```

## Symbol `readGrant`

Kind: function.

[Source declaration](../../../../packages/tunnel/src/host.ts#L38).

```ts
export declare function readGrant(file: string): RelayGrant;
```

Referenced declarations: [`RelayGrant`](host.md#symbol-relaygrant).
