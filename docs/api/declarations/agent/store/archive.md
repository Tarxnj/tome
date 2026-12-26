# packages/agent/src/store/archive.ts

[API index](../../../README.md)

Source: [`packages/agent/src/store/archive.ts`](../../../../../packages/agent/src/store/archive.ts).

## Symbol `ArchivedConversation`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/archive.ts#L31).

```ts
export type ArchivedConversation = {
	readonly conversation: ConversationRecord;
	readonly entries: readonly EntryRecord[];
	readonly state: readonly ArchivedConversationState[];
	readonly usage: UsageState;
};
```

Referenced declarations: [`ArchivedConversationState`](archive.md#symbol-archivedconversationstate), [`ConversationRecord`](../conversations/conversation-records.md#symbol-conversationrecord), [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord), [`UsageState`](../conversations/conversation-records.md#symbol-usagestate).

## Symbol `ArchivedConversationState`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/archive.ts#L25).

```ts
export type ArchivedConversationState = {
	readonly namespace: string;
	readonly value: JsonValue;
};
```

Referenced declarations: [`JsonValue`](../../spine/json.md#symbol-jsonvalue).

## Symbol `ExportConversationStoreOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/archive.ts#L48).

```ts
export type ExportConversationStoreOptions = {
	/** Specific conversation IDs to export. When omitted, exports every conversation in the store. */
	readonly conversationIds?: readonly ConversationId[];
	/** Additional state namespaces to include alongside those discovered via `listStateNamespaces`. */
	readonly stateNamespaces?: readonly string[];
	/** Clock override for `exportedAt`. */
	readonly now?: () => number;
};
```

Referenced declarations: [`ConversationId`](../conversations/record-ids.md#symbol-conversationid).

## Symbol `ImportConversationStoreOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/archive.ts#L58).

```ts
export type ImportConversationStoreOptions = {
	/**
	 * Idempotency key prefix used when writing conversations, entries, state, and usage.
	 * Defaults to the computed checksum of the conversations, even when verification is disabled.
	 */
	readonly idempotencyPrefix?: string;
	/** Verify SHA-256 archive integrity checksum before importing. Defaults to `true`. */
	readonly verifyChecksum?: boolean;
};
```

## Symbol `ImportConversationStoreResult`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/archive.ts#L69).

```ts
export type ImportConversationStoreResult = {
	readonly importedConversations: number;
	readonly importedEntries: number;
	readonly skippedExisting: number;
	/** Mapping from original archive ConversationId (as string) to imported ConversationId in destination store. */
	readonly idMap: Readonly<Record<string, ConversationId>>;
};
```

Referenced declarations: [`ConversationId`](../conversations/record-ids.md#symbol-conversationid).

## Symbol `TOME_STORE_ARCHIVE_FORMAT`

Kind: value.

[Source declaration](../../../../../packages/agent/src/store/archive.ts#L22).

```ts
declare const TOME_STORE_ARCHIVE_FORMAT: "tome-store-archive-v1";
```

## Symbol `TomeStoreArchiveV1`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/archive.ts#L39).

```ts
export type TomeStoreArchiveV1 = {
	readonly format: typeof TOME_STORE_ARCHIVE_FORMAT;
	readonly version: 1;
	readonly exportedAt: number;
	readonly checksum: string;
	readonly conversations: readonly ArchivedConversation[];
};
```

Referenced declarations: [`ArchivedConversation`](archive.md#symbol-archivedconversation), [`TOME_STORE_ARCHIVE_FORMAT`](archive.md#symbol-tome_store_archive_format).

## Symbol `computeArchiveChecksum`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/archive.ts#L84).

```ts
export declare function computeArchiveChecksum(conversations: readonly ArchivedConversation[]): Promise<string>;
```

Referenced declarations: [`ArchivedConversation`](archive.md#symbol-archivedconversation).

## Symbol `exportConversationStore`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/archive.ts#L118).

```ts
export declare function exportConversationStore(store: ConversationStore, options?: ExportConversationStoreOptions): Promise<TomeStoreArchiveV1>;
```

Referenced declarations: [`ConversationStore`](conversation-store.md#symbol-conversationstore), [`ExportConversationStoreOptions`](archive.md#symbol-exportconversationstoreoptions), [`TomeStoreArchiveV1`](archive.md#symbol-tomestorearchivev1).

## Symbol `importConversationStore`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/archive.ts#L339).

```ts
export declare function importConversationStore(store: ConversationStore, source: TomeStoreArchiveV1, { verifyChecksum, idempotencyPrefix }?: ImportConversationStoreOptions): Promise<ImportConversationStoreResult>;
```

Referenced declarations: [`ConversationStore`](conversation-store.md#symbol-conversationstore), [`ImportConversationStoreOptions`](archive.md#symbol-importconversationstoreoptions), [`ImportConversationStoreResult`](archive.md#symbol-importconversationstoreresult), [`TomeStoreArchiveV1`](archive.md#symbol-tomestorearchivev1).

## Symbol `parseStoreArchive`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/archive.ts#L236).

```ts
export declare function parseStoreArchive(text: string): TomeStoreArchiveV1;
```

Referenced declarations: [`TomeStoreArchiveV1`](archive.md#symbol-tomestorearchivev1).

## Symbol `parseStoreArchiveJsonl`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/archive.ts#L198).

```ts
export declare function parseStoreArchiveJsonl(text: string): TomeStoreArchiveV1;
```

Referenced declarations: [`TomeStoreArchiveV1`](archive.md#symbol-tomestorearchivev1).

## Symbol `serializeStoreArchive`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/archive.ts#L176).

```ts
export declare function serializeStoreArchive(archive: TomeStoreArchiveV1, options?: {
	readonly pretty?: boolean;
}): string;
```

Referenced declarations: [`TomeStoreArchiveV1`](archive.md#symbol-tomestorearchivev1).

## Symbol `serializeStoreArchiveJsonl`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/archive.ts#L181).

```ts
export declare function serializeStoreArchiveJsonl(archive: TomeStoreArchiveV1): string;
```

Referenced declarations: [`TomeStoreArchiveV1`](archive.md#symbol-tomestorearchivev1).
