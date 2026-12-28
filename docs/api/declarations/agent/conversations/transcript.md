# packages/agent/src/conversations/transcript.ts

[API index](../../../README.md)

Source: [`packages/agent/src/conversations/transcript.ts`](../../../../../packages/agent/src/conversations/transcript.ts).

## Symbol `ConversationSnapshot`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/transcript.ts#L14).

```ts
export type ConversationSnapshot = {
	readonly entries: readonly EntryRecord[];
	readonly before?: EntryId;
};
```

Referenced declarations: [`EntryId`](record-ids.md#symbol-entryid), [`EntryRecord`](conversation-records.md#symbol-entryrecord).

## Symbol `ConversationTranscript`

Kind: class.

[Source declaration](../../../../../packages/agent/src/conversations/transcript.ts#L72).

```ts
export declare class ConversationTranscript {
	constructor(load: EntryLoader, options?: ConversationTranscriptOptions);
	get newest(): EntryId | undefined;
	/** A bounded snapshot or watch window after the latest covered entry or cursor. */
	get window(): {
		readonly after?: EntryId;
		readonly limit: number;
	};
	merge(snapshot: ConversationSnapshot): TranscriptView;
	loadEarlier(context: Context): Promise<TranscriptView>;
	fillGap(gap: TranscriptGap, context: Context): Promise<TranscriptView>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/agent/src/conversations/transcript.ts#L79) |
| `newest` | [Source](../../../../../packages/agent/src/conversations/transcript.ts#L87) |
| `window` | [Source](../../../../../packages/agent/src/conversations/transcript.ts#L93) |
| `merge` | [Source](../../../../../packages/agent/src/conversations/transcript.ts#L98) |
| `loadEarlier` | [Source](../../../../../packages/agent/src/conversations/transcript.ts#L108) |
| `fillGap` | [Source](../../../../../packages/agent/src/conversations/transcript.ts#L121) |

Referenced declarations: [`Context`](../../spine/context/index.md#symbol-context), [`ConversationSnapshot`](transcript.md#symbol-conversationsnapshot), [`ConversationTranscriptOptions`](transcript.md#symbol-conversationtranscriptoptions), [`EntryId`](record-ids.md#symbol-entryid), [`EntryLoader`](transcript.md#symbol-entryloader), [`TranscriptGap`](transcript.md#symbol-transcriptgap), [`TranscriptView`](transcript.md#symbol-transcriptview).

## Symbol `ConversationTranscriptOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/transcript.ts#L32).

```ts
export type ConversationTranscriptOptions = {
	readonly pageSize?: number;
};
```

## Symbol `EntryLoader`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/transcript.ts#L25).

```ts
export type EntryLoader = (query: Omit<EntryQuery, "conversationId">, limit: number, context: Context) => Promise<Page<EntryRecord, Cursor>>;
```

Referenced declarations: [`Context`](../../spine/context/index.md#symbol-context), [`Cursor`](conversation-records.md#symbol-cursor), [`EntryQuery`](conversation-records.md#symbol-entryquery), [`EntryRecord`](conversation-records.md#symbol-entryrecord), [`Page`](conversation-records.md#symbol-page).

## Symbol `TranscriptGap`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/transcript.ts#L40).

```ts
type TranscriptGap = Extract<TranscriptItem, {
	kind: "gap";
}>;
```

Referenced declarations: [`TranscriptItem`](transcript.md#symbol-transcriptitem).

## Symbol `TranscriptItem`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/transcript.ts#L8).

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

[Source declaration](../../../../../packages/agent/src/conversations/transcript.ts#L20).

```ts
export type TranscriptView = {
	readonly items: readonly TranscriptItem[];
};
```

Referenced declarations: [`TranscriptItem`](transcript.md#symbol-transcriptitem).
