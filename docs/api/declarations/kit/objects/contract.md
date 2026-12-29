# packages/kit/src/objects/contract.ts

[API index](../../../README.md)

Source: [`packages/kit/src/objects/contract.ts`](../../../../../packages/kit/src/objects/contract.ts).

## Symbol `MemberGroup`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/contract.ts#L26).

```ts
export type MemberGroup = (typeof memberGroups)[keyof typeof memberGroups];
```

Referenced declarations: [`memberGroups`](contract.md#symbol-membergroups).

## Symbol `MemberInput`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/contract.ts#L34).

```ts
export type MemberInput<C extends ObjectContract, G extends "keyed" | "queries", N extends MemberName<C, G>> = NonNullable<C[G]>[N] extends {
	readonly key: infer S extends TSchema;
} ? Static<S> : NonNullable<C[G]>[N] extends {
	readonly input: infer S extends TSchema;
} ? Static<S> : never;
```

Referenced declarations: [`MemberName`](contract.md#symbol-membername), [`ObjectContract`](contract.md#symbol-objectcontract).

## Symbol `MemberName`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/contract.ts#L27).

```ts
export type MemberName<C extends ObjectContract, G extends MemberGroup> = keyof NonNullable<C[G]> & string;
```

Referenced declarations: [`MemberGroup`](contract.md#symbol-membergroup), [`ObjectContract`](contract.md#symbol-objectcontract).

## Symbol `MemberSchema`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/contract.ts#L28).

```ts
export type MemberSchema<C extends ObjectContract, G extends MemberGroup, N extends MemberName<C, G>> = NonNullable<C[G]>[N]["value"];
```

Referenced declarations: [`MemberGroup`](contract.md#symbol-membergroup), [`MemberName`](contract.md#symbol-membername), [`ObjectContract`](contract.md#symbol-objectcontract).

## Symbol `MemberValue`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/contract.ts#L31).

```ts
export type MemberValue<C extends ObjectContract, G extends MemberGroup, N extends MemberName<C, G>> = Static<MemberSchema<C, G, N>>;
```

Referenced declarations: [`MemberGroup`](contract.md#symbol-membergroup), [`MemberName`](contract.md#symbol-membername), [`MemberSchema`](contract.md#symbol-memberschema), [`ObjectContract`](contract.md#symbol-objectcontract).

## Symbol `MethodInput`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/contract.ts#L22).

```ts
export type MethodInput<C extends ObjectContract, M extends MethodName<C>> = Static<C["methods"][M]["input"]>;
```

Referenced declarations: [`MethodName`](contract.md#symbol-methodname), [`ObjectContract`](contract.md#symbol-objectcontract).

## Symbol `MethodName`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/contract.ts#L21).

```ts
export type MethodName<C extends ObjectContract> = keyof C["methods"] & string;
```

Referenced declarations: [`ObjectContract`](contract.md#symbol-objectcontract).

## Symbol `MethodResult`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/contract.ts#L23).

```ts
export type MethodResult<C extends ObjectContract, M extends MethodName<C>> = Static<C["methods"][M]["result"]>;
```

Referenced declarations: [`MethodName`](contract.md#symbol-methodname), [`ObjectContract`](contract.md#symbol-objectcontract).

## Symbol `ObjectContract`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/objects/contract.ts#L8).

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
	readonly host?: string;
	readonly fields?: Readonly<Record<string, {
		readonly value: TSchema;
	}>>;
	readonly keyed?: Readonly<Record<string, {
		readonly key: TSchema;
		readonly value: TSchema;
	}>>;
	readonly queries?: Readonly<Record<string, {
		readonly input: TSchema;
		readonly value: TSchema;
	}>>;
	readonly events?: Readonly<Record<string, {
		readonly value: TSchema;
	}>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../../packages/kit/src/objects/contract.ts#L9) |
| `version` | [Source](../../../../../packages/kit/src/objects/contract.ts#L10) |
| `key` | [Source](../../../../../packages/kit/src/objects/contract.ts#L11) |
| `view` | [Source](../../../../../packages/kit/src/objects/contract.ts#L12) |
| `methods` | [Source](../../../../../packages/kit/src/objects/contract.ts#L13) |
| `host` | [Source](../../../../../packages/kit/src/objects/contract.ts#L14) |
| `fields` | [Source](../../../../../packages/kit/src/objects/contract.ts#L15) |
| `keyed` | [Source](../../../../../packages/kit/src/objects/contract.ts#L16) |
| `queries` | [Source](../../../../../packages/kit/src/objects/contract.ts#L17) |
| `events` | [Source](../../../../../packages/kit/src/objects/contract.ts#L18) |

## Symbol `ObjectMember`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/contract.ts#L44).

```ts
export type ObjectMember = {
	readonly kind: "field";
	readonly name: string;
} | {
	readonly kind: "keyed";
	readonly name: string;
	readonly key: unknown;
} | {
	readonly kind: "query";
	readonly name: string;
	readonly input: unknown;
} | {
	readonly kind: "event";
	readonly name: string;
};
```

## Symbol `defineObject`

Kind: function.

[Source declaration](../../../../../packages/kit/src/objects/contract.ts#L87).

```ts
export declare function defineObject<const C extends ObjectContract>(contract: C): C;
```

Referenced declarations: [`ObjectContract`](contract.md#symbol-objectcontract).

## Symbol `memberGroups`

Kind: value.

[Source declaration](../../../../../packages/kit/src/objects/contract.ts#L25).

```ts
declare const memberGroups: {
	readonly field: "fields";
	readonly keyed: "keyed";
	readonly query: "queries";
	readonly event: "events";
};
```
