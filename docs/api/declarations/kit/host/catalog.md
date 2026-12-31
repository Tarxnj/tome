# packages/kit/src/host/catalog.ts

[API index](../../../README.md)

Source: [`packages/kit/src/host/catalog.ts`](../../../../../packages/kit/src/host/catalog.ts).

## Symbol `Catalog`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/host/catalog.ts#L14).

```ts
export interface Catalog<S extends TSchema> {
	readonly name: string;
	readonly schema: S;
	item(id: string, value: Static<S>): Contribution;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../../packages/kit/src/host/catalog.ts#L15) |
| `schema` | [Source](../../../../../packages/kit/src/host/catalog.ts#L16) |
| `item` | [Source](../../../../../packages/kit/src/host/catalog.ts#L17) |

Referenced declarations: [`Contribution`](catalog.md#symbol-contribution).

## Symbol `CatalogItem`

Kind: type.

[Source declaration](../../../../../packages/kit/src/host/catalog.ts#L7).

```ts
export type CatalogItem<T> = {
	readonly plugin: string;
	readonly id: string;
	readonly value: T;
};
```

## Symbol `Contribution`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/host/catalog.ts#L8).

```ts
export interface Contribution {
	readonly catalog: string;
	readonly schema: TSchema;
	readonly id: string;
	readonly value: unknown;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `catalog` | [Source](../../../../../packages/kit/src/host/catalog.ts#L9) |
| `schema` | [Source](../../../../../packages/kit/src/host/catalog.ts#L10) |
| `id` | [Source](../../../../../packages/kit/src/host/catalog.ts#L11) |
| `value` | [Source](../../../../../packages/kit/src/host/catalog.ts#L12) |

## Symbol `defineCatalog`

Kind: function.

[Source declaration](../../../../../packages/kit/src/host/catalog.ts#L26).

```ts
export declare function defineCatalog<const S extends TSchema>(name: string, schema: S): Catalog<S>;
```

Referenced declarations: [`Catalog`](catalog.md#symbol-catalog).
