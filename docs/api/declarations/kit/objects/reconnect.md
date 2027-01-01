# packages/kit/src/objects/reconnect.ts

[API index](../../../README.md)

Source: [`packages/kit/src/objects/reconnect.ts`](../../../../../packages/kit/src/objects/reconnect.ts).

## Symbol `ObjectClient`

Kind: class.

[Source declaration](../../../../../packages/kit/src/objects/reconnect.ts#L26).

```ts
export declare class ObjectClient {
	constructor(open?: OpenConnection);
	connect(link: ObjectLink): void;
	close(): void;
	/** Create a lazy view. React, terminal and other observers share a lease while mounted. */
	view<C extends ObjectContract>(type: C, raw: Static<C["key"]>, options?: {
		fallback?: () => ObjectView<C>;
		/** Wait for this connection's first authorized read. Never replay a call on a replacement link. */
		waitWhileOpening?: boolean;
	}): ObjectView<C>;
	field<C extends ObjectContract, N extends MemberName<C, "fields">>(type: C, key: Static<C["key"]>, name: N): ResourceView<MemberValue<C, "fields", N>>;
	keyed<C extends ObjectContract, N extends MemberName<C, "keyed">>(type: C, key: Static<C["key"]>, name: N, item: MemberInput<C, "keyed", N>): ResourceView<MemberValue<C, "keyed", N>>;
	query<C extends ObjectContract, N extends MemberName<C, "queries">>(type: C, key: Static<C["key"]>, name: N, input: MemberInput<C, "queries", N>): ResourceView<MemberValue<C, "queries", N>>;
	/** Events are delivered in order while connected. A new connection never replays old events. */
	on<C extends ObjectContract, N extends MemberName<C, "events">>(type: C, raw: Static<C["key"]>, name: N, listener: (event: MemberValue<C, "events", N>) => void, onState?: (state: "ready" | "loading" | "unavailable") => void): () => void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/kit/src/objects/reconnect.ts#L32) |
| `connect` | [Source](../../../../../packages/kit/src/objects/reconnect.ts#L51) |
| `close` | [Source](../../../../../packages/kit/src/objects/reconnect.ts#L60) |
| `view` | [Source](../../../../../packages/kit/src/objects/reconnect.ts#L102) |
| `field` | [Source](../../../../../packages/kit/src/objects/reconnect.ts#L137) |
| `keyed` | [Source](../../../../../packages/kit/src/objects/reconnect.ts#L144) |
| `query` | [Source](../../../../../packages/kit/src/objects/reconnect.ts#L152) |
| `on` | [Source](../../../../../packages/kit/src/objects/reconnect.ts#L162) |

Referenced declarations: [`MemberInput`](contract.md#symbol-memberinput), [`MemberName`](contract.md#symbol-membername), [`MemberValue`](contract.md#symbol-membervalue), [`ObjectContract`](contract.md#symbol-objectcontract), [`ObjectLink`](host.md#symbol-objectlink), [`ObjectView`](client.md#symbol-objectview), [`OpenConnection`](reconnect.md#symbol-openconnection), [`ResourceView`](../client/resource-view.md#symbol-resourceview).

## Symbol `OpenConnection`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/reconnect.ts#L23).

```ts
export type OpenConnection = (connected: (link: ObjectLink) => void, disconnected: () => void) => () => void;
```

Referenced declarations: [`ObjectLink`](host.md#symbol-objectlink).
