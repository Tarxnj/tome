# packages/agent/src/conversations/transcript.ts

[API index](../../../README.md)

Source: [`packages/agent/src/conversations/transcript.ts`](../../../../../packages/agent/src/conversations/transcript.ts).

## Symbol `ConversationSnapshot`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/transcript.ts#L12).

```ts
export type ConversationSnapshot = {
	readonly entries: readonly EntryRecord[];
	readonly before?: EntryId;
};
```

Referenced declarations: [`EntryId`](record-ids.md#symbol-entryid), [`EntryRecord`](conversation-records.md#symbol-entryrecord).

## Symbol `ConversationTranscript`

Kind: class.

[Source declaration](../../../../../packages/agent/src/conversations/transcript.ts#L63).

```ts
export declare class ConversationTranscript {
	constructor(load: EntryLoader, options?: ConversationTranscriptOptions);
	get newest(): EntryId | undefined;
	merge(snapshot: ConversationSnapshot): TranscriptView;
	loadEarlier(context: Context): Promise<TranscriptView>;
	fillGap(gap: TranscriptGap, context: Context): Promise<TranscriptView>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/agent/src/conversations/transcript.ts#L70) |
| `newest` | [Source](../../../../../packages/agent/src/conversations/transcript.ts#L78) |
| `merge` | [Source](../../../../../packages/agent/src/conversations/transcript.ts#L83) |
| `loadEarlier` | [Source](../../../../../packages/agent/src/conversations/transcript.ts#L93) |
| `fillGap` | [Source](../../../../../packages/agent/src/conversations/transcript.ts#L105) |

Referenced declarations: [`Context`](../../spine/context/index.md#symbol-context), [`ConversationSnapshot`](transcript.md#symbol-conversationsnapshot), [`ConversationTranscriptOptions`](transcript.md#symbol-conversationtranscriptoptions), [`EntryId`](record-ids.md#symbol-entryid), [`EntryLoader`](transcript.md#symbol-entryloader), [`TranscriptGap`](transcript.md#symbol-transcriptgap), [`TranscriptView`](transcript.md#symbol-transcriptview).

## Symbol `ConversationTranscriptOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/transcript.ts#L30).

```ts
export type ConversationTranscriptOptions = {
	readonly pageSize?: number;
};
```

## Symbol `EntryLoader`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/transcript.ts#L23).

```ts
export type EntryLoader = (query: Omit<EntryQuery, "conversationId">, limit: number, context: Context) => Promise<Page<EntryRecord, Cursor>>;
```

Referenced declarations: [`Context`](../../spine/context/index.md#symbol-context), [`Cursor`](conversation-records.md#symbol-cursor), [`EntryQuery`](conversation-records.md#symbol-entryquery), [`EntryRecord`](conversation-records.md#symbol-entryrecord), [`Page`](conversation-records.md#symbol-page).

## Symbol `TranscriptGap`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/transcript.ts#L31).

```ts
type TranscriptGap = Extract<TranscriptItem, {
	kind: "gap";
}>;
```

Referenced declarations: [`TranscriptItem`](transcript.md#symbol-transcriptitem).

## Symbol `TranscriptItem`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/transcript.ts#L6).

```ts
export type TranscriptItem = {
	readonly kind: "entry";
	readonly entry: EntryRecord;
} | {
	readonly kind: "gap";
	readonly after: EntryId;
	readonly upTo: EntryId;
} | {
	readonly kind: "earlier";
};
```

Referenced declarations: [`EntryId`](record-ids.md#symbol-entryid), [`EntryRecord`](conversation-records.md#symbol-entryrecord).

## Symbol `TranscriptView`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/transcript.ts#L18).

```ts
export type TranscriptView = {
	readonly items: readonly TranscriptItem[];
};
```

Referenced declarations: [`TranscriptItem`](transcript.md#symbol-transcriptitem).
