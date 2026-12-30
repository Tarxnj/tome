# packages/tunnel/src/network.ts

[API index](../../README.md)

Source: [`packages/tunnel/src/network.ts`](../../../../packages/tunnel/src/network.ts).

## Symbol `MachineNetwork`

Kind: interface.

[Source declaration](../../../../packages/tunnel/src/network.ts#L28).

```ts
export interface MachineNetwork {
	list(): Promise<NetworkMember[]>;
	/** Pass the access ID from list() to reject a destination that has since re-enrolled. */
	call(id: string, input: unknown, expectedAccessId?: string, signal?: AbortSignal): Promise<unknown>;
	/** Verify a gateway request and return the calling enrollment's local access ID. */
	caller(header: string | undefined): string | undefined;
	authorizes(header: string | undefined): boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `list` | [Source](../../../../packages/tunnel/src/network.ts#L29) |
| `call` | [Source](../../../../packages/tunnel/src/network.ts#L31) |
| `caller` | [Source](../../../../packages/tunnel/src/network.ts#L33) |
| `authorizes` | [Source](../../../../packages/tunnel/src/network.ts#L34) |

Referenced declarations: [`NetworkMember`](network.md#symbol-networkmember).

## Symbol `Member`

Kind: value.

[Source declaration](../../../../packages/tunnel/src/network.ts#L20).

```ts
declare const Member: Type.TObject<{
	id: Type.TString;
	online: Type.TBoolean;
	accessId: Type.TString;
}>;
```

## Symbol `NetworkMember`

Kind: type.

[Source declaration](../../../../packages/tunnel/src/network.ts#L27).

```ts
export type NetworkMember = Static<typeof Member>;
```

Referenced declarations: [`Member`](network.md#symbol-member).

## Symbol `machineNetwork`

Kind: function.

[Source declaration](../../../../packages/tunnel/src/network.ts#L126).

```ts
export declare function machineNetwork(grant: RelayGrant, ca?: Buffer): MachineNetwork;
```

Referenced declarations: [`MachineNetwork`](network.md#symbol-machinenetwork), [`RelayGrant`](host.md#symbol-relaygrant).
