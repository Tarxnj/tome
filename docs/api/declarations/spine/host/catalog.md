# packages/spine/src/host/catalog.ts

[API index](../../../README.md)

Source: [`packages/spine/src/host/catalog.ts`](../../../../../packages/spine/src/host/catalog.ts).

## Symbol `Catalog`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/host/catalog.ts#L13).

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
| `name` | [Source](../../../../../packages/spine/src/host/catalog.ts#L14) |
| `schema` | [Source](../../../../../packages/spine/src/host/catalog.ts#L15) |
| `item` | [Source](../../../../../packages/spine/src/host/catalog.ts#L16) |

Referenced declarations: [`Contribution`](catalog.md#symbol-contribution).

## Symbol `CatalogItem`

Kind: type.

[Source declaration](../../../../../packages/spine/src/host/catalog.ts#L6).

```ts
export type CatalogItem<T> = {
	readonly plugin: string;
	readonly id: string;
	readonly value: T;
};
```

## Symbol `Contribution`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/host/catalog.ts#L7).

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
| `catalog` | [Source](../../../../../packages/spine/src/host/catalog.ts#L8) |
| `schema` | [Source](../../../../../packages/spine/src/host/catalog.ts#L9) |
| `id` | [Source](../../../../../packages/spine/src/host/catalog.ts#L10) |
| `value` | [Source](../../../../../packages/spine/src/host/catalog.ts#L11) |

## Symbol `defineCatalog`

Kind: function.

[Source declaration](../../../../../packages/spine/src/host/catalog.ts#L25).

```ts
export declare function defineCatalog<const S extends TSchema>(name: string, schema: S): Catalog<S>;
```

Referenced declarations: [`Catalog`](catalog.md#symbol-catalog).
