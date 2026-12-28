# packages/agent/src/conversations/state.ts

[API index](../../../README.md)

Source: [`packages/agent/src/conversations/state.ts`](../../../../../packages/agent/src/conversations/state.ts).

## Symbol `ConversationAccess`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/state.ts#L82).

```ts
export type ConversationAccess = {
	entry(id: EntryId, context?: Context): Promise<EntryRecord | undefined>;
	entries(query?: Omit<EntryQuery, "conversationId">, limit?: number, cursor?: Cursor, context?: Context): Promise<Page<EntryRecord, Cursor>>;
	getState<T = JsonValue>(namespace: string, context?: Context): Promise<T | undefined>;
	putState<T = JsonValue>(namespace: string, value: T, options?: {
		readonly forkPolicy?: ForkStatePolicy;
	}, context?: Context): Promise<void>;
	readState<T>(state: StateDefinition<T>, context?: Context): Promise<T>;
	writeState<T>(state: StateDefinition<T>, value: T, context?: Context): Promise<void>;
	updateState<T>(state: StateDefinition<T>, updater: (current: T) => T, context?: Context): Promise<T>;
};
```

Referenced declarations: [`Context`](../../spine/context/index.md#symbol-context), [`Cursor`](conversation-records.md#symbol-cursor), [`EntryId`](record-ids.md#symbol-entryid), [`EntryQuery`](conversation-records.md#symbol-entryquery), [`EntryRecord`](conversation-records.md#symbol-entryrecord), [`ForkStatePolicy`](conversation-records.md#symbol-forkstatepolicy), [`JsonValue`](../../spine/json.md#symbol-jsonvalue), [`Page`](conversation-records.md#symbol-page), [`StateDefinition`](conversation-records.md#symbol-statedefinition).

## Symbol `defineState`

Kind: function.

[Source declaration](../../../../../packages/agent/src/conversations/state.ts#L16).

```ts
export declare function defineState<T>(options: {
	readonly namespace: string;
	readonly initial: () => T;
	readonly forkPolicy?: ForkStatePolicy;
}): StateDefinition<T>;
```

Referenced declarations: [`ForkStatePolicy`](conversation-records.md#symbol-forkstatepolicy), [`StateDefinition`](conversation-records.md#symbol-statedefinition).
