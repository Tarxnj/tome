# packages/kit/src/objects/permissions.ts

[API index](../../../README.md)

Source: [`packages/kit/src/objects/permissions.ts`](../../../../../packages/kit/src/objects/permissions.ts).

## Symbol `ObjectPermission`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/permissions.ts#L6).

```ts
export type ObjectPermission = boolean | string | {
	readonly all: readonly ObjectPermission[];
} | {
	readonly any: readonly ObjectPermission[];
};
```

## Symbol `ObjectPermissions`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/objects/permissions.ts#L28).

```ts
export interface ObjectPermissions<C extends ObjectContract, Principal> extends ObjectRules<C> {
	grants(context: ObjectContext<C, Principal> & {
		readonly member?: ObjectMember;
	}): ReadonlySet<string> | readonly string[] | Promise<ReadonlySet<string> | readonly string[]>;
	/** Call changed when a grant changes. Existing leases are revoked and their cached values are cleared. */
	subscribe?(context: ObjectContext<C, Principal>, changed: () => void): () => void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `grants` | [Source](../../../../../packages/kit/src/objects/permissions.ts#L29) |
| `subscribe` | [Source](../../../../../packages/kit/src/objects/permissions.ts#L33) |

Referenced declarations: [`ObjectContext`](service.md#symbol-objectcontext), [`ObjectContract`](contract.md#symbol-objectcontract), [`ObjectMember`](contract.md#symbol-objectmember), [`ObjectRules`](permissions.md#symbol-objectrules).

## Symbol `ObjectRules`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/objects/permissions.ts#L18).

```ts
export interface ObjectRules<C extends ObjectContract> {
	readonly view?: Rules<OptionalFields<C["view"]>>;
	readonly fields?: Rules<MemberName<C, "fields">>;
	readonly methods?: Rules<MethodName<C>>;
	readonly keyed?: Rules<MemberName<C, "keyed">>;
	readonly queries?: Rules<MemberName<C, "queries">>;
	readonly events?: Rules<MemberName<C, "events">>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `view` | [Source](../../../../../packages/kit/src/objects/permissions.ts#L19) |
| `fields` | [Source](../../../../../packages/kit/src/objects/permissions.ts#L20) |
| `methods` | [Source](../../../../../packages/kit/src/objects/permissions.ts#L21) |
| `keyed` | [Source](../../../../../packages/kit/src/objects/permissions.ts#L22) |
| `queries` | [Source](../../../../../packages/kit/src/objects/permissions.ts#L23) |
| `events` | [Source](../../../../../packages/kit/src/objects/permissions.ts#L24) |

Referenced declarations: [`MemberName`](contract.md#symbol-membername), [`MethodName`](contract.md#symbol-methodname), [`ObjectContract`](contract.md#symbol-objectcontract), [`OptionalFields`](permissions.md#symbol-optionalfields), [`Rules`](permissions.md#symbol-rules).

## Symbol `OptionalFields`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/permissions.ts#L13).

```ts
type OptionalFields<View> = View extends TObject<infer Fields> ? {
	[K in keyof Fields]: Fields[K] extends TOptional ? K : never;
}[keyof Fields] & string : never;
```

## Symbol `Rules`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/permissions.ts#L9).

```ts
type Rules<Name extends string> = [Name] extends [never] ? Readonly<Record<string, never>> : Readonly<Partial<Record<Name, ObjectPermission>>>;
```

Referenced declarations: [`ObjectPermission`](permissions.md#symbol-objectpermission).
