# packages/spine/src/objects/reconnect.ts

[API index](../../../README.md)

Source: [`packages/spine/src/objects/reconnect.ts`](../../../../../packages/spine/src/objects/reconnect.ts).

## Symbol `ObjectClient`

Kind: class.

[Source declaration](../../../../../packages/spine/src/objects/reconnect.ts#L15).

```ts
export declare class ObjectClient {
	constructor(open?: OpenConnection);
	connect(link: ObjectLink): void;
	close(): void;
	/** Create a lazy view. React, terminal and other observers share a lease while mounted. */
	view<C extends ObjectContract>(type: C, raw: Static<C["key"]>, options?: {
		fallback?: () => ObjectView<C>;
	}): ObjectView<C>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/spine/src/objects/reconnect.ts#L21) |
| `connect` | [Source](../../../../../packages/spine/src/objects/reconnect.ts#L40) |
| `close` | [Source](../../../../../packages/spine/src/objects/reconnect.ts#L49) |
| `view` | [Source](../../../../../packages/spine/src/objects/reconnect.ts#L90) |

Referenced declarations: [`ObjectContract`](contract.md#symbol-objectcontract), [`ObjectLink`](host.md#symbol-objectlink), [`ObjectView`](client.md#symbol-objectview), [`OpenConnection`](reconnect.md#symbol-openconnection).

## Symbol `OpenConnection`

Kind: type.

[Source declaration](../../../../../packages/spine/src/objects/reconnect.ts#L12).

```ts
export type OpenConnection = (connected: (link: ObjectLink) => void, disconnected: () => void) => () => void;
```

Referenced declarations: [`ObjectLink`](host.md#symbol-objectlink).
