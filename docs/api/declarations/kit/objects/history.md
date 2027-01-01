# packages/kit/src/objects/history.ts

[API index](../../../README.md)

Source: [`packages/kit/src/objects/history.ts`](../../../../../packages/kit/src/objects/history.ts).

## Symbol `Group`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/history.ts#L17).

```ts
type Group = MemberGroup | "methods" | "view";
```

Referenced declarations: [`MemberGroup`](contract.md#symbol-membergroup).

## Symbol `Names`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/history.ts#L18).

```ts
type Names<C extends ObjectContract, G extends Group> = G extends "methods" ? MethodName<C> : G extends "view" ? C["view"] extends TObject<infer Fields> ? keyof Fields & string : never : G extends MemberGroup ? MemberName<C, G> : never;
```

Referenced declarations: [`Group`](history.md#symbol-group), [`MemberGroup`](contract.md#symbol-membergroup), [`MemberName`](contract.md#symbol-membername), [`MethodName`](contract.md#symbol-methodname), [`ObjectContract`](contract.md#symbol-objectcontract).

## Symbol `ObjectChange`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/history.ts#L37).

```ts
export type ObjectChange = {
	readonly kind: "add" | "remove" | "change";
	readonly group: Group;
	readonly name: string;
} | {
	readonly kind: "rename";
	readonly group: Group;
	readonly from: string;
	readonly to: string;
} | {
	readonly kind: "change";
	readonly group: "key" | "view" | "host";
};
```

Referenced declarations: [`Group`](history.md#symbol-group).

## Symbol `ObjectHistory`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/objects/history.ts#L58).

```ts
export interface ObjectHistory<C extends ObjectContract> {
	readonly contract: C;
	readonly revisions: readonly ObjectRevision[];
	review<Next extends ObjectContract>(current: Next, upgrade?: ObjectUpgrade<C, Next>): ObjectUpgradeReview;
	next<Next extends ObjectContract>(current: Next, upgrade?: ObjectUpgrade<C, Next>): ObjectHistory<Next>;
	serve<P>(service: ObjectService<P, C>): ObjectService<P, C>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `contract` | [Source](../../../../../packages/kit/src/objects/history.ts#L59) |
| `revisions` | [Source](../../../../../packages/kit/src/objects/history.ts#L60) |
| `review` | [Source](../../../../../packages/kit/src/objects/history.ts#L61) |
| `next` | [Source](../../../../../packages/kit/src/objects/history.ts#L62) |
| `serve` | [Source](../../../../../packages/kit/src/objects/history.ts#L63) |

Referenced declarations: [`ObjectContract`](contract.md#symbol-objectcontract), [`ObjectRevision`](history.md#symbol-objectrevision), [`ObjectService`](service.md#symbol-objectservice), [`ObjectUpgrade`](history.md#symbol-objectupgrade), [`ObjectUpgradeReview`](history.md#symbol-objectupgradereview).

## Symbol `ObjectRevision`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/objects/history.ts#L42).

```ts
export interface ObjectRevision {
	readonly from: number;
	readonly to: number;
	readonly changes: readonly ObjectChange[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `from` | [Source](../../../../../packages/kit/src/objects/history.ts#L43) |
| `to` | [Source](../../../../../packages/kit/src/objects/history.ts#L44) |
| `changes` | [Source](../../../../../packages/kit/src/objects/history.ts#L45) |

Referenced declarations: [`ObjectChange`](history.md#symbol-objectchange).

## Symbol `ObjectUpgrade`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/history.ts#L29).

```ts
export type ObjectUpgrade<Older extends ObjectContract, C extends ObjectContract> = {
	readonly rename?: {
		readonly [G in Group]?: Partial<Record<Names<Older, G>, Names<C, G>>>;
	};
	readonly key?: ObjectAdapter<C, Older>["key"];
	readonly view?: ObjectAdapter<C, Older>["view"];
	readonly methods?: Partial<ObjectAdapter<C, Older>["methods"]>;
	readonly member?: ObjectAdapter<C, Older>["member"];
};
```

Referenced declarations: [`Group`](history.md#symbol-group), [`Names`](history.md#symbol-names), [`ObjectAdapter`](versions.md#symbol-objectadapter), [`ObjectContract`](contract.md#symbol-objectcontract).

## Symbol `ObjectUpgradeReview`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/objects/history.ts#L53).

```ts
export interface ObjectUpgradeReview {
	readonly revision: ObjectRevision;
	readonly required: readonly RequiredConversion[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `revision` | [Source](../../../../../packages/kit/src/objects/history.ts#L54) |
| `required` | [Source](../../../../../packages/kit/src/objects/history.ts#L55) |

Referenced declarations: [`ObjectRevision`](history.md#symbol-objectrevision), [`RequiredConversion`](history.md#symbol-requiredconversion).

## Symbol `RequiredConversion`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/history.ts#L48).

```ts
export type RequiredConversion = {
	readonly group: "key";
} | {
	readonly group: "view";
	readonly name?: string;
} | {
	readonly group: MemberGroup | "methods";
	readonly name: string;
};
```

Referenced declarations: [`MemberGroup`](contract.md#symbol-membergroup).

## Symbol `objectHistory`

Kind: function.

[Source declaration](../../../../../packages/kit/src/objects/history.ts#L238).

```ts
export declare function objectHistory<C extends ObjectContract>(first: C): ObjectHistory<C>;
```

Referenced declarations: [`ObjectContract`](contract.md#symbol-objectcontract), [`ObjectHistory`](history.md#symbol-objecthistory).
