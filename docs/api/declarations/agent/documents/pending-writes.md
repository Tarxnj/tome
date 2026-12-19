# packages/agent/src/documents/pending-writes.ts

[API index](../../../README.md)

Source: [`packages/agent/src/documents/pending-writes.ts`](../../../../../packages/agent/src/documents/pending-writes.ts).

## Symbol `ObservedDocument`

Kind: type.

[Source declaration](../../../../../packages/agent/src/documents/pending-writes.ts#L7).

```ts
export type ObservedDocument = StoredDocument & {
	readonly pending?: true;
};
```

Referenced declarations: [`StoredDocument`](document-contracts.md#symbol-storeddocument).
