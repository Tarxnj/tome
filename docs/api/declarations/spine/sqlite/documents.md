# packages/spine/src/sqlite/documents.ts

[API index](../../../README.md)

Source: [`packages/spine/src/sqlite/documents.ts`](../../../../../packages/spine/src/sqlite/documents.ts).

## Symbol `DocumentConflict`

Kind: class.

[Source declaration](../../../../../packages/spine/src/sqlite/documents.ts#L23).

```ts
export declare class DocumentConflict extends Error {
	readonly key: string;
	constructor(key: string);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `key` | [Source](../../../../../packages/spine/src/sqlite/documents.ts#L24) |
| `constructor` | [Source](../../../../../packages/spine/src/sqlite/documents.ts#L25) |

## Symbol `DocumentEdit`

Kind: type.

[Source declaration](../../../../../packages/spine/src/sqlite/documents.ts#L11).

```ts
export type DocumentEdit<T> = {
	readonly key: string;
	readonly expected: number;
} & ({
	readonly kind: "set";
	readonly value: T;
} | {
	readonly kind: "delete";
});
```

## Symbol `DocumentSnapshot`

Kind: type.

[Source declaration](../../../../../packages/spine/src/sqlite/documents.ts#L8).

```ts
export type DocumentSnapshot<T> = {
	readonly revision: number;
	readonly present: false;
} | {
	readonly revision: number;
	readonly present: true;
	readonly value: T;
};
```

## Symbol `Documents`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/sqlite/documents.ts#L16).

```ts
export interface Documents<T> {
	read(key: string): Promise<DocumentSnapshot<T>>;
	source(key: string): SnapshotSource<DocumentSnapshot<T>>;
	/** The entire batch succeeds or fails. Use revision zero only for a key that has never existed. */
	commit(edits: readonly DocumentEdit<T>[]): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `read` | [Source](../../../../../packages/spine/src/sqlite/documents.ts#L17) |
| `source` | [Source](../../../../../packages/spine/src/sqlite/documents.ts#L18) |
| `commit` | [Source](../../../../../packages/spine/src/sqlite/documents.ts#L20) |

Referenced declarations: [`DocumentEdit`](documents.md#symbol-documentedit), [`DocumentSnapshot`](documents.md#symbol-documentsnapshot), [`SnapshotSource`](../state/index.md#symbol-snapshotsource).

## Symbol `openDocuments`

Kind: function.

[Source declaration](../../../../../packages/spine/src/sqlite/documents.ts#L36).

```ts
export declare function openDocuments<S extends TSchema>(db: ObservedSqliteDatabase, scope: string, schema: S): Promise<Documents<Static<S>>>;
```

Referenced declarations: [`Documents`](documents.md#symbol-documents), [`ObservedSqliteDatabase`](observation.md#symbol-observedsqlitedatabase).
