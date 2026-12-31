# packages/agent/src/store/offline-conversation.ts

[API index](../../../README.md)

Source: [`packages/agent/src/store/offline-conversation.ts`](../../../../../packages/agent/src/store/offline-conversation.ts).

## Symbol `ConversationCopy`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/offline-conversation.ts#L31).

```ts
export type ConversationCopy = Static<typeof copySchema>;
```

Referenced declarations: [`copySchema`](offline-conversation.md#symbol-copyschema).

## Symbol `ConversationHistory`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/store/offline-conversation.ts#L33).

```ts
export interface ConversationHistory extends Omit<SessionHistory<ConversationCopy>, "append" | "branch"> {
	save(store: ConversationStore, selected: ConversationId, edit: {
		expected: SessionHistoryCommitId | null;
		id?: string;
	}): Promise<SessionHistoryCommit<ConversationCopy>>;
	restore(store: ConversationStore, id: SessionHistoryCommitId): Promise<ConversationId>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `save` | [Source](../../../../../packages/agent/src/store/offline-conversation.ts#L34) |
| `restore` | [Source](../../../../../packages/agent/src/store/offline-conversation.ts#L39) |

Referenced declarations: [`ConversationCopy`](offline-conversation.md#symbol-conversationcopy), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`ConversationStore`](conversation-store.md#symbol-conversationstore), [`SessionHistory`](../../kit/sqlite/session-history.md#symbol-sessionhistory), [`SessionHistoryCommit`](../../kit/sqlite/session-history.md#symbol-sessionhistorycommit), [`SessionHistoryCommitId`](../../kit/sqlite/session-history.md#symbol-sessionhistorycommitid).

## Symbol `ConversationHistoryOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/offline-conversation.ts#L32).

```ts
export type ConversationHistoryOptions = Omit<SessionHistoryOptions<typeof copySchema>, "value" | "validate">;
```

Referenced declarations: [`SessionHistoryOptions`](../../kit/sqlite/session-history.md#symbol-sessionhistoryoptions), [`copySchema`](offline-conversation.md#symbol-copyschema).

## Symbol `copySchema`

Kind: value.

[Source declaration](../../../../../packages/agent/src/store/offline-conversation.ts#L22).

```ts
declare const copySchema: Type.TObject<{
	conversationId: Type.TInteger;
	archive: Type.TString;
}>;
```

## Symbol `openConversationHistory`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/offline-conversation.ts#L60).

```ts
export declare function openConversationHistory(db: SqliteDatabase, options: ConversationHistoryOptions): Promise<ConversationHistory>;
```

Referenced declarations: [`ConversationHistory`](offline-conversation.md#symbol-conversationhistory), [`ConversationHistoryOptions`](offline-conversation.md#symbol-conversationhistoryoptions), [`SqliteDatabase`](../../kit/sqlite/database.md#symbol-sqlitedatabase).
