# packages/kit/src/objects/forward.ts

[API index](../../../README.md)

Source: [`packages/kit/src/objects/forward.ts`](../../../../../packages/kit/src/objects/forward.ts).

## Symbol `Destination`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/forward.ts#L17).

```ts
type Destination<C extends ObjectContract> = {
	link: ObjectLink;
	key: Static<C["key"]>;
};
```

Referenced declarations: [`ObjectContract`](contract.md#symbol-objectcontract), [`ObjectLink`](host.md#symbol-objectlink).

## Symbol `ForwardObjectOptions`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/objects/forward.ts#L18).

```ts
export interface ForwardObjectOptions<C extends ObjectContract, Principal> {
	/** Apply the local policy in addition to the upstream policy on every operation. */
	allow: ObjectProvider<C, Principal>["allow"];
	permissions?: NonNullable<ObjectProvider<C, Principal>["permissions"]>;
	/** Look up an authenticated upstream from trusted session data. The caller cannot supply a link or handle. */
	resolve(access: ObjectContext<C, Principal> & {
		suspend?: SuspendObject;
	}): Destination<C> | Promise<Destination<C>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `allow` | [Source](../../../../../packages/kit/src/objects/forward.ts#L20) |
| `permissions` | [Source](../../../../../packages/kit/src/objects/forward.ts#L21) |
| `resolve` | [Source](../../../../../packages/kit/src/objects/forward.ts#L23) |

Referenced declarations: [`Destination`](forward.md#symbol-destination), [`ObjectContext`](service.md#symbol-objectcontext), [`ObjectContract`](contract.md#symbol-objectcontract), [`ObjectProvider`](service.md#symbol-objectprovider), [`SuspendObject`](service.md#symbol-suspendobject).

## Symbol `forwardObject`

Kind: function.

[Source declaration](../../../../../packages/kit/src/objects/forward.ts#L27).

```ts
export declare function forwardObject<C extends ObjectContract, Principal>(contract: C, options: ForwardObjectOptions<C, Principal>): ObjectService<Principal, C>;
```

Referenced declarations: [`ForwardObjectOptions`](forward.md#symbol-forwardobjectoptions), [`ObjectContract`](contract.md#symbol-objectcontract), [`ObjectService`](service.md#symbol-objectservice).
