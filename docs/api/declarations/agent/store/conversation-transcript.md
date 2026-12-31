# packages/agent/src/store/conversation-transcript.ts

[API index](../../../README.md)

Source: [`packages/agent/src/store/conversation-transcript.ts`](../../../../../packages/agent/src/store/conversation-transcript.ts).

## Symbol `ConversationTranscript`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/store/conversation-transcript.ts#L34).

```ts
export interface ConversationTranscript extends Pick<SessionHistory<Revision>, "inventory" | "changes" | "applyChanges"> {
	capture(cursor: TranscriptCursor, project: (entry: EntryRecord) => TranscriptTurn[]): Promise<TranscriptCursor>;
	choose(expected: readonly string[], keep: string): Promise<void>;
	continuation(applied: string | null): Promise<{
		kind: "empty" | "conflict";
	} | {
		kind: "ready";
		id: string;
		replace: boolean;
		turns: TranscriptTurn[];
	}>;
	/** List alternatives by revision ID. Writer and time identify the last text change. Select which versions need turns. */
	versions(includeTurns?: (id: string, current: boolean) => boolean): Promise<{
		id: string;
		current: boolean;
		writer: string;
		at: number;
		turns?: TranscriptTurn[];
	}[]>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `capture` | [Source](../../../../../packages/agent/src/store/conversation-transcript.ts#L36) |
| `choose` | [Source](../../../../../packages/agent/src/store/conversation-transcript.ts#L37) |
| `continuation` | [Source](../../../../../packages/agent/src/store/conversation-transcript.ts#L38) |
| `versions` | [Source](../../../../../packages/agent/src/store/conversation-transcript.ts#L44) |

Referenced declarations: [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord), [`Revision`](conversation-transcript.md#symbol-revision), [`SessionHistory`](../../kit/sqlite/session-history.md#symbol-sessionhistory), [`TranscriptCursor`](conversation-transcript.md#symbol-transcriptcursor), [`TranscriptTurn`](conversation-transcript.md#symbol-transcriptturn).

## Symbol `Revision`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/conversation-transcript.ts#L29).

```ts
type Revision = Static<typeof revision>;
```

Referenced declarations: [`revision`](conversation-transcript.md#symbol-revision-1).

## Symbol `TranscriptCursor`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/conversation-transcript.ts#L33).

```ts
export type TranscriptCursor = {
	readonly applied: string | null;
	readonly through: number | null;
};
```

## Symbol `TranscriptTurn`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/conversation-transcript.ts#L28).

```ts
export type TranscriptTurn = Static<typeof turn>;
```

Referenced declarations: [`turn`](conversation-transcript.md#symbol-turn).

## Symbol `openConversationTranscript`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/conversation-transcript.ts#L59).

```ts
export declare function openConversationTranscript({ sql, store }: ConversationTransaction & {
	readonly sql: SqliteExecutor;
}, options: ConversationHistoryOptions & {
	readonly selected: ConversationId;
}): Promise<ConversationTranscript>;
```

Referenced declarations: [`ConversationHistoryOptions`](offline-conversation.md#symbol-conversationhistoryoptions), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`ConversationTransaction`](conversation-store.md#symbol-conversationtransaction), [`ConversationTranscript`](conversation-transcript.md#symbol-conversationtranscript), [`SqliteExecutor`](../../kit/sqlite/database.md#symbol-sqliteexecutor).

## Symbol `revision`

Kind: value.

[Source declaration](../../../../../packages/agent/src/store/conversation-transcript.ts#L24).

```ts
declare const revision: Type.TUnion<[Type.TObject<{
	kind: Type.TEnum<["append", "replace"]>;
	turns: Type.TArray<Type.TObject<{
		role: Type.TEnum<["user", "assistant"]>;
		content: Type.TString;
		createdAt: Type.TString;
	}>>;
}>, Type.TObject<{
	kind: Type.TLiteral<"choose">;
	keep: Type.TString;
}>]>;
```

## Symbol `turn`

Kind: value.

[Source declaration](../../../../../packages/agent/src/store/conversation-transcript.ts#L16).

```ts
declare const turn: Type.TObject<{
	role: Type.TEnum<["user", "assistant"]>;
	content: Type.TString;
	createdAt: Type.TString;
}>;
```
