# packages/agent/src/documents/document-selection.ts

[API index](../../../README.md)

Source: [`packages/agent/src/documents/document-selection.ts`](../../../../../packages/agent/src/documents/document-selection.ts).

## Symbol `captureDocumentSelection`

Kind: function.

[Source declaration](../../../../../packages/agent/src/documents/document-selection.ts#L47).

```ts
export declare function captureDocumentSelection(request: DocumentSelection): DocumentSelection;
```

Referenced declarations: [`DocumentSelection`](document-contracts.md#symbol-documentselection).

## Symbol `compareDocumentValues`

Kind: function.

[Source declaration](../../../../../packages/agent/src/documents/document-selection.ts#L94).

```ts
export declare function compareDocumentValues(left: DocumentScalar, right: DocumentScalar): number;
```

Referenced declarations: [`DocumentScalar`](document-contracts.md#symbol-documentscalar).

## Symbol `documentFilter`

Kind: function.

[Source declaration](../../../../../packages/agent/src/documents/document-selection.ts#L11).

```ts
export declare function documentFilter({ op, values, }: Pick<DocumentSelection["filters"][number], "op" | "values">): (value: unknown) => boolean;
```

Referenced declarations: [`DocumentSelection`](document-contracts.md#symbol-documentselection).

## Symbol `documentOrdering`

Kind: function.

[Source declaration](../../../../../packages/agent/src/documents/document-selection.ts#L80).

```ts
export declare function documentOrdering({ order, thenBy, after }: DocumentSelection): {
	field: string;
	direction: "asc" | "desc";
	value: string | number | boolean | null;
}[];
```

Referenced declarations: [`DocumentSelection`](document-contracts.md#symbol-documentselection).

## Symbol `documentScalarRank`

Kind: function.

[Source declaration](../../../../../packages/agent/src/documents/document-selection.ts#L91).

```ts
export declare function documentScalarRank(value: DocumentScalar): 0 | 1 | 2 | 3;
```

Referenced declarations: [`DocumentScalar`](document-contracts.md#symbol-documentscalar).
