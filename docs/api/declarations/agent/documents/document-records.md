# packages/agent/src/documents/document-records.ts

[API index](../../../README.md)

Source: [`packages/agent/src/documents/document-records.ts`](../../../../../packages/agent/src/documents/document-records.ts).

## Symbol `Policy`

Kind: type.

[Source declaration](../../../../../packages/agent/src/documents/document-records.ts#L70).

```ts
type Policy = Pick<DocumentBody, "history" | "forkPolicy">;
```

Referenced declarations: [`DocumentBody`](document-contracts.md#symbol-documentbody).

## Symbol `checkedBody`

Kind: function.

[Source declaration](../../../../../packages/agent/src/documents/document-records.ts#L81).

```ts
export declare function checkedBody(body: Omit<DocumentBody, keyof Policy> & {
	history: unknown;
	forkPolicy: unknown;
}): DocumentBody;
```

Referenced declarations: [`DocumentBody`](document-contracts.md#symbol-documentbody), [`Policy`](document-records.md#symbol-policy).

## Symbol `checkedSequence`

Kind: function.

[Source declaration](../../../../../packages/agent/src/documents/document-records.ts#L53).

```ts
export declare function checkedSequence(sequence: number | undefined): void;
```

## Symbol `documentKey`

Kind: function.

[Source declaration](../../../../../packages/agent/src/documents/document-records.ts#L36).

```ts
export declare function documentKey(identity: DocumentIdentity): string;
```

Referenced declarations: [`DocumentIdentity`](document-contracts.md#symbol-documentidentity).

## Symbol `documentReader`

Kind: function.

[Source declaration](../../../../../packages/agent/src/documents/document-records.ts#L13).

```ts
export declare function documentReader(storage: DocumentStorage): DocumentReader;
```

Referenced declarations: [`DocumentReader`](document-contracts.md#symbol-documentreader), [`DocumentStorage`](document-contracts.md#symbol-documentstorage).

## Symbol `documentScopeId`

Kind: function.

[Source declaration](../../../../../packages/agent/src/documents/document-records.ts#L17).

```ts
export declare function documentScopeId(scope: DocumentScope): string;
```

Referenced declarations: [`DocumentScope`](document-contracts.md#symbol-documentscope).

## Symbol `matchesDocument`

Kind: function.

[Source declaration](../../../../../packages/agent/src/documents/document-records.ts#L43).

```ts
export declare function matchesDocument(record: StoredDocument, query: DocumentQuery): boolean;
```

Referenced declarations: [`DocumentQuery`](document-contracts.md#symbol-documentquery), [`StoredDocument`](document-contracts.md#symbol-storeddocument).
