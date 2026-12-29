# packages/kit/src/objects/versions.ts

[API index](../../../README.md)

Source: [`packages/kit/src/objects/versions.ts`](../../../../../packages/kit/src/objects/versions.ts).

## Symbol `ObjectAdapter`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/objects/versions.ts#L25).

```ts
export interface ObjectAdapter<C extends ObjectContract, Older extends ObjectContract> {
	key(previous: Static<Older["key"]>): Static<C["key"]>;
	view(current: Static<C["view"]>): Static<Older["view"]>;
	readonly methods: {
		[M in MethodName<Older>]: (input: MethodInput<Older, M>) => TranslateMethod<C, MethodResult<Older, M>>;
	};
	/** Return undefined to retire a member while preserving the rest of the contract. */
	member?(previous: ObjectMember): {
		readonly target: ObjectMember;
		value(current: unknown): unknown;
	} | undefined;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `key` | [Source](../../../../../packages/kit/src/objects/versions.ts#L26) |
| `view` | [Source](../../../../../packages/kit/src/objects/versions.ts#L27) |
| `methods` | [Source](../../../../../packages/kit/src/objects/versions.ts#L28) |
| `member` | [Source](../../../../../packages/kit/src/objects/versions.ts#L32) |

Referenced declarations: [`MethodInput`](contract.md#symbol-methodinput), [`MethodName`](contract.md#symbol-methodname), [`MethodResult`](contract.md#symbol-methodresult), [`ObjectContract`](contract.md#symbol-objectcontract), [`ObjectMember`](contract.md#symbol-objectmember), [`TranslateMethod`](versions.md#symbol-translatemethod).

## Symbol `TranslateMethod`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/versions.ts#L16).

```ts
type TranslateMethod<C extends ObjectContract, T> = {
	[M in MethodName<C>]: {
		readonly method: M;
		readonly input: MethodInput<C, M>;
		result(value: MethodResult<C, M>): T;
	};
}[MethodName<C>];
```

Referenced declarations: [`MethodInput`](contract.md#symbol-methodinput), [`MethodName`](contract.md#symbol-methodname), [`MethodResult`](contract.md#symbol-methodresult), [`ObjectContract`](contract.md#symbol-objectcontract).

## Symbol `acceptObjectVersion`

Kind: function.

[Source declaration](../../../../../packages/kit/src/objects/versions.ts#L36).

```ts
export declare function acceptObjectVersion<C extends ObjectContract, Older extends ObjectContract, P>(service: ObjectService<P, C>, older: Older, adapter: ObjectAdapter<C, Older>): ObjectService<P, C>;
```

Referenced declarations: [`ObjectAdapter`](versions.md#symbol-objectadapter), [`ObjectContract`](contract.md#symbol-objectcontract), [`ObjectService`](service.md#symbol-objectservice).
