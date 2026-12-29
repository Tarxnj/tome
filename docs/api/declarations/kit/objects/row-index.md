# packages/kit/src/objects/row-index.ts

[API index](../../../README.md)

Source: [`packages/kit/src/objects/row-index.ts`](../../../../../packages/kit/src/objects/row-index.ts).

## Symbol `createObjectIndex`

Kind: function.

[Source declaration](../../../../../packages/kit/src/objects/row-index.ts#L9).

```ts
export declare function createObjectIndex<S extends TSchema>(schema: S, options: {
	readonly capacity: number;
	key(row: Static<S>): string;
	compare(left: Static<S>, right: Static<S>): number;
}): {
	subscribe(listener: () => void): () => void;
	get: (id: string) => Static<S> | undefined;
	set(value: Static<S>): void;
	remove(id: string): void;
	/** Apply the caller's visibility predicate before computing the page and whether more rows exist. */
	page(limit: number, include?: (row: Static<S>) => boolean): {
		items: Static<S>[];
		hasMore: boolean;
	};
};
```
