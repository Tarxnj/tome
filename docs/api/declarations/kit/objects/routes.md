# packages/kit/src/objects/routes.ts

[API index](../../../README.md)

Source: [`packages/kit/src/objects/routes.ts`](../../../../../packages/kit/src/objects/routes.ts).

## Symbol `ConnectObjectHost`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/routes.ts#L9).

```ts
export type ConnectObjectHost<P> = (access: {
	readonly principal: P;
	readonly kind: string;
	readonly address: string;
	readonly signal: AbortSignal;
}) => ObjectLink | Promise<ObjectLink>;
```

Referenced declarations: [`ObjectLink`](host.md#symbol-objectlink).

## Symbol `ObjectRoute`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/objects/routes.ts#L16).

```ts
export interface ObjectRoute<C extends ObjectContract, P> extends Omit<ForwardObjectOptions<C, P>, "resolve"> {
	/** Recheck admission and open a fresh link for mounted subscribers after a controlled pause. */
	readonly refreshOnResume?: boolean;
	address(access: ObjectContext<C, P>): string | Promise<string>;
	key?(access: ObjectContext<C, P>): Static<C["key"]>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `refreshOnResume` | [Source](../../../../../packages/kit/src/objects/routes.ts#L18) |
| `address` | [Source](../../../../../packages/kit/src/objects/routes.ts#L19) |
| `key` | [Source](../../../../../packages/kit/src/objects/routes.ts#L20) |

Referenced declarations: [`ForwardObjectOptions`](forward.md#symbol-forwardobjectoptions), [`ObjectContext`](service.md#symbol-objectcontext), [`ObjectContract`](contract.md#symbol-objectcontract).

## Symbol `ObjectRoutes`

Kind: class.

[Source declaration](../../../../../packages/kit/src/objects/routes.ts#L55).

```ts
export declare class ObjectRoutes<P> {
	register(kind: string, address: string, connect: ConnectObjectHost<P>): () => void;
	/** Close this address's links until every caller releases its pause. A fresh read can reconnect. */
	pause(kind: string, address: string): () => boolean;
	route<C extends ObjectContract>(contract: C, options: ObjectRoute<C, P>): import("./service.ts").ObjectService<P, C>;
	close(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `register` | [Source](../../../../../packages/kit/src/objects/routes.ts#L58) |
| `pause` | [Source](../../../../../packages/kit/src/objects/routes.ts#L71) |
| `route` | [Source](../../../../../packages/kit/src/objects/routes.ts#L85) |
| `close` | [Source](../../../../../packages/kit/src/objects/routes.ts#L118) |

Referenced declarations: [`ConnectObjectHost`](routes.md#symbol-connectobjecthost), [`ObjectContract`](contract.md#symbol-objectcontract), [`ObjectRoute`](routes.md#symbol-objectroute), [`ObjectService`](service.md#symbol-objectservice).
