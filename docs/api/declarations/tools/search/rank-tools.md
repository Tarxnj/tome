# packages/tools/src/search/rank-tools.ts

[API index](../../../README.md)

Source: [`packages/tools/src/search/rank-tools.ts`](../../../../../packages/tools/src/search/rank-tools.ts).

## Symbol `SearchDocument`

Kind: type.

[Source declaration](../../../../../packages/tools/src/search/rank-tools.ts#L1).

```ts
export type SearchDocument = {
	readonly name: string;
	readonly text: string;
	readonly namespaceText?: string;
};
```

## Symbol `rankDocuments`

Kind: function.

[Source declaration](../../../../../packages/tools/src/search/rank-tools.ts#L25).

```ts
export declare function rankDocuments(query: string, documents: readonly SearchDocument[], limit: number): string[];
```

Referenced declarations: [`SearchDocument`](rank-tools.md#symbol-searchdocument).
