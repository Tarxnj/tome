# packages/agent/src/agents/model-context.ts

[API index](../../../README.md)

Source: [`packages/agent/src/agents/model-context.ts`](../../../../../packages/agent/src/agents/model-context.ts).

## Symbol `ContextBounds`

Kind: type.

[Source declaration](../../../../../packages/agent/src/agents/model-context.ts#L16).

```ts
export type ContextBounds = {
	readonly head: (EntryRecord & {
		readonly head: EntryId;
	}) | undefined;
	readonly tail: EntryId;
};
```

Referenced declarations: [`EntryId`](../conversations/record-ids.md#symbol-entryid), [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord).

## Symbol `ContextCache`

Kind: class.

[Source declaration](../../../../../packages/agent/src/agents/model-context.ts#L158).

```ts
export declare class ContextCache {
	constructor(maxSize?: number);
	get(id: ConversationId): ContextRange | undefined;
	set(id: ConversationId, range: ContextRange): void;
	delete(id: ConversationId): void;
	clear(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/agent/src/agents/model-context.ts#L162) |
| `get` | [Source](../../../../../packages/agent/src/agents/model-context.ts#L168) |
| `set` | [Source](../../../../../packages/agent/src/agents/model-context.ts#L177) |
| `delete` | [Source](../../../../../packages/agent/src/agents/model-context.ts#L186) |
| `clear` | [Source](../../../../../packages/agent/src/agents/model-context.ts#L190) |

Referenced declarations: [`ContextRange`](model-context.md#symbol-contextrange), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid).

## Symbol `ContextRange`

Kind: type.

[Source declaration](../../../../../packages/agent/src/agents/model-context.ts#L22).

```ts
export type ContextRange = {
	readonly bounds: ContextBounds;
	readonly entries: readonly EntryRecord[];
	readonly view: ContextView;
	readonly edited: ReadonlySet<EntryId>;
	readonly settled: readonly Message[];
	readonly open: readonly Message[];
	readonly baseline: Message | null | undefined;
};
```

Referenced declarations: [`ContextBounds`](model-context.md#symbol-contextbounds), [`ContextView`](../conversations/conversation-records.md#symbol-contextview), [`EntryId`](../conversations/record-ids.md#symbol-entryid), [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord), [`Message`](../../ai/message-types.md#symbol-message).

## Symbol `orderToolResults`

Kind: function.

[Source declaration](../../../../../packages/agent/src/agents/model-context.ts#L273).

```ts
export declare function orderToolResults(messages: readonly Message[]): Message[];
```

Referenced declarations: [`Message`](../../ai/message-types.md#symbol-message).

## Symbol `readContext`

Kind: function.

[Source declaration](../../../../../packages/agent/src/agents/model-context.ts#L199).

```ts
export declare function readContext(store: ConversationStore, id: ConversationId, options?: {
	readonly at?: EntryId;
	readonly cache?: ContextCache;
}, context?: Context): Promise<ContextView>;
```

Referenced declarations: [`Context`](../../spine/context/index.md#symbol-context), [`ContextCache`](model-context.md#symbol-contextcache), [`ContextView`](../conversations/conversation-records.md#symbol-contextview), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`ConversationStore`](../store/conversation-store.md#symbol-conversationstore), [`EntryId`](../conversations/record-ids.md#symbol-entryid).
