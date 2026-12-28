# packages/spine/src/objects/contract.ts

[API index](../../../README.md)

Source: [`packages/spine/src/objects/contract.ts`](../../../../../packages/spine/src/objects/contract.ts).

## Symbol `MethodInput`

Kind: type.

[Source declaration](../../../../../packages/spine/src/objects/contract.ts#L15).

```ts
export type MethodInput<C extends ObjectContract, M extends MethodName<C>> = Static<C["methods"][M]["input"]>;
```

Referenced declarations: [`MethodName`](contract.md#symbol-methodname), [`ObjectContract`](contract.md#symbol-objectcontract).

## Symbol `MethodName`

Kind: type.

[Source declaration](../../../../../packages/spine/src/objects/contract.ts#L14).

```ts
export type MethodName<C extends ObjectContract> = keyof C["methods"] & string;
```

Referenced declarations: [`ObjectContract`](contract.md#symbol-objectcontract).

## Symbol `MethodResult`

Kind: type.

[Source declaration](../../../../../packages/spine/src/objects/contract.ts#L16).

```ts
export type MethodResult<C extends ObjectContract, M extends MethodName<C>> = Static<C["methods"][M]["result"]>;
```

Referenced declarations: [`MethodName`](contract.md#symbol-methodname), [`ObjectContract`](contract.md#symbol-objectcontract).

## Symbol `ObjectContract`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/objects/contract.ts#L6).

```ts
export interface ObjectContract {
	readonly name: string;
	readonly version: number;
	readonly key: TSchema;
	readonly view: TSchema;
	readonly methods: Readonly<Record<string, {
		readonly input: TSchema;
		readonly result: TSchema;
	}>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../../packages/spine/src/objects/contract.ts#L7) |
| `version` | [Source](../../../../../packages/spine/src/objects/contract.ts#L8) |
| `key` | [Source](../../../../../packages/spine/src/objects/contract.ts#L9) |
| `view` | [Source](../../../../../packages/spine/src/objects/contract.ts#L10) |
| `methods` | [Source](../../../../../packages/spine/src/objects/contract.ts#L11) |

## Symbol `defineObject`

Kind: function.

[Source declaration](../../../../../packages/spine/src/objects/contract.ts#L21).

```ts
export declare function defineObject<const C extends ObjectContract>(contract: C): C;
```

Referenced declarations: [`ObjectContract`](contract.md#symbol-objectcontract).
